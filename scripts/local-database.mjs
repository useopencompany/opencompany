// Manages the local Postgres + Electric project for this worktree and branch.
// Called by the root `db:up`, `db:stop`, `db:logs`, `db:reset`, `db:delete`, `db:prune`, and
// `dev:runner` scripts.

import { spawn } from "node:child_process";
import {
  currentIdentity,
  deleteLocalDatabase,
  listLocalDatabases,
  migrateLocalDatabase,
  recordedDatabase,
  showLocalDatabaseLogs,
  staleReason,
  startLocalDatabase,
  stopLocalDatabase,
} from "./lib/local-database.mjs";

const [action, ...args] = process.argv.slice(2);
const actions = { up, stop, logs, reset, delete: remove, prune, exec };

if (!Object.hasOwn(actions, action)) {
  console.error(`Usage: node scripts/local-database.mjs <${Object.keys(actions).join("|")}>`);
  process.exit(1);
}

try {
  await actions[action]();
} catch (error) {
  console.error(`\n${error.message}\n`);
  process.exit(1);
}

async function up() {
  const database = await startLocalDatabase();
  migrateLocalDatabase(database.environment);
  report(database);
}

function stop() {
  stopLocalDatabase(branchDatabase());
}

function logs() {
  showLocalDatabaseLogs(branchDatabase());
}

async function reset() {
  const database = findBranchDatabase();
  if (database) deleteLocalDatabase(database);
  await up();
}

function remove() {
  deleteLocalDatabase(branchDatabase());
}

function prune() {
  const sandboxId = currentIdentity().sandboxId;
  const stale = listLocalDatabases()
    .map((database) => ({ database, reason: staleReason(database, { sandboxId }) }))
    .filter(({ reason }) => reason);
  if (stale.length === 0) {
    console.log("No stale local databases.");
    return;
  }

  const confirmed = args.includes("--yes");
  for (const { database, reason } of stale) {
    console.log(`${confirmed ? "Deleting" : "Would delete"} ${database.project} (${reason})`);
    if (confirmed) deleteLocalDatabase(database);
  }
  if (!confirmed) console.log("\nRun `bun run db:prune --yes` to delete them permanently.");
}

// Runs a command against the recorded local database, whatever the inherited env points at.
async function exec() {
  const recorded = recordedDatabase();
  if (!recorded)
    throw new Error(
      "No local database is configured for this worktree and branch. Run `bun run db:up`.",
    );
  const { environment } = await startLocalDatabase(recorded);
  const child = spawn(args[0], args.slice(1), {
    stdio: "inherit",
    env: { ...process.env, ...environment },
  });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
  child.on("error", (error) => {
    console.error(error.message);
    process.exit(1);
  });
  child.on("exit", (code) => process.exit(code ?? 1));
}

function findBranchDatabase() {
  const { project } = currentIdentity();
  return listLocalDatabases().find((database) => database.project === project);
}

function branchDatabase() {
  const database = findBranchDatabase();
  if (!database) throw new Error("This branch has no local database. Run `bun run db:up`.");
  return database;
}

function report(database) {
  console.log(`\nLocal database ready: ${database.project}`);
  console.log(`  Postgres  127.0.0.1:${database.postgresPort}`);
  console.log(`  Electric  ${database.environment.ELECTRIC_URL}\n`);
}
