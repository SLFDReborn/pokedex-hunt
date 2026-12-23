# Changelog

Newest first. Version numbers follow `npm run version:set`; several patch versions are often committed together. "Migration" means a SQL file in `supabase/migrations/` that David applies by hand (see [SUPABASE_SETUP.md](SUPABASE_SETUP.md)).

## 0.14 — TCG Hunt: redesigned shell

### 0.14.4 · 2026-12-23
- Image supplement for vintage Japanese sets without printed card numbers (Pokémon Card Game, Neo, VS, PCG3): Pokémon cards are matched to TCGplayer products by species, HP, type and stage. Japanese coverage of the missing images is now 97% (was 89%).

### 0.14.3 · 2026-12-23
- Image supplement matching goes further: sets whose code is not a TCGplayer abbreviation are matched by release date and card numbers, trainer kits by number and card name, with safeguards against borrowing another set's group. Coverage of the missing images: Japanese 89% (was 70%), English 82% (was 53%).

### 0.14.2 · 2026-12-23
- **Image supplements:** `scripts/build-image-supplement.mjs` fills in images for cards TCGdex has none for (70% of Japanese, 7% of English) from TCGplayer (set code + number) and, for English, pokemontcg.io; a new admin upload (Profile → Shared catalogue administration → Image supplement) applies it with `catalog_set_images` and never replaces an existing image. **Migration 033.** The card popup now loads the large image of TCGplayer and pokemontcg.io sources.

### 0.14.1 · 2026-12-23
- Long card lists load the next batch automatically while you scroll (Database, Collection, both Hunts) through `auto-more.js`; "Show more cards" remains as a fallback. The Pokémon Database and Collection now load 48 cards per batch instead of 24.

### 0.14.0 · 2026-12-23
- **Migration 032** (apply before deploying): `collection_search` accepts `p_language = null` (all languages), lists oldest set first then by card number, and the text search also matches franchise and character labels in any language; `catalog_snapshot` adds `releaseDate`, `franchise`, `kind` and `subtypes`.
- **Renamed to TCG Hunt** with a new logo (`icon.svg`, `icon192.png`, `icon512.png`, manifest). The version moved to the footer.
- **Fixed top bar** with the logo, the name and two game icons (Pokémon, Lorcana) replacing the game dropdown, the hero banner and the per-page headings.
- **Tabs:** Database (all cards; owned in colour, others greyscale, "N copies owned"), Collection (owned cards only), Lists, Hunt, Profile. New `card-detail.js` popup: card details, copies per finish (changed only here), remove, and Add to list. Both games use the same browse screen; collection picker, sharing, import and export moved under **Manage…**.
- **Languages and order:** Pokémon Database/Collection show every language by default (language filter, energy-type filter added); cards sort by set release date, then card number. Lorcana gets ink and rarity filters and a franchise/character search.
- **Hunt:** new `multiselect.js` used for both games to choose the lists; replaces the Pokémon checkbox panel and the Lorcana checkbox row.
- **Lists:** the list header is one line with "Edit or change list/wishlist" opening the picker, creation and settings; Profile backups and the offline database are collapsed.
- Lorcana catalogue cache key is now `lorcana:en:v2`; the full card (cost, text, illustrator) is fetched when its popup opens.

## 0.13 — one multi-game, multilingual database model

### 0.13.19 · 2026-12-23
- DexTCG owned import ignores `smart` (and `deck`) folder rows quietly instead of reporting "Unsupported locale". With 0.13.18 every owned row of David's export now resolves.

### 0.13.18
- Older and special sets: two catalogue sets that share a DexTCG code (Emerald Break `XY6` / `XY6-B`) are told apart by their cards; twin printings under one number (Start Deck 100) resolve to the first; 30th Celebration basic energies match the set's unnumbered energies; numberless Diamond & Pearl–era sets match by Pokémon species. All such rows are flagged "Approximated".
- **Supplement sets** (`build-dextcg-pack.mjs --supplement`): small packs with only the cards a source set lacks, imported next to that set and used only when the original cannot match.
- `supabase/scripts/check_set_by_name.sql` to locate a set in any provider/language.

### 0.13.17
- `build-dextcg-pack.mjs --tcgcsv --cache <dir>`: completes English and Japanese gap sets with all their cards, rarities and images from TCGCSV (TCGplayer's dump), accepting a group only when most of the export's cards verify against it. Attribution in `THIRD_PARTY_NOTICES.md`.

### 0.13.16 · migration 031
- Provider `dextcg` and `scripts/build-dextcg-pack.mjs`: packs built from a DexTCG export plus its import report, for products no source carries (Half Decks, Energies, Battle Academy, special Japanese products, Simplified Chinese).

### 0.13.15
- English cards whose names differ between sources but whose number is unique in the set now match ("Approximated: Matched by number").

### 0.13.14
- Pack import resilience: three attempts per set, resume semantics (sets already imported with all their cards are skipped; a checkbox forces refresh), `check_pack_import.sql`.

### 0.13.13
- Finish handling: **Match** mode approximates unknown or unlisted finishes (flagged "Approximated"), **Strict** skips them. The preview separates idle rows (Quantity 0, placeholders, deck rows) from real problems and lists the top skip reasons.

### 0.13.12 · migration 030
- **Second Pokémon data source.** Catalogue packs (`pokedex-hunt-catalogue-pack`), provider `ptcgdb` built from the open PTCG-database project by `scripts/build-catalogue-pack.mjs` (329 Japanese sets, 24,039 cards, 210 of them not in TCGdex). Japanese rarity symbols mapped to rarity tiers; `catalog_index` returns each set's provider and aliases.

### 0.13.11
- **Languages.** Admin language selector (English, Japanese, Chinese, Korean, French, German, Spanish, Italian, Portuguese, Dutch); each language is a separate catalogue. Collection backups v2 carry a language per entry. DexTCG Locale selects the catalogue language; sets match by code (`jpn_sv1a` → `SV1a`) and cards by number, narrowed by printed total. `validate_catalogue_languages.sql`.

### 0.13.10
- DexTCG owned import understands its mixed row types (collection / standard / deck / smart / placeholder), finish labels and "set not found" causes. `validate_catalogue.sql`.

### 0.13.9
- Large collections: 200,000 rows and 40 MB per file, saved in blocks of 5,000, preview limited to the first 1,000 rows (skipped first).

### 0.13.8 · migration 029
- **Pokémon Collection tab**: owned copies per finish in the shared collections, server-side `collection_search`, spreadsheet and JSON backup export, DexTCG import of owned copies, **set or add** modes in both games' imports, `collection-sharing.js` extracted from Lorcana. Lorcana saves only changed finishes.

### 0.13.7 · migration 028
- **Lorcana Hunt**: Need/Upgrade/Collect remaining counts, "Got it", finds from viewers, inbox.

### 0.13.6 · migrations 026, 027
- **Lorcana wishlists**: lists belong to one game; wants for cards, characters, sets, inks and card types; representative images for subjects without artwork.

### 0.13.5 · migration 025
- Clean-up: legacy tables, the legacy catalogue copy, the mirror and old functions are deleted (guarded, irreversible).

### 0.13.4 · migration 024
- **Cut-over.** Lists, sharing, wants, finds and Hunt run on the new `wishlist` schema behind unchanged function names; compatibility views keep old reads working; finds also work for Collect wants.

### 0.13.3 · migration 023
- Pokémon search, set/species index and saved-card refresh read the multi-game catalogue; rarity-group and card-type filters.

### 0.13.2
- Tabs for Lorcana and Pokémon (Collection, Manage lists, Hunt, Profile) with a game picker and routes.

### 0.13.1 · migration 022
- Lorcana screens read the catalogue from the database and work on shareable **collections** (picker, create, rename, members).

### 0.13.0 · migrations 012–021
- Foundations of the new model ([DATA_MODEL.md](DATA_MODEL.md)): `catalog` (games, providers, languages, sets, cards, finishes, rarities, subjects, traits), `accounts` (profiles, roles), catalogue read API, `wishlist` and `collection` schemas with Need/Upgrade/Collect, a repeatable mirror of the legacy data with reconciliation, and the **Card database administration** panel for Lorcana sets.

## 0.12 — Lorcana
- **0.12.1** (2026-12-21): cached/offline start no longer shows a misleading list-members error.
- **0.12.0** (2026-12-21) · migration 011: Disney Lorcana inventory with regular/foil counts, Dreamborn CSV import/export, JSON backups, bundled English catalogue (3,556 printings).

## 0.11 — test identity
- **0.11.0** (2026-12-19) · migration 010: restricted e-mail/password tester paired with a Google user, two resettable `[TEST]` wishlists.

## 0.10 — audit remediation
- **0.10.0** (2026-12-19) · migration 009: account-scoped recovery, offline snapshots, concurrent-tab queues, quantity-preserving merges, catalogue/image refresh, the SQL test harness. See [AUDIT_REMEDIATION.md](AUDIT_REMEDIATION.md).

## 0.9 — social finds and DexTCG wishlist import
- **0.9.2** (2026-12-16): optional "Ignore variants — accept any finish" (default on); list reset script.
- **0.9.1**: finishes of one card grouped under one tile in Manage lists.
- **0.9.0** · migration 008: DexTCG CSV import of missing copies.
- **0.8.0** · migration 007: social finds (viewer reports, owner accept/decline, inbox with badge); committed together with 0.9.0.

## 0.7 – 0.4 — sharing and the shared catalogue
- **0.7.0** (2026-12-13) · migration 006: shared Supabase catalogue of English sets and cards, SQL card search and Hunt queries, catalogue administration.
- **0.6.x** (2026-12-12/13): redesigned interface, bottom navigation, separate Pokémon and Cards tabs, two-step Hunt with a Found button.
- **0.5.0** · migration 005: multiple lists, list markers, co-owners.
- **0.4.x** · migration 004: exact-card wants and quantities.

## 0.3 – 0.1 — foundations
- **0.3.x** · migrations 002, 003: Google sign-in and private family lists.
- **0.2.0** · migration 001: Supabase integration (shared species wants).
- **0.1.x** (2026-12-11): the local Pokédex want list: red = missing, orange = upgrade, scans, placeholders, JSON backup.
