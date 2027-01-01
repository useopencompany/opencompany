import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { findRuntimeDatabaseImports } from "./web-runtime-imports.mjs";

function fixture(t, page) {
  const root = mkdtempSync(path.join(tmpdir(), "web-runtime-imports-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = {
    "apps/web/app/page.tsx": page,
    "apps/web/lib/state.ts": 'export * from "@opencompany/agent/state";',
    "packages/agent/package.json": JSON.stringify({
      name: "@opencompany/agent",
      exports: { "./*": { default: "./src/*.ts" } },
    }),
    "packages/agent/src/state.ts":
      'import { getDb } from "@opencompany/db/client";\nexport type State = string;\nexport const load = () => getDb();',
  };
  for (const [name, source] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), source);
  }
  return root;
}

test("reports database access behind a shared package", (t) => {
  const root = fixture(t, 'import { load } from "@/lib/state";\nexport default () => load();');
  assert.deepEqual(findRuntimeDatabaseImports(root), [
    [
      "apps/web/app/page.tsx",
      "apps/web/lib/state.ts",
      "packages/agent/src/state.ts",
      "@opencompany/db/client",
    ],
  ]);
});

test("follows dynamic imports", (t) => {
  const root = fixture(t, 'export default async () => (await import("@/lib/state")).load();');
  assert.equal(findRuntimeDatabaseImports(root).length, 1);
});

test("allows type-only imports", (t) => {
  const root = fixture(
    t,
    'import type { State } from "@/lib/state";\nexport default () => "" as State;',
  );
  assert.deepEqual(findRuntimeDatabaseImports(root), []);
});
