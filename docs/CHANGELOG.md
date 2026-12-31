# Changelog

Newest first. Version numbers follow `npm run version:set`; several patch versions are often committed together. "Migration" means a SQL file in `supabase/migrations/` that David applies by hand (see [SUPABASE_SETUP.md](SUPABASE_SETUP.md)).

## Unreleased: Pokedex completion, phases 1 to 4 (database and screens), version 0.28.0

**Apply migrations 040 to 046 in order**, then see [SUPABASE_SETUP.md](SUPABASE_SETUP.md) for the order of the operator steps (reservations on, cutover last).
- Migration 046 fixes Hunt failing with "cannot execute CREATE TABLE in a read-only transaction" (the Hunt functions must be volatile because the coverage engine uses temporary tables).
- **Local-only mode is gone.** The app needs its Supabase configuration and an account; without `config.js` it shows a setup message. Removed: the one-device Pokémon list, the local Lorcana inventory and decks (Web Locks), the bundled Lorcana catalogue in the browser (`data/lorcana-en.json` stays for the deck tooling and tests but is no longer shipped) and the sample Pokémon catalogue (`demo.js`). Offline copies of what a signed-in person last loaded stay.
- **Pokémon Lists tab on the wishlist model.** Need and Collect (Upgrade only until the cutover), quantities, language and rarity settings, "Add several Pokédex numbers", the same screen as the Collection tab's Wishlist view; the card popup's "Add to list" uses it too. The older Pokémon Need/Upgrade screens and the DexTCG want import are hidden, not yet deleted.
- **Pokémon Hunt on the wishlist model** (`wishlist_hunt`): Need and Collect wants with their persisted language and rarity, a set and kind filter, Got it / I found one, and the finds of other members. Both games' Hunt gain a **Deck and binder slots** section: the empty slots of active decks and binders with the printings that fit; "Got it" adds the copy to the collection and places it in the slot.
- 0.27.2: the suggested-fill dialog shows each card's picture and lets you untick placements you do not want (Select all / Select none; only ticked ones are placed). New read-only report `supabase/scripts/audit_binder_slots.sql` explains, per empty binder slot, why it is not in the Wishlist view or Hunt (no linked wishlist of the game, no printing, no printing that fits the slot, a free copy you already own, or really missing).
- 0.27.1 and migration 045 fix three things found on the first real use: suggested fill failed on Supabase ("UPDATE requires a WHERE clause", migration 045), quick successive edits of a binder produced a false "changed on another device" notice (the screen sent the old revision while it was still reloading its own save), and the binder header had no left padding.
- Phase 4 screens (both games, Collection tab). **Binders** and **Wishlist** are new views next to Cards, Decks and Characters. Binders: create (pockets per page 4/6/9/12/16/18; the Pokémon-only "Pokédex" template of 1,025 species), a page-by-page view, edit mode (add a species or card slot, blank pockets, page breaks, move, remove, slot settings), activate or deactivate, suggested fill with a preview, and a slot dialog that lists the printings that fit and lets you place or release copies. Decks gain a **Reservations** section (activate, suggested fill, choose copies per card). Wishlist: what the wishlist still asks for next to what the collection covers (standalone Needs, active decks and binders, "what to look for"), Mark complete and Reopen, per-want language, rarity and Collect settings. The card popup shows which decks or binders reserve a card's copies. New modules: `workspace*.js`.
- Collections are listed per game once the database says it is per game (`app_features`). Creating a collection passes its game. After the cutover the screens hide list creation and sharing, the Upgrade mode and filter, and the Lorcana "compare with collection" choice.
- A deck save that would release copies reserved by an active deck asks first and then repeats the save with confirmation; reservation errors read as sentences in imports, the popup and decks.
- Migration 044 (Phase 4, additive): binders (`page_size`, `collection.layout_entry`, `collection_binder_create`, `collection_binder_save`, the Pokédex template), `collection_container_get`/`collection_containers` with layout windows and summaries, `app_features`, `collection_list_mine` with `gameId` and `wishlistId`, `collection_candidates`, `wishlist_linked_hunt`, and `wishlist_workspace` with paging and a summary per active deck or binder. It also replaces the loops of the allocation engine (coverage, suggested fill) with set-based statements, which a 1,025-slot binder needs (previewing took more than 12 seconds before).
- Not done: finds on linked requirements, backups of binders, the offline queue for Pokémon wishlists, deleting a binder, per-placement editing of a suggested fill, and the Phase 5 template flow beyond the creation option. See [BINDER_CONTRACTS.md section 15](BINDER_CONTRACTS.md#15-phase-4-as-built-migration-044-and-the-screens).

### Earlier in this series: phases 1 to 3b (database)

Migrations 040 to 043 were applied without a client change.
- Migration 043 (Phase 3b, database only) adds the per-game cutover as an operator function that is **not run by the migration**: per-game collections, one wishlist per collection, collection roles as the only authority, Upgrade archived rather than converted. Do not run it before the clients for the new model exist.
- New reviewed-data scripts for the Pokédex binder: regional-form exclusion by name pattern (with the ten regional-only species kept), a promo review sheet and bulk review (`catalog_review_cards`).
- Migration 042 (Phase 3a) lets a want keep its language, rarity policy and Collect "use available copies", adds sticky manual completion, a shared pool of available copies for Needs and deck slots, and a `wishlist_workspace` read. Hunt skips completed wants and honours the persisted constraints; with reservations off (the default) it counts as before. The cutover to per-game collections and one wishlist per collection, and every screen, are Phase 3b.
- Migration 041 adds copy accounting (Phase 2): decks are mirrored into containers with requirements, copies can be assigned, released and transferred, and a container can be activated to reserve its copies (`available = owned - reserved`). Ownership can no longer drop below what active decks reserve, for any writer including imports. Reservations are **off** until an operator enables them (`collection.feature`), and no screen uses them yet.
- Migration 040 fixes `collection_cards`, which returned cards sorted by UUID instead of in the order asked; its check in the species/decks database test had been failing.
- Phase 1 of [POKEDEX_HUNT_PLAN.md](POKEDEX_HUNT_PLAN.md): contracts, policy decisions and rehearsal tooling in [BINDER_CONTRACTS.md](BINDER_CONTRACTS.md), a reference model of availability, coverage and binder pages (`scripts/binder-reference.mjs`), and two read-only reports to run against production before Phase 2: `supabase/scripts/audit_binder_readiness.sql` and `supabase/scripts/binder_migration_dry_run.sql`.

## 0.26 — Pokémon Characters and Decks

### 0.26.0 · 2026-12-28
**Apply migration 039 before deploying** (it needs 038).
- **Characters** (Pokémon species) in the Database and Collection tabs: a tile per species with its picture, Pokédex number and completion, a species page with all its cards, search by name or number and four sorts.
- **Decks** for Pokémon in both tabs: build decks of up to 60 cards from the database search, pick the two cards for the picture, mark a deck as owned, see how much of it the collection covers, copy it as a text list. Collection shows the owned ones. Decks are saved in the collection's deck document, now shared by both games; the Lorcana screens ignore Pokémon decks and keep them when they save.
- Migration 039 adds `collection_species`, `collection_species_cards` and `collection_cards` and lets `collection_decks_save` accept Pokémon decks. The Pokémon screen shares one card object per card between the grid, the species pages and the decks, so a copy added in the popup shows everywhere.
- Not included: published Pokémon decks, wishlist actions on these views, deck list import, Franchise/Set views.

## 0.25 — Layout polish

### 0.25.0 · 2026-12-27
- **Phones:** decks, characters, franchises, sets and wishlist wants show two tiles per row. The filters of the Cards tab and of Hunt fold behind a **Filters (n)** button that counts the ones you set; the search box stays in view. The sub-tabs fit on one line, and the collection name and **Manage…** share a row.
- **Set line:** sets read `The First Chapter (Set 1)`; sets with other codes (Q1, D23, promos) keep their code.
- **Wishlist card wants** are card tiles: name, subtitle, set and number. **Hunt** names the wishlist on a want row only when several wishlists are hunted, and its tile no longer carries an empty note.
- **Smaller fixes:** progress bars and the collection line sit at the bottom of every deck tile, so rows line up. Group pages lose the repeated explanation and the Group variants switch (still on the list). The empty-state message no longer says "decks" on other tabs. The deck list source link is styled, and a disabled **Add missing to wishlist…** says why. Icon buttons and title links are at least 40–44 px.

## 0.24 — Card tiles

### 0.24.0 · 2026-12-27
- **One tile per card in Hunt.** Printings with the same art show as one tile with an "N versions" note (under a set filter: the printing of that set only), and each want is listed once instead of once per version. The popup of **Got it** still lists the versions.
- **Cleaner card tiles** (Database, Collection, characters, franchises, decks, Hunt and the Pokémon collection): name, subtitle, `Set name (SET)` and the card number on its own row. Language and rarity are no longer on the tile; the card popup still shows them.

## 0.23 — Hunt

### 0.23.0 · 2026-12-27
- **One Got it button per card in Hunt.** The per-row buttons and finish pickers are gone. A card with several versions (printings with the same art), a regular and a foil finish, or several wants asking for it opens a popup to choose the version you got, the finish and which want it counts for; a clear card is recorded at once. Viewers' lists say **I found one** in the same popup.

## 0.20 — Card groups

### 0.22.1 · 2026-12-27
- **★ Still wanted** on the **deck** tiles (when copies of the deck are still wanted on a wishlist, counted as on the deck page) and on the card tiles of a deck page.

### 0.22.0 · 2026-12-27
- **Wishlist icon** on the Characters, Franchises and Sets tiles when the group is on a wishlist in any mode (Need, Upgrade or Collect).
- **＋ Add to wishlist…** on a group page: a character can be a Need, Upgrade or Collect, other groups are collected (needs a wishlist with a collection). Groups that are already wanted are not added twice.

### 0.21.2 · 2026-12-27
- **Add to wishlist** now defaults to **Collect** for a character, franchise, set or ink (when the wishlist has a collection linked) and to **Need** for a single card.

### 0.21.1 · 2026-12-27
- **★ Still wanted** shows on the card tiles of a group page (Characters, Franchises, Sets), the same badge as in the Cards tab. It is not shown on the gallery tiles or in the page header.

### 0.21.0 · 2026-12-27
- **Collection** shows only **Cards, Decks and Characters** for now, and only what you own: the Characters gallery lists characters you hold a card of, and a character's page lists just your cards (Database keeps Franchises, Sets and the missing cards).
- **Wishlists are tiles.** Wants look like the Database galleries: two cards (one for a card want), name, card count, a completion bar for Collect and a Need/Upgrade/Collect badge. The old in-row controls (− ＋, Change…, ✕) are replaced by a small pencil icon at the top right that opens the edit screen (mode, quantity, **Remove from wishlist**). Viewers see no pencil.

### 0.20.0 · 2026-12-27
Characters, Franchises and Sets ([LORCANA.md](LORCANA.md#characters-franchises-and-sets)). No migration.
- **New sub-tabs** on Database and Collection: **Characters**, **Franchises** and **Sets**, each a gallery with a picture, the number of cards and the completion in the selected collection. A group's page shows every card, owned ones in colour and missing ones grey, with an all / missing / owned filter. Characters with one card are hidden by default.
- **Wishlists:** Collect wants show `owned / total · percent` with a bar, and character, set, franchise, ink and type wants open their group. Opening a group from a wishlist switches the selected collection and the Group variants setting to the wishlist's, so the numbers agree.
- Progress uses Hunt's rule: any finish counts, and printings with the same art count once unless Group variants is off.
- Internals: the sub-view router moved to `lorcana-views.js` (Decks and the groups share it) and the inventory counts are cached per snapshot.

## 0.17 — Decks

### 0.19.0 · 2026-12-27
Phase 3 of decks ([LORCANA.md](LORCANA.md#missing-cards-copies-and-deck-lists)). No migration.
- **Add missing to wishlist…** on a deck page adds the missing cards as Need wants to a wishlist you own (the deck's quantity when the wishlist compares with the same collection, otherwise what is missing; existing Needs only grow).
- **Copy as my deck** turns a published deck into one of your own; **Copy list** exports a deck as text; **Paste a deck list** in the builder imports text such as `3 Elsa - Snow Queen`.

### 0.18.0 · 2026-12-27
Phase 2 of decks: build your own ([LORCANA.md](LORCANA.md#your-own-decks)). **Apply migration 038 before deploying** (it needs 037).
- **＋ New deck** in the Decks tab: name, description, a card search, a finish (any, regular or foil) and a count for each card, at most 60 cards, a warning above four copies of a card name, unowned cards allowed (marked as missing), and a picture of up to two cards you pick with ★. New decks are owned by default. Edit, delete and the Owned toggle are on the deck's page; owned decks show under Collection.
- **Hunt** offers your own decks while one of their cards is still wanted.
- **Backups are version 2** and include decks; version 1 files still restore, and restoring adds the file's decks to the ones already there.
- Built decks count an *any finish* entry for either finish (wishlist deck relevance too).
- Migration 038 validates decks on the server.

### 0.17.0 · 2026-12-27
Phase 1 of decks: a **Decks** sub-tab next to **Cards** on Database and Collection (more in [LORCANA.md](LORCANA.md#the-decks-tab)). **Apply migration 037 before deploying.**
- **Gallery and deck pages.** Each deck shows a picture made of two of its cards, name, type, inks, release date, an Owned badge and how much of it the collection covers. A deck's page lists its cards with owned against needed copies, and has the Owned toggle, **Add missing copies to my collection** and **Show in Cards tab**. Addresses like `#lorcana/database/decks/Q3-2` can be shared and reloaded.
- **Owned** is saved per collection (migration 037, `collection_decks_get` / `collection_decks_save`) and never changes the inventory. Collection lists only owned decks and its deck filter offers only those; Hunt's deck filter no longer offers published decks that are owned in a collection linked to the selected wishlists.
- **Gateway is two decks, not six.** The four reward packs are merged into the two Gateway starter decks by ink (66 cards each); see [LORCANA.md](LORCANA.md#the-decks-tab).
- **Release dates** for the published decks come from `deck-meta.js` (starter decks: the retail date of their set; the Gateway date is the least certain).
- The **Browse product decks** panel moved from Database and Collection into the Decks tab (wishlist relevance is on a deck's page); Hunt keeps its panel.
- Deck state has a reserved `decks` list for the decks people will build themselves (next release).

## 0.15 — Visual changes and variants

### 0.15.0 · 2026-12-26
Rolls up 0.14.5–0.14.10: card variants for Lorcana (printings with the same art grouped, per-list "Cards with the same art", admin "Link variants"), the 30th Celebration image fix, energy/ink icons and multiselect filters (energy/ink, rarity) on Database, Collection and Hunt, standard card tiles and Lorcana title/subtitle. Apply migrations 034–036 before deploying.

## 0.14 — TCG Hunt: redesigned shell

### 0.14.10 · 2026-12-26
- **Lorcana titles.** Database, Collection and Hunt tiles show the character as the title and the version name (the part after "Name - ") as a smaller subtitle. The popup and search still use the full name.

### 0.14.9 · 2026-12-26
- **Standard card tiles.** Database, Collection and Hunt tiles share one layout: art, title and details with reserved space (two lines each), and a footer pinned to the bottom with the status on the left and the energy/ink icons on the right. Version and language badges sit on the card art, so nothing moves with the text length.

### 0.14.8 · 2026-12-26
- **Type icons and filters.** Cards show small icons for their Pokémon energy types and Lorcana inks (original symbols in the type colours) in Database, Collection and both Hunts. Energy/ink and rarity are multiselect filters (nothing selected = any; a card passes with any selected value) in Database, Collection and Hunt; the single energy and rarity dropdowns and Hunt's "Common & uncommon" dropdown are replaced (pick Common + Uncommon instead). New `card-filters.js`; `multiselect.js` gets a filter mode with icons and keeps its panel inside the window.
- **Migrations 035 and 036** (apply before deploying): `collection_search` gets `p_any_trait_ids` so a card can match any of several energy types (the old all-of `p_trait_ids` rule stays for the card type), and Hunt cards (`catalogue_hunt`) now carry their energy types.
- Pokémon cards saved for Hunt now keep their energy types and rarity tier.

### 0.14.7 · 2026-12-26
- **Variants are checked against the images.** The same artist can draw a card more than once (Buzz Lightyear - Providing Cover: the rare and the PD1 promo share the art, the DIS promo does not), so the LorcanaJSON links are only candidates. `scripts/build-variant-links.mjs` compares the illustration of each candidate (`scripts/art-fingerprint.py`, Python + Pillow), splits groups whose art differs and writes `data/lorcana-variant-groups.json` (308 groups, 654 printings after the first review; the links alone gave 318 / 678). Pairs that resemble each other without being alike go to a review sheet (6 the first time: 4 decided as the same art, 2 as different) (`variant-review.html`); the decisions are saved as `data/lorcana-variant-overrides.json`, always win and survive re-runs. The admin's Link variants button publishes the checked file.

### 0.14.6 · 2026-12-26
- **Variants (Lorcana).** Printings with exactly the same art are linked (`catalog.card.family_id`, migration 034): a base card with its promo and reprint printings, for example Tigger - Hunny Barbarian 126/207 and 12/P4. Enchanted, Epic and Iconic versions and promos by another artist have different art and stay separate. The links come from LorcanaJSON itself (`promoIds`, `baseId`, `reprintOfId`, `reprintedAsIds`, filtered by artist): 318 groups covering 678 of 3,556 printings. Admin: Profile → Card database administration → Link variants (same art); publishing sets links them automatically.
- Database and Collection show one tile per art group (**Group variants**, on by default and remembered) with "N versions"; copies are added up over the group and the ownership filter looks at the group. The card popup lists every version with its own copies.
- Wishlists have a setting **Cards with the same art**: *count as one* (default; owning any version satisfies a Need, Collect skips the whole group and Hunt shows one card with every version) or *every printing (master set)*. Hunt groups versions into one card ("any will do").
- Lorcana catalogue cache key is now `lorcana:en:v3` (cards carry their family).

### 0.14.5 · 2026-12-26
- Image supplement: every matched TCGplayer group is now verified against the card names (English) or the Pokémon species (Japanese). Fixes the 30th Celebration Classic Collection, which had been given the main set's pictures because both groups share the abbreviation `30C` and the numbers 1–30 exist in both; such sets are now matched by card name. Re-upload `images-en.json`; because existing images are never replaced, cards that received a wrong image from 0.14.2–0.14.4 must be cleared first (see below).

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
