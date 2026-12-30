# Architecture — 0.13.19

Current repository reference, updated 2026-12-23. The [historical audit](ARCHITECTURE_AUDIT.md) describes the 0.9 baseline; [remediation](AUDIT_REMEDIATION.md) records the 0.10.0 changes. For orientation start with the [project guide](PROJECT_GUIDE.md); for what each screen does see [FEATURES.md](FEATURES.md); for tables and RPCs see [DATA_MODEL.md](DATA_MODEL.md).

## Runtime and modules

The app is static HTML/CSS and browser ES modules, with no build step or runtime npm bundle. It uses the pinned Supabase browser SDK, Google Auth and public-key/session RPCs, and needs its public configuration (`config.js`): without it the page shows a setup message and nothing else (there is no local-only mode any more). Development-only PostgreSQL packages support isolated SQL testing.

| Module | Responsibility |
| --- | --- |
| app.js / index.html / style.css | Main DOM controller: game picker and tab routing (`#game/tab`), Pokémon lists and wants, Hunt, Profile, search dialogs, backups, offline downloads. |
| collection.js | Shared Pokémon target identity, validation, JSON decoding and merge rules. |
| sync-core.js (facade), sync-state.js, sync-storage.js, sync-engine.js, supabase-sync.js | Offline-first sync of Pokémon wishlists: raw conversion and tombstones, immutable batch/receipt journal, session/membership lifecycle, queue/retry/conflicts, Supabase SDK adapter. |
| list-sharing.js, social-finds.js | Pokémon list sharing dialogs; finder submissions, owner review, inbox and feedback. |
| test-auth.js / test-accounts.js | Restricted password-session validation, paired tester status and sample creation/reset UI. |
| catalog-api.js | Validated client for the catalogue read RPCs (`catalog_search`, `catalog_cards_by_ids`, `catalog_subjects`, …). |
| catalog-pokemon.js / catalog-pokemon-read.js | TCGdex card/set → `catalog_import_set` records (pure); catalogue index/cards → the shapes the Pokémon screens use (card keeps its TCGdex ID as `id`, catalogue ID as `uuid`). |
| catalog-lorcana.js / catalog-admin.js | LorcanaJSON → per-set import batches (pure); the Card database administration panel. |
| catalog-pack.js | Catalogue packs (pure): validation, import planning, record conversion, `buildPack` (PTCG-database), `buildDexPack` (DexTCG export) and the TCGCSV matching/enrichment logic. Used by the browser and by `scripts/`. |
| shared-catalogue.js | Pokémon catalogue index/search/Hunt client, language catalogues, and the administrator importers (TCGdex per language, pack upload with retries and resume). |
| catalog-search.js, catalogue-cache.js | Catalogue discovery/search over the index; expiring index requests, revision refresh batches, metadata merge. |
| model.js, database.js | Catalogue model (species parsing, filtering, matching) and IndexedDB snapshot for offline metadata. |
| images.js / image-policy.js | Scan resolution/cache management; source/language/revision identity of image URLs. |
| pokemon-species.js / pokemon-species-core.js, pokemon-decks.js / pokemon-deck-builder.js / pokemon-deck-core.js, pokemon-tile.js | Pokémon Characters (species) and Decks views of both tabs: the species list and page, the gallery, deck page and builder dialog; the cores (species search and sort, copy limits, completion, cover, text list) are pure. They share one card object per card with `pokemon-collection.js`, which also hosts the views (`lorcana-views.js` serves both games). |
| pokemon-collection.js / pokemon-collection-core.js | Pokémon Collection tab; core holds finish mapping, import planning (`planOwned`, skip reasons, idle rows), backup v2 and exports (pure). |
| dextcg-core.js / dextcg-import.js | DexTCG CSV parsing and matching (pure): English by set name + number + name, other languages by set code/alias + number narrowed by printed total, plus the older-set fallbacks; popup for the wishlist import. |
| collection-sharing.js | Collection picker, create, rename and sharing dialogs shared by both games (elements found by id prefix). |
| lorcana.js / lorcana-core.js / lorcana-storage.js / lorcana-collections.js / lorcana-catalogue.js | Lorcana collection screen, Dreamborn CSV exchange and backups, scoped snapshots, collection list cache, revision-keyed catalogue snapshot. |
| lorcana-lists.js / lorcana-wishlists.js / lorcana-hunt.js | Lorcana wishlists (screen and RPC helpers) and Hunt. |
| data/lorcana-en.json / scripts/update-lorcana.mjs | English Lorcana snapshot used by the deck tooling and tests (not shipped to the browser) and its refresh utility. |
| sw.js | Offline shell (`dex-hunt-shell-vNN`, advanced by the version script) including cached pinned SDK graph and image request lookup. |
| scripts/ | `serve.mjs` dev server, `bump-version.mjs`, `check-static.mjs`, `test-unit.mjs`, `test-database.mjs` (+ per-domain SQL suites), `build-catalogue-pack.mjs`, `build-dextcg-pack.mjs`, `audit-sync.mjs`. |

Pure logic is kept out of DOM controllers (`*-core.js`, `catalog-pack.js`, `dextcg-core.js`) so it is unit-tested directly; controllers are tested with a small fake DOM. The main controller `app.js` remains substantial; the game-specific screens were added as separate modules.

## Identity and quantities

**Database identity.** Everything is keyed by internal UUIDs. A card is one language-specific printing; provider IDs (`externalId`) are attributes, with old IDs kept resolvable through `catalog.card_alias`. The Pokémon screens still pass the TCGdex card ID where wants, offline queues and backups need a stable external identity, and the server resolves it. Lorcana backups keep `lorcana:lorcanajson:en:N` IDs, mapped through aliases.

**Pokémon wants.** Species wants use list UUID plus National Pokédex number. Exact wants use list UUID, stable card ID, language and variant. One target has one priority (Need = red, Upgrade = orange) and 0–999 outstanding copies; `standard` variant means Any finish. A card matching both species and exact targets presents distinct actions. In the database these are `wishlist.want` rows (mode `need`/`upgrade`, quantity, subject or card target) behind the legacy-named RPCs.

**Lorcana and collections.** Owned copies are `collection.item` rows (card + finish + quantity, 0–9999), editable by owners and readable by viewers; `collection_adjust_item` is additive and idempotent per operation, `collection_set_items` sets or replaces against a loaded revision (a concurrent edit fails with a serialization error). Lorcana wishlist wants may target a card, a subject (character), a trait (ink, card type, subtype) or a set, with modes need / upgrade / collect. See the [Lorcana guide](LORCANA.md).

Rows at zero quantity remain tombstones with priority/quantity versions. Raw snapshots preserve them; visible projections hide them. Priority edits use expected versions, quantity deltas use stable operation UUIDs, and dependencies carry an acknowledged priority version to later edits. First-connect/JSON merges prefer red and maximum quantities; CSV imports retain existing outstanding priority and maximum quantities.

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

Catalogue administration is separate from list ownership (role `catalog_admin` in `accounts.app_role`). All publication goes through one RPC, `catalog_import_set(game, provider, language, set, cards, expected_ids)`, which is atomic per set (up to 3,000 cards), idempotent, never deletes (cards that disappear upstream become `source_listed = false`) and resolves rarities through `rarity_alias(provider, raw)` before falling back to a new *unreviewed* tier. Sources feeding it:

| Provider | Languages | Path |
| --- | --- | --- |
| `tcgdex` | en, ja, zh-cn, zh-tw, ko, fr, de, es, it, pt, nl | Browser importer in Profile (`shared-catalogue.js`): downloads every card of a set's manifest, then publishes; Pocket sets excluded. Must run where `api.tcgdex.net` is reachable. |
| `ptcgdb` | ja, zh-tw | **Pack** built offline from the open PTCG-database by `scripts/build-catalogue-pack.mjs`, uploaded in Profile. |
| `dextcg` | any | **Pack** built offline from a DexTCG export and an import report by `scripts/build-dextcg-pack.mjs`; optional `--tcgcsv` completes sets from TCGplayer's dump, `--supplement` adds small gap sets. |
| `lorcanajson` | en | LorcanaJSON file chosen in the Card database administration panel (`catalog-lorcana.js`). |

A pack (`pokedex-hunt-catalogue-pack` v1) is validated again in the browser (`catalog-pack.js`), planned against the sets already in the catalogue (another provider's set is never replaced; a supplement is the one exception) and published set by set with three retries. Each language is a separate catalogue: its own sets and cards with its own names; species names stay English. IDs of non-English cards carry a language prefix in their aliases so they cannot collide.

Configured Pokémon search and the Collection tab read the catalogue only through RPCs (`catalog_index`, `catalog_search`, `collection_search`); the index carries each set's provider and aliases so import matching can use them. The server records the provider, language and `imageRevision` of what it publishes. Source consistency checks are not independent provenance verification.

Offline downloads gather wanted metadata across all accessible lists and imported sets, independently of Hunt exclusions. They do not download the entire global catalogue. Image binaries remain at source URLs and in browser caches. URL memories/pending requests distinguish source, language, URL and image revision; revision query parameters prevent stale scan reuse. URL memories expire after 30 days, cap at 5,000, and Profile can clear downloaded image caches. Image binaries otherwise rely on browser storage management.

CSV stays on-device; configured matching/saving needs a connection. The **wishlist import** resolves English rows uniquely (set by name, card by number and name), and an owner-only RPC validates catalogue identities and merges the complete batch atomically. The **owned-copies import** (`dextcg-core.js` → `pokemon-collection-core.js`) reads the Quantity column across languages (set code or alias, then number narrowed by printed total, then the documented older-set fallbacks), plans per card finish (set or add, finish mode match/strict/ignore) and saves changed finishes in blocks of 5,000 with `collection_set_items` against the previewed revision; rows that cannot be matched are reported, never guessed. JSON v1/v2 imports use shared validation; configured replacement is one local batch of normal operations, not one server transaction. Backups exclude membership, invitations, notification drafts, catalogue metadata and scans.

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

SQL accepts authenticated users with the required membership, not specifically Google identities. The UI exposes Google and a dedicated email/password test login. Password authentication is validated against the private tester registry on an ephemeral client before its session reaches the app. Switching uses explicit sign-out/sign-in; normal SDK session propagation across tabs remains. Invitations require confirmed email. Browser configuration contains only public URL/publishable key. Apply migrations 001–031 in order; never leave a deployment at the historical public schema 001. See [setup](SUPABASE_SETUP.md).

Migration 010 creates no accounts automatically. An operator pairs a fresh Auth user with an existing authorized tester. Sample creation/reset requires an active pair and the current run UUID; it selects an existing English Pokémon card and replaces only registered sample lists with new UUIDs. Ordinary owner/viewer memberships drive both directions of Hunt finds. Old queues/receipts cannot target the fresh lists. `list_my_lists_v3` includes a server-controlled sample flag; legacy local wants are never claimed by samples. See [test account lifecycle and acceptance](TEST_ACCOUNT.md).

## Device storage

| Store | Scope and retention |
| --- | --- |
| dex-hunt-sync-v2 batch/receipt keys | Account/list-bound operation payloads; completed batches compacted, small replay markers retained. |
| v2 account/selected/linked/snapshot keys | Per-user membership verification, selected list and per-user/list raw snapshots. |
| v2 backups keys | Five newly managed recovery copies per account/list; legacy backups preserved and filtered. |
| dex-hunt-sync-v1 and legacy backups | Preserved during migration; late older-client operations remain discoverable. |
| dex-hunt-wants-v1 keys / extras | Legacy local lists and first-context claiming. Configured current display is projected from sync storage. |
| collection-v2 suffix | Older device-side wants snapshot, still read by the legacy Pokémon sync engine. |
| Supabase SDK storage | Persistent Auth session, managed by SDK; local-scope sign-out. |
| IndexedDB pokedex-hunt-v1 | Shared metadata snapshot and catalogue revision, no private list IDs/wants. |
| Lorcana and collection caches | `localStorage`: per-account collection lists and recently read collection snapshots (seven-day expiry, hidden on sign-out), selected collection and Lorcana Hunt wishlist choice. Cache Storage: the revision-keyed Lorcana catalogue snapshot. |
| dex-hunt-image-urls-v3 | Shared successful URL memories keyed by metadata identity; 30-day/5,000-entry retention. |
| Cache Storage | App shell (`dex-hunt-shell-vNN`), SDK runtime v1, images v3 with v2 fallback. Old shell versions are removed on activation. |
| Preferences and memory | Device CSV finish preference; per-account session Hunt exclusions, transient search/social dialogs. |

Replay markers and server ledgers intentionally grow; deleting them without an operation-expiry protocol can break retry safety. [Remediation](AUDIT_REMEDIATION.md) records compaction measurements and remaining operational limits. User JSON exports remain the portable recovery mechanism; persistent-storage permission only reduces eviction risk.
