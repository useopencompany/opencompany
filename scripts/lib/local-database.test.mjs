import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { removeEnvKeys } from "./env-file.mjs";
import {
  assertNoDatabaseOverrides,
  assertOwnedResources,
  databasesFromInspect,
  localDatabaseEnvironment,
  localDatabaseIdentity,
  recordedDatabase,
  selectPorts,
  staleReason,
} from "./local-database.mjs";

const base = { worktree: "/work/a", branch: "Feature/One", sandboxId: "" };
const identity = localDatabaseIdentity(base);
const database = {
  ...identity,
  postgresPort: 20_100,
  electricPort: 20_101,
  running: ["postgres", "electric"],
};

test("worktree, branch, and sandbox each select a separate project", () => {
  const projects = [
    base,
    { ...base, worktree: "/work/b" },
    { ...base, branch: "feature-one" },
    { ...base, sandboxId: "sandbox-1" },
    { ...base, sandboxId: "sandbox-2" },
  ].map((input) => localDatabaseIdentity(input).project);

  assert.equal(new Set(projects).size, projects.length);
  for (const project of projects) assert.match(project, /^[a-z0-9][a-z0-9_-]*$/u);
  assert.equal(localDatabaseIdentity(base).project, identity.project);
});

test("branch names without usable characters still produce a valid project", () => {
  const { project } = localDatabaseIdentity({ ...base, branch: "日本" });
  assert.match(project, /^opencompany-dev-[a-f0-9]{8}-branch-[a-f0-9]{8}$/u);
});

test("API, runner, and Electric addresses are loopback and carry no hosted credentials", () => {
  const env = localDatabaseEnvironment(database);
  for (const key of ["DATABASE_URL", "API_DATABASE_URL", "RUNNER_DATABASE_URL"]) {
    assert.equal(new URL(env[key]).host, "127.0.0.1:20100");
  }
  assert.equal(env.ELECTRIC_URL, "http://127.0.0.1:20101");
  assert.equal(env.ELECTRIC_AUTH_MODE, "insecure");
  for (const key of ["ELECTRIC_SECRET", "ELECTRIC_SOURCE_ID", "ELECTRIC_SOURCE_SECRET"]) {
    assert.equal(env[key], "");
  }
});

test("a recorded database is rejected for another worktree, branch, or sandbox", () => {
  const options = { databases: [database], project: database.project };
  assert.equal(recordedDatabase({ ...options, identity }), database);
  for (const change of [{ worktree: "/work/b" }, { branch: "two" }, { sandboxId: "sandbox-1" }]) {
    const other = localDatabaseIdentity({ ...base, ...change });
    assert.equal(recordedDatabase({ ...options, identity: other }), null);
  }
});

test("ports stay stable while running and move when another process took them", async () => {
  const kept = { postgresPort: 20_100, electricPort: 20_101 };
  assert.deepEqual(await selectPorts(identity.project, [database], async () => false), kept);

  const stopped = { ...database, running: [] };
  assert.deepEqual(await selectPorts(identity.project, [stopped], async () => true), kept);
  const moved = await selectPorts(identity.project, [stopped], async (port) => port !== 20_100);
  assert.notEqual(moved.postgresPort, 20_100);
});

test("ports reserved by another stopped database are skipped", async () => {
  const first = await selectPorts(identity.project, [], async () => true);
  const other = { ...database, ...first, project: "opencompany-dev-other", running: [] };
  const second = await selectPorts(identity.project, [other], async () => true);
  assert.notEqual(second.postgresPort, first.postgresPort);
});

test("inspect output groups containers and volumes by project", () => {
  const labels = {
    "com.docker.compose.project": identity.project,
    "dev.opencompany.worktree-key": identity.worktreeKey,
    "dev.opencompany.worktree": identity.worktree,
    "dev.opencompany.branch": identity.branch,
    "dev.opencompany.sandbox": "",
  };
  const container = (service, target, port, running) => ({
    Config: { Labels: { ...labels, "com.docker.compose.service": service } },
    HostConfig: { PortBindings: { [target]: [{ HostIp: "127.0.0.1", HostPort: port }] } },
    State: { Running: running },
  });

  assert.deepEqual(
    databasesFromInspect([
      container("postgres", "5432/tcp", "20100", true),
      container("electric", "3000/tcp", "20101", false),
      { Name: "volume", Labels: labels },
    ]),
    [{ ...database, running: ["postgres"] }],
  );
});

test("only databases of this sandbox with a missing worktree or branch are stale", () => {
  const present = { worktreeExists: () => true, branchExists: () => true };
  assert.equal(staleReason(database, present), null);
  assert.equal(
    staleReason(database, { ...present, worktreeExists: () => false }),
    "worktree is gone",
  );
  assert.equal(staleReason(database, { ...present, branchExists: () => false }), "branch is gone");
  const gone = { worktreeExists: () => false, branchExists: () => false };
  assert.equal(staleReason(database, { ...gone, sandboxId: "new" }), null);
  assert.equal(staleReason({ ...database, sandboxId: "other" }, gone), null);
  assert.equal(
    staleReason({ ...database, branch: "HEAD" }, { ...present, branchExists: () => false }),
    null,
  );
});

test("deletion refuses a project containing resources setup did not create", () => {
  const docker = (labels) => (args) => {
    if (args[0] === "inspect") return JSON.stringify([{ Labels: labels }]);
    return args[0] === "volume" ? "some-volume\n" : "";
  };
  const owned = {
    "dev.opencompany.service": "local-database",
    "dev.opencompany.worktree-key": identity.worktreeKey,
  };
  assert.doesNotThrow(() => assertOwnedResources(database, docker(owned)));
  assert.throws(() => assertOwnedResources(database, docker({})), /Refusing to delete/);
  assert.throws(
    () =>
      assertOwnedResources(
        database,
        docker({ ...owned, "dev.opencompany.worktree-key": "another" }),
      ),
    /Refusing to delete/,
  );
});

test("personal overrides cannot redirect the local database", () => {
  assert.doesNotThrow(() => assertNoDatabaseOverrides({ DATABASE_URL: "", OTHER: "value" }));
  assert.throws(
    () => assertNoDatabaseOverrides({ RUNNER_DATABASE_URL: "hosted" }),
    /RUNNER_DATABASE_URL/,
  );
});

test("removing env keys preserves every other line", () => {
  const directory = mkdtempSync(join(tmpdir(), "opencompany-env-"));
  const path = join(directory, ".env");
  try {
    writeFileSync(path, "# comment\nKEEP=1\nNEON_BRANCH=old\n\nLAST=2\n");
    assert.deepEqual(removeEnvKeys(path, ["NEON_BRANCH", "ABSENT"]), ["NEON_BRANCH"]);
    assert.equal(readFileSync(path, "utf8"), "# comment\nKEEP=1\n\nLAST=2\n");
  } finally {
    rmSync(directory, { recursive: true });
  }
});
