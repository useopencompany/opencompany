# ADR 0020: Light CI jobs on GitHub-hosted runners

- Status: Accepted
- Date: 2026-11-29
- Amends: [ADR 0017](./0017-github-actions-runner-provider.md)

## Decision

Four jobs moved to GitHub's `ubuntu-24.04` runners: `dependency-review` in `ci.yml`, `policy` and
`secrets` in `verify.yml`, and `context` in `release-production.yml`. Each one finishes in seconds
or runs beside the slower `Build` and `Test` jobs, so the PR gate's wall-clock stays the same. The
heavy jobs and the release's `plan` job stay on Blacksmith, because `plan` runs an uncached
`bun install` on the release's critical path.

## Runner label

The label is `ubuntu-24.04`, not `ubuntu-latest`. `ubuntu-latest` now resolves to 26.04, which ships
a different Node and Ruby. `policy` runs its scripts on the image's Node and `kamal config` on the
image's Ruby. Pinning 24.04 keeps these jobs on the same Ubuntu release as the Blacksmith jobs next
to them.

## Consequences

This changes a cache claim in ADR 0017. `policy` now stores its cache in GitHub's repository cache,
which has a 10 GB quota shared with CodeQL. Its old entry was about 1.5 GB per main commit, so it
now caches only `~/.bun/install/cache`, uses one key per `bun.lock` hash, and saves only on a miss.
`policy` runs no Turbo task, so dropping `.turbo` loses nothing. Every other `verify-*` entry is
still served by Blacksmith.
