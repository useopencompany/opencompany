import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const workflowDirectory = new URL("../../.github/workflows/", import.meta.url);
const pullRequestWorkflowUrl = new URL("ci.yml", workflowDirectory);
const verifyWorkflowUrl = new URL("verify.yml", workflowDirectory);
const releaseWorkflowUrl = new URL("release-production.yml", workflowDirectory);
const seedCachesWorkflowUrl = new URL("seed-caches.yml", workflowDirectory);
const desktopReleaseWorkflowUrl = new URL("release-desktop.yml", workflowDirectory);
const kamalCommandWorkflowUrl = new URL("kamal-command.yml", workflowDirectory);
const runnerCertificateWorkflowUrl = new URL("renew-runner-cert.yml", workflowDirectory);

test("every third-party workflow action is pinned to a full commit SHA", async () => {
  const workflowFiles = (await readdir(workflowDirectory)).filter((name) => name.endsWith(".yml"));

  for (const workflowFile of workflowFiles) {
    const workflow = await readFile(new URL(workflowFile, workflowDirectory), "utf8");
    for (const match of workflow.matchAll(/^\s*uses:\s*(?<action>[^\s#]+)(?:\s+#.*)?$/gmu)) {
      const action = match.groups?.action;
      if (!action || action.startsWith("./")) continue;

      const separator = action.lastIndexOf("@");
      assert.notEqual(separator, -1, `${workflowFile}: ${action} has no ref`);
      assert.match(
        action.slice(separator + 1),
        /^[a-f0-9]{40}$/u,
        `${workflowFile}: ${action} is not pinned to a full commit SHA`,
      );
    }
  }
});

test("the pull request path remains credential-free", async () => {
  const caller = await readFile(pullRequestWorkflowUrl, "utf8");
  const verifier = await readFile(verifyWorkflowUrl, "utf8");
  const combined = `${caller}\n${verifier}`;

  assert.match(caller, /^on:\n\s+pull_request:\n\s+branches: \[main, "feat\/\*\*"\]/mu);
  assert.match(verifier, /^on:\n\s+workflow_call:/mu);
  assert.match(caller, /^permissions: \{\}$/mu);
  assert.match(verifier, /^permissions:\n\s+contents: read$/mu);
  assert.match(caller, /^ {2}verify:\n[\s\S]*?^ {4}permissions:\n {6}contents: read$/mu);
  assert.match(caller, /^ {2}dependency-review:\n[\s\S]*?^ {4}permissions:\n {6}contents: read$/mu);
  assert.match(caller, /^ {2}gate:\n[\s\S]*?^ {4}permissions: \{\}$/mu);
  assert.match(combined, /persist-credentials: false/u);

  for (const forbidden of [
    /pull_request_target:/u,
    /workflow_run:/u,
    /\$\{\{\s*secrets\./u,
    /\bid-token:\s*write\b/u,
    /\bdeployments:\s*write\b/u,
    /^\s*environment:/mu,
    /runs-on:\s*self-hosted/u,
    /TURBO_TOKEN/u,
    /TURBO_TEAM/u,
    /useblacksmith\/cache@/u,
  ]) {
    assert.doesNotMatch(combined, forbidden);
  }

  for (const command of [
    "bun install --frozen-lockfile",
    "bun run dependencies:audit",
    "node scripts/check-schema-migration.mjs",
    "bun run db:migrations:check",
    "node --check scripts/setup.mjs",
    "bun run format:check",
    "bun run boundary:check",
    "bun --filter @opencompany/protocol openapi:check",
    "bun --bun turbo run lint typecheck --concurrency=2",
    "bun turbo run test --concurrency=2",
    "-- --maxWorkers=2",
    "bun --bun turbo run build --concurrency=2",
    "node --test scripts/lib/*.test.mjs",
  ]) {
    assert.ok(combined.includes(command), `PR verification must run: ${command}`);
  }

  assert.match(caller, /actions\/dependency-review-action@[a-f0-9]{40}/u);
  assert.match(verifier, /actions\/cache\/restore@[a-f0-9]{40}/u);
  assert.match(verifier, /actions\/cache\/save@[a-f0-9]{40}/u);
  assert.match(verifier, /inputs\.cache_write/u);
  // The verifier skips the build job on cache-writing main runs. It also checks for a main
  // push, but the gate must never ask in the first place.
  assert.match(caller, /^ {6}cache_write: false$/mu);
  assert.doesNotMatch(caller, /cache_write: true/u);
  assert.match(verifier, /github\.ref == 'refs\/heads\/main'/u);
  assert.match(verifier, /trufflesecurity\/trufflehog@[a-f0-9]{40}/u);
  assert.doesNotMatch(verifier, /^\s+version:/mu);
});

test("cache restore and save use the same pinned action release", async () => {
  const verifier = await readFile(verifyWorkflowUrl, "utf8");
  const restoreRefs = [...verifier.matchAll(/actions\/cache\/restore@(?<ref>[a-f0-9]{40})/gu)].map(
    (match) => match.groups?.ref,
  );
  const saveRefs = [...verifier.matchAll(/actions\/cache\/save@(?<ref>[a-f0-9]{40})/gu)].map(
    (match) => match.groups?.ref,
  );

  assert.ok(restoreRefs.length > 0, "verification must restore at least one cache");
  assert.ok(saveRefs.length > 0, "verification must save at least one cache");
  assert.equal(new Set([...restoreRefs, ...saveRefs]).size, 1);
});

async function readVerifyCacheSteps(jobId, expectedCount) {
  const verifier = await readFile(verifyWorkflowUrl, "utf8");
  const header = `\n  ${jobId}:\n`;
  const start = verifier.indexOf(header);
  assert.notEqual(start, -1, `the verifier must define a \`${jobId}\` job`);
  const bodyStart = start + header.length;
  const next = verifier.slice(bodyStart).search(/^ {2}[a-z][\w-]*:$/mu);
  assert.notEqual(next, -1, `the \`${jobId}\` job must be followed by another job`);
  const job = verifier.slice(bodyStart, bodyStart + next);

  const steps = [...job.matchAll(/\n {6}- name: [^\n]*\n(?<body>(?: {8}[^\n]*\n)*)/gu)];
  const cacheSteps = steps
    .map((step) => step.groups?.body ?? "")
    .filter((body) => body.includes("actions/cache/"));
  assert.equal(cacheSteps.length, expectedCount, `the ${jobId} job has unexpected cache steps`);
  return cacheSteps;
}

test("the build job caches dependencies without Turbo build artifacts", async () => {
  const [body] = await readVerifyCacheSteps("build", 1);
  // Restoring built `.turbo` artifacts cost more than rebuilding them. The dependency
  // cache keeps `bun install` at a couple of seconds and is the only entry worth paying for.
  assert.match(body, /actions\/cache\/restore@/u);
  assert.doesNotMatch(body, /^\s+\.turbo\s*$/mu, "the build job must not cache .turbo");
  assert.match(body, /path: ~\/\.bun\/install\/cache/u);
  assert.match(
    body,
    /key: verify-deps-\$\{\{ runner\.os \}\}-\$\{\{ hashFiles\('bun\.lock'\) \}\}\n/u,
  );
});

test("the policy job keeps one dependency cache entry per lockfile", async () => {
  const [restore, save] = await readVerifyCacheSteps("policy", 2);
  // Policy runs on a GitHub-hosted runner, so its entries share the repository's 10 GB quota
  // with CodeQL. A per-commit key or a `.turbo` path would evict those databases within days.
  for (const body of [restore, save]) {
    assert.match(body, /path: ~\/\.bun\/install\/cache$/mu);
    assert.match(
      body,
      /key: verify-policy-\$\{\{ runner\.os \}\}-\$\{\{ hashFiles\('bun\.lock'\) \}\}$/mu,
    );
  }
  assert.match(save, /steps\.cache\.outputs\.cache-hit != 'true'/u, "save only on a cache miss");
});

test("the PR gate aggregates every direct gate job", async () => {
  const workflow = await readFile(pullRequestWorkflowUrl, "utf8");
  const jobsBlock = workflow.slice(workflow.indexOf("\njobs:\n"));
  const jobIds = [...jobsBlock.matchAll(/^ {2}([a-z][\w-]*):\n/gmu)].map((match) => match[1]);
  assert.ok(jobIds.includes("gate"), "the workflow must define a `gate` job");

  const needsMatch = jobsBlock.match(/^ {2}gate:[\s\S]*?\n {4}needs: \[([^\]]+)\]/mu);
  assert.ok(needsMatch, "the gate job must declare `needs`");
  const gateNeeds = needsMatch[1].split(",").map((name) => name.trim());
  for (const jobId of jobIds) {
    if (jobId === "gate") continue;
    assert.ok(gateNeeds.includes(jobId), `the gate job must depend on the ${jobId} job`);
  }

  assert.match(workflow, /^ {2}gate:\n {4}name: PR gate$/mu);
  assert.match(workflow, /if: \$\{\{ always\(\) \}\}/u);
  assert.match(workflow, /join\(needs\.\*\.result/u);
});

test("production releases only from trusted main events", async () => {
  const workflow = await readFile(releaseWorkflowUrl, "utf8");

  assert.match(workflow, /^on:\n\s+push:\n\s+branches: \[main\]\n\s+workflow_dispatch:/mu);
  assert.match(workflow, /environment: production/u);
  assert.doesNotMatch(workflow, /pull_request_target:/u);
  assert.doesNotMatch(workflow, /pull_request:/u);
  assert.doesNotMatch(workflow, /workflow_run:/u);
});

test("main seeds the PR caches once per burst of merges", async () => {
  const workflow = await readFile(seedCachesWorkflowUrl, "utf8");

  assert.match(workflow, /^on:\n {2}push:\n {4}branches: \[main\]\n\n/mu);
  assert.match(workflow, /^permissions:\n {2}contents: read$/mu);
  assert.match(workflow, /^concurrency:\n {2}group: seed-caches\n {2}cancel-in-progress: true$/mu);
  assert.match(workflow, /uses: \.\/\.github\/workflows\/verify\.yml/u);
  assert.match(workflow, /head_sha: \$\{\{ github\.sha \}\}/u);
  assert.match(workflow, /base_sha: \$\{\{ github\.event\.before \}\}/u);
  assert.match(workflow, /requested_scope: full/u);
  assert.match(workflow, /cache_write: true/u);
  for (const forbidden of [
    /pull_request/u,
    /workflow_run:/u,
    /workflow_dispatch:/u,
    /\$\{\{\s*secrets\./u,
    /^\s*environment:/mu,
  ]) {
    assert.doesNotMatch(workflow, forbidden);
  }
});

test("trusted main runs seed the dependency cache and skip the build", async () => {
  const verifier = await readFile(verifyWorkflowUrl, "utf8");
  const trusted =
    "inputs.cache_write && github.event_name == 'push' && github.ref == 'refs/heads/main'";

  assert.ok(
    verifier.includes(`  build:\n    name: Build\n    if: \${{ !(${trusted}) }}\n`),
    "a caller's input alone must not drop the build job from the PR gate",
  );
  assert.ok(
    verifier.includes(`        id: deps\n        if: \${{ ${trusted} }}\n`),
    "only trusted main runs look up the dependency cache",
  );
  assert.match(verifier, /lookup-only: true/u);
  assert.ok(
    verifier.includes(
      `if: \${{ success() && ${trusted} && steps.deps.outputs.cache-hit != 'true' }}`,
    ),
    "the dependency cache is saved only by trusted main runs, and only when the entry is missing",
  );
  assert.doesNotMatch(verifier, /workflow_dispatch/u);
});

test("production Kamal command input never executes through a shell", async () => {
  const workflow = await readFile(kamalCommandWorkflowUrl, "utf8");

  assert.match(workflow, /Shellwords\.split\(ENV\.fetch\("COMMAND"\)\)/u);
  assert.match(workflow, /args\.first == "kamal"/u);
  assert.match(workflow, /exec\(\*args\)/u);
  assert.doesNotMatch(workflow, /bash -c/u);
});

test("only commands that create the Postgres container load its password", async () => {
  const workflow = await readFile(kamalCommandWorkflowUrl, "utf8");
  const start = workflow.indexOf("- name: Fetch Postgres secrets from Infisical");
  const step = workflow.slice(start, workflow.indexOf("\n      - name:", start));

  assert.notEqual(start, -1);
  assert.match(step, /secret-path: \/postgres/u);
  assert.match(step, /if: \$\{\{ inputs\.app == 'api' && \(/u);
  assert.deepEqual(
    [...step.matchAll(/startsWith\(inputs\.command, '([^']+)'\)/gu)].map((match) => match[1]),
    [
      "kamal accessory boot postgres",
      "kamal accessory boot all",
      "kamal accessory reboot postgres",
      "kamal accessory reboot all",
    ],
  );
  assert.equal(workflow.match(/secret-path: \/postgres/gu)?.length, 1);
  assert.doesNotMatch(await readFile(releaseWorkflowUrl, "utf8"), /secret-path: \/postgres/u);
});

test("runner certificate issuance keeps the lego binary separate from its data directory", async () => {
  const workflow = await readFile(runnerCertificateWorkflowUrl, "utf8");

  assert.match(workflow, /LEGO_BIN=\$RUNNER_TEMP\/lego/u);
  assert.match(workflow, /LEGO_DATA_PATH=\$RUNNER_TEMP\/lego-data/u);
  assert.match(workflow, /"\$LEGO_BIN" --accept-tos --path "\$LEGO_DATA_PATH"/u);
  assert.doesNotMatch(workflow, /--path "\$LEGO_BIN"/u);
});

test("runner certificate issuance requests a P-384 leaf key", async () => {
  const workflow = await readFile(runnerCertificateWorkflowUrl, "utf8");

  assert.match(workflow, /--key-type ec384 \\\n/u);
});

test("desktop releases are manual, main-only, and verified before publishing", async () => {
  const workflow = await readFile(desktopReleaseWorkflowUrl, "utf8");

  assert.match(workflow, /^on:\n\s+workflow_dispatch:/mu);
  assert.match(workflow, /if: \$\{\{ github\.ref != 'refs\/heads\/main' \}\}/u);
  assert.match(workflow, /environment: production/u);
  assert.match(workflow, /secret-path: \/desktop/u);
  assert.match(workflow, /persist-credentials: false/u);
  for (const forbidden of [/pull_request/u, /workflow_run:/u, /push:/u]) {
    assert.doesNotMatch(workflow, forbidden);
  }

  const verify = workflow.indexOf("node scripts/verify-package.mjs --signed");
  const draft = workflow.indexOf("gh release create");
  const publish = workflow.indexOf("--draft=false --latest");
  assert.ok(verify !== -1 && verify < draft, "signed builds must be verified before upload");
  assert.match(workflow, /gh release create[\s\S]*?--draft/u);
  assert.ok(draft < publish, "publishing must follow the draft upload");
  assert.match(workflow, /if: \$\{\{ inputs\.publish \}\}/u);
});
