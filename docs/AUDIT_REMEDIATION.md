# Audit remediation — 0.10.0

> Historical record of the 0.10.0 audit fixes. The sync, offline and test-harness contracts it describes are still in force; table names and storage details have since moved (see [ARCHITECTURE.md](ARCHITECTURE.md) and [DATA_MODEL.md](DATA_MODEL.md)).

Implemented locally on 2026-12-19. This closes the repository work for A01–A06 and R01–R04 from the [historical architecture audit](ARCHITECTURE_AUDIT.md). Migration 009 has been executed in an isolated PostgreSQL test database, **not in the live Supabase project**. Browser, OAuth and deployed PostgREST acceptance remain unverified.

## Findings and changes

| Finding | Implemented change | Evidence |
| --- | --- | --- |
| A01 — recovery isolation | Recovery lookup requires the current authenticated account and accessible selected list. Sign-out, account changes and known revocation remove access through the UI. New recovery retention is five records per account/list; legacy records remain untouched. | Account/list/sign-out/revocation regression tests. |
| A02 — exact tombstones | Keep collected targets and their versions in raw snapshots, hide them only in the visible projection, and chain re-adds behind earlier quantity edits. | Collect/reload/re-add and offline collect/re-add tests; SQL tombstone and legacy API checks. |
| A03 — offline contexts | Persist verified memberships and raw snapshots for all accessible lists. Restore with an SDK session, including after reload/foreground; opened and linked lists can be switched offline. Recheck access before flushing. | Offline restart, switching, expiry and revoked-access tests. |
| A04 — first-connect quantities | Preview and merge species/exact quantities using the maximum. Queue the whole merge in one durable batch before marking the context linked or changing visible state. | Maximum-quantity and failed-storage merge tests. |
| A05 — concurrent tabs | Replace the shared mutable queue document with independently keyed immutable batches and receipts. Read current storage before acting; use Web Locks where available and SQL idempotency otherwise. | Two-tab retry/restart tests, lost-response tests, deterministic concurrent SQL requests. |
| A06 — validation gaps | Repair the stale conflict assertion; extract CSV logic for behavioral tests; add exact-target, cache, storage and actual PostgreSQL integration coverage. | `npm test`, `npm run test:audit`, `npm run test:db`. |
| R01 — SQL concurrency/access | Migration 009 serializes want writes across priority, quantity, CSV and review paths; protects retry ledgers before lookup; stabilizes membership checks; guards final owners, including Auth-user deletion; preserves public RPC signatures. | The harness first reproduces a duplicate-key race at 008, then passes 13 checks after 009. |
| R02 — invalidation | Expire catalogue-index requests after 60 seconds; isolate cache resets from old promises; refresh saved IDs in batches of 500 after revision changes; version images by source/language/URL/revision. Retain disappeared catalogue records with `sourceListed: false`. | Revision, rejected-promise, batching/cancellation and image-identity tests; SQL metadata publication tests. |
| R03 — durability/growth | Persist before display; preserve malformed records; expose scoped pending-edit export/discard; block invalid dependencies without stopping independent edits; compact completed journals; cap URL memories and add image-cache clearing. | Quota, corrupt-state, dependency, legacy migration and compaction tests; synthetic storage measurement below. |
| R04 — coupling/readiness | Extract collection identity/merge rules, CSV core, cache/image policies and sync storage/state/engine modules. Preserve source/language/category/variants/illustrator metadata. Define the next-feature contracts explicitly. | Pure contract tests and [data contracts](DATA_CONTRACTS.md). Roadmap steps 2–4 remain planned. |

## Local validation

- `npm test`: 47 tests pass; behavioral tests use in-memory adapters/storage, with no network or production data. Existing migration-source checks are also retained.
- `npm run test:audit`: focused sync regression suite, replacing the original deliberately failing audit probes.
- `npm run test:db`: installs no live schema. After `npm ci`, it creates a fresh loopback-only PostgreSQL 17 cluster under ignored `.tmp/pg-audit-*`, applies 001–008, demonstrates the retry race, applies 009, and checks migration compatibility, RLS/grants, owner/viewer/unrelated/anonymous roles, duplicate requests, absent-row races, CSV/direct writes, exact retries, Hunt isolation, co-owner reviews, revocation, final owners and catalogue revisions. Minimal Auth fixtures exercise SQL identity checks; they do not simulate OAuth or the PostgREST gateway. Temporary data/logs remain for inspection; the server stops on completion.
- `npm run check`: syntax, local document links, DOM references and service-worker asset/import consistency.
- `node scripts/measure-sync.mjs`: synthetic in-memory measurement, not a browser benchmark. On this machine 5,000 completed quantity operations across 100 targets shrank from 5,555,026 to 1,165,734 estimated UTF-16 storage bytes. The sample took about 39 ms to read pending operations, 72 ms to compact and 12 ms to read receipts afterward. Browser storage quotas and timings differ.

## Operational policies and limits

Offline access requires a previously restored SDK identity and membership verification within seven days. The selected list must have been opened and linked online. Saved overview snapshots support Hunt across the last verified memberships. A disconnected device cannot learn about immediate revocation; reconnection revalidates membership before any queued write. A known authorization denial invalidates cached access. Sign-out hides private views; it does not securely erase browser storage.

New queue batches are atomic localStorage writes. Invalid operations with usable identities can be exported/discarded from Profile for the selected list. Unparseable JSON or missing operation identities stop loading with a preservation error; there is no automatic destructive repair. Collection backups contain visible wants, not sync journals. Pending exports are diagnostic/recovery records, not an automatic import format. Quota errors retain prior saved edits; sign-out is still allowed if a new recovery copy cannot be written.

Compaction removes fully acknowledged batches and minimizes old receipts. Small replay markers remain indefinitely so older tabs cannot resurrect acknowledged operations; server idempotency ledgers also remain. This is measured growth reduction, not an unlimited-storage guarantee. Image URL memories expire after 30 days and are capped at 5,000 entries. Image binaries remain browser-managed until the user chooses **Clear downloaded images** in Profile; clearing them preserves wants and metadata. No scheduled deletion of server history is introduced.

## Rollout

1. Export important collections and let existing devices finish pending sync. Close older tabs before upgrading; newer clients can discover late v1 operations, but cannot repair edits already overwritten by two older clients.
2. Verify installed migrations and apply only missing files in order through [009](../supabase/migrations/202612190009_audit_reliability.sql). Installed migrations 001–008 are unchanged. The new migration wraps their RPC implementations and updates catalogue publication; it is not a reset script and should not be replayed manually.
3. Deploy/reload the 0.10.0 static app. Shell v24 includes every versioned module. Previously saved legacy state and backups remain available for migration/recovery. The existing pinned Supabase SDK must have loaded online at least once for offline reload.
4. Perform the manual acceptance checks in [Supabase setup](SUPABASE_SETUP.md), [CSV imports](DEXTCG_IMPORT.md), [shared catalogue](SHARED_CATALOGUE.md) and [social finds](SOCIAL_FINDS.md), including two real browser tabs/devices and offline reload. Confirm the new RPC is visible through PostgREST and both local/production Google redirects work.

No live migration, cleanup utility, deployment, account provisioning or publication was performed as part of this remediation.
