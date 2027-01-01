# Environment variables

`.env.example` is the complete local template. This document records ownership rather than
duplicating every optional provider variable.

Codex sandboxes default to `gpt-6-astra` and also offer GPT 6 Sol and Luna, plus GPT 5.6 Sol,
Terra, and Luna.
`RUNNER_CODEX_MODEL` overrides the runner's fallback model; an explicit session or task selection
takes precedence. Codex availability is separate from the opencompany engine's Gateway catalog.

## Infisical paths

| Environment/path | Consumers | Contents |
| --- | --- | --- |
| `dev` `/web` | local web/API stack | browser auth/presentation values plus shared local API inputs |
| `dev` `/runner` | local runner | runner tokens, provider credentials, sandbox configuration |
| `prod` `/web` | Vercel web | browser auth, first-party origins, public URL and cron relays, email sender, and telemetry |
| `prod` `/api` | product API, through Kamal | database, auth, billing/Stripe, provider ingress, managed capabilities, Auto-routing gateway, Blob, Electric, Redis, and telemetry configuration |
| `prod` `/electric` | Electric accessory, through the API's Kamal config | direct production database URL and service auth |
| `prod` `/runner` | runner, through Kamal | production worker and broker configuration, and kamal-proxy's runner TLS certificate |
| `prod` `/mobile` | GitHub Actions | EAS and App Store Connect build credentials, Sentry artifact upload credential, and public mobile configuration |
| `prod` `/desktop` | GitHub Actions | macOS Developer ID certificate and App Store Connect notarization key |
| `prod` `/release` | GitHub Actions | production URLs, Vercel project IDs, deploy tokens, DB URL |
| `prod` `/ci/turbo` | GitHub Actions | optional Turborepo remote-cache credentials |

The `/web` path is the Vercel deployment namespace; it does not imply that web owns a
product backend. Values are scoped: API database, Electric, model, billing, integration, and
provider-ingress secrets belong in `/api`; runner execution secrets belong in `/runner`. Do not
mirror an API-owned secret into `/web` unless a current thin relay actually consumes it.

The names-only production audit is recorded in [#1243](https://github.com/useopencompany/opencompany/issues/1243).
One web exception remains deliberately classified as a suspect rather than a prune candidate:
`BLOB_READ_WRITE_TOKEN` backs the cached-client blob upload adapter. The runner also uses its
`/runner` value for private, bounded durable Plugin data archives; it never places that token in a
Plugin process environment. Web has no database access and does not need `DATABASE_URL`: the shell
reads integration states from `GET /v1/integration-states`. Keep the existing value until web
rollback to a release that still read it is no longer needed.

## Required groups

`scripts/release-preflight.mjs` is the executable source of truth for required web, API, runner, and
release variables. When the release group is selected, it also reads the production database and
reports row counts for the retired `goat.skills` and `goat.chat_session_skills` tables plus counts
of queued/running Workflow Tasks that contain legacy `skillSnapshots` or lack per-step
`skillBundleIds` arrays. Any such active Task, or an inspection error, fails preflight. Important
contracts include:

- Web: WorkOS/AuthKit, canonical URL, shared cookie domain, first-party API origins, the narrow
  runner relay token/URL, cron relay secret, opencompany PostHog, the cached-client Blob adapter, and the
  temporary database suspect documented above; onboarding email settings remain optional. Web does
  not require Electric, model, billing, or provider-ingress credentials.
- API: direct database (`API_DATABASE_URL`), the primary WorkOS browser application, the dedicated
  `WORKOS_MOBILE_CLIENT_ID` AuthKit session-bearer application, Connect OAuth issuer/audience, and
  shared cookie domain, the credentialed browser
  origin allowlist, billing/Stripe, managed capabilities and cron reconciliation, Vercel AI Gateway
  for canonical Auto routing, Blob, Electric, Redis, the cron secret for the internal email
  persistence relays, the runner token/URL for the engine-auth control calls, and
  `API_INTERNAL_TOKEN` to validate the runner→API internal wiki command endpoint. The retained
  generic PostHog compatibility sink remains optional.
- Electric: direct database and service auth. The storage path and replication-stream ID are clear
  values in `apps/api/config/deploy.yml`. `DATABASE_URL` must be a direct connection. Keep
  the stream ID and disk contents paired; changing either requires the recovery procedure in
  [Electric read models](./electric-sync.md).
- Postgres: `POSTGRES_PASSWORD` and `POSTGRES_READONLY_PASSWORD` in `prod` `/postgres`, for the
  [Postgres accessory](./hosting.md#postgres). Application containers never receive them; each
  service signs in with its own [role](./hosting.md#database-roles).
- Runner: direct database (`RUNNER_DATABASE_URL`), internal/stream tokens,
  `OPENCOMPANY_API_ORIGIN` and `API_INTERNAL_TOKEN` for
  the internal wiki command endpoint (agent wiki writes cross the canonical API, never the wiki
  database directly), opencompany origin, allowed origins, integration encryption, an explicitly
  enabled task-worker gate, the stable `RUNNER_SANDBOX_NAMESPACE` that scopes managed E2B cleanup,
  E2B (`E2B_API_KEY` and `E2B_DOMAIN`), Blob (including Plugin data archives), model providers,
  Vercel Sandbox (`VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `OPENCOMPANY_VERCEL_PROJECT_ID`) for
  browser tools running outside Vercel,
  GitHub/Google/X integration credentials, opencompany PostHog, Redis values, and
  `RUNNER_PUBLIC_URL`; capability controls and provider-specific tuning remain optional.
- Release: production DB URL (`127.0.0.1:15432` through the release's SSH tunnel once it points at the
  Postgres accessory), Vercel credentials and project IDs (including
  `DOCS_VERCEL_PROJECT_ID`), opencompany/API/runner URLs, the Hetzner server's SSH key and known
  hosts (`VM_SSH_PRIVATE_KEY`, `VM_SSH_KNOWN_HOSTS`), and `VERCEL_DNS_API_TOKEN` for the runner
  certificate's DNS challenge.

The runner reuses the release-owned Vercel access-token triple for Vercel Sandbox. The release
workflow passes only `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `OPENCOMPANY_VERCEL_PROJECT_ID` into the
runner deploy; the SDK receives all three explicitly because Hetzner has no Vercel OIDC identity.

`RUNNER_PUBLIC_URL` is the runner origin that browsers and sandboxes reach. It is required in prod
`/runner`, `/api`, `/web` and `/release`, and all four must hold the same value. A runner release
requires `RUNNER_TLS_CERTIFICATE_PEM` and `RUNNER_TLS_PRIVATE_KEY_PEM` in `/runner`.
`.github/workflows/renew-runner-cert.yml` writes them, and only kamal-proxy reads them, never the
container. See [hosting](./hosting.md#runner-certificate).

Kamal sets `KAMAL_VERSION` (the deployed commit SHA) and `KAMAL_CONTAINER_NAME` in each container.
The services report them as their release and log `instance_id`; never set them by hand.

Browser clients call the non-secret `NEXT_PUBLIC_OPENCOMPANY_API_ORIGIN` directly for commands and
authorized read models. Server Components use the server-only `OPENCOMPANY_API_ORIGIN`. Configure both
origins, the shared `WORKOS_COOKIE_DOMAIN`, and API `API_BROWSER_ORIGINS`. Chat recovery is
fix-forward as documented in [Chat operations](./chat-operations.md).

`WORKOS_MOBILE_CLIENT_ID` is public but server-owned configuration in prod `/api`. It identifies a
dedicated AuthKit application in the same WorkOS environment as `WORKOS_CLIENT_ID`, allowing users
and organizations to remain shared while the API selects a fixed mobile session-token verifier.
Future mobile builds expose the same value as `EXPO_PUBLIC_WORKOS_CLIENT_ID`; neither variable is a
client secret. Do not copy the mobile client ID into the web runtime unless web gains a real reader.

Mobile builds also require `EXPO_PUBLIC_OPENCOMPANY_API_ORIGIN`, a fully qualified `http` or `https`
origin for the canonical API. Local Expo builds normally use `http://localhost:3001`; hosted builds
use `https://api.opencompany.chat`. The value is public and must not contain credentials, a path,
query parameters, or a fragment.

`APP_VARIANT` selects the mobile app identity and is copied into the Expo config for runtime checks.
Set it to `development` for local builds. Development builds disable Sentry and PostHog.

Production mobile builds use `EXPO_PUBLIC_POSTHOG_API_KEY` to send explicit product analytics
events to PostHog. Development builds disable PostHog and do not require this variable. Store the
production project token in Infisical `prod` `/mobile`. It is embedded in the app bundle and must be
a public PostHog project token, never a personal or server API key.

`OPENCOMPANY_AGENT_USER_EMAIL` and `OPENCOMPANY_AGENT_USER_PASSWORD` identify the shared agent dev
user in the non-production WorkOS environment. They live in Infisical `dev` `/web` only and are
pulled by `bun run setup` so agents and headless environments can mint a real sealed session for
authenticated dev-server verification (`bun run agent:session` after `bun run db:seed`). Provision
or rotate the user with `bun run agent:provision`; the script refuses `sk_live_` keys, and these
variables must never exist in a production Infisical path.

`CRON_SECRET` must have the same value in prod `/web` and `/api`: web keeps the public cron URL
while the API owns onboarding-email persistence.

The official GitHub Plugin uses a personal GitHub App. Put `GITHUB_USER_APP_SLUG`, `GITHUB_USER_APP_CLIENT_ID`,
`GITHUB_USER_APP_CLIENT_SECRET`, and `GITHUB_USER_APP_STATE_SECRET` in prod `/api`; put the client
ID and secret in prod `/runner` as well so sandbox sessions can refresh the same expiring user
credential. The public callback remains
`${OPENCOMPANY_NEXT_PUBLIC_APP_URL}/api/integrations/github-user/callback`, relayed by web to the
API. Members authorize the App through its OAuth web flow; that authorization is separate from the
organization owner granting the App repository access. The App must request Contents, Issues, and
Pull requests read/write plus Actions, Checks, Commit statuses, and Metadata read, with expiring
user tokens and user authorization during installation enabled. With that option enabled, GitHub
uses the callback URL after installation and does not allow a separate Setup URL. The Plugin UI
polls GitHub after installation changes, so it does not depend on a post-install redirect.

The company GitHub plugin reuses that App for workspace-level events. Set the App's webhook URL to
`${OPENCOMPANY_NEXT_PUBLIC_APP_URL}/api/webhooks/github` with content type `application/json`,
subscribe it to Issues and Pull request events, and put the same webhook secret in prod `/api` as `GITHUB_USER_APP_WEBHOOK_SECRET`. The
variable is optional: without it, admins can still link accounts and the plugin page says events
are not set up, but the API rejects deliveries. Only the API reads it.

`E2B_DOMAIN` is the API domain of the E2B project that owns `E2B_API_KEY`. The E2B SDK reads both
itself and falls back to `e2b.app` (US-West-1) when the domain is unset or empty. E2B regions are
separate deployments: a key works only on its own domain, sandbox IDs resolve only in the region
that created them, and templates are built per project. The runner project is in EU-West-1, so
`prod` and `dev` `/runner` set `E2B_DOMAIN=e2b-juliett.dev`. The release preflight requires it, so a
runner release cannot send the EU key to the US domain. It stays optional locally.

`BLOB_READ_WRITE_TOKEN` must exist in Infisical `prod` `/runner` before enabling Plugin runtime.
The runner uses it for bounded, durable `PLUGIN_DATA` archives and never injects it into Plugin
processes.

`OPENCOMPANY_DESKTOP_AUTH_SECRET` is a web-only base64 32-byte key (same convention as
`INTEGRATION_CREDENTIAL_ENCRYPTION_KEY`) that seals the macOS desktop app's Google sign-in handoff
token. Add it to prod `/web` before enabling desktop distribution. The release preflight requires it
for the web app so a deployment cannot expose the desktop auth flow without its sealing key.
For local development, `bun run setup` generates a valid key in `.env.local` and mirrors it to
`apps/web/.env.local`. Valid keys are preserved on reruns and shared env pulls; invalid personal
overrides fail setup with instructions. `bun run setup -- --check` reports desktop-auth readiness.

`REDIS_URL` is optional for correctness but required by the production activation preflight. When
configured for both `apps/api` and `apps/runner`, it
enables the canonical Chat transient presentation lane; without it both services retain durable
Postgres streaming and reconnect behavior. The value is server-only and must never be copied to a
`NEXT_PUBLIC_*` variable.

The Stripe endpoint secret is `OPENCOMPANY_STRIPE_WEBHOOK_SECRET` in `prod` `/api`; it is not a web secret.
Stripe still calls the unchanged web URL, which streams the signed raw body to the API-owned
handler. Other provider URLs follow the same rule: a web relay may preserve a stable public URL,
but provider state, signing, credentials, and persistence configuration belong to the API.

The generic `NEXT_PUBLIC_POSTHOG_*` names are server-side compatibility inputs despite their
historical prefix: API billing and runner ingestion code still read them. Do not delete their only
hosted copy until those readers are retired or the values are explicitly provisioned on the two
owning runtimes.

The marketing Vercel project uses `NEXT_PUBLIC_OPENCOMPANY_POSTHOG_TOKEN` and
`NEXT_PUBLIC_OPENCOMPANY_POSTHOG_HOST` for basic page and conversion analytics in the same PostHog project
as the product. Both variables are required in production and optional for local marketing work.

The docs Vercel project has no runtime secrets. CI resolves it through `DOCS_VERCEL_PROJECT_ID` in
Infisical `prod` `/release` and rejects a project whose root is not `apps/docs` or whose ID is shared
with another Vercel surface.

## Authenticated browser profiles

Browser profiles use one Browserbase project across the canonical API and runner. Store
`OPENCOMPANY_BROWSER_PROFILES_ENABLED`, `OPENCOMPANY_BROWSER_PROFILES_KILL_SWITCH`,
`BROWSERBASE_API_KEY`, and `BROWSERBASE_PROJECT_ID` in Infisical `prod` `/api` and `/runner`.
The API creates profiles and resolves owner-checked live-view redirects; the runner drives sessions,
releases orphaned keep-alive sessions, and settles final provider timing and proxy usage. Release
preflight requires both Browserbase credentials on both services when the enabled flag is `true`.

Roll out with the enabled flag left `false`, verify the credentials and Browserbase paid plan, then
enable both services together. Setting `OPENCOMPANY_BROWSER_PROFILES_KILL_SWITCH=true` blocks new
profile use and closes an active profile before the next browser command; leave the enabled flag on
so the runner reconciler can continue releasing and settling already-created sessions.

## Experimental Revolut Business connector

Revolut Business is an internal, env-gated runner capability rather than a generally available
integration. Configure it only for a bounded read-only API evaluation:

| Variable | Required | Purpose |
| --- | ---: | --- |
| `OPENCOMPANY_REVOLUT_BUSINESS_WORKSPACE_ID` | Yes | Only workspace allowed to see the action source. |
| `OPENCOMPANY_REVOLUT_BUSINESS_API_TOKEN` | Yes | Short-lived `oa_prod_` or `oa_sand_` access token with `READ` scope only. |
| `OPENCOMPANY_REVOLUT_BUSINESS_ACCOUNT_LABEL` | No | Friendly account label shown in Chat. |
| `OPENCOMPANY_REVOLUT_BUSINESS_API_BASE_URL` | No | HTTPS API base; inferred from the token environment by default. |

The token expires after roughly 40 minutes and must never have `PAY`, `WRITE`, or
`READ_SENSITIVE_CARD_DATA` scope. The connector can list accounts and bounded expense results; it
cannot upload receipts, initiate or cancel payments, exchange currency, or return card-sensitive
data. Store production values in Infisical `prod` `/runner`. This evaluation has no public Settings
flow and is intentionally omitted from the customer integration index.

## iMessage personal assistant

`MESSAGES_API_KEY`, `MESSAGES_WEBHOOK_SECRET`, and `MESSAGES_LINE_HANDLE` configure the
[messages.dev](https://www.messages.dev) line behind the iMessage personal assistant
([design and operations](./imessage-channel.md)). All three live in Infisical `prod` `/api`; the
key and line handle also live in `prod` `/runner`, which performs the sends. Locally they belong in
`dev` `/web` and `dev` `/runner`. The webhook secret is minted when the line's webhook is created in
the messages.dev dashboard for `${OPENCOMPANY_API_ORIGIN}/webhooks/imessage/events` with the
`message.received` event. The feature is off for every member until they turn on the iMessage beta
switch in Preferences, so a missing value only surfaces as "not available on this deployment" on
the Channels → iMessage page; release preflight still requires the variables so the channel cannot
silently disappear from a release.

## WhatsApp personal assistant

The Kapso-backed beta uses `KAPSO_API_KEY`, `KAPSO_PHONE_NUMBER_ID`,
`KAPSO_WEBHOOK_SECRET`, and `WHATSAPP_LINE_HANDLE` in Infisical `prod` `/api`.
The runner needs the same API key, phone number ID, and line handle in `prod` `/runner`.
For local development use `dev` `/web` and `dev` `/runner`; setup keeps these server-only.
The ID is Meta's numeric phone-number ID, not the displayed phone number. The line handle
is the displayed E.164 number including `+`. The webhook secret is the Kapso webhook's
signing secret, not a Meta verification token.

Release preflight requires these values in both hosted services. See
[WhatsApp setup and launch verification](./whatsapp-channel.md) before enabling the beta.
An enabled member sees “not available on this deployment” when the API configuration is
incomplete. Configuration presence does not establish provider account eligibility or delivery.

## Local generated values

`bun run setup` writes the local `DATABASE_URL`, `API_DATABASE_URL`, and `RUNNER_DATABASE_URL`, the local API listener/origin and browser
allowlist, web ports/origins, runner tokens, a workspace-specific `RUNNER_SANDBOX_NAMESPACE`, and
Electric configuration to `.env.local`. It mirrors
only the web auth/proxy/compatibility and observability subset into `apps/web/.env.local`;
API/runner provider credentials are not copied into that app-local file.
Do not put local database URLs or generated local tokens in Infisical. `.env.override.local` may
override a developer's other generated values and remains gitignored; setup rejects database and
Electric overrides.

## Adding or removing a variable

Update the runtime reader, `.env.example`, setup/export code, Turbo env configuration, hosted
Infisical path, host sync, and release preflight together. Remove a variable only after `rg` proves
there is no runtime, script, workflow, or operational-doc consumer.

The Sentry company public integration requires `SENTRY_APP_CLIENT_ID`, `SENTRY_APP_CLIENT_SECRET`,
and `SENTRY_APP_SLUG` in Infisical `prod` `/api` and `/runner`. Use matching values; the web
app only relays ingress and calls the authenticated API. Both runtime release preflights require
them. See [Sentry setup and operations](./sentry-plugin.md).
