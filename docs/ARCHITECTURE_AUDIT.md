# Documentation and architecture audit

> Historical baseline: this report records the 2026-12-17 audit of 0.9.2. Its defects, source line references and failing-probe results describe that baseline, not the current tree. A01–A06 and R01–R04 were addressed locally in 0.10.0 on 2026-12-19; see the [remediation record](AUDIT_REMEDIATION.md), [current architecture](ARCHITECTURE.md) and [data contracts](DATA_CONTRACTS.md). Live deployment and interactive acceptance remain unverified.

Completed locally on 2026-12-17 for roadmap step 1. Baseline: application 0.9.2, migrations 001–008. The initial audit did not change runtime code or historical migrations. Findings below describe what was open at that time; their current resolution is recorded separately above.

The immediate priorities are recovery-backup account isolation, exact-card tombstone versions, offline context restoration and queue durability. The existing module/SQL boundaries support incremental repairs; a broad rewrite is unnecessary. Steps 2–4 should use the acceptance gates below, especially before adding account switching or expanding card identity.

## Scope and evidence

Reviewed all application JavaScript modules, HTML controls, service worker, development server, migrations 001–008, reset utility, tests and guides. The [architecture reference](ARCHITECTURE.md) documents modules, schema, access boundaries, data flows and device storage. Source references below name stable functions; line references describe this audit's baseline.

Validation used Node v20.11.1 with no production credentials or network calls:

- `npm test`: **18 passed, 1 failed**, out of 19 existing tests. The failure is an outdated message assertion (A06); preceding state assertions pass.
- Original `node scripts/audit-sync.mjs`: **five unmet invariants reproduced** against the baseline `SyncEngine` with memory storage and a fake adapter, deliberately exiting with status 1. The [current script](../scripts/audit-sync.mjs) now runs passing regression tests for the repaired paths; these original results are historical evidence.
- Local static checks passed: 18 JavaScript/module syntax checks, 58 local documentation links, six local heading anchors, 50 module/HTML/service-worker file references, and patch whitespace.

No browser interaction, hosted verification, OAuth flow, live SQL, migration application, reset script execution or provider research was performed. SQL findings are source-level conclusions or explicitly marked risks, not claims about observed production behavior. The user previously reported that the shared catalogue works; the repository does not establish which later migrations are deployed. Existing user edits establishing wishlist scope and steps 2–4 were preserved.

## Prioritized findings

P1 means address before expanding affected workflows; P2 means address in a focused reliability/maintenance follow-up. “Confirmed” means a deterministic local reproduction or directly established source behavior. “Risk” means the triggering concurrency, deployment or browser condition still needs verification.

| ID | Priority / evidence | Finding | Suggested work size |
| --- | --- | --- | --- |
| A01 | P1 / confirmed local reproduction + UI trace | Recovery download exposes a different account's cached wants, including while signed out. | Small, plus account-boundary tests |
| A02 | P1 / confirmed emitted request + SQL contract | Collected exact-card versions are lost, so ordinary re-add uses version zero and conflicts. | Medium client-state repair |
| A03 | P1 / confirmed engine reproduction | Offline startup/foreground retry clears context and requires unavailable membership RPCs. | Medium storage/state design |
| A04 | P1 / confirmed local reproduction | First-connect merge reduces a local species quantity of three to one. | Small merge repair |
| A05 | P1 / confirmed shared-storage reproduction | Multiple tabs overwrite each other's durable operation queue. | Medium queue/concurrency design |
| A06 | P2 / confirmed existing test failure | Baseline test expects an old conflict message; newer features lack behavioral coverage. | Small assertion fix, then targeted coverage |
| R01 | P2 / source-level risk | Existing-row locks are sound, but first-row creation and permission revocation races need SQL integration tests. | Medium test/migration follow-up |
| R02 | P2 / source-level risk | Catalogue revisions and remembered image URLs do not provide end-to-end cache invalidation. | Medium cache contract |
| R03 | P2 / source-level risk | Storage failures, malformed queued payloads and growth can undermine recovery. | Medium durability/error work |
| R04 | P2 / confirmed constraints, future-design risk | Identity, normalization and permissions assumptions would cause rework in steps 2–4. | Design before feature implementation |

### A01 — Recovery backups bypass the UI's account boundary

Evidence: [sync-core.js](../sync-core.js), `saveRecoveryBackup` (line 99), `latestBackup` (line 311); [app.js](../app.js), `renderSync` (line 245) and recovery click handler (line 547). Backups contain `userId`/`listId`, but retrieval returns the newest record without filtering. The button is visible whenever that record exists and its click handler exports it without checking the current user or membership.

Reproduction: save user A's recovery, call `useSession(null)`, then read `latestBackup`; it still returns A's wants. Changing the engine session to B also returns A's record. This is normal app UI exposure on a shared browser, not a server/RLS bypass or a need to inspect developer tools.

Remediation: require the current account and an explicit permitted list scope at both retrieval and download; keep unclaimed legacy recovery behind an intentional migration flow. Partition retention by account/list so another account cannot evict useful backups. Decide how revoked-list recovery should work rather than treating historical access as current permission.

Acceptance: signed-out and unrelated accounts see/export no private recovery; the originating account can recover the intended list; changing accounts between rendering and clicking cannot export the previous record. Preserve the existing backups during migration. This is the first gate for step 2.

### A02 — Exact-card tombstone versions disappear

Evidence: [sync-core.js](../sync-core.js), `rowsToExactRemote` (line 43), `setExactCard` (line 212) and the successful-flush deletion branch; [migration 004](../supabase/migrations/202612120004_exact_cards_and_quantities.sql), `apply_exact_card_want`. Unlike species rows, exact rows with null priority are omitted entirely. Re-add obtains `remote.cards[key]?.version || 0`; SQL correctly requires the retained row's current version.

Reproduction: load a collected exact target with version 4, then call `setExactCard`. The queued request has `baseVersion=0`. SQL's existing-row branch rejects it with a version conflict. Refresh does not solve the mismatch because it drops the tombstone again. Collection, a social acceptance of the final copy or the reset utility can produce this state. CSV restore uses a separate merge RPC and does not have this expected-version dependency.

Remediation: retain exact versions separately from visible active wants, including operation results and reload snapshots. Use the retained version when re-adding. Review quantity-to-zero followed by a queued priority/add for ordering as well.

Acceptance: collect the final copy, refresh/reload, re-add normally, and synchronize exactly once; repeat after social acceptance/reset. A truly stale add must still conflict. Do not remove SQL tombstones to hide the client defect.

### A03 — Cached assets do not make configured offline startup work

Evidence: [sync-core.js](../sync-core.js), `useSession` (line 125), `selectList` and `retry`; [app.js](../app.js), `switchWantsContext` (line 21) and visibility handler (line 566). Session initialization clears membership/overview and local visible wants before calling invitation/membership RPCs. No membership snapshot is persisted or restored. Returning to the page invokes the same retry even offline. The service worker caches assets and the SDK, not these RPC results.

Reproduction: with a persisted linked context and a session, reject membership reads as offline. The engine ends in `error` with `membership=null`; it cannot select the cached private list. A loaded page can continue offline until a context-reloading action clears that state. All-list overview is memory-only, and switching lists also requires remote reads.

Remediation: define and store a versioned per-account offline context containing memberships and relevant want/version snapshots. Retain the current context on transient failures; separate offline resume from permission refresh. Define the product policy for cached access after revocation, with server checks on every eventual write. Do not cache authenticated HTTP responses in the global service worker as a substitute.

Acceptance: load/download online, disconnect, foreground and reload with cached SDK/session; expected lists and queued edits remain usable. Account switching never restores the wrong account's snapshot. Reconnect revalidates memberships before flushing, and revoked writes remain rejected. Expired session handling must have an explicit outcome.

### A04 — First-connect species merge loses quantities

Evidence: [sync-core.js](../sync-core.js), `resolveFirstConnect` (line 182). The method merges species priorities and enqueues their differences, but does not read/merge local species quantities. Exact targets have a separate maximum-quantity calculation. The subsequent `writeVisible` replaces local quantities with remote state plus the priority overlay (one copy for a new target).

Reproduction: unlinked local Pokémon #25 has three copies and the server is empty; choose merge. The visible result and queued intent represent one copy. The recovery backup still contains three.

Remediation: snapshot quantities before any callback can overwrite local state, use the same maximum rule as v2 JSON merge, and queue the required deltas with correct ordering. Show quantity consequences in the preview.

Acceptance: empty and overlapping shared lists retain maximum quantities and red precedence; replay/reload cannot add copies twice; shared-only retains server quantities and the original recovery snapshot.

### A05 — Multiple tabs can erase persisted pending edits

Evidence: [sync-core.js](../sync-core.js), constructor (line 111), `saveSyncState` (line 97), and queue mutations. Each engine loads one copy of `dex-hunt-sync-v1` and rewrites that whole document. There is no storage-event merge, cross-tab coordination or transactional operation store.

Reproduction: start two engines over the same memory storage, queue #25 in A and #100 in B while offline. The persisted queue contains only #100. A may still flush its in-memory edit if it remains alive, but closing/reloading both loses A's durable operation. The same shared document also spans different lists/accounts; selecting a list writes it too.

Remediation: store operations individually in transactional IndexedDB with an explicit cross-tab flushing strategy, or implement an equivalent serialized persistence protocol. A storage-event listener alone does not make concurrent read/modify/write atomic. Keep stable operation IDs for retries and migrate existing pending data without clearing it.

Acceptance: overlapping writes, list switches and reloads in two tabs retain both operations; parallel flushes do not double-decrement; switching accounts does not flush another account's operations.

### A06 — Validation baseline and coverage lag the implementation

Evidence: [test/sync-core.test.js](../test/sync-core.test.js), conflict test at line 72 expects `/newer shared change won/`; implementation emits “newer shared priority won”. State assertions in that test pass. The fake adapter models species priorities, still supplies an `editor` membership and does not execute exact/quantity operations. [test/migration-security.test.js](../test/migration-security.test.js) matches SQL strings for 002/004/005; it does not execute policies or test 006–008. No current test imports the CSV module.

Remediation: update the stale assertion in the first repair change, retain its state assertions, add focused regressions for A01–A05 and CSV locale/variant/quantity rules, and add an isolated SQL integration harness. Promote audit probes into behavioral tests as fixes land. Do not count source regex checks as proof of authorization or concurrency behavior.

Acceptance: the normal suite is green, each repaired invariant has meaningful coverage, and a disposable database exercises migration order, owner/viewer/unrelated roles, repeated requests and concurrent reviews. Browser acceptance remains with the user.

## Risks and maintainability observations

### R01 — SQL concurrency and migration compatibility

[Migration 004](../supabase/migrations/202612120004_exact_cards_and_quantities.sql) uses different advisory-lock namespaces for priority and quantity operations on the same target. Existing rows also acquire row locks, but concurrent creation of an absent target can race at INSERT. Operation-ledger lookups occur before the target lock, so overlapping duplicate requests may produce a constraint error before a later retry recovers. [Migration 008](../supabase/migrations/202612160008_dextcg_import.sql) uses a list import lock and upsert; its interaction with direct first-row creation needs testing. These are potential transient errors, not demonstrated double decrements.

Older write RPCs check membership without holding a membership lock; 007/008 explicitly use `FOR SHARE`. Test a removal/demotion racing a queued write and define the transaction boundary for revocation. Test last-owner invariants through every entry point, including confirmed-email invite upserts and operator Auth-user deletion; management-RPC guards are not a universal database trigger.

Fresh setup must reach 008 before serving this UI. 001 alone permits anonymous access, and many migrations use non-repeatable `CREATE TABLE/FUNCTION`. Keep installed history immutable; corrections should be new ordered migrations. Legacy RPCs from 002/003 remain granted, and the historical `owner_id` is not kept in sync with all co-owner changes. Validate compatibility with old cached clients before deprecating those APIs. No live migration result is asserted here.

### R02 — Metadata and image invalidation are only partial

[shared-catalogue.js](../shared-catalogue.js), `sharedCatalogueIndex`, expires its promise only when called. [app.js](../app.js), `sharedHuntContext`/`loadSharedHunt`/`prepareSearchIndex`, uses `db.catalogueRevision`, which is updated by index preparation, not every Hunt response. Another administrator's publication may leave an open Hunt on an old request key until another action refreshes it.

[images.js](../images.js), `resolveCardImage`, tries a remembered URL before new metadata. A still-loadable older scan can therefore outlive a corrected catalogue URL. Image caches have no revision/TTL; catalogue publication intentionally retains cards removed upstream. Before step 3, define revision propagation, source-aware image keys and explicit retired-record handling. Test another-session set refresh and a corrected image URL through online rendering and offline download.

### R03 — Durability/error paths and growth need explicit contracts

`app.js.save` writes wants and extras before enqueueing; failures can leave partial local state. Queue/storage writes can throw synchronously; several event handlers assume they succeed. `loadSyncState` silently falls back to empty on invalid JSON and minimally validates queued exact metadata, so a malformed/rejected operation can block the selected queue without an edit/discard UI. Test quota exhaustion, corrupt state, interrupted writes and invalid backup identities while preserving recoverable data.

The all-list overview fetches every row, including species tombstones; shared index returns all sets/names; the notification inbox returns all pending/unread reports; operation history and caches have no application retention policy. These are scaling risks, not evidence that current family-sized data is too large. Measure representative volumes before adding pagination/retention. Ledger pruning must not invalidate replay guarantees.

### R04 — Coupling and duplicated rules

`app.js` combines storage, domain transformations, network orchestration and DOM rendering in 568 densely formatted lines. Exact identity construction is duplicated in `app.js`, `sync-core.js` and `dextcg-import.js`; quantity/priority merges differ between first-connect, JSON and CSV. CSV's “preserve existing priority” intentionally differs from JSON's “red wins”, so extraction must preserve those policies. JS search fold, CSV fold and SQL `catalogue_fold` also differ; CSV additionally maps `&` to `and`.

Create narrow shared contracts for card identity, target identity, collection validation and explicit merge policies while repairing their consumers. Separate pure CSV planning and catalogue import transformation from DOM wiring when adding their tests. Avoid a simultaneous UI rewrite. Verify image/metadata behavior in both configured and local-only paths, which currently have different richness: the older full download keeps Pokémon cards, while shared imports also retain Trainer/Energy cards.

## Readiness for the next roadmap steps

### Step 2 — Test identity and sample wishlists

Useful foundations: `auth.uid()` is the permission identity; confirmed email invitation matching is already server-side; social RPCs distinguish viewers/owners; `SyncEngine` has an injected adapter and account generation checks. A fake adapter is useful for unit tests but cannot exercise real RLS/social interactions.

Current blockers: Google is the only UI sign-in action; there is no authorized-tester registry, test-account provisioner, sample-data namespace/reset contract or account-switch UI. SQL accepts confirmed non-Google accounts already, so adding another auth provider changes the practical access boundary. Recovery/queue storage must be repaired first (A01/A05), and offline switching needs A03's policy.

Proposed decision gate: select a real, dedicated Supabase Auth identity and a restricted authentication/provisioning method supported by the intended deployment. Keep credentials and privileged provisioning outside static files. Grant it actual owner/viewer memberships on clearly marked sample lists; every interaction must still use that identity's JWT. Decide whether sample data lives in a separate project or shares production with tightly scoped reset IDs. No impersonation or arbitrary user-ID switch should be added.

Acceptance plan: owner/viewer/unrelated sessions, both directions of find/accept/decline/feedback, last-owner guard, revocation, reset with queued edits, and account changes during requests. Reset only identified sample data and handle its pending reports/operations. Authentication method, authorized testers and production-versus-test-project choice remain open decisions for step 2; no provider was enabled by this audit.

### Step 3 — Additional card/image source

Useful foundations: image loading accepts general HTTPS URLs and already separates metadata from binaries. Existing wants have no catalogue foreign key, so references can survive additive catalogue work.

Blocking assumptions: catalogue primary keys and most browser maps use bare TCGdex IDs. The importer sets `source: 'supabase'`, which identifies the storage path, not upstream attribution. `normalizeCard` discards provider/language/category/variants unless callers reattach fields. Image URL memory uses only `card.id`, and metadata-refresh logic calls the fixed English TCGdex endpoint. There is no cross-provider mapping, verification status or ordered source/image provenance model.

Before choosing a provider, define an additive source-record mapping to stable internal printing/edition IDs, preserving existing IDs through aliases/backfill. Store source record ID, language, set, number, provenance, image URLs and match-review status. Prefer starting with verified alternative images; ambiguous matches should never auto-replace wants. Inspect candidates' coverage, terms, credentials, cost and real sample identities during step 3. No provider suitability or permitted reuse was evaluated here.

Acceptance plan: ID collision, wrong-language image, ambiguous same-number card, missing/broken primary scan, absent CORS, offline fallback, upstream correction and original-want preservation. Any secret-requiring provider needs a trusted backend, not a key in `config.js`.

### Step 4 — Japanese and other languages

Exact wants already have language in their key and backups, but that is not end-to-end multilingual support. The catalogue has no relational language identity; set publication and CSV import enforce English; species social reports enforce English/standard. SQL Hunt joins exact wants by card ID alone; browser matching/groups also aggregate by card ID. ASCII-only search folds erase Japanese/Chinese text. `MAX_DEX=1025`, series/code heuristics and English UI labels are additional explicit assumptions.

Decide printing identity and language-edition rules jointly with step 3. Add language to catalogue keys/queries/caches, localized names/search, set selection and image mapping. Define species wants' acceptable languages separately from exact targets. Treat `standard` as finish-independent within a requested language, never as a cross-language wildcard. Preserve English aliases, queued operations and v2 imports during an additive migration; use a new backup schema if identity representation changes.

Acceptance plan: same provider ID or collector number across editions, same card in several languages, Japanese/Chinese search, mixed-language CSV, language-specific social find validation, multilingual offline downloads and unchanged existing English quantities. A language dropdown alone cannot meet this scope.

## Practical remediation sequence

1. **Account boundary:** fix A01 and its UI/download tests. Review account-switch cleanup using real owner/viewer sessions before enabling test-account switching.
2. **Sync correctness:** fix A02/A04, update A06's stale assertion and add regressions for tombstones, first merge and operation ordering. No historical migration edit is needed for those client defects.
3. **Durable offline contexts:** design and implement A03/A05 with transactional state/queue persistence, data migration and recovery. Include storage failure and account/revocation cases from R03.
4. **Database verification:** apply 001–008 to an isolated project, execute permissions/concurrency scenarios from R01 and 006–008 feature checks. Add a new migration only for a demonstrated schema/RPC correction; review deployment and old-client compatibility separately.
5. **Step 2:** choose restricted test authentication, provision real sample memberships, implement scoped reset, and let the user exercise both sides of social interactions.
6. **Steps 3–4:** agree the shared identity/language/provenance contract, repair R02 invalidation, then evaluate a provider and implement language support incrementally.

Each repair should report code changes, regression results and any remaining browser/database acceptance checks. This audit completes roadmap step 1; it does not claim that its remediation plan or later roadmap features are implemented.

## Documentation reconciliation completed

- README now links the architecture/audit, distinguishes installed dependencies from the CDN runtime client, and calls out offline/recovery limitations.
- Setup describes the current owner/viewer UI, full migration chain, confirmed-email authorization, local persistence limitations and source-vs-deployment status.
- Shared catalogue guide replaces obsolete owner-only Found behavior and clarifies offline membership limitations and historical validation claims.
- Social guide distinguishes same-request retries from reopening a new submission, and states account display-name behavior accurately.
- CSV guide documents non-bundled historical sample context, default finish combination, the reset/re-add caveat and maximum-merge retry semantics.
- Roadmap marks step 1 complete with links and remediation gates; wishlist scope and steps 2–4 remain intact.
