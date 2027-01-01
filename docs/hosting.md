# Hosting

The product API, the runner and Electric run on one Hetzner server, deployed with
[Kamal](https://kamal-deploy.org) 2.12.0. Web, marketing and docs stay on Vercel and secrets in
Infisical. Production data lives in the [Postgres accessory](#postgres) on the same server.

```
kamal-proxy :80/:443
├── api.opencompany.chat                            → opencompany-api (3001, /healthz), Let's Encrypt
├── runner.opencompany.chat, work.opencompany.space, *.work.opencompany.space
│                                                    → opencompany-runner (3040, /healthz), custom cert
└── kamal network
    ├── opencompany-api-postgres:5432 (volume opencompany-postgres-data, also on 127.0.0.1:5432)
    └── opencompany-api-electric:3000 (volume opencompany-electric-data-v2:/var/electric)
```

## The server

| | |
| --- | --- |
| Machine | Hetzner Cloud CPX22, `nbg1`, `91.99.204.222` |
| SSH | `main@91.99.204.222`, port 22, key only. OpenSSH 10.0p2 offers `mlkem768x25519-sha256` and `sntrup761x25519-sha512`; Kamal connects only over `sntrup761x25519-sha512@openssh.com` ([Kamal's SSH connection](#kamals-ssh-connection)) |
| Docker | from get.docker.com. `main` is in the `docker` group, so Kamal never needs sudo |
| Firewall | Hetzner Cloud Firewall, inbound 22, 80 and 443 only |
| Backups | Hetzner backups on |
| Swap | 4 GB, `/swapfile` |

Containers run without memory limits. Docker rotates each container's stdout at 50 MB
(`logging.options.max-size`).

### Provisioning

These steps are manual and run once, as root on a fresh server.

1. Create the deploy user and install Docker:

   ```sh
   adduser --disabled-password --gecos "" main
   curl -fsSL https://get.docker.com | sh
   usermod -aG docker main
   ```

2. Harden sshd. In `/etc/ssh/sshd_config.d/00-hardening.conf` set `PermitRootLogin no` and
   `PasswordAuthentication no`, then `systemctl reload ssh`. Keep a root session open until a new
   `ssh main@91.99.204.222` works. Leave TCP forwarding on, because Kamal tunnels through
   `ssh -W 127.0.0.1:22`. `sshd -T` must show `allowtcpforwarding yes` (or `local`),
   `disableforwarding no` and `permitopen any`, and sshd must listen on 127.0.0.1.
3. Install `fail2ban` and `unattended-upgrades`, and add 4 GB of swap:

   ```sh
   apt-get install -y fail2ban unattended-upgrades
   fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
   echo '/swapfile none swap sw 0 0' >> /etc/fstab
   ```

4. In the Hetzner console, attach a Cloud Firewall that allows inbound 22, 80 and 443, and turn on
   backups.
5. Generate a key pair for GitHub Actions (`ssh-keygen -t ed25519 -C github-actions -f deploy`).
   Append `deploy.pub` to `~main/.ssh/authorized_keys`. In Infisical `prod` `/release`, store the
   private key as `VM_SSH_PRIVATE_KEY` and the output of `ssh-keyscan 91.99.204.222` as
   `VM_SSH_KNOWN_HOSTS`. Compare the scanned keys with `/etc/ssh/ssh_host_*.pub` on the server
   before saving them, so the workflows never trust a key on first use.
6. In the GitHub organization settings, let GitHub Actions publish packages. The images are private
   GHCR packages, `ghcr.io/useopencompany/opencompany-api` and `ghcr.io/useopencompany/opencompany-runner`.

## The Kamal configs

Each app has its own Kamal directory. Run Kamal from `apps/api` or `apps/runner`, never from the
repository root.

| | `apps/api` | `apps/runner` |
| --- | --- | --- |
| Service | `opencompany-api` | `opencompany-runner` |
| Hosts | `api.opencompany.chat` | `runner.opencompany.chat`, `work.opencompany.space`, `*.work.opencompany.space` |
| TLS | Let's Encrypt, issued by kamal-proxy on the first request | the certificate in Infisical `/runner` |
| Port, health check | 3001, `/healthz` | 3040, `/healthz` |
| Stopping the old container | kamal-proxy drains 60 s, then `docker stop -t 60` | kamal-proxy drains 30 s, then `docker stop -t 300` |
| Accessories | Postgres, Electric | none |
| Image | `apps/api/Dockerfile`, built from the repository root | `apps/runner/Dockerfile`, built from the repository root |

Both apps set `response_timeout: 0`, which turns off kamal-proxy's response-header timeout, and
`buffering.responses: false`, so SSE chat streams and Electric live shapes reach clients chunk by
chunk. Bun and the clients still bound each request.

The runner has `stop_timeout: 300`. On SIGTERM it stops claiming work and drains for up to 230
seconds, then hands off what is left (`apps/runner/src/index.ts`).

### Secrets

`config/deploy.yml` lists the container's keys under `env.secret`. `.kamal/secrets` maps each one
to the job variable of the same name and holds no values. An unset variable ships as an empty
string. The Kamal command workflow loads Infisical `prod` `/release`, then the app's folder, which
wins any key both hold. A release gives each `kamal deploy` only its app's folder; see
[releases](#releases).

Three keys need care:

- `ELECTRIC_URL` is `http://opencompany-api-electric:3000` in the API's `env.clear`. It is the
  accessory's address on the `kamal` network, which is deploy config rather than a secret, so it
  lives beside the accessory definition instead of in Infisical.
- The Electric accessory needs `/electric`'s `DATABASE_URL`. The workflow exports it as
  `ELECTRIC_DATABASE_URL`, and the accessory aliases it back (`DATABASE_URL:ELECTRIC_DATABASE_URL`).
  The API and the accessory share `ELECTRIC_SECRET`. The workflow fails when `/api` and `/electric`
  hold different values.
- `POSTGRES_PASSWORD` is the Postgres superuser password in `/postgres`. The Kamal command workflow
  loads that folder only for `kamal accessory boot` and `reboot` of `postgres` or `all`. Releases
  never load it.

`scripts/lib/release-preflight.test.mjs` fails when `env.secret`, `.kamal/secrets` and the preflight
group in `scripts/release-preflight.mjs` disagree. The policy job in `verify.yml` runs `kamal config`
for both apps with an empty environment whenever a Kamal file changes.

### Release identity

Kamal sets `KAMAL_VERSION` and `KAMAL_CONTAINER_NAME` in every container. Deploys pass the commit
SHA as the version, so `/healthz` reports it as `release` and the release smoke can match it. Logs
carry `KAMAL_CONTAINER_NAME` as `instance_id`. `deployedRelease()` in
`packages/observability/src/release.ts` is the one place that picks the release.

## Releases

`.github/workflows/release-production.yml` deploys the API and runner whenever the release plan
selects them:

1. The `build-images` job runs `kamal build push` from `apps/api` and `apps/runner` with
   `VERSION` set to the release SHA, on Blacksmith's cached Docker builder. It pushes to GHCR with
   the job's `GITHUB_TOKEN`. The release job does not start if a build fails, so a broken image
   never follows a migration.
2. Before migrations, the release job exports `/api` and `/runner` to separate files with the
   Infisical action's file export and installs Kamal. The job env cannot feed Kamal: `/api` and `/runner` share key names there, and
   `DATABASE_URL` holds the migration URL.
3. After migrations, `scripts/release-kamal-services.mjs` runs
   `kamal deploy --skip-push --version <sha>` for both apps in parallel. Each process gets its own
   folder's values plus `PATH`, `HOME`, the ssh-agent socket and the GHCR login. Kamal's
   `proxy_command` needs all three to find `ssh`, the key and `~/.ssh/known_hosts`; see
   [Kamal's SSH connection](#kamals-ssh-connection). The runner also gets the release-owned Vercel access-token triple used by its browser sandboxes.
   `/electric` and `/postgres` stay out, because a deploy never boots an accessory. Each app's release smoke then
   requires `/healthz` to report the SHA.
4. A cancelled release runs `kamal lock release` for the apps it selected. Removing a lock nobody
   holds is a no-op.

Every release, whatever it deploys, first loads the deploy key and opens an SSH tunnel from
`127.0.0.1:15432` on the CI machine to `127.0.0.1:5432` on the server. The preflight, migrations
and activation then connect through `PRODUCTION_DATABASE_URL`, which signs in as the
[migration role](#database-roles). The tunnel opens even when Postgres is not running.

A release never runs `kamal setup`, so the accessories keep running. The runner deploy takes longest: the
old container gets up to 300 seconds to drain after the new one passes its health check.

Vercel preparation failures stay scoped to the affected site. An independent API or runner release
can still deploy and record its successful release while the overall workflow reports the blocked
site. Every selected Vercel build must be available before migrations begin. The web telemetry
credential probe runs after its build and before deployment, so rejected credentials block web
without discarding the build that establishes migration safety.

## Kamal's SSH connection

Kamal 2.12 connects through net-ssh, which has no post-quantum key exchange. Its best method is
`curve25519-sha256`. Both `config/deploy.yml` files therefore set `ssh.proxy_command`, which Kamal
hands to `Net::SSH::Proxy::Command`:

```sh
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes \
  -o KexAlgorithms=sntrup761x25519-sha512@openssh.com \
  -p %p -W 127.0.0.1:22 main@%h
```

The system OpenSSH client makes the connection that crosses the internet, and net-ssh runs its own
handshake inside that tunnel. Each Kamal connection shows up twice in the server's auth log:
`Accepted publickey for main from <client IP>`, then the same from `127.0.0.1`.

- `KexAlgorithms` lists one method on purpose. A server that offers no PQ method fails the
  connection with `no matching key exchange method found` instead of falling back. The GitHub
  runners' OpenSSH 9.6p1 knows no other PQ name. `mlkem768x25519-sha256` and the unsuffixed
  `sntrup761x25519-sha512` make it exit with `Bad SSH2 KexAlgorithms`. Add `mlkem768x25519-sha256`
  in front once every client runs OpenSSH 9.9 or newer.
- `BatchMode` and `StrictHostKeyChecking` make a missing agent key or unknown host key fail
  instead of prompting. net-ssh checks the same host key again on the inner hop, because it still
  connects as `91.99.204.222`.
- `-W 127.0.0.1:22` ends the tunnel at the server's own sshd over loopback. `-W %h:%p` would send
  the inner hop back out to the public address, where it depends on the Hetzner firewall and
  hairpin routing, and the auth log could not tell it apart from a direct connection.
- The user is written as `main`, not `%r`. net-ssh fills `%r` only from an ssh_config
  `RemoteUser`, not from Kamal's `ssh.user`, and raises otherwise.

To run Kamal by hand, your machine needs an ssh-agent holding a key in `~main/.ssh/authorized_keys`
and the server's host keys in `~/.ssh/known_hosts`. On macOS this uses Apple's `/usr/bin/ssh`,
whose `/etc/ssh/crypto.conf` puts `ecdh-sha2-nistp256` first. The pinned `KexAlgorithms` overrides
that, so a manual run is PQ too.

## Running a Kamal command

`.github/workflows/kamal-command.yml` runs one Kamal command against production with the release's
credentials. Dispatch it from the Actions tab on `main`:

- `app`, `api` or `runner`, the directory the command runs in.
- `command`, starting with `kamal`. The default is `kamal app details`.
- `setup_docker_cache`, for commands that build an image such as `kamal build push`.

The workflow runs in the `production` environment and has its own concurrency group. Kamal's lock
on the server stops two deploys from overlapping. A cancelled run releases that lock.

| Command | Does |
| --- | --- |
| `kamal app details` | Lists the app's containers |
| `kamal app logs -n 200` | The last 200 stdout lines. Add `--grep <id>` to follow one run |
| `kamal build push` | Builds and pushes an image tagged with the checked-out SHA, which the workflow passes as `VERSION` |
| `kamal deploy --skip-push --version <sha>` | Boots a pushed image. Releases use `kamal deploy`, never `kamal setup` |
| `kamal rollback <sha>` | Boots an older image that the server still holds (Kamal keeps three) |
| `kamal lock status`, `kamal lock release` | Shows or clears a stale deploy lock |
| `kamal proxy logs` | kamal-proxy's log, for TLS or routing problems |
| `kamal accessory logs electric` | Electric's log (`app: api`) |
| `kamal accessory logs postgres` | Postgres's log (`app: api`) |

Never run `kamal setup` on the API once the accessories are up. It reboots both, which takes the
database down and restarts Electric's shape log.

Errors reach Better Stack through `BETTER_STACK_ERRORS_DSN`. For raw stdout, use `kamal app logs`.

Better Stack uptime monitors cover the public web (`/api/healthz`), API (`/healthz`), and runner
(`/healthz`) endpoints. Keep each monitor's URL aligned with the canonical hosts in the deployment
configuration. When a host moves, update the monitor before retiring the old service, then confirm
the new endpoint returns the deployed release from every configured region.

## Postgres

Postgres 17 with pgvector is a Kamal accessory of the API: `opencompany-api-postgres:5432` on the
`kamal` network. `apps/api/config/deploy.yml` pins the image by digest and sets `wal_level=logical`
for Electric, `max_connections=180`, and `max_slot_wal_keep_size=4GB`. Past that cap Postgres
invalidates a lagging replication slot instead of filling the disk, and Electric needs a
[rebuild](#electric). The Migrations job in `verify.yml` applies every migration to the same image
with the same settings.

The data lives in the named volume `opencompany-postgres-data`. `kamal deploy` never restarts
Postgres. `kamal accessory reboot postgres` does, and takes the product down while it runs. Never
run `kamal accessory remove postgres` or remove the volume.

To boot it on a new server:

1. Set `POSTGRES_PASSWORD` and `POSTGRES_READONLY_PASSWORD` in Infisical `prod` `/postgres`, then run
   `bun run infisical:postgres:preflight`.
2. Run `kamal accessory boot postgres` through Kamal Command. Postgres reads `POSTGRES_PASSWORD` only
   when it creates an empty volume. Later changes need `ALTER ROLE`.
3. Create the [roles](#database-roles) and the database, then restore or migrate the data.

### Database roles

Each service has its own login, so one can be rotated or revoked without touching the others. None
of them is the superuser.

| Role | Used by | Access |
| --- | --- | --- |
| Migration | releases, through `PRODUCTION_DATABASE_URL` | Owns the database and, by restoring or migrating them, every schema and table |
| API | `API_DATABASE_URL` | Reads and writes rows in `public` and the product schema (`goat`) |
| Runner | `RUNNER_DATABASE_URL` | Same as the API |
| Electric | `/electric`'s `DATABASE_URL` | `REPLICATION`, and inherits the migration role |
| Read-only | `bun run db:psql:prod` | `SELECT` on `public` and the product schema, in read-only transactions |

Electric manages its own publication, and Postgres lets only a table's owner publish it. Membership
in the migration role covers that. `REPLICATION` is a role attribute and is never inherited, so
Electric's role needs it directly.

Run the setup as the superuser. Replace the `<placeholders>`, and set each password with
`\password <role>`, which keeps it out of the shell history and the log:

```sql
CREATE ROLE <migration> LOGIN;
CREATE ROLE <api> LOGIN;
CREATE ROLE <runner> LOGIN;
CREATE ROLE <electric> LOGIN REPLICATION INHERIT IN ROLE <migration>;
CREATE ROLE <readonly> LOGIN;
ALTER ROLE <readonly> SET default_transaction_read_only = on;

CREATE DATABASE <database> OWNER <migration> TEMPLATE template0 ENCODING 'UTF8' LOCALE 'C.UTF-8';
\connect <database>
CREATE EXTENSION vector;
CREATE EXTENSION pg_trgm;
```

- The first boot creates an empty database with the image's default locale. Confirm that it is
  empty and drop it before `CREATE DATABASE`. The locale of an existing database cannot be changed.
- Install both extensions before restoring or migrating. Only a superuser can create `vector`.

Restore as the migration role with `pg_restore --no-owner --no-acl --no-comments`, or run the
migrations as it, so that it owns every object. `--no-comments` skips the comments on the two
extensions, which only their owner can set. Then grant access as the migration role:

```sql
GRANT USAGE ON SCHEMA public, goat TO <api>, <runner>, <readonly>;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public, goat TO <api>, <runner>;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public, goat TO <api>, <runner>;
GRANT SELECT ON ALL TABLES IN SCHEMA public, goat TO <readonly>;

ALTER DEFAULT PRIVILEGES IN SCHEMA public, goat
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO <api>, <runner>;
ALTER DEFAULT PRIVILEGES IN SCHEMA public, goat
  GRANT USAGE, SELECT ON SEQUENCES TO <api>, <runner>;
ALTER DEFAULT PRIVILEGES IN SCHEMA public, goat
  GRANT SELECT ON TABLES TO <readonly>;
```

Default privileges apply only to objects the migration role creates, so always migrate as that role.
A migration that adds a schema must grant access to it.

### Connecting to Postgres

Port 5432 is published only on the server's loopback, so connections from outside go through SSH.
You need a key in `~main/.ssh/authorized_keys`, the server's host keys in `~/.ssh/known_hosts` and an
Infisical login.

```sh
bun run db:tunnel:prod   # keep open; 127.0.0.1:15432 → the server's 127.0.0.1:5432
bun run db:psql:prod     # in another terminal, as the read-only role
```

## Electric

Electric is a Kamal accessory of the API: `opencompany-api-electric`, private on Kamal's `kamal`
Docker network, with no published port. It runs an image pinned by digest in
`apps/api/config/deploy.yml`, stores its shape log in the named volume
`opencompany-electric-data-v2`, and replicates through the stream `opencompany_hetzner_v2`.

`kamal deploy` leaves a running accessory alone. To restart it, run `kamal accessory reboot
electric`. That causes a brief read-model interruption, which clients retry.

[Electric read models](electric-sync.md#production-self-hosting) explain why the volume and the
replication stream are one unit. To rebuild Electric:

1. Pick a new stream ID and volume name, for example `opencompany_hetzner_v3` and
   `opencompany-electric-data-v3`, and set them in `apps/api/config/deploy.yml`. Merge that change.
2. `kamal accessory stop electric`, then `kamal accessory remove electric`. Remove the old volume on
   the server once the new one works.
3. `kamal accessory boot electric`. Wait for `/v1/health` to report `active` and for the new slot to
   show bounded lag, then warm the read models.
4. Drop the old publication and slot, following [Electric read models](electric-sync.md). An inactive
   slot holds WAL.

## Runner certificate

Let's Encrypt's HTTP challenge cannot issue `*.work.opencompany.space`, so the runner uses one
certificate for all three hosts, issued with a DNS-01 challenge.
`.github/workflows/renew-runner-cert.yml` runs every Monday and on dispatch:

1. It reads the certificate from Infisical `/runner`. With 30 days or less left, when the stored
   pair is invalid, or when its key is not ECDSA P-384, it issues a new one with lego and the Vercel
   DNS provider. `VERCEL_DNS_API_TOKEN` and `VERCEL_ORG_ID` from `/release` create the TXT records.
   Both `opencompany.chat` and `opencompany.space` are on Vercel DNS.
2. It writes `RUNNER_TLS_PRIVATE_KEY_PEM` and `RUNNER_TLS_CERTIFICATE_PEM` to `/runner`. lego runs
   with `--key-type ec384`, and `scripts/runner-cert.mjs store` refuses a certificate whose key is
   not P-384.
3. It reads the certificate `runner.opencompany.chat` serves. kamal-proxy loads the certificate only
   when the runner deploys, so a renewal goes live with the next runner release. Once the served
   certificate has 10 days or less and Infisical holds a newer one, the workflow dispatches
   `release-production.yml` with only the runner (`deploy_api=false`, `redeploy_sites=false`).

The `staging` input issues from Let's Encrypt staging and prints the issuer, hosts and expiry
without storing anything. Use it to prove the DNS challenge works. `force_renewal` renews a current
certificate.

`kamal proxy reboot` also reloads the certificate, but it drops every app on the server for a few
seconds. Prefer a runner release.

The release preflight refuses a runner release without a certificate, or with one that is invalid,
misses a host, does not match its key or has 7 days or less left. It accepts a P-256 key, so the
certificates issued before the switch to P-384 keep releasing until the next renewal replaces them.

The API certificate stays P-256. kamal-proxy issues it with Go's `autocert`, which generates P-256
keys and has no setting to change that. [golang/go#83663](https://github.com/golang/go/issues/83663)
proposes P-384 as the `autocert` default and treating cached P-256 certificates as stale. If it
lands as proposed and a kamal-proxy release picks it up, upgrading kamal-proxy re-issues the API
certificate without config changes. Moving the API to a lego certificate
like the runner's would tie API TLS to the weekly renewal and a release to load it.

## HSTS

kamal-proxy has no HSTS setting, so both apps send
`Strict-Transport-Security: max-age=15552000; includeSubDomains` on every HTTP response. The API sets
it in a global Hono middleware in `apps/api/src/app.ts`. The runner sets it in the HTTP server
factory in `apps/runner/src/coding-workspace-runtime-transport.ts`, before routing, so Fastify
routes and proxied previews on `*.work.opencompany.space` both carry it. The runner drops any HSTS
header a sandbox preview sends, so a preview cannot shorten or clear the policy for its host.

The header has no `preload`. Preload would need `includeSubDomains` on the apex domains, which are
on Vercel, not this server.

## Rollback

Kamal Command: `kamal rollback <sha>` boots an older image that the server still holds. Routine
migrations are additive, so an older image runs on the newer schema; check
[deployment](deployment.md) for the destructive exceptions before rolling back past one.

## Known costs and risks

- kamal-proxy loads the runner certificate once per deploy and never reloads it on its own.
  Renewal relies on runner releases, with the workflow's dispatch as the fallback.
- Kamal uploads the runner's private key to the server with mode `0644`. Only `main` and root can
  log in.
- `response_timeout: 0` means a backend that never sends headers holds the connection until the
  client gives up.
- Only the outer SSH hop is post-quantum. net-ssh's own handshake inside the tunnel stays classical
  (`curve25519-sha256` or ECDH), but that traffic never leaves the server's loopback.
- sshd logs the negotiated key exchange only at `LogLevel DEBUG1`. At the default level the auth
  log shows the second login from `127.0.0.1`, which proves the tunnel ran. The client allows no
  other method, so a successful connection proves the key exchange.
- Kamal cannot connect if sshd stops allowing TCP forwarding or stops listening on 127.0.0.1.
  The error reads `open failed: administratively prohibited` and `stdio forwarding failed`.
- One server is a single point of failure, for the database too. Hetzner backups are
  the way back. They run daily and are not point-in-time recovery.
- Docker restarts a container that exits, not one that is up and failing `/healthz`. Better Stack
  detects unhealthy public endpoints, but recovery still requires an operator or a release.
