# Shared catalogue and administration

Supabase holds one shared copy of the card metadata of every game and language (see [DATA_MODEL.md](DATA_MODEL.md)). List wants and permissions remain private. This page covers the **Pokémon** catalogue administration; Lorcana sets are published from a LorcanaJSON file (see [LORCANA.md](LORCANA.md#updating-the-card-database-administrators)). Sources at a glance: TCGdex (browser importer, per language), PTCG-database pack (older Japanese), DexTCG-built packs completed from TCGCSV (gaps), PokéAPI (species names). Card IDs of TCGdex are preserved as `externalId`; wants reference the catalogue's internal IDs.

## Enable on your existing project

1. In Supabase's SQL Editor, apply the migration chain (see [SUPABASE_SETUP.md](SUPABASE_SETUP.md)); the catalogue arrived in migration 006 and became the multi-game `catalog` schema in 012. Apply only missing migrations.
2. Grant your Google account catalogue administration. Replace the example email with the exact email you use to sign in; the account must have signed into the app already. Roles live in `accounts.app_role` (migration 013).

```sql
insert into accounts.app_role (user_id, role, granted_by)
select id, 'catalog_admin', id from auth.users where lower(email) = lower('you@example.com')
on conflict (user_id, role) do nothing;

select u.id, u.email, r.role from accounts.app_role r join auth.users u on u.id = r.user_id;
```

(`private.catalogue_admins` is a compatibility view; the old `insert into private.catalogue_admins …` statement still works but cannot use `on conflict`.)

3. Reload the updated app, sign in, and open **Profile → Shared catalogue administration**.
4. Choose **Check for sets**. For a small first import, select one familiar set and choose **Import / refresh selected**. Then choose **Import missing sets** to import the rest.
5. Keep the page open and the device awake. The initial import fetches every English physical card from TCGdex with four concurrent requests, so it can take a long time. No API secret is needed. Stop or close the page when necessary; checking for sets and importing missing sets skips sets already published.

The user previously confirmed the shared catalogue works; this guide remains the setup procedure for a new project. If the importer or the migrations are missing, online discovery is unavailable and existing saved metadata is retained.

To remove catalogue administration:

```sql
delete from accounts.app_role
where role = 'catalog_admin' and user_id in (select id from auth.users where lower(email) = lower('you@example.com'));
```

List owners are **not** automatically catalogue administrators. Only a project operator with SQL access can assign this separate role. The app always uses the existing publishable key and signed-in session. No service-role key belongs in `config.js`.

## Import and refresh behavior

- English set/card endpoints are used; Pocket sets are excluded. Pokémon, Trainer, and Energy cards are retained. The mirror is as complete as TCGdex's English physical catalogue, including its omissions and missing scans.
- Each set includes series, name, abbreviation, release date, counts, and asset URLs. Cards include their stable ID, collector number, rarity, category, image URL, illustrator, variant flags, and zero or more National Pokédex links. Pokémon names are seeded from PokéAPI.
- All cards listed in a set's manifest must download successfully before publication. Duplicate IDs, mismatched sets, or invalid records fail the transaction. Publication is atomic per set. An interrupted set is downloaded again; successful sets do not need to be repeated.
- Imports upsert rather than delete. Existing wants and older card IDs survive source corrections. A card disappearing upstream is retained with `sourceListed: false`; existing references stay valid. Published metadata records `source: tcgdex`, `language: en` and a server-generated `imageRevision`.
- **Check for sets** discovers new sets. **Import missing sets** imports sets absent from Supabase; it does not automatically refresh old sets. Select an existing set and refresh it to pick up corrections or additions. New empty/unavailable sets can be retried later.
- **Languages (since 0.13.11).** The admin panel has a **Language** selector (English, Japanese, Simplified and Traditional Chinese, Korean, French, German, Spanish, Italian, Portuguese, Dutch). Each language is a separate catalogue: its own sets and cards, with the language's own names, imported from `api.tcgdex.net/v2/<language>/…` and checked against the same per-set manifest rules. Pokémon species names stay English (the species are shared; the card name carries the language). Card aliases of other languages are stored as `<language>:<id>` so they can never collide with English IDs. Only English feeds the wishlist screens; the Collection tab lets you switch language once a second one exists, and the DexTCG import matches Japanese and Chinese rows to those catalogues. Pocket sets are recognised by TCGdex’s `tcgp` series and Pocket-only IDs in other languages (the English pattern would also match real Japanese sets such as S1a or M1L).
- **Catalogue packs: a second data source (since 0.13.12, migration 030).** TCGdex's Japanese data lacks many older sets (Sword & Shield before S5, most XY, BW and DP sets, starter decks and boxes). The open [PTCG-database](https://github.com/type-null/PTCG-database) project (MIT; derived from pokemon-card.com) has them. Because that data is a repository of one JSON file per card, a script turns it into one **catalogue pack** file that you upload, like the Lorcana import. This works behind a firewall: only the machine that builds the pack needs GitHub.
  1. `git clone --depth 1 https://github.com/type-null/PTCG-database.git`
  2. `node scripts/build-catalogue-pack.mjs --source PTCG-database --language ja --out pokemon-catalogue-pack-ja.json --names dex-collection.csv` (`--names` is optional: it takes English set names from a DexTCG export, because the dataset only knows set codes; `--language zh-tw` builds the Traditional Chinese pack).
  3. Profile → Shared catalogue administration → **Choose catalogue pack…** shows how many sets would be imported and which are skipped, then **Import pack** publishes them set by set.
  - Pack sets live under their own provider (`ptcgdb`) in the same language. Sets that another provider (TCGdex) already holds are skipped, matched by ID, code or DexTCG alias, so nothing is duplicated. **Running the same pack again resumes:** sets already imported with all their cards are skipped, so only missing or incomplete ones are published (tick “Also re-import sets already imported” to refresh everything). Each set is tried up to three times, because a set is published in one request and a dropped connection would otherwise lose it without trace; the final status lists the sets that still failed and why.
  - What the pack has: Japanese card names, set codes, card numbers, the printed total, the artist, card type (Pokémon, Item, Supporter, Tool, Stadium, Energy), Pokémon type, Pokédex number and a pokemon-card.com image link. Rarity symbols (C, U, R, RR, SR, AR, SAR, UR, …) are mapped to rarity groups, but about 45% of cards, mostly old ones, have no rarity at all. It has **no English names, no release dates and no finishes**: every card may be owned as Regular, Reverse holo or Holo. Images are links to pokemon-card.com and may not always load.
  - DexTCG matching: sets are found by code or by the aliases the builder records (`XY5-Bt` is `xy5t`, `DPt1-B` is `pt1`), and cards by number narrowed with the printed total (`5/414`). Numbers shared by several cards in a set (some promo and 30th-anniversary sets) are reported as ambiguous instead of guessed.
- **Packs from your own DexTCG export (since 0.13.16, migration 031).** For products no source carries (Half Decks, Energies, Battle Academy, special starter sets, many Japanese decks and boxes, Simplified Chinese sets TCGdex lacks), a pack can be built from the export itself:
  1. Import everything else first (TCGdex languages, the PTCG-database pack), preview the DexTCG import and click **Download report**.
  2. `node scripts/build-dextcg-pack.mjs --dextcg dex-collection.csv --report pokemon-import-report.csv --out-dir packs` writes one pack per language (`pokemon-catalogue-pack-dextcg-en.json`, `-ja`, `-zh-cn`). The report's “set not found” and “no catalogue yet” rows name the missing sets.
  3. Upload each file under **Choose catalogue pack…**, then preview the DexTCG import again.
  - These sets live under the provider `dextcg`. Without `--tcgcsv` they hold **only the cards your export lists** for those sets (English names, numbers, rarity as DexTCG writes it, artist) and **no images**, so they are for tracking what you own. Each set carries DexTCG’s own code as an alias, so the importer finds it again (cards by number and printed total); English sets are found by name.
  - A set the catalogue already holds (by ID, code, alias, or for English by name) is skipped, so nothing is duplicated if a source adds it later.
  - **Supplements (since 0.13.18).** `--supplement "ja:Set name|en:Other set"` builds, for sets a source already has, a small extra set from only those cards of your export that the report says could not be matched (“not found”, “not guessed”). A supplement is imported next to the existing set instead of being skipped, and the DexTCG import uses it only for cards the original set cannot match. Use it for what a source genuinely lacks (30th Celebration's basic energies, a set TCGdex lists but cannot supply). Supplements are not completed from TCGplayer, except English ones.
  - **Complete sets with `--tcgcsv` (since 0.13.17).** Add `--tcgcsv` (and optionally `--cache <dir>`) to the command. For English and Japanese sets the script looks up the matching TCGplayer group on [TCGCSV](https://tcgcsv.com) (a daily dump of TCGplayer's catalogue; browsers cannot call it, hence the script) and uses **all** its numbered cards, with rarity, type and an image link. A group is only used when most of your export's cards for that set are found in it (same number, related name, compatible printed total); otherwise, or when TCGplayer has no numbers for the set, the set stays export-only. Cards from your export that the group lacks are kept. Variant products (Mirror Holofoil and similar) are folded into the base card; finishes are unknown, so all three are offered. Simplified Chinese has no such source and stays export-only. Images are hotlinks to TCGplayer.
- **Image supplements (since 0.14.2).** Many TCGdex cards have no image: about 70% of the Japanese catalogue (most sets before Scarlet & Violet) and 7% of the English one (trainer kits, promos, Pocket B2a…). `node scripts/build-image-supplement.mjs --language ja|en --out images-ja.json [--cache <folder>]` finds those cards through the TCGdex API and looks each one up in a second source: **TCGplayer** product photos from TCGCSV and, for English, **pokemontcg.io** (`images.pokemontcg.io/<set>/<number>.png`, set matched by name and release date, every URL checked before it is kept). A TCGplayer group is chosen in three steps, always checked against the card numbers: (1) its abbreviation is the set code (a wrong official total is tolerated when the group holds at least 90% of the wanted numbers); (2) otherwise the group published within two weeks of the set's release that holds at least half of the wanted numbers, with the same printed total and, for Latin names, a shared word, and never a group that another TCGdex set owns by abbreviation (`SM4p` may borrow `SM4+`); (3) when one group holds several decks (trainer kits), a card is matched by number **and** name; (4) vintage Japanese sets whose cards have no printed numbers (Pokémon Card Game, Neo, VS, PCG3) use the TCGplayer group of about the same size published near the release date (the window widens to 400 days because TCGplayer's dates are sometimes a month or a year off) and match each Pokémon card by species (from its Pokédex number), HP, type and stage, using rarity only to narrow a choice; a card is only matched when exactly one product fits, a group is only accepted when at least half of the set's Pokémon match, and trainers and energies (Japanese names) stay without an image. Run it from a network that reaches `api.tcgdex.net` and `tcgcsv.com` (TCGCSV needs a User-Agent; set `NODE_USE_ENV_PROXY=1` behind a proxy). Upload the file under Profile → Shared catalogue administration → Image supplement. It calls `catalog_set_images` (migration 033) per set and **only fills cards that have no image**, so TCGdex artwork is never replaced. Results on 2026-12-23: Japanese 9,034 of 9,351 missing images (97%), English 1,467 of 1,788 (82%). Still without: trainers and energies of the numberless vintage Japanese sets, English `exu`, Pokémon Pocket sets, promos and a few McDonald's sets. Images are hotlinks, not stored by us; the card popup asks for the large version (`_in_1000x1000.jpg`, `_hires.png`) and falls back to the stored one.
- **Sets TCGdex lists without cards.** TCGdex lists a few sets (for example Jumbo cards, Sample, W Promotional, Radiant Collection) that have no cards in its data. The check reports them as “no cards at TCGdex” instead of offering them again, and an import that meets one records a note, not a failure.
- **What TCGdex does not have.** Products such as Energies, Half Decks, Battle Academy decks, some Trainer Kits and the newest McDonald’s sets are not in TCGdex. A DexTCG import names them in its preview as sets that are not in the catalogue; they cannot be added through this importer.
- Failures are shown in the admin panel and do not stop the rest of a batch. Successful publications are recorded in `catalog.import_run` (provider, language, scope, status, cards added/updated, warnings, time); a set whose transaction rolled back leaves no row, so the panel's status text is the only trace of that failure. Interrupted/failed downloads are not published or recorded as successful.

## Checking catalogue health (SQL editor, read-only)

| Script | Shows |
| --- | --- |
| `supabase/scripts/validate_catalogue.sql` | What the shared catalogue really holds, which sets are incomplete or empty, failed import runs and quality problems. |
| `supabase/scripts/validate_catalogue_languages.sql` | Per language, every set (id, code, name, stored/listed cards, release), so codes can be compared with a DexTCG export. |
| `supabase/scripts/check_pack_import.sql` | What a pack put into the database, by provider; the XY/BW/DP-era sets and their DexTCG aliases. |
| `supabase/scripts/check_set_by_name.sql` | Where a set is: every set matching a name pattern, in any language and provider, with its card count. Edit the pattern on the first line. |

Paste the result back into a conversation to diagnose an import problem. The DexTCG import preview's **Download report** is the companion for the owned-copies side: it lists every row with its result, and its "set not found" rows are the input of `build-dextcg-pack.mjs`.

## Normal app behavior

Exact-card search uses a paginated SQL query over the shared catalogue, regardless of the Pokémon on any list. Set abbreviations, names, Pokémon names/numbers, and collector numbers remain supported. A blank Pokémon field allows Trainer/Energy results. No TCGdex metadata request is made by normal signed-in search or Hunt.

Hunt uses an indexed SQL join between selected accessible lists, species wants, exact-card wants, sets, cards, and Pokédex links. It transfers matching card metadata in batches of 500 with a cursor. Filters, markers, ownership ordering, and Found actions use the existing list logic on those results. Repeated renders and filter changes reuse the result; changing lists, sets, or synchronized wants refreshes it. Offline or temporarily unsynchronized wants can still match saved local metadata.

Catalogue metadata can be read by any signed-in account. Hunt RPCs use the caller's row-level security and explicitly intersect requested list IDs with their own memberships; supplying somebody else's list ID does not grant access. Import RPCs check the separate administrator table every time, and ordinary users have no direct table-write grants.

**Download / update offline cards** saves metadata for wants across all accessible lists and all imported sets. It does not download the entire global catalogue to every browser. **Save wanted images for offline use** first updates that metadata and then caches scans across those lists. Card images continue to load from their source URLs; image binaries are not stored in Supabase. Offline Hunt uses saved metadata and persisted list snapshots. With a restored SDK session, saved access lasts seven days after verification; open/link each selectable list online first. Membership is rechecked before queued writes are sent. Exact targets may have a text-only fallback when their metadata is missing.

While signed in, online and visible, the app checks catalogue revision roughly every 60 seconds and on foreground/search. A changed revision refreshes saved card IDs in batches of 500 through `catalog_cards_by_external_ids` and invalidates Hunt metadata. Image requests/remembered URLs include source, language, URL and revision, so corrected scans supersede older cached assets. URL memories expire after 30 days and are capped at 5,000; Profile can clear downloaded images without clearing wants or metadata.

Unconfigured local-only installations retain their existing direct-download path. Collection export/import formats and quantity semantics are unchanged.

## Manual checks for you

- Import one set, then search for a Pokémon absent from every want list. Search by set + collector number too, and try a Trainer card with the Pokémon field blank.
- Add cards to separate owned/viewer lists. Hunt should show combined markers: Found records an owned target directly or composes a notification for a viewed target (migration 007).
- Check that an unrelated account cannot search Hunt using another family's list ID, and cannot call either import RPC or write catalogue tables directly.
- Interrupt an import before publication, then import missing sets again. The partial set should be retried; completed sets should be skipped. Refreshing a set should preserve wants/quantities.
- Download offline cards and images, then disconnect and use the initialized Hunt view. Test foreground/reload and switching between previously opened lists, then reconnect and verify queued edits sync. Refresh a set and confirm existing cached cards/scans update without clearing wants.

Automated cache/image-policy tests and isolated PostgreSQL integration checks now exercise revision refresh, source retention, catalogue administration and Hunt isolation. See the [remediation record](AUDIT_REMEDIATION.md). Browser behavior, source-network image downloads and live Supabase/PostgREST remain unverified.

Source formats: [TCGdex sets](https://tcgdex.dev/rest/set), [TCGdex cards](https://tcgdex.dev/rest/card). Data attribution/license: [TCGdex cards database](https://github.com/tcgdex/cards-database), [upstream MIT notice](https://github.com/tcgdex/cards-database/blob/master/LICENSE). Card artwork remains the property of its respective owners.
