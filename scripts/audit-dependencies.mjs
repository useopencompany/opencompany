#!/usr/bin/env node

import { spawnSync } from "node:child_process";

// tar 8.0.2 is the first release that clears this group, but it requires Node >=22 while this
// repository supports Node >=20.20. The compatible 7.x line has no safe backport: 7.5.24 fixes the
// non-finite PAX-size advisory, but every 7.5.22+ release exposes four additional high-severity
// extraction flaws, including a symlink escape and permanent deadlocks. Keeping 7.5.21 leaves the
// smaller known vulnerable surface.
// The E2B runtime dependency only creates an outbound archive from local template inputs; every
// extraction path is build, install, or release tooling reading fixed upstream artifacts or
// repository-owned files. No product request path extracts a user-provided archive.
//
// Lifts when tar 7 receives a backport, or when the repository moves to Node >=22 and all consumers
// are verified against tar 8. Re-review by the expiry date because these include high-severity path
// traversal and resource-exhaustion flaws.
// GitHub published this coordinated node-tar advisory set on 2026-12-02.
const acceptedTar7Advisories = [
  "GHSA-wpwg-r92p-fjjh",
  "GHSA-rgjp-p5j7-w36x",
  "GHSA-qv2w-fc3h-pm27",
  "GHSA-p96f-8xj2-g85p",
  "GHSA-mpg7-vg3p-wc3m",
  "GHSA-mhqm-9wj8-w7r4",
  "GHSA-jmj2-9c5q-vw73",
  "GHSA-hqgx-p3r3-2cfg",
  "GHSA-gvrf-jx37-rjv5",
  "GHSA-4pf9-5fpx-xmr6",
  "GHSA-3wwj-8j6r-q339",
  "GHSA-ffhw-4r4q-5cwv",
  "GHSA-7c32-79xj-j3jp",
  "GHSA-ph3c-p786-j4rp",
].map((ghsa) => ({
  ghsa,
  package: "tar",
  expiresOn: "2026-12-31",
}));

// `bun audit` fails the build on any advisory in the dependency tree. A transitive advisory can
// have no safe upgrade, so this wrapper accepts named advisories instead of dropping the whole
// gate. Every exception carries the reason it cannot be fixed, the condition that lifts it, and an
// expiry date that forces a re-review. An exception whose advisory has stopped being reported is
// itself an error, so a fixed dependency cannot leave a silent hole behind.
const acceptedAdvisories = [
  {
    ghsa: "GHSA-vcc3-ghjq-m6fr",
    package: "decode-uri-component",
    // Reached only through expo-router@57 > query-string@7, which pins `decode-uri-component@^0.2.2`.
    // The advisory covers `<=0.4.2`, so 0.5.0 is the sole non-vulnerable release, and 0.5.0 is
    // ESM-only ("type": "module", no CJS entry). query-string@7 is CommonJS and `require()`s it, so
    // an override or a `bun audit fix` silently breaks URL and deep-link parsing in the mobile app
    // at runtime. No CI job boots the iOS app, so that regression would ship green.
    //
    // Accepting it is the smaller risk: the flaw is a denial of service while decoding malformed
    // percent-encoded input, reachable only inside the mobile client's own process when it parses a
    // deep link. There is no server-side or cross-user exposure, and the blast radius is a hang in
    // an app the user can relaunch.
    //
    // Lifts when expo-router depends on query-string >= 9, which requires decode-uri-component 0.5.0.
    expiresOn: "2026-12-31",
  },
  {
    ghsa: "GHSA-qr28-fpjm-wq7f",
    package: "decode-uri-component",
    // Same expo-router@57 > query-string@7 path and ESM-only constraint as GHSA-vcc3-ghjq-m6fr
    // above: 0.5.1 is the first fixed release and query-string@7 cannot `require()` it. The
    // quadratic decode only stalls the mobile client parsing its own deep link. Lifts with the
    // exception above.
    expiresOn: "2026-12-31",
  },
  {
    ghsa: "GHSA-mrhx-c7xc-m3w5",
    package: "zod",
    // Fixed only in zod 4.6.6. Our own packages use 4.6.7 and the exact 4.1.11 pin from the
    // Vercel CLI is overridden. The remaining 3.x copies have no patched release: @expo/cli
    // (^3.25.76) and the Vercel CLI builders (@vercel/backends 3.22.4). Both are local or CI
    // build tooling that validate repository config, not request data. Remove when those
    // tools move to zod >= 4.6.6.
    expiresOn: "2027-02-28",
  },
  ...acceptedTar7Advisories,
];

const audit = spawnSync("bun", ["audit", "--json"], { encoding: "utf8" });
if (audit.error) {
  console.error(`Dependency audit could not run: ${audit.error.message}`);
  process.exit(1);
}

const stdout = audit.stdout.trim();
let report;
try {
  report = stdout ? JSON.parse(stdout) : {};
} catch {
  console.error("Dependency audit returned output that is not JSON:\n");
  console.error(audit.stdout || audit.stderr);
  process.exit(1);
}

const reported = new Map();
for (const [packageName, advisories] of Object.entries(report)) {
  for (const advisory of advisories ?? []) {
    const ghsa = advisory.url?.split("/").pop() ?? String(advisory.id);
    reported.set(ghsa, { ...advisory, packageName, ghsa });
  }
}

const acceptedByGhsa = new Map(acceptedAdvisories.map((entry) => [entry.ghsa, entry]));
const today = new Date().toISOString().slice(0, 10);
const errors = [];

for (const advisory of reported.values()) {
  const accepted = acceptedByGhsa.get(advisory.ghsa);
  if (!accepted) {
    errors.push(
      `Unaccepted ${advisory.severity} advisory ${advisory.ghsa} in ${advisory.packageName} (${advisory.vulnerable_versions}): ${advisory.title}`,
    );
    continue;
  }
  if (accepted.package !== advisory.packageName) {
    errors.push(
      `Accepted advisory ${advisory.ghsa} is recorded for ${accepted.package} but was reported for ${advisory.packageName}.`,
    );
  }
  if (accepted.expiresOn < today) {
    errors.push(
      `Accepted advisory ${advisory.ghsa} (${advisory.packageName}) expired on ${accepted.expiresOn}; re-review it or extend the exception.`,
    );
  }
}

for (const accepted of acceptedAdvisories) {
  if (!reported.has(accepted.ghsa)) {
    errors.push(
      `Obsolete advisory exception ${accepted.ghsa} (${accepted.package}) is no longer reported; remove it from scripts/audit-dependencies.mjs.`,
    );
  }
}

if (errors.length > 0) {
  console.error("Dependency audit failed:\n");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

const acceptedCount = acceptedAdvisories.length;
console.log(
  `Dependency audit passed (${acceptedCount} accepted ${acceptedCount === 1 ? "advisory" : "advisories"}, no unaccepted advisories).`,
);
