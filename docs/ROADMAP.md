# Roadmap

What is done lives in the [changelog](CHANGELOG.md); how things work in [FEATURES.md](FEATURES.md) and [ARCHITECTURE.md](ARCHITECTURE.md). This page keeps the product scope, the open work and the known limits. Items under "Candidates" are ideas to discuss, not agreed commitments; each needs its own UI, data, migration and acceptance plan first.

## Product scope

Pokédex Hunt helps a family find cards for their wishlists and helps each other find theirs. Two games share one data model:

- **Pokémon**: wishlists (species and exact cards, Need/Upgrade), Hunt, collection per finish, multiple card languages, DexTCG import.
- **Disney Lorcana**: collection, wishlists with Need/Upgrade/Collect (cards, characters, sets, inks), Hunt, Dreamborn exchange.
- **Shared**: accounts, sharing, finds, an administrator-managed catalogue per game and language.

The database direction (one catalogue, collection, wishlist and account domain for every game) is described in [DATA_MODEL.md](DATA_MODEL.md) and is implemented through migration 031.

## Where we are (0.13.19)

- The data-model migration is complete: lists, sharing, wants, finds, Hunt, collections and the catalogue all run on the new schemas.
- Both games have Collection, Manage lists, Hunt and Profile tabs. Lorcana wishlists support Need/Upgrade/Collect; Pokémon wishlists still use the original Need (red) / Upgrade (orange) screens on the same tables.
- The Pokémon catalogue has English, Japanese and partial Chinese data from TCGdex, plus packs for what TCGdex lacks. David's DexTCG export imports completely.

## Open work

### Pokedex completion plan

[POKEDEX_HUNT_PLAN.md](POKEDEX_HUNT_PLAN.md) records the agreed direction and
phased implementation for game-specific collections with one wishlist each,
owned/reserved/available counts, active decks and custom binders, constrained
Needs and sticky manual completion. The Pokedex binder template remains a
future to-do to discuss after the necessary tools are built. This plan supersedes
the older copies-in-binders candidate below; it is not shipped functionality.

### Near term

1. **Phone and browser acceptance** of everything added in 0.13.x (Lorcana wishlists and Hunt, Pokémon Collection, language switching, pack imports). Only automated tests and one local visual check exist.
2. **Retire the legacy-named wrappers.** The Pokémon wishlist screens still call `create_family_list`, `apply_species_want`, `catalogue_hunt` and friends (thin wrappers over `wishlist_*`). Moving the client to the domain RPCs would let a later migration drop the wrappers, the two compatibility views and the `legacy:*` receipt kinds.
3. **Pokémon wishlists on the full Need / Upgrade / Collect model.** Link a Pokémon wishlist to a collection so Hunt hides what is already owned, and offer Collect wants (a set, a Pokémon, a type) as Lorcana already does.
4. **Finish and image quality of gap packs.** Pack sets offer every finish (the sources do not say which exist), TCGplayer images are hotlinks, and some sets are export-only. Better sources or manual curation would improve browsing, not tracking.
5. **Simplified Chinese.** Only 8 sets come from TCGdex and DexTCG's other sets are export-only packs. A real source would help.

6. **Variants for Pokémon and across languages.** Lorcana variants (0.14.6) come from links LorcanaJSON already publishes. TCGdex has none, so Pokémon needs another source: confirmed artwork groups (species + illustration + printed type, languages as one target; Base Set / Base Set 2, Japanese and English twins). The data model is ready (`catalog.card_family`); the open question is the producer. Define a *family pack* file (families → printings by provider id, art/treatment, provenance) that the admin panel imports like a catalogue pack, so the groups can come from heuristics (illustrator + name + Pokédex number), from the GCTA tool (`C:\temp\Git\GCTA`, artwork fingerprints and manual review) or from hand-written files, without the app depending on any of them. Also needed: an audit report of catalogue quality (images verified against names, sets with mismatching totals).
### Candidates (not agreed)

- **Copies in decks and binders.** The model reserves room (`collection.binder`, `binder_allocation`, `want_constraint`; see [DATA_MODEL.md §13](DATA_MODEL.md#13-future-extension-binders-not-in-the-first-migration)): *available = owned − allocated*, and Need/Collect compare against available. Decks need four copies; binder builds ("one common-to-rare card per Pokémon, no rule box") become Collect wants with constraints.
- **Plain-basic card filter** for Pokémon (rarity tiers and rule-box traits already provide the inputs).
- **Cross-language card linking** (this Japanese card is that English card), added only when verified. Today a reprint, a promo and a Japanese print are separate cards.
- **Language preference for wants**: Pokémon species wants currently expand within one language (English by default).
- **Offline queue for collections.** Pokémon wishlists have an offline-first queue; collection edits, Lorcana wishlists and imports need a connection.
- **Notifications by e-mail or push** (today the inbox refreshes while the app is open).
- **More scan sources** beyond the image supplement (0.14.2): the oldest Japanese sets and promos still have no image, and offline image downloads do not try a second source.
- **Admin ergonomics**: a Pokémon admin screen to review unreviewed rarity tiers (Lorcana has one), a pack builder that runs in the browser, and a catalogue health page replacing the SQL scripts in `supabase/scripts/`.
- **New games.** Because a game is data (`catalog.game`), a third game needs a provider importer, traits and a Collection/Hunt screen, not a new schema.

### Housekeeping

- Keep [PROJECT_GUIDE.md](PROJECT_GUIDE.md) current when the working agreements or environment change.
- The audit documents are historical; they are not updated except for pointers.
- Refresh the Lorcana catalogue snapshot with `npm run update:lorcana` for the deck tooling; signed-in users get sets through the administration panel.

## Known limits

- Collection edits and imports, Lorcana wishlists and Hunt, social finds and sharing need a connection.
- A TCGdex import must run from a network that reaches `api.tcgdex.net`; the administrator's phone works when a desktop firewall does not.
- Packs from a DexTCG export hold only the cards the export lists unless completed from TCGCSV; they have no finish data (all three finishes are offered).
- Sets TCGdex lists without cards (Jumbo, Sample, W Promotional, Radiant Collection) cannot be imported from it.
- Dreamborn promo and special-product mappings are unverified and reported as skipped.
- Image binaries are never stored in Supabase; they load from their source and are cached in the browser.
- No e-mail or push notifications; no copies-in-decks accounting.
