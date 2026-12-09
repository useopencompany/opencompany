# CI security

This document records the trust boundary for GitHub Actions and the repository settings that are
not represented in workflow YAML. Review it before changing repository visibility, Actions
settings, or pull-request triggers.

## Decision

Use [GitHub's native fork-workflow approval
gate](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/approve-runs-from-forks) and
require approval for **all outside contributors**. Do not build a privileged `pull_request_target`
dispatcher or a custom approval bot. Repository collaborators and trusted automation are the
initial allowlist when they have write access; everyone else can open a pull request, but their code
cannot execute in CI until a maintainer approves the specific workflow run after reviewing its diff.

This is the smallest launch setup that preserves a clear maintainer decision for every untrusted
run. GitHub does not provide a repository setting that limits who can open a pull request on a
public repository, so the enforceable boundary is who may execute repository code in Actions.

## Survey

Reviewed on 2026-09-04:

- [Twenty](https://github.com/twentyhq/twenty/blob/main/.github/workflows/external-contributor-pr-auto-draft.yaml)
  identifies outside contributors by author association and routes them through separate,
  base-controlled automation. That works for a mature project with dedicated automation, but adds
  a privileged `pull_request_target` path and another repository to secure.
- [Langfuse](https://github.com/langfuse/langfuse/blob/main/.github/workflows/ci.yml.template) runs
  ordinary `pull_request` CI and relies on GitHub's fork isolation for unavailable secrets.
- [Documenso](https://github.com/documenso/documenso/blob/main/.github/workflows/ci.yml) also runs its
  build directly for pull requests. This is contributor-friendly, but an unrestricted run is wider
  than the initial opencompany launch policy.

GitHub's native approval gate provides the desired early-stage boundary without copying the more
complex automation. If contribution volume later makes per-run approval burdensome, maintainers can
revisit the policy separately after designing a credential-free, cache-safe public CI tier.

## Enforced workflow boundary

`.github/workflows/ci.yml` is the only pull-request entry point and uses `pull_request`, never
`pull_request_target` or `workflow_run`. It and `.github/workflows/verify.yml` enforce:

- no secrets, OIDC, deployment permissions, or GitHub write permissions;
- no production environment or self-hosted runner;
- `persist-credentials: false` on every checkout;
- cache restore for PRs, with cache save restricted to the trusted `main` run in
  `.github/workflows/seed-caches.yml`;
- third-party actions pinned to full commit SHAs;
- a full dependency audit with no ignored advisories, in addition to review of dependency changes; and
- a single required `PR gate` result that fails unless every verification job succeeds.

GitHub's default CodeQL setup separately scans trusted pull requests and the default branch. It is
not a required merge check because [default setup excludes pull requests from
forks](https://docs.github.com/en/code-security/concepts/code-scanning/setup-types). Requiring its
check contexts would leave an approved external pull request blocked on checks that GitHub never
creates.

`.github/workflows/release-desktop.yml` is a manual, `main`-only trusted path. It loads signing
credentials in the protected `production` environment and uploads a draft GitHub release. It
publishes that release only when the operator asks it to.

`.github/workflows/release-production.yml` is a separate trusted path. It only accepts `push` to
`main` or `workflow_dispatch` and scopes deployment permission and production secrets to the
production release job. It doesn't rerun verification. `Protect main` has no bypass actors and
requires `PR gate` to pass on a head that already contains `main`, so the merged tree is the one the
gate passed, whatever the merge method. Adding a bypass actor or dropping the up-to-date requirement
means restoring a verify job before `plan`.

Two gaps remain. `PR gate` also runs for pull requests into `feat/**` and attaches to the head SHA,
so a head that never ran against `main` could carry a passing result from a `feat/**` run. The
dependency audit also depends on the advisory database, so an advisory published between the gate
and the merge doesn't block the release.

`.github/workflows/seed-caches.yml` reruns the verifier on each push to `main` only to write the
caches PR runs restore. Its runs share one concurrency group with `cancel-in-progress`, so a burst
of merges seeds once from the newest commit. It runs at full scope so commits from cancelled runs
aren't skipped. The static job seeds the lockfile-keyed dependency cache that the build job
restores. Both run on Blacksmith, which serves those caches, while the GitHub-hosted policy job
keeps its own entry. The build job doesn't run there because the gate already built that tree. Its skip
condition repeats the cache-save check for a `main` push, so a pull-request caller can't drop Build
from the gate by passing `cache_write`.

## Review and production policy

The live `main` policy was verified on 2026-11-25 and is split across two active rulesets so review
speed does not weaken repository integrity:

- `Protect main` blocks branch deletion and force pushes and requires an up-to-date `PR gate`. It
  has no bypass actors.
- `Require PR review` requires one approving CODEOWNER review, dismisses stale approvals after new
  commits, requires review conversations to be resolved, and allows only squash merges.
  `louismorgner` and `MonsterDeveloper` are its only bypass actors, both in PR-only mode.
- The opencompany GitHub App is not a separate bypass actor. Its current user access tokens act as
  the connected GitHub user, so agent work inherits that user's repository access and review bypass.

PR-only bypass preserves a pull-request and audit trail, but GitHub evaluates it against the actor
performing the merge rather than the pull-request author. The project policy therefore limits bypass
use to maintainer-authored work; an external contribution must receive one CODEOWNER approval.

[PR #1620](https://github.com/useopencompany/opencompany/pull/1620) verified the
app-backed `louismorgner` path end to end: GitHub reported `REVIEW_REQUIRED`, the exact head passed
the then-required checks, and the PR merged with zero reviews through the configured bypass. GitHub
CLI requires `--admin` to select that bypass explicitly. Maintainers may use it only after verifying
the exact head and the required `PR gate`, and never for an external contribution.

Repository web-editor commit sign-off is disabled. That matches the approved inbound-equals-outbound
contribution terms and the explicit decision not to require DCO sign-off.

The production environment has no redundant manual reviewer. It accepts deployments only from
`main`, and administrators cannot bypass that branch policy. Production remains automatic after a
permitted merge because `Protect main` required a passing, up-to-date `PR gate` for that commit
before the privileged deployment job receives environment secrets.

## Repository settings contract

The repository owner must keep these settings in **Settings → Actions → General**:

| Setting | Required value |
| --- | --- |
| Actions permissions | Only the actions listed below |
| Require actions pinned to a full-length commit SHA | Enabled |
| Default workflow permissions | Read repository contents |
| Allow GitHub Actions to create and approve pull requests | Disabled |
| Private fork runs | Disabled; if enabled later, require approval and keep write tokens and secrets disabled |
| Public fork contributor approval | Require approval for all outside collaborators |

The selected external actions are `actions/checkout`, `actions/dependency-review-action`,
`actions/cache`, `github/codeql-action`, `oven-sh/setup-bun`, `Infisical/secrets-action`, and
`trufflesecurity/trufflehog`. Remove entries when their last workflow use is deleted. Adding an
action requires a security review, a full-SHA workflow reference, and a settings update.

The private and public fork controls are different GitHub settings. The organization currently
forbids private fork workflow runs, so the repository fails closed: fork code cannot run at all. If
an organization administrator enables private fork workflows later, require approval and never send
write tokens or secrets. As the final visibility-change operation, an administrator must immediately
set the public fork contributor approval policy to `all_external_contributors`; GitHub rejects that
setting while the repository is private.

The public setting can be applied and verified with an administrator token after the repository is
public:

```bash
gh api --method PUT \
  repos/useopencompany/opencompany/actions/permissions/fork-pr-contributor-approval \
  -f approval_policy=all_external_contributors

gh api \
  repos/useopencompany/opencompany/actions/permissions/fork-pr-contributor-approval
```

The returned `approval_policy` must be `all_external_contributors`. Treat a visibility change as
incomplete until that verification succeeds. Do not make the repository public from an unattended
script or as part of an unrelated change.

## Maintainer approval procedure

For a held fork run, open the pull request's **Files changed** view and inspect the proposed commit,
especially workflow, dependency, install-script, and build-script changes. Use **Approve workflows
to run** only when executing that commit under the credential-free PR boundary is acceptable. Do
not add secrets, write permissions, production environments, or privileged follow-up triggers to
make an external run work.

## Dependency maintenance

Run `bun run dependencies:audit` to audit the entire committed dependency graph, including build and
release tooling. The Policy job runs the same audit for PRs and the `main` cache-seeding run, and
fails for any reported advisory or an unavailable advisory service. Dependency review separately
rejects new high- and critical-severity vulnerabilities. Neither check replaces the other.

`scripts/audit-dependencies.mjs` wraps `bun audit` so a transitive advisory with no safe upgrade
cannot force the whole gate off. Each exception is a single GHSA recorded in that script with the
reason it cannot be fixed, the condition that lifts it, and an expiry date; an expired exception
fails the audit, and so does an exception whose advisory has stopped being reported, so a fixed
dependency cannot leave a silent hole behind. Prefer an override or an upstream upgrade. Add an
exception only when no released version is both patched and compatible, and record why in the
script rather than in a commit message.

The zod 3.x copies (GHSA-mrhx-c7xc-m3w5) come from `@expo/cli` and the Vercel CLI builders, which
validate repository config rather than request data. Our own packages use zod 4.6.7. The exception
expires on 2027-02-28 and must be re-reviewed before those tools process untrusted input.

The root `tar` override remains on 7.5.21. Version 7.5.24 fixes one PAX-size advisory, but every
7.5.22+ release exposes four additional high-severity extraction flaws, including a symlink escape
and permanent deadlocks. The first release that clears the full group is 8.0.2, which requires Node
22 while this repository supports Node 20. E2B uses tar to create outbound template archives; the
extraction consumers are build, install, and release tools reading fixed upstream artifacts or
repository-owned files. The individual tar exceptions expire on 2026-12-31 and lift when tar 7
receives a safe backport, or when the repository and every consumer can move to tar 8.

`node-forge` is overridden to 1.4.3, which includes the nested DigestAlgorithm element-count fix
for GHSA-86w9-cpqp-85rv. The Policy job keeps `scripts/lib/node-forge.test.mjs` as a regression
test for malformed and valid signatures.

Bun 1.4.2 is required for the version-scoped overrides in `package.json` and lockfile version 3.
These overrides update vulnerable transitive copies while preserving compatible major versions for
other consumers. OpenTelemetry's LangChain instrumentation is updated before its core dependency;
UUID v11 retains CommonJS exports for the Google clients; and Vercel's Undici v5 copies move to
patched v6.
The Rolldown override keeps Vite's resolved bundler within its declared version range when the
dependency graph is re-resolved. Compatibility tests check that range and the telemetry SDK's
core dependency, along with the affected Vercel APIs.

Keep the audit free of blanket ignores; the only permitted suppressions are the per-GHSA exceptions
described above. When an upstream release removes a vulnerable pin, remove the corresponding
override or exception after verifying the full audit and affected CLI/runtime behavior.

Check that an override is actually loadable before reaching for one. `bun audit fix` will happily
select a patched release whose module format the dependent cannot consume: `decode-uri-component`
is patched only in 0.5.0, which is ESM-only, while `expo-router`'s `query-string@7` is CommonJS and
`require()`s it. That override type-checks and audits clean, then breaks URL parsing at runtime in a
job no CI step boots. Cases like that belong in the exception list, not in `overrides`.
