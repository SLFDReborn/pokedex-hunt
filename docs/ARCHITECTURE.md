# Architecture — 0.12.0

Current repository reference, updated 2026-12-21. The [historical audit](ARCHITECTURE_AUDIT.md) describes the earlier baseline; [remediation](AUDIT_REMEDIATION.md) records changes, evidence and rollout limits. Live deployment state has not been inspected or changed.

## Runtime and modules

The app is static HTML/CSS and browser ES modules, with no build step or runtime npm bundle. A configured installation uses the pinned Supabase browser SDK, Google Auth and public-key/session RPCs. Unconfigured installations keep a local collection and direct TCGdex downloads. Development-only PostgreSQL packages support isolated SQL testing.

| Module | Responsibility |
| --- | --- |
| app.js / index.html / style.css | DOM controllers, list/Hunt/Profile views, collection context, search, backup/download actions. |
| collection.js | Shared target identity, validation, JSON decoding and merge rules. |
| lorcana.js / lorcana-core.js / lorcana-storage.js | Lorcana collection UI, English provider normalization, Dreamborn CSV exchange, owned inventory contracts and scoped snapshots. |
| data/lorcana-en.json / scripts/update-lorcana.mjs | Same-origin English Lorcana catalogue snapshot and operator refresh utility, retaining retired identities. |
| model.js | Catalogue normalization, species parsing/filtering, matching and display model. |
| sync-core.js | Compatibility exports for the split sync modules. |
| sync-state.js | Raw remote conversion, tombstones, pending projections and recovery records. |
| sync-storage.js | Immutable batch/receipt journal, legacy migration, snapshots, account scopes and compaction. |
| sync-engine.js | Session/membership lifecycle, offline restore, first-connect merge, queue/retry, conflicts and UI callbacks. |
| supabase-sync.js | Supabase SDK setup, Auth, paginated reads and RPC adapter. |
| test-auth.js / test-accounts.js | Restricted password-session validation, paired tester status and sample creation/reset UI. |
| database.js | IndexedDB catalogue snapshot and local-only metadata downloads. |
| catalog-search.js / shared-catalogue.js | Catalogue discovery/search/Hunt and administrator publication. |
| catalogue-cache.js | Expiring index requests, revision refresh batches and metadata merge. |
| images.js / image-policy.js | Scan resolution/cache management and source/language/revision identity. |
| dextcg-import.js / dextcg-core.js | Import popup and pure CSV parsing/matching/planning. |
| social-finds.js | Viewer submissions, owner review, inbox and feedback UI. |
| sw.js | Offline shell v26 including Lorcana metadata, cached pinned SDK graph and image request lookup. |

The main DOM controller remains substantial. Domain extraction makes identity, imports, storage and cache policies independently testable. Step 2 now has a restricted test identity and sample lifecycle; steps 3–4 remain planned. Their contracts are in [data contracts](DATA_CONTRACTS.md).

## Identity and quantities

Lorcana owned inventory is separate from the Pokémon contracts below. Migration 011 provides private revisioned snapshots and operation receipts, with member reads and owner-only writes. It reuses list membership without changing Pokémon wants. See [Lorcana contracts](DATA_CONTRACTS.md#lorcana-inventory) and the [feature guide](LORCANA.md). Shared inventory edits require a connection; recent scoped snapshots and bundled metadata support offline reading. Lorcana images are linked and are not included in the shell or the Pokémon wanted-image downloader. Migration 012 adds the multi-game `catalog` schema alongside these contracts (see the [data model](DATA_MODEL.md)); it is populated by the administrator screens and not yet read by the player-facing views.

Species wants use list UUID plus National Pokédex number. Exact wants use list UUID, stable card ID, language and variant. Existing English TCGdex IDs remain unchanged; language defaults to en and standard means Any finish. One target has one red Need or orange Upgrade priority and 0–999 outstanding copies. A card matching both species and exact targets presents distinct actions.

Rows at zero quantity remain tombstones with priority/quantity versions. Raw snapshots preserve them; visible projections hide them. Priority edits use expected versions, quantity deltas use stable operation UUIDs, and dependencies carry an acknowledged priority version to later edits. First-connect/JSON merges prefer red and maximum quantities; CSV imports retain existing outstanding priority and maximum quantities. CSV re-import can therefore restore copies collected since the export.

## Session, offline and sync flow

1. The SDK restores an account. Online startup claims invites, reads current memberships, saves their verification time and selects that account's saved list.
2. The engine reads selected wants and all-list snapshots through RLS. First connection saves recovery before offering local/shared merge. The entire chosen merge is one durable local batch; only then is the context linked and visible state changed.
3. An edit appends a separately keyed immutable batch before updating the display. Receipts suppress acknowledged operations and resolve dependencies. Storage events refresh other tabs; Web Locks serialize flushing where supported. SQL remains responsible for duplicate requests and concurrent devices.
4. Before flushing, the engine rechecks SDK identity and memberships. Generation/account/list guards prevent late requests from displaying under another context. A completed response can still store its explicitly scoped receipt after sign-out.
5. Version conflicts retain the newer shared value and block dependent edits for review. Permanently invalid operations do not stop independent targets. Profile offers scoped pending export/discard. Lost responses reuse the same operation UUID.
6. Offline reload/foreground can restore saved memberships and raw snapshots with a restored SDK identity for seven days after verification. Selectable lists must have been opened and linked online. All-list saved snapshots support Hunt. Reconnection rechecks access; known authorization denial invalidates cached access rather than treating it as a network outage.

The server is the authorization authority. Offline caches cannot learn about immediate revocation. Sign-out clears active private views and recovery availability but does not erase local bytes. A browser profile owner or same-origin script can read its storage. Malformed journal JSON is preserved and blocks loading; it is never silently replaced. Quota errors preserve previous saves and do not prevent sign-out.

## Catalogue, images and imports

Configured search uses authenticated SQL over the shared catalogue (`catalog_search`, `catalog_index`). Hunt (`catalogue_hunt`) intersects requested lists with current membership and joins species/exact wants to the catalogue's cards. Normal configured search does not fetch upstream metadata. The index request expires after 60 seconds; visible online polling and foreground/search detect revision changes. Saved card IDs refresh in batches of 500 through `catalog_cards_by_external_ids`, then Hunt is invalidated. Metadata is shared, not private wishlist data.

Catalogue administration is separate from list ownership. The importer downloads all details in an English physical-set manifest, then publishes atomically after server consistency checks. It excludes Pocket. The server records source tcgdex, language en and imageRevision, retains disappeared cards as sourceListed false, and does not delete old wishlist references. Source consistency checks are not independent provenance verification.

Offline downloads gather wanted metadata across all accessible lists and imported sets, independently of Hunt exclusions. They do not download the entire global catalogue. Image binaries remain at source URLs and in browser caches. URL memories/pending requests distinguish source, language, URL and image revision; revision query parameters prevent stale scan reuse. URL memories expire after 30 days, cap at 5,000, and Profile can clear downloaded image caches. Image binaries otherwise rely on browser storage management.

CSV stays on-device; configured matching/saving needs a connection. Supported English rows must resolve uniquely; unsupported locales and ambiguous rows are reported. After selected-list pending sync finishes, an owner-only RPC validates catalogue identities and merges the complete CSV batch atomically. JSON v1/v2 imports use shared validation; configured replacement is one local batch of normal operations, not one server transaction. Backups exclude membership, invitations, notification drafts, catalogue metadata and scans.

Viewers can report a wanted copy without changing wants. Owner acceptance atomically updates the selected target and report outcome. Co-owner retries return the first decision. The inbox polls while visible and clears on account change. Social actions need a connection; drafts are not durably queued. Reopening Found creates a new submission identity, so it is not a durable retry after a decided report. See [social finds](SOCIAL_FINDS.md).

## Database boundaries

Since migrations 024 and 025 the data lives in the `wishlist`, `collection`, `catalog` and `accounts` schemas, which have no browser grants; the app reaches them through authenticated RPCs. The old public table names survive only as legacy-named functions and two read-only views. See the [data model](DATA_MODEL.md) for the tables.

| Tables / functions | Boundary |
| --- | --- |
| wishlist.list, member, invite | Owner-managed settings and sharing through `create_family_list`, `invite_list_member`, `get_list_sharing` and the other legacy-named RPCs (wrappers over `wishlist_*`). Current membership role, not historical owner_id, authorizes access. Invitations need a confirmed email. |
| wishlist.want, public.species_wants and public.exact_card_wants (views) | The views are member-filtered and read-only; owner-only priority, quantity and import RPCs write. Wants reference catalogue cards and subjects, so a card must exist in the shared catalogue. |
| wishlist.operation, collection.operation | Stable UUID retry results; no browser grants or automatic retention deletion. Receipts from before the cut-over are kept as `legacy:*` kinds. |
| collection.* | Member reads and revision-checked owner writes through the `collection_*` RPCs only. |
| catalog.* | Any authenticated account can read through the `catalog_*` RPCs; the catalogue administrator role (`accounts.app_role`, also visible as `private.catalogue_admins`) permits publication. |
| wishlist.find | No direct browser grants; scoped RPCs check sender/viewer or reviewer/owner access. Finds work for need, upgrade and collect wants. |
| private.test_pairs, private.test_sample_lists | Operator-only pairing; scoped status/reset RPCs for active pair members. Membership/invitation triggers isolate samples from other users and keep test identities out of real lists. |

The want functions take the same parent/membership locks and shared operation/list advisory locks as before (migration 009), now on the new tables; CSV and social acceptance use the same list-write locking. A trigger protects the final owner even during Auth-user deletion; deleting the parent list can still cascade. Legacy `create_shopping_list` was removed in migration 025; `create_family_list` has the same rules.

SQL accepts authenticated users with the required membership, not specifically Google identities. The UI exposes Google and a dedicated email/password test login. Password authentication is validated against the private tester registry on an ephemeral client before its session reaches the app. Switching uses explicit sign-out/sign-in; normal SDK session propagation across tabs remains. Invitations require confirmed email. Browser configuration contains only public URL/publishable key. Apply migrations 001–011 in order; never leave a deployment at the historical public schema 001. See [setup](SUPABASE_SETUP.md).

Migration 010 creates no accounts automatically. An operator pairs a fresh Auth user with an existing authorized tester. Sample creation/reset requires an active pair and the current run UUID; it selects an existing English Pokémon card and replaces only registered sample lists with new UUIDs. Ordinary owner/viewer memberships drive both directions of Hunt finds. Old queues/receipts cannot target the fresh lists. `list_my_lists_v3` includes a server-controlled sample flag; legacy local wants are never claimed by samples. See [test account lifecycle and acceptance](TEST_ACCOUNT.md).

## Device storage

| Store | Scope and retention |
| --- | --- |
| dex-hunt-sync-v2 batch/receipt keys | Account/list-bound operation payloads; completed batches compacted, small replay markers retained. |
| v2 account/selected/linked/snapshot keys | Per-user membership verification, selected list and per-user/list raw snapshots. |
| v2 backups keys | Five newly managed recovery copies per account/list; legacy backups preserved and filtered. |
| dex-hunt-sync-v1 and legacy backups | Preserved during migration; late older-client operations remain discoverable. |
| dex-hunt-wants-v1 keys / extras | Legacy local lists and first-context claiming. Configured current display is projected from sync storage. |
| collection-v2 suffix | Atomic local-only collection snapshot, with legacy wants/extras fallback. |
| Supabase SDK storage | Persistent Auth session, managed by SDK; local-scope sign-out. |
| IndexedDB pokedex-hunt-v1 | Shared metadata snapshot and catalogue revision, no private list IDs/wants. |
| dex-hunt-image-urls-v3 | Shared successful URL memories keyed by metadata identity; 30-day/5,000-entry retention. |
| Cache Storage | Shell v25, SDK runtime v1, image v3/v2 fallback. Old shell versions removed on activation. |
| Preferences and memory | Device CSV finish preference; per-account session Hunt exclusions, transient search/social dialogs. |

Replay markers and server ledgers intentionally grow; deleting them without an operation-expiry protocol can break retry safety. [Remediation](AUDIT_REMEDIATION.md) records compaction measurements and remaining operational limits. User JSON exports remain the portable recovery mechanism; persistent-storage permission only reduces eviction risk.
