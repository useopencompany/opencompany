// Called by: scripts/check-web-domain-boundary.mjs.
// Purpose: follows runtime imports from the Next.js entry points through workspace packages and
// reports every chain that reaches the database. Type-only imports are erased, so they are allowed.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const DATABASE_IMPORT =
  /^(?:@opencompany\/db|drizzle-orm|@neondatabase\/serverless|pg|postgres)(?:\/|$)/u;
const SOURCE_FILE = /\.(?:tsx?|mjs|js)$/u;
const TEST_OR_CONFIG_FILE =
  /(?:\.(?:test|spec)\.[^.]+|\.d\.ts|^(?:vitest|eslint|postcss)\.config\.[^.]+)$/u;

export function findRuntimeDatabaseImports(repositoryRoot) {
  const webRoot = path.join(repositoryRoot, "apps/web");
  const packages = workspacePackages(repositoryRoot);
  const queue = webEntryPoints(webRoot).map((file) => [file]);
  if (queue.length === 0) throw new Error("No web entry points found.");
  const visited = new Set(queue.map(([file]) => file));
  const chains = [];

  while (queue.length > 0) {
    const chain = queue.shift();
    const file = chain.at(-1);
    for (const specifier of runtimeImports(file)) {
      if (DATABASE_IMPORT.test(specifier)) {
        chains.push([...chain.map((entry) => path.relative(repositoryRoot, entry)), specifier]);
        continue;
      }
      const target = resolveImport(specifier, file, webRoot, packages);
      if (!target || visited.has(target) || !SOURCE_FILE.test(target)) continue;
      visited.add(target);
      queue.push([...chain, target]);
    }
  }
  return chains;
}

function webEntryPoints(webRoot) {
  const rootFiles = readdirSync(webRoot).map((name) => path.join(webRoot, name));
  const appFiles = existsSync(path.join(webRoot, "app"))
    ? readdirSync(path.join(webRoot, "app"), { recursive: true }).map((name) =>
        path.join(webRoot, "app", name),
      )
    : [];
  return [...rootFiles, ...appFiles].filter(
    (file) =>
      SOURCE_FILE.test(file) &&
      !TEST_OR_CONFIG_FILE.test(path.basename(file)) &&
      statSync(file).isFile(),
  );
}

function runtimeImports(file) {
  // Transpiling first drops type-only imports, matching what the bundler sees.
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: {
      jsx: ts.JsxEmit.Preserve,
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ESNext,
    },
  });
  return ts.preProcessFile(outputText, true, true).importedFiles.map((entry) => entry.fileName);
}

function resolveImport(specifier, importer, webRoot, packages) {
  if (specifier.startsWith(".")) {
    return requireSource(path.resolve(path.dirname(importer), specifier), specifier, importer);
  }
  if (specifier.startsWith("@/")) {
    return requireSource(path.join(webRoot, specifier.slice(2)), specifier, importer);
  }
  const [scope, name, ...rest] = specifier.split("/");
  const workspacePackage = packages.get(`${scope}/${name}`);
  if (!workspacePackage) return null;
  const target = exportTarget(workspacePackage.exports, rest.length ? `./${rest.join("/")}` : ".");
  if (!target) throw new Error(`${importer} imports unexported ${specifier}.`);
  return requireSource(path.join(workspacePackage.root, target), specifier, importer);
}

function requireSource(base, specifier, importer) {
  const withoutJs = base.replace(/\.js$/u, "");
  const candidates = [
    base,
    ...[".ts", ".tsx", ".mjs", ".js", "/index.ts", "/index.tsx"].map((end) => withoutJs + end),
  ];
  const source = candidates.find((file) => existsSync(file) && statSync(file).isFile());
  // An unresolved import would silently hide everything behind it.
  if (!source) throw new Error(`Could not resolve ${specifier} from ${importer}.`);
  return source;
}

function exportTarget(exportsField, subpath) {
  const exact = exportsField[subpath];
  if (exact) return conditionTarget(exact);
  for (const [pattern, value] of Object.entries(exportsField)) {
    const [prefix, suffix] = pattern.split("*");
    if (suffix === undefined || !subpath.startsWith(prefix) || !subpath.endsWith(suffix)) continue;
    const match = subpath.slice(prefix.length, subpath.length - suffix.length);
    return conditionTarget(value)?.replaceAll("*", () => match);
  }
  return undefined;
}

function conditionTarget(value) {
  return typeof value === "string" ? value : (value.default ?? value.import);
}

function workspacePackages(repositoryRoot) {
  const packagesRoot = path.join(repositoryRoot, "packages");
  const result = new Map();
  for (const directory of readdirSync(packagesRoot)) {
    const root = path.join(packagesRoot, directory);
    const manifestPath = path.join(root, "package.json");
    if (!existsSync(manifestPath)) continue;
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (manifest.exports) result.set(manifest.name, { root, exports: manifest.exports });
  }
  return result;
}
