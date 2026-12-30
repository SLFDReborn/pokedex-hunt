# Project guide — start here

This page is the entry point for anyone (human or AI assistant) picking up TCG Hunt. It says what the app is, how it is built and run, how changes are made, what state everything is in, and which traps have already cost time. Read it first; follow the links for depth. Current version: **0.14.0** (2026-12-23).

## 1. What the app is

A mobile-first, installable (PWA) companion for **trading-card collectors**, built for a family (David, Arwen and friends):

- **Pokémon**: shared wishlists ("Need" a species or an exact card, "Upgrade" to a better copy), a **Hunt** mode for shopping at a card shop or fair, a **Collection** of owned copies per finish, in several card languages, imports from DexTCG.
- **Disney Lorcana**: owned collection (regular and foil), wishlists of cards, characters, sets and inks (Need / Upgrade / Collect), Hunt, Dreamborn import/export.
- **Shared by both**: accounts (Google), shareable collections and wishlists (owner / viewer), "I found one for you" notifications, an administrator-managed card catalogue in the database.

The feature-by-feature description, including how everything looks, is in [FEATURES.md](FEATURES.md).

## 2. Technology and hosting

| Layer | Choice |
| --- | --- |
| Client | Static HTML/CSS and browser ES modules in the repository root. **No build step, no bundler, no runtime npm dependencies.** Served by GitHub Pages; locally by `node scripts/serve.mjs`. |
| Backend | One Supabase project: Postgres with row-level security, Google Auth, and **RPC functions only** (the domain schemas have no browser grants). Schema changes are SQL files in `supabase/migrations/`. |
| Offline | Service worker `sw.js` (app shell), IndexedDB (catalogue snapshot), `localStorage` (sync journal, snapshots). Details in [ARCHITECTURE.md](ARCHITECTURE.md). |
| Card data | TCGdex (Pokémon, many languages), PTCG-database (older Japanese), DexTCG-built and TCGplayer/TCGCSV packs (gaps), PokéAPI (species names), LorcanaJSON (Lorcana). `scripts/build-variant-links.mjs` (Lorcana art groups checked against the images; needs Python + Pillow), `scripts/build-image-supplement.mjs` (images for cards TCGdex lacks, TCGplayer + pokemontcg.io; needs a User-Agent for tcgcsv.com). See [SHARED_CATALOGUE.md](SHARED_CATALOGUE.md). |
| Tests | Node's built-in test runner for units, a static checker, and an isolated embedded PostgreSQL for SQL integration tests. |

`config.js` holds only the public Supabase URL and publishable key. **Never** put a service-role key, DB password or any secret in the repository.

## 3. Repository map

```text
index.html, style.css, app.js     shell, styling, main DOM controller (Pokémon lists, Hunt, Profile, routing)
sw.js                             offline shell (every root module must be listed here)
config.js                         public Supabase configuration
── identity, sync, storage
collection.js                     target identity, validation, merge rules for Pokémon wants
sync-core/-state/-storage/-engine.js, supabase-sync.js    offline-first sync of Pokémon wishlists
list-sharing.js, social-finds.js  sharing dialogs, Hunt finds inbox
test-auth.js, test-accounts.js    restricted test identity and sample wishlists
── catalogue (shared database)
catalog-api.js                    validated client for the catalogue RPCs
catalog-pokemon.js / catalog-pokemon-read.js   TCGdex → import records / catalogue → screen shapes
catalog-lorcana.js, catalog-admin.js           LorcanaJSON → import batches / admin panel
catalog-pack.js                   catalogue packs: validation, planning, DexTCG and TCGCSV logic (pure)
catalog-search.js, shared-catalogue.js, catalogue-cache.js   search/Hunt, administrator importer, caches
model.js, database.js, images.js, image-policy.js            local catalogue model, IndexedDB, scans
── Pokémon collection and imports
pokemon-collection.js / -core.js  Collection tab, finishes, import plan, exports
dextcg-core.js, dextcg-import.js  DexTCG CSV parser/matcher (pure) and wishlist-import popup
collection-sharing.js             collection picker/sharing shared by both games
card-detail.js, multiselect.js      card popup (details, copies, add to list) and the Hunt list multiselect, shared by both games
── Lorcana
lorcana.js / -core.js / -storage.js / -collections.js / -catalogue.js   collection screen, Dreamborn CSV, snapshots
lorcana-lists.js / -wishlists.js / -hunt.js                           wishlists, RPC helpers, Hunt
data/lorcana-en.json              English catalogue snapshot for deck tooling and tests (not shipped)
supabase/migrations/              ordered SQL history (001–032)
supabase/scripts/                 read-only diagnostics and one manual reset script for the SQL editor
scripts/                          dev server, version bump, static checks, SQL test harness, pack builders
test/                             unit tests and fixtures
docs/                             all documentation
```

## 4. Daily commands

```sh
npm start              # dev server on http://127.0.0.1:4173/
npm run check          # static checks: syntax, DOM ids, shell assets, doc links
npm test               # unit tests (144)
npm run test:db        # isolated PostgreSQL, full migration chain (93 checks); needs `npm ci` once
npm run version:set -- 0.14.1     # set the version everywhere (see §5)
```

Pack builders (run on any machine that can reach GitHub or tcgcsv.com): `scripts/build-catalogue-pack.mjs` (PTCG-database → Japanese/Traditional Chinese pack) and `scripts/build-dextcg-pack.mjs` (DexTCG export + import report → gap packs, optional `--tcgcsv`, `--supplement`). `scripts/build-variant-links.mjs` (Lorcana art groups checked against the images; needs Python + Pillow), `scripts/build-image-supplement.mjs` (images for cards TCGdex lacks, TCGplayer + pokemontcg.io; needs a User-Agent for tcgcsv.com). See [SHARED_CATALOGUE.md](SHARED_CATALOGUE.md).

## 5. How changes are made (working agreements)

1. **Every change bumps the version**: `node scripts/bump-version.mjs X.Y.Z`. It updates `package.json`, the lock file, every `?v=` suffix, the header version and advances the service-worker cache name. Patch releases are small; the minor number moves with a feature stage.
2. **David commits and pushes himself.** Propose a commit message ("0.14.0 - Short summary"); do not commit unless asked.
3. **David applies migrations by hand** in the Supabase SQL editor. Say which migration must be applied and when (before or after deploying). **Applied migrations are never edited**: fixes go into a new migration with the next number (`2026122100NN_name.sql`).
4. **Verify before saying "done"**: `npm run check`, `npm test`, and `npm run test:db` when SQL changed. Interactive browser acceptance on a phone remains with David.
5. **Docs move with code.** Update the doc that owns the topic (table in §8) and add a line to [CHANGELOG.md](CHANGELOG.md).
6. **Style:** vanilla ES modules; pure logic lives in `*-core.js`-style modules so it can be unit-tested without a DOM; comments only where something is not obvious; no markdown planning files in the repository.
7. **Adding a root module** means: list it in `sw.js` (the bump script versions files, it does not discover new ones), and every `$('id')` it uses must exist in `index.html` (`check-static` enforces this).

## 6. Current state

**Database.** Migrations 001–031 exist; David has applied them through 031; **032 (all-language browsing) still has to be applied before deploying 0.14.0**. The model is the multi-game design in [DATA_MODEL.md](DATA_MODEL.md): four schemas (`catalog`, `collection`, `wishlist`, `accounts`) and legacy-named RPC wrappers that the Pokémon wishlist screens still call.

**Catalogue content (as last measured on the live project).**

| Language | Provider | Sets | Cards |
| --- | --- | --- | --- |
| English | TCGdex | 201 | 21,322 |
| Japanese | TCGdex | 124 | 13,361 |
| Japanese | PTCG-database pack | 210 | 10,766 |
| Simplified Chinese | TCGdex | 8 | — |
| English / Japanese / Simplified Chinese | DexTCG-built packs (many completed from TCGCSV) | 21 / 52 / 27 plus small supplements | ≈ 330 / 2,000 / 206 |
| Lorcana (English) | LorcanaJSON | 17 | 3,556 printings |

**DexTCG import.** David's export (10,978 rows, 6,308 owned rows) imports completely: every owned row matches a catalogue card; 154 rows are flagged "Approximated" (Start Deck 100 twin printings, old numberless sets matched by Pokémon, 30th Celebration basic energies).

**Not done / not verified:** phone/browser acceptance of the newest screens, Dreamborn-side import preview, offline queue for collections (collection edits need a connection), email or push notifications, binders and decks. See [ROADMAP.md](ROADMAP.md).

## 7. Environment notes and gotchas

- **Windows + PowerShell.** On David's machine Node is not on `PATH`; it ships in a Python wheel: put `C:\Users\QTD0593\AppData\Roaming\Python\Python314\site-packages\nodejs_wheel` on `PATH` for the session. Paths with spaces need embedded quotes with `Start-Process -ArgumentList`.
- **Corporate network.** `api.tcgdex.net` is blocked, so TCGdex imports are run from David's phone, not from this machine. `github.com` and `tcgcsv.com` work (Node `fetch` needs `NODE_USE_ENV_PROXY=1`). A 502 on `git push` has been a stuck local proxy (Proxydetox on `localhost:3128` after a VPN reconnect): restart it with `& "$env:LOCALAPPDATA\Proxydetox\manual_restart.ps1"`.
- **DB tests** use embedded PostgreSQL under `.tmp/`; delete `.tmp` before and after a run. `catalog_collection_create` caps an owner at 20 collections, so SQL tests use the second user (bob) for throw-away collections.
- **DexTCG files** are `;`-separated **UTF-16LE with BOM**. Scripts must decode that; the importer does.
- **Reading the PTCG-database checkout** (24,000 small files) is very slow the first time because of antivirus scanning (about ten minutes).
- **A failed pack set leaves no trace** in `catalog.import_run` (its transaction rolls back); the admin panel's status text is the only record. Importing the same pack again resumes.
- **Test harness quirks:** the fake DOM's `select.value` does not update by itself; the importer lowercases variant labels; new optional fields on index/card objects are only added when non-empty so existing `deepEqual` tests stay stable.
- Editing in PowerShell: create and edit files with the editor tools; if a script must rewrite text, read and write UTF-8 without BOM and beware CRLF when matching substrings.

## 8. Where each topic is documented

| Topic | Document |
| --- | --- |
| Every feature and how it looks | [FEATURES.md](FEATURES.md) |
| Version history | [CHANGELOG.md](CHANGELOG.md) |
| Plans, open ideas, known limits | [ROADMAP.md](ROADMAP.md) |
| Modules, sync, offline, security boundaries | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Database design, tables, RPCs, implementation status per migration | [DATA_MODEL.md](DATA_MODEL.md) |
| Supabase project setup, migration order, cut-over | [SUPABASE_SETUP.md](SUPABASE_SETUP.md) |
| Catalogue administration, languages, packs, TCGdex/PTCG-database/DexTCG/TCGCSV sources | [SHARED_CATALOGUE.md](SHARED_CATALOGUE.md) |
| DexTCG imports (wishlist and owned copies), matching rules | [DEXTCG_IMPORT.md](DEXTCG_IMPORT.md) |
| Lorcana (collection, wishlists, Hunt, Dreamborn, catalogue admin) | [LORCANA.md](LORCANA.md) |
| Finds between viewers and owners | [SOCIAL_FINDS.md](SOCIAL_FINDS.md) |
| Test identity and sample wishlists | [TEST_ACCOUNT.md](TEST_ACCOUNT.md) |
| Data contracts of the original sync design (historical in parts) | [DATA_CONTRACTS.md](DATA_CONTRACTS.md) |
| Original audit and its remediation (historical) | [ARCHITECTURE_AUDIT.md](ARCHITECTURE_AUDIT.md), [AUDIT_REMEDIATION.md](AUDIT_REMEDIATION.md) |
| Third-party data and licences | [../THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) |

## 9. Glossary

- **Game**: Pokémon or Disney Lorcana; data, not code (`catalog.game`).
- **Provider**: where a set or card came from (`tcgdex`, `ptcgdb`, `dextcg`, `lorcanajson`). Provider IDs are attributes; the app keys everything on internal UUIDs.
- **Card**: one language-specific printing. A reprint, a promo and a Japanese print are different cards.
- **Finish**: how a printing looks (normal, reverse holo, holo, 1st edition, foil, …). Owned copies are counted per card and finish.
- **Collection**: the copies a group owns (owner/viewer sharing); not tied to a game. **Wishlist**: what a list is looking for; belongs to one game and may be linked to a collection to compare against.
- **Need / Upgrade / Collect**: need one (any finish unless chosen), want another or better copy even if one is owned, want every matching card (what you lack appears in Hunt).
- **Hunt**: the shopping view showing what the selected wishlists still look for; **Found / Got it** records it.
- **Pack**: a JSON catalogue file uploaded by an administrator to add sets TCGdex lacks. **Supplement**: a small pack set holding only cards a source set lacks.
- **DexTCG**: the collection app whose CSV export David imports; **TCGCSV**: a daily dump of TCGplayer's catalogue used to complete packs.
- **Catalogue administrator**: an account with the `catalog_admin` role in `accounts.app_role`; the only role that can publish catalogue data.
