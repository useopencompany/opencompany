// Owns the local Postgres + Electric Compose project of a worktree, branch, and sandbox.
// Docker labels are the source of truth for ownership and ports; .env.local only records
// which project this worktree uses, because new worktrees may start with a copied env file.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, realpathSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv, removeEnvKeys, writeEnvValues } from "./env-file.mjs";

const REPO_ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), "../.."));
const COMPOSE_FILE = join(REPO_ROOT, "compose.yaml");
const ENV_PATH = join(REPO_ROOT, ".env.local");
const WEB_ENV_PATH = join(REPO_ROOT, "apps/web/.env.local");
const OVERRIDE_ENV_PATH = join(REPO_ROOT, ".env.override.local");

export const LOCAL_DATABASE_KEY = "OPENCOMPANY_LOCAL_DATABASE";
const DATABASE_NAME = "opencompany";
// Not a secret: Postgres is reachable only on this machine's loopback interface.
const DATABASE_PASSWORD = "postgres";
const DETACHED_BRANCH = "HEAD";
const LABEL = "dev.opencompany";
const SERVICE_FILTER = `label=${LABEL}.service=local-database`;
// Below the ephemeral ranges of macOS and Linux, so outgoing connections cannot take a port.
const FIRST_PORT = 20_000;
const PORT_PAIRS = 5_000;

export const LOCAL_DATABASE_ENV_KEYS = [
  LOCAL_DATABASE_KEY,
  "DATABASE_URL",
  "API_DATABASE_URL",
  "RUNNER_DATABASE_URL",
  "ELECTRIC_URL",
  "ELECTRIC_AUTH_MODE",
  "ELECTRIC_SECRET",
  "ELECTRIC_SOURCE_ID",
  "ELECTRIC_SOURCE_SECRET",
  "ELECTRIC_TOKEN",
];

export function localDatabaseIdentity({ worktree, branch, sandboxId = "" }) {
  const worktreeKey = digest([sandboxId, worktree]).slice(0, 8);
  const slug =
    branch
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, "-")
      .slice(0, 24)
      .replace(/^-+|-+$/gu, "") || "branch";
  return {
    project: `opencompany-dev-${worktreeKey}-${slug}-${digest([branch]).slice(0, 8)}`,
    worktreeKey,
    worktree,
    branch,
    sandboxId,
  };
}

export function currentIdentity({ env = process.env } = {}) {
  const result = spawnSync("git", ["branch", "--show-current"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error("Could not determine the current Git branch.");
  return localDatabaseIdentity({
    worktree: REPO_ROOT,
    branch: result.stdout.trim() || DETACHED_BRANCH,
    sandboxId: env.E2B_SANDBOX_ID?.trim() ?? "",
  });
}

export function localDatabaseEnvironment({ project, postgresPort, electricPort }) {
  const url = `postgresql://postgres:${DATABASE_PASSWORD}@127.0.0.1:${postgresPort}/${DATABASE_NAME}`;
  return {
    [LOCAL_DATABASE_KEY]: project,
    DATABASE_URL: url,
    API_DATABASE_URL: url,
    RUNNER_DATABASE_URL: url,
    ELECTRIC_URL: `http://127.0.0.1:${electricPort}`,
    ELECTRIC_AUTH_MODE: "insecure",
    // Blank rather than absent, so hosted credentials cannot be filled in from another source.
    ELECTRIC_SECRET: "",
    ELECTRIC_SOURCE_ID: "",
    ELECTRIC_SOURCE_SECRET: "",
    ELECTRIC_TOKEN: "",
  };
}

/** Existing local databases, including stopped ones and ones whose containers were removed. */
export function listLocalDatabases({ docker = runDocker } = {}) {
  const ids = [
    ...lines(docker(["ps", "-aq", "--filter", SERVICE_FILTER])),
    ...lines(docker(["volume", "ls", "-q", "--filter", SERVICE_FILTER])),
  ];
  if (ids.length === 0) return [];
  return databasesFromInspect(JSON.parse(docker(["inspect", ...ids])));
}

export function databasesFromInspect(resources) {
  const databases = new Map();
  for (const resource of resources) {
    const labels = resource.Config?.Labels ?? resource.Labels ?? {};
    const project = labels["com.docker.compose.project"];
    if (!project) continue;
    const database = databases.get(project) ?? {
      project,
      worktreeKey: labels[`${LABEL}.worktree-key`],
      worktree: labels[`${LABEL}.worktree`],
      branch: labels[`${LABEL}.branch`],
      sandboxId: labels[`${LABEL}.sandbox`] ?? "",
      postgresPort: null,
      electricPort: null,
      running: [],
    };
    const service = labels["com.docker.compose.service"];
    if (service) {
      const bindings = Object.values(resource.HostConfig?.PortBindings ?? {}).flat();
      const port = Number(bindings[0]?.HostPort) || null;
      if (service === "postgres") database.postgresPort = port;
      if (service === "electric") database.electricPort = port;
      if (resource.State?.Running) database.running.push(service);
    }
    databases.set(project, database);
  }
  return [...databases.values()].sort((a, b) => a.project.localeCompare(b.project));
}

/** The database recorded in .env.local, or null unless it is the one for this exact identity. */
export function recordedDatabase({
  identity = currentIdentity(),
  databases = listLocalDatabases(),
  project = parseEnv(ENV_PATH)[LOCAL_DATABASE_KEY],
} = {}) {
  return (
    databases.find(
      (database) => database.project === project && database.project === identity.project,
    ) ?? null
  );
}

/** Starts the database, reusing its volumes and ports, and points local env files at it. */
export async function startLocalDatabase(identity = currentIdentity()) {
  assertNoDatabaseOverrides();
  const databases = listLocalDatabases();
  const ports = await selectPorts(identity.project, databases);
  const env = composeEnvironment(identity, ports);
  compose(identity.project, ["up", "--detach", "--wait", "--wait-timeout", "180"], env);

  const environment = localDatabaseEnvironment({ project: identity.project, ...ports });
  if (!existsSync(ENV_PATH)) {
    copyFileSync(join(REPO_ROOT, ".env.example"), ENV_PATH);
    chmodSync(ENV_PATH, 0o600);
  }
  writeEnvValues(ENV_PATH, environment);
  if (existsSync(WEB_ENV_PATH)) {
    writeEnvValues(WEB_ENV_PATH, { DATABASE_URL: environment.DATABASE_URL });
  }
  return { ...identity, ...ports, environment };
}

export function migrateLocalDatabase(environment) {
  const env = { ...process.env, ...environment };
  run("bun", ["run", "db:migrate"], env);
  run("node", ["scripts/activate-personal-skills.mjs", "--local"], env);
}

export function stopLocalDatabase(database) {
  compose(database.project, ["stop"], composeEnvironment(database));
}

export function showLocalDatabaseLogs(database) {
  compose(database.project, ["logs", "--follow", "--tail", "100"], composeEnvironment(database));
}

/** Permanently deletes a database: containers, network, and both volumes. */
export function deleteLocalDatabase(database, { docker = runDocker } = {}) {
  assertOwnedResources(database, docker);
  compose(database.project, ["down", "--volumes"], composeEnvironment(database));
  if (parseEnv(ENV_PATH)[LOCAL_DATABASE_KEY] === database.project) {
    removeEnvKeys(ENV_PATH, LOCAL_DATABASE_ENV_KEYS);
    removeEnvKeys(WEB_ENV_PATH, ["DATABASE_URL"]);
  }
}

// `down --volumes` selects by Compose project name, so check that every resource it would
// remove was created for this exact database.
export function assertOwnedResources(database, docker = runDocker) {
  const filter = `label=com.docker.compose.project=${database.project}`;
  const ids = [
    ...lines(docker(["ps", "-aq", "--filter", filter])),
    ...lines(docker(["volume", "ls", "-q", "--filter", filter])),
  ];
  const resources = ids.length > 0 ? JSON.parse(docker(["inspect", ...ids])) : [];
  for (const resource of resources) {
    const labels = resource.Config?.Labels ?? resource.Labels ?? {};
    if (
      labels[`${LABEL}.service`] !== "local-database" ||
      labels[`${LABEL}.worktree-key`] !== database.worktreeKey
    ) {
      throw new Error(
        `Refusing to delete ${database.project}: it has resources setup did not create.`,
      );
    }
  }
}

/** Why a database is provably abandoned, or null when it may be in use. */
export function staleReason(
  database,
  { sandboxId = "", worktreeExists = existsSync, branchExists = gitBranchExists } = {},
) {
  // Another sandbox's worktree and branch cannot be checked from here, so it may still be alive.
  if (database.sandboxId !== sandboxId) return null;
  if (!database.worktree || !worktreeExists(database.worktree)) return "worktree is gone";
  if (database.branch !== DETACHED_BRANCH && !branchExists(database.worktree, database.branch)) {
    return "branch is gone";
  }
  return null;
}

function gitBranchExists(worktree, branch) {
  const result = spawnSync(
    "git",
    ["-C", worktree, "show-ref", "--verify", "--quiet", `refs/heads/${branch}`],
    { stdio: "ignore" },
  );
  // Only exit code 1 means "no such ref"; any other failure must not make data look stale.
  return result.status !== 1;
}

export async function selectPorts(project, databases, isFree = portIsFree) {
  const existing = databases.find((database) => database.project === project);
  if (existing?.postgresPort && existing.electricPort) {
    const { postgresPort, electricPort, running } = existing;
    const usable = async (service, port) => running.includes(service) || (await isFree(port));
    if ((await usable("postgres", postgresPort)) && (await usable("electric", electricPort))) {
      return { postgresPort, electricPort };
    }
  }

  const reserved = new Set(
    databases
      .filter((database) => database.project !== project)
      .flatMap(({ postgresPort, electricPort }) => [postgresPort, electricPort]),
  );
  const start = Number.parseInt(digest([project]).slice(0, 8), 16) % PORT_PAIRS;
  for (let offset = 0; offset < PORT_PAIRS; offset += 1) {
    const postgresPort = FIRST_PORT + ((start + offset) % PORT_PAIRS) * 2;
    const electricPort = postgresPort + 1;
    if (reserved.has(postgresPort) || reserved.has(electricPort)) continue;
    if ((await isFree(postgresPort)) && (await isFree(electricPort))) {
      return { postgresPort, electricPort };
    }
  }
  throw new Error("No free loopback ports for the local database.");
}

async function portIsFree(port) {
  // macOS allows a loopback bind beside a wildcard listener and the reverse, so try both.
  return (await canListen(port, "127.0.0.1")) && (await canListen(port, "0.0.0.0"));
}

function canListen(port, host) {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(true)));
  });
}

export function assertNoDatabaseOverrides(overrides = parseEnv(OVERRIDE_ENV_PATH)) {
  const keys = LOCAL_DATABASE_ENV_KEYS.filter((key) => overrides[key]?.trim());
  if (keys.length === 0) return;
  throw new Error(
    `.env.override.local sets ${keys.join(", ")}, which would bypass this worktree's local ` +
      "database. Remove the override, then retry.",
  );
}

function composeEnvironment(database, ports = database) {
  return {
    ...process.env,
    LOCAL_DATABASE_WORKTREE_KEY: database.worktreeKey,
    LOCAL_DATABASE_WORKTREE: database.worktree,
    LOCAL_DATABASE_BRANCH: database.branch,
    LOCAL_DATABASE_SANDBOX: database.sandboxId,
    LOCAL_DATABASE_NAME: DATABASE_NAME,
    LOCAL_DATABASE_PASSWORD: DATABASE_PASSWORD,
    // Compose validates the whole file even for commands that ignore ports.
    LOCAL_DATABASE_POSTGRES_PORT: String(ports.postgresPort ?? FIRST_PORT),
    LOCAL_DATABASE_ELECTRIC_PORT: String(ports.electricPort ?? FIRST_PORT + 1),
  };
}

function compose(project, args, env) {
  // An empty env file stops Compose from reading a staged .env in the repository root.
  run(
    "docker",
    ["compose", "--env-file", "/dev/null", "-f", COMPOSE_FILE, "-p", project, ...args],
    env,
  );
}

function run(command, args, env) {
  const result = spawnSync(command, args, { cwd: REPO_ROOT, env, stdio: "inherit" });
  if (result.error) throw result.error;
  // Ctrl+C is the normal way to leave followed logs.
  if (result.status !== 0 && result.signal !== "SIGINT" && result.status !== 130) {
    throw new Error(`${command} ${args.join(" ")} exited with ${result.status ?? result.signal}`);
  }
}

function runDocker(args) {
  const result = spawnSync("docker", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || `docker ${args[0]} exited with ${result.status}`);
  }
  return result.stdout;
}

function lines(output) {
  return output.split("\n").filter(Boolean);
}

function digest(parts) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}
