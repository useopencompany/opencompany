# Deployment

Production releases are defined by `.github/workflows/release-production.yml` and target five
application surfaces. Two stateful infrastructure services, Postgres and Electric, are Kamal
accessories of the API that application releases leave running:

| Surface     | Host    | Responsibility                                                                                                       |
| ----------- | ------- | -------------------------------------------------------------------------------------------------------------------- |
| Web         | Vercel  | product presentation, WorkOS browser shell, health/static delivery, and narrow public URL or cron relays             |
| Product API | Hetzner | authenticated `/v1` resources, provider ingress, OpenAPI, SSE, attachment commands, and authorized read models       |
| Runner      | Hetzner | durable Run execution, schedules, ingestion, integration workers, sandboxes, internal transports, and the LLM broker |
| Marketing   | Vercel  | public marketing site                                                                                                |
| Docs        | Vercel  | public product and API documentation                                                                                 |
| Postgres    | Hetzner | the product database once production moves off Neon ([hosting](hosting.md#postgres))                                 |
| Electric    | Hetzner | private Postgres shape sync for the API-owned authorized read-model proxy                                            |

The Vercel project roots are `apps/web`, `apps/marketing`, and `apps/docs`. Release automation
verifies every value and requires a distinct project ID for each surface before building. Vercel Git
deployments are disabled for all three projects; verified production releases are owned by CI. The
API and runner are separate Kamal apps on one Hetzner server. [Hosting](hosting.md) covers the
server, the Kamal configs, the runner certificate and manual Kamal commands.

## Release flow

Merges to `main` go straight to release planning, because verification happens before the merge.
The `Protect main` ruleset has no bypass actors and requires an up-to-date `PR gate`, so the tree on
`main` is the tree the gate passed. [CI security](ci-security.md#enforced-workflow-boundary) lists
the gaps that remain. A separate `seed-caches.yml` run on `main` repeats the verifier only to write
CI caches and never blocks a release.

The workflow calculates each surface from its own last successful GitHub
deployment. This means an API success remains recorded even when the runner fails, and the next run
retries only the runner and any downstream web release that was blocked. The six deployment-state
environments are `production-database`, `production-api`, `production-runner`,
`production-web`, `production-marketing`, and `production-docs`. They are state records created
inside the protected `production` job; they do not hold production credentials.

The credential-free PR verifier cannot call production-authenticated providers. After the protected
release job loads its credentials, it verifies every live managed-capability contract before making
production changes. The probe retries bounded transport, rate-limit, malformed-success, and upstream
server failures; authentication failures and deterministic contract mismatches remain fail-closed.

For an endpoint-not-found response, inspect a supported replacement before updating its adapter in
`packages/agent/src/capabilities/catalog.ts`. Verify the input location, pagination types, and pricing
contract, then rerun `bun run web:capabilities:contract`. TikTok comments use the App V3
`/api/v1/tiktok/app/v3/fetch_video_comments` endpoint with integer cursors in `queryParams`.

If no replacement exists yet, add the action IDs to `OPENCOMPANY_DISABLED_MANAGED_CAPABILITY_ACTIONS`
in Infisical `prod` `/api` and `/runner`. The agent stops offering a disabled action, and the release
check skips its contract. The six `seo.*` Semrush actions are disabled this way since Monid dropped
Semrush on 2026-12-05; remove them from the list once they move to another provider.

While the release job waits for the production lock, the `build-images` job builds each selected
backend image with `kamal build push` and pushes it to GHCR, tagged with the release SHA. A failed
build stops the release before anything changes in production.

The release job loads release credentials from Infisical `prod` `/release`, validates selected
web/API/runner configuration, and builds selected Vercel artifacts in runner-local storage before
changing production. It then rechecks the current `main` SHA, runs production migrations once when
needed, rechecks `main` again, and deploys the API and runner concurrently with
`scripts/release-kamal-services.mjs`. That script runs `kamal deploy --skip-push --version <sha>`
for each app, each with only its own Infisical folder in its environment, then smokes it. Web waits
for selected backend dependencies; marketing and docs are independent. Every deployed surface is
marked successful only after its own smoke or release-aware health check. A superseded run leaves
unattempted surfaces inactive and cannot publish stale code. A cancelled run releases Kamal's deploy
lock on the server.

Personal plugins follow the same backend readiness and draining gate; see
[the personal plugin cutover and rollback plan](personal-plugins-cutover.md).

The Personal Skills migration starts with creation disabled and keeps the database default at
Company so the previously deployed API can continue writing safely. After both replacement services
advertise Personal-skill authorization, release automation waits beyond the runner's five-minute
shutdown window, checks both services again, and activates Personal writes before deploying the web
surface. A database trigger also records Company revision grants for installs and edits made by an
old instance during that window. A failed or partial backend release leaves the activation closed
and the database surface unfinished so the next release retries it.

Manual dispatch from `main` forces the requested surfaces through the same preflight,
deployment, and health checks. Do not bypass preflight or branch protection. The API and runner
toggles can leave the API or runner on its current deployment only when nothing since that surface's
last successful SHA changes it; planning fails otherwise. Turning off `redeploy_sites` deploys web,
marketing and docs only when they changed since their last successful release, as a push does. The
runner certificate workflow dispatches that way to release only the runner. A skipped surface keeps running older
shared packages than the rest of the release, which breaks contracts such as stored credential
shapes between the API and the runner.

## Configuration ownership

- Web: Infisical deployment path `prod` `/web`, synced to the existing Vercel project.
- Docs: no runtime secrets; CI identifies the existing Vercel project through
  `DOCS_VERCEL_PROJECT_ID` in `prod` `/release`.
- API: Infisical `prod` `/api`, read by the release and Kamal Command workflows when they deploy
  the API. `apps/api/config/deploy.yml` lists the keys the container receives.
- Electric: Infisical `prod` `/electric`, read when the API's Kamal config boots the accessory;
  `apps/api/config/deploy.yml` owns the image, volume, and non-secret configuration.
- Postgres: Infisical `prod` `/postgres`, the superuser and read-only passwords, read only to
  boot or reboot the accessory and by `bun run db:psql:prod`.
- Runner: Infisical `prod` `/runner`, read the same way, listed in `apps/runner/config/deploy.yml`.
  It also holds the runner's TLS certificate for kamal-proxy.
- Mobile: Infisical `prod` `/mobile`, loaded by GitHub Actions for EAS builds.
- Desktop: Infisical `prod` `/desktop`, loaded by GitHub Actions to sign and notarize the macOS app.
- Release: Infisical `prod` `/release`, containing deployment credentials, Vercel project IDs,
  production URLs, the migration database URL, the Hetzner server's SSH key and known hosts, and
  the Vercel DNS token for the runner certificate.

Production, desktop, and mobile release workflows read these paths from the self-hosted Infisical
at `https://infisical.opencompany.cloud`, project `opencompany-xqub`. The domain, project slug, and
`prod` env slug are pinned in each workflow. They authenticate with a universal-auth machine
identity whose credentials are the GitHub `production` environment secrets
`INFISICAL_MACHINE_IDENTITY_CLIENT_ID` and `INFISICAL_MACHINE_IDENTITY_CLIENT_SECRET`.

Run `bun run infisical:release:preflight` to validate the release group. The hosted workflow also
checks Vercel project metadata and required host values that cannot be verified through a normal
environment pull. It creates `.vercel/project.json` from release credentials at runtime; the
repository tracks only a placeholder example, never a live Vercel project or organization binding.

Run `bun run infisical:electric:preflight` before changing or redeploying Electric, and
`bun run infisical:postgres:preflight` before booting Postgres. Both are image-backed and stateful, so
routine application releases do not restart them.

## Mobile builds

`.github/workflows/build-mobile-app.yml` starts an EAS iOS build with the `production` profile when
someone runs the workflow manually. The job does not repeat the repository lint, typecheck, test,
or web build jobs. A successful build is submitted to TestFlight with the matching EAS submission
profile. The profile pins the App Store Connect app ID, and `--wait` makes the GitHub job report the
final build and submission result.

Chat's Copy and Share controls use `expo-haptics`. Install a new native iOS build when adding
or updating native modules. Reloading the JavaScript bundle cannot add their native code.

Concurrency cancels an older GitHub run for the same branch. If that run already submitted its job
to EAS, the remote build and its configured submission may continue in Expo after GitHub stops
waiting for it.

The protected `production` job reads these values from Infisical `prod` `/mobile` in the shared
project:

- `APP_VARIANT`, set to `production`
- `EXPO_TOKEN`
- `ASC_P8_KEY`, containing the complete App Store Connect `.p8` private key
- `EXPO_ASC_KEY_ID`
- `EXPO_ASC_ISSUER_ID`
- `EXPO_APPLE_TEAM_ID`
- `EXPO_APPLE_TEAM_TYPE`, set to `IN_HOUSE`, `COMPANY_OR_ORGANIZATION`, or `INDIVIDUAL`
- `EXPO_PUBLIC_OPENCOMPANY_API_ORIGIN`
- `EXPO_PUBLIC_POSTHOG_API_KEY`
- `EXPO_PUBLIC_WORKOS_CLIENT_ID`
- `SENTRY_AUTH_TOKEN`, used only by the native Sentry artifact upload hooks

The workflow authenticates to Infisical with the universal-auth machine identity whose credentials
are the GitHub `production` environment secrets `INFISICAL_MACHINE_IDENTITY_CLIENT_ID` and
`INFISICAL_MACHINE_IDENTITY_CLIENT_SECRET`, shared with the release workflows. That identity must
have read access to `/mobile`. GitHub does not need copies of the build values.

The Infisical action exports every value into the GitHub job environment. `EXPO_TOKEN` and the App
Store Connect values configure the local EAS CLI invocation. EAS does not copy the caller's complete
environment to its cloud worker. The workflow writes only `APP_VARIANT`,
`EXPO_PUBLIC_OPENCOMPANY_API_ORIGIN`, `EXPO_PUBLIC_POSTHOG_API_KEY`, and
`EXPO_PUBLIC_WORKOS_CLIENT_ID` to a temporary
`apps/mobile/.env`. Build credentials stay outside that file.

EAS resolves the ignore file from the Git repository root for this monorepo. The workflow creates a
temporary root `.easignore` from the root `.gitignore`, adds the mobile and desktop ignore rules
with their paths scoped to those directories, and ends with `!apps/mobile/.env`. It then runs
`eas build:inspect --platform ios --profile production --stage archive` into
`$RUNNER_TEMP/mobile-eas-archive`, outside the checkout. `scripts/check-mobile-build-archive.mjs`
reads `apps/mobile/.env` from that extracted archive with `dotenv`. It requires exactly the four
expected keys, checks the production variant and API origin, and compares the archived values with
the CI values before `eas build` starts. A missing archived `.env` fails the job even when the
runner still has the expected environment variables.

The workflow removes the root `.easignore`, mobile `.env`, Sentry build-plugin env file, signing key,
and inspected archive after both successful and failed runs. `APP_VARIANT` selects the production app config, and Expo inlines
the public values into the application bundle on the EAS worker. No Expo-hosted environment
variables are required.

The mobile app's Sentry Expo plugin uploads JavaScript source maps and iOS debug symbols during
native release builds. The workflow writes `SENTRY_AUTH_TOKEN` from Infisical `prod` `/mobile` to a
temporary `apps/mobile/.env.sentry-build-plugin` file in the EAS upload archive. The native build
uses that file for Sentry uploads, but the workflow never writes the token to `apps/mobile/.env` or
the application bundle. The cleanup step removes the file after the build, including failed runs.
No EAS environment variable is required.

## Desktop releases

`.github/workflows/release-desktop.yml` builds the macOS shell in `apps/desktop` when someone runs
it manually from `main`. It runs on a GitHub-hosted macOS runner in the protected `production`
environment. It rejects a version that already has a `desktop-v<version>` release, then runs the
desktop tests and packages Apple silicon and Intel builds with electron-builder. It signs them with
the Developer ID certificate, notarizes them with an App Store Connect API key, and uploads the zips,
DMGs, blockmaps, and `latest-mac.yml` to a draft GitHub release. `scripts/verify-package.mjs --signed`
must pass before the upload. It checks the signing team, hardened runtime, Gatekeeper's notarized
Developer ID assessment, the stapled ticket, the `opencompany://` sign-in scheme, and the
update feed hashes.

Installed apps update from the GitHub release marked **Latest**, so publishing the draft is the
rollout. With the `publish` input, the workflow publishes the draft and marks it Latest right away.
Draft releases are invisible to installed apps. Do not mark any other release in this repository as
Latest. The release process and update behavior are described in
[the desktop README](../apps/desktop/README.md#releases).

The job reads these values from Infisical `prod` `/desktop`. The universal-auth machine identity
needs read access to that path:

- `MACOS_CERTIFICATE_P12_BASE64`, a base64-encoded `.p12` export of the Developer ID Application
  certificate and its private key
- `MACOS_CERTIFICATE_PASSWORD`, the `.p12` export password
- `APPLE_API_KEY_P8`, the complete App Store Connect API `.p8` private key used by `notarytool`
- `APPLE_API_KEY_ID`
- `APPLE_API_ISSUER`
- `APPLE_TEAM_ID`, the team that owns the certificate. Updates only install between builds signed
  by the same team.

The workflow writes the notarization key to a mode-600 file in the runner's temporary directory and
removes it after both successful and failed runs. electron-builder imports the certificate into a
temporary keychain. No signing value is written to the repository or the app bundle.

No macOS build runs on pull requests or `main` pushes, which keeps macOS runner costs to deliberate
releases. The PR gate still runs the desktop unit tests, typecheck, and lint. Packaging changes are
verified locally with `bun run package:unsigned` and `bun run verify:package` on a Mac, and every
release re-verifies the signed output before uploading it.

## Migrations

The release runs `bun run db:migrate` against `PRODUCTION_DATABASE_URL` when the database surface
changed since its own last successful SHA, or for a manually forced full release. The release opens an
SSH tunnel first, so the URL can point at `127.0.0.1:15432` ([hosting](hosting.md#releases)). Vercel builds
and backend images finish first, but the API and runner boot after migration, so migrations must be
additive and compatible with the currently deployed API and runner as well as the previous safe
application revision. Never
use a routine release to drop retained compatibility tables or rewrite migration history.

Migration `0230_legacy_skill_cutover.sql` is an explicitly authorized destructive cutover. Before
deploying it, operators must record the legacy row counts:

```sql
SELECT
  (SELECT COUNT(*) FROM goat.skills) AS legacy_skill_rows,
  (SELECT COUNT(*) FROM goat.chat_session_skills) AS legacy_chat_session_skill_rows;
```

The release preflight reports those counts and fails while any queued/running Workflow Task either
contains a legacy `skillSnapshots` value or has a Workflow step without a `skillBundleIds` array.
Complete or cancel every reported Task, and confirm `BLOB_READ_WRITE_TOKEN` exists in Infisical
`prod` `/runner`, before migration. The migration drops the legacy tables without converting their
rows. It is one-way: an application rollback does not restore old Skills, and recovery requires a
database restore or an explicit forward repair.

## Health checks and recovery

Web and API `/healthz` responses include both the deployed release and canonical protocol version;
the runner reports its deployed release. `scripts/release-smoke.mjs` requires the expected SHA,
preventing a healthy but stale deployment from passing. Marketing is checked against its immutable
Vercel deployment before its state is finalized. kamal-proxy moves traffic to a new container only
after it passes `/healthz`, so a failed deploy leaves the old one serving. Another surface that
already passed remains a valid successful deployment.

Application rollback redeploys a known-good commit through the same protected release workflow, or
boots an image the server still holds with `kamal rollback <sha>` ([hosting](hosting.md)).
Database migrations remain forward-only. Accepted Runs keep their stable IDs and continue through
the API/runner path; do not reintroduce a web execution path or move work to a retired queue.

kamal-proxy switches new traffic to a healthy replacement, drains the old container (60 seconds for
the API, 30 for the runner), and Kamal then stops it with `docker stop` (60 and 300 seconds). The API
stops accepting requests, ends long-lived Run streams, drains in-flight HTTP work, and only
afterward closes Redis and Postgres. The runner stops claiming new work and gives active Codex turns
up to four minutes to settle. Remaining turns are cooperatively handed off through their durable
leases, leaving the final minute of the 300-second stop timeout for cleanup and telemetry flushing.

Canonical Chat is fix-forward. Existing Runs continue to settle through the API and runner while a
corrective release is prepared. Production browser traffic connects directly to
`https://api.opencompany.chat`; the web and API runtimes share
`WORKOS_COOKIE_DOMAIN=opencompany.chat`, and the API allows credentialed CORS only from the
production web origin. `NEXT_PUBLIC_OPENCOMPANY_API_ORIGIN` is compiled into the browser bundle, while
Server Components use `OPENCOMPANY_API_ORIGIN`. Message commands require the matching
`X-OpenCompany-Protocol-Version` header. A hard protocol cutover intentionally rejects already-open
stale tabs with a refresh instruction; it does not normalize their payload through retired schemas.

External webhook or OAuth recovery may require restoring a provider dashboard URL. Historical web
URLs intentionally remain stable where the web app is a byte-preserving relay to API-owned ingress;
call out any provider URL change and its recovery plan in the pull request.

The Google Calendar and Drive Plugins use opencompany's API-hosted MCPs at
`/mcp/plugins/google-calendar` and `/mcp/plugins/google-drive`. Their packages pin the public API
URLs, while both API and runner use `OPENCOMPANY_API_ORIGIN` for environment-local routing.
`API_INTERNAL_TOKEN` must match on those two services: the runner uses it to sign short-lived
tickets bound to one plugin registration, integration, operation, and tool; the API verifies each
ticket and rechecks the installation, connection scopes, and current permission before calling a
stable Google REST API. Google access and refresh tokens are never used as MCP bearer credentials.

The Drive MCP reads and writes Google Sheets values through `get_spreadsheet_values`,
`update_spreadsheet_values`, and `append_spreadsheet_values`. Those tools need the
`https://www.googleapis.com/auth/spreadsheets` grant, which the Drive plugin's OAuth start now
requests. An account connected before that keeps every other Drive tool: the three Sheets tools are
simply not registered for it, a stale ticket aimed at one is refused, and plugin settings offer an
"Enable Sheets tools" reconnect. Reconnecting is the only step, and no unattended task loses Drive
access it already had.

The Calendar MCP supports `reschedule_event` for an existing event or a single recurring
occurrence. It patches only the start and end times, retaining the event identity and meeting
details. After deploying a new MCP tool, refresh the installed plugin's tools to update its
persisted discovery snapshot. With the current pinned Calendar package, `reschedule_event` is
unmapped and defaults to Ask until the reviewed plugin capability map includes it; existing broad
write permissions do not silently enable new tools.

The action gateway claims identical non-idempotent external writes once per turn using the action,
source, canonical parameters, and approval context. Changing a model-generated call id cannot
dispatch the same write twice, including after approval or a runner restart. A duplicate gets an
explicit error rather than a second dispatch. This also prevents automatic same-input retries
after a failed or uncertain dispatch; inspect provider state before taking another action. A new
user turn can intentionally repeat a write. This is turn-scoped admission, not a provider result
journal or cross-turn exactly-once delivery.

## Official plugin packages

Official catalog packages ship with the application as immutable release artifacts. Their reviewed
public commit pins live in `packages/agent-runtime/src/official-plugin-catalog.ts`; the web catalog
uses that same source. Preview and installation of those exact pins read the packaged bytes without
contacting GitHub, including on a cold process. Other public sources, refs, and directories continue
through the existing GitHub fetcher.

To update official packages, edit the catalog pins and run `bun scripts/package-official-plugins.ts`
with an authenticated GitHub CLI. The explicit maintenance command fetches and validates the pinned
packages before writing `packages/agent-runtime/src/official-plugin-artifacts/`. Commit the pins and
generated artifacts together. Builds and releases use those checked-in files and need no GitHub
artifact credentials or package download step.

At runtime, a packaged source or integrity mismatch fails closed. Bundled bytes go through the same
manifest, path, size, Skill, MCP, capability, and event validators as public imports. Installation
still requires the exact commit and integrity returned by preview. Tests check every catalog pin and
artifact offline and exercise HubSpot preview and installation through the API with GitHub disabled.

## Stripe production endpoint

Stripe calls `${PRODUCTION_OPENCOMPANY_URL}/api/stripe/webhook`. The web route streams the signed raw body
to the API-owned handler; it does not verify or persist the event. `OPENCOMPANY_STRIPE_WEBHOOK_SECRET`
lives in Infisical `prod` `/api`. The API owns subscription, credit-ledger, auto-refill, and webhook
idempotency while preserving the retained billing tables required by current contracts.

Sentry public integration releases require `SENTRY_APP_CLIENT_ID`, `SENTRY_APP_CLIENT_SECRET`,
and `SENTRY_APP_SLUG` in both Infisical `prod` `/api` and `/runner`. The Kamal configs and preflight
cover these values. Provision them before release. Publication
requires a separately authorized live verification and Sentry review approval. See
[Sentry release notes](./sentry-plugin.md).
