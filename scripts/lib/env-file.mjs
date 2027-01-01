import { existsSync, readFileSync, writeFileSync } from "node:fs";

export function parseEnv(path) {
  if (!existsSync(path)) return {};
  const out = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match) continue;
    let value = match[2];
    if (value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    }
    out[match[1]] = value;
  }
  return out;
}

function formatEnvValue(value) {
  if (/^[A-Za-z0-9_./:@-]+$/.test(value)) return value;
  return JSON.stringify(value);
}

export function writeEnvValues(path, values) {
  const lines = existsSync(path) ? readFileSync(path, "utf8").split("\n") : [];
  const seen = new Set();
  const next = lines.map((line) => {
    const match = line.match(/^([A-Z0-9_]+)=/);
    if (!match || !(match[1] in values)) return line;
    seen.add(match[1]);
    return `${match[1]}=${formatEnvValue(values[match[1]])}`;
  });

  for (const [key, value] of Object.entries(values)) {
    if (!seen.has(key)) next.push(`${key}=${formatEnvValue(value)}`);
  }

  writeFileSync(
    path,
    `${next.filter((line, index) => line !== "" || index < next.length - 1).join("\n")}\n`,
  );
}

export function removeEnvKeys(path, keys) {
  if (!existsSync(path)) return [];
  const wanted = new Set(keys);
  const removed = [];
  const kept = readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => {
      const key = line.match(/^([A-Z0-9_]+)=/)?.[1];
      if (!key || !wanted.has(key)) return true;
      removed.push(key);
      return false;
    });
  if (removed.length > 0) writeFileSync(path, kept.join("\n"));
  return removed;
}
