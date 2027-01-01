# Electric read models

Electric is an authorized read optimization, not a product API or execution dependency. Postgres
source rows remain authoritative. The web app uses Electric only through API-owned authorized read
models; browsers never receive database credentials or talk directly to Electric.

The browser selects a fixed public name under `/v1/read-models/{readModel}`. The API chooses the
physical projection table, columns, Actor/workspace predicate, and allowed parameters for that
name. There is no generic web shape route and the browser cannot select a table, column, or SQL
predicate.

Current product collections live in domain-specific modules under `apps/web/lib`, including the
Chat collections in `headless-chat-collections.ts`. Named read models cover Conversations,
Messages, Runs, Tasks, Workflows, schedules, Wiki, Skills,
integrations, and related projections. Commands still go through typed `/v1` resources; the runner
persists durable state before Electric delivers a committed projection.

Job read models expose only bounded activity and normalized result fields. Worker leases,
provider payloads, credential locators, physical Actor fields, and raw result data do not enter the
read model.

Local setup starts Electric next to Postgres for each worktree and branch, and writes `ELECTRIC_URL`
for the local API. It runs without a secret because its port is published only on loopback. Run
`bun run db:logs` to follow its logs; see [local databases](database.md#local-databases). Hosted API
uses either `ELECTRIC_URL` plus `ELECTRIC_TOKEN`, or Electric Cloud source credentials. Electric must
connect directly, never through a pooler, to a Postgres with logical replication enabled.

## Production self-hosting

Production Electric is a Kamal accessory of the API, `opencompany-api-electric`, on the private
`kamal` Docker network of the Hetzner server. It runs the image digest pinned in
`apps/api/config/deploy.yml`, keeps its shape log in the named volume `opencompany-electric-data-v2` at
`/var/electric`, and replicates through the `opencompany_hetzner_v2` stream. Infisical prod
`/electric` owns `DATABASE_URL` and `ELECTRIC_SECRET`. The API reaches it through
`ELECTRIC_URL=http://opencompany-api-electric:3000` in the API's Kamal config and shares the same
`ELECTRIC_SECRET`. Prod `/api` also holds `ELECTRIC_AUTH_MODE=self-hosted` and
`BUN_CONFIG_MAX_HTTP_REQUESTS=4096` for the Bun read-model proxy.
[Hosting](hosting.md#electric) covers restarts and rebuilds.

The disk state and Postgres replication resources are one consistency unit. Do not change
`ELECTRIC_STORAGE_DIR`, `ELECTRIC_REPLICATION_STREAM_ID`, or `DATABASE_URL`, clear the disk, or drop
the corresponding publication/slot independently. A deliberate rebuild must start with a fresh
stream ID and empty disk, then warm and validate shapes before traffic moves.

Electric names its slot `electric_slot_<stream id>` and its publication
`electric_publication_<stream id>`. An inactive slot holds WAL, up to 4 GB on the Postgres accessory,
so drop a retired stream's pair on the database it used:

```sql
SELECT pg_drop_replication_slot('electric_slot_<old stream id>');
DROP PUBLICATION electric_publication_<old stream id>;
```

Then check that `pg_replication_slots` lists only the current stream's slot, and that it is active.

One volume permits one Electric instance, and `kamal accessory reboot electric` causes a brief
interruption. Clients must be allowed to retry/refetch; do not add an application fallback that bypasses
the authorized read-model proxy.
