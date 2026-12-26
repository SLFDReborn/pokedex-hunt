# Lorcana support

Disney Lorcana runs on the shared multi-game database: English catalogue, shareable collections, wishlists with Need / Upgrade / Collect, Hunt and Dreamborn exchange. First released as a collection in 0.12.0; moved onto the database in 0.13.x (collections 022, wishlists 026/027, Hunt 028).

## Use the collection

Choose **Disney Lorcana** in Card game and open the **Collection** tab. Both games share four tabs: Collection (the cards you own), Manage lists (wishlists), Hunt and Profile. Signed-in people work in **collections**: pick one in the Collection menu, create a new one with **New collection**, and use **Share…** to rename it and control who can see it. A collection is not tied to a game, so the same collection also appears in the Pokémon Collection tab, which shows only its own game's cards. Owners edit counts; viewers can browse and export. Choose All cards to start adding copies, or filter by owned/missing, set, name, number or ink color. Regular and foil quantities are independent. Distinct printings remain distinct, including reprints and special rarities.

## Wishlists

Open **Manage lists** with Disney Lorcana selected. A Lorcana wishlist belongs to Lorcana only (Pokémon lists never show here) and says what you are looking for. Create one with **New wishlist**, optionally comparing it with one of your collections, and use **Settings & sharing…** to rename it, invite people as Owner or Viewer by email, or delete it. Owners edit together; viewers can read it and report a card they found through Hunt.

**Add to wishlist** offers four kinds of wants, each with an optional finish (any, regular only or foil only):

| You look for | Modes | Example |
| --- | --- | --- |
| A specific card (search by name, number, set or ink) | Need or Upgrade, with a quantity | Elsa – Snow Queen ×2 |
| A character | Need (any card of the character), Upgrade or Collect | Collect all Stitch cards |
| A whole set | Collect | Complete Rise of the Floodborn, foil |
| An ink, card type or subtype | Collect | Every Ruby song |

**Need:** you need this many; it counts as found once the linked collection holds that many copies. **Upgrade:** you want another copy even if you own one. **Collect:** you want every matching card; the ones the collection lacks are what Hunt shows. Collect requires a linked collection, because without one there is nothing to compare against. Each want can be changed between its allowed modes, adjusted with − and ＋ (Need and Upgrade) or removed. Cards show their own image. Characters, franchises, inks, card types and sets have no artwork in the data, so they show a card that stands for them (the newest card with that character, franchise or ink; the first card of a set); the same images appear in the search results and in the preview of what you are about to add. Wishlists need a connection; there is no offline queue yet. The screen keeps what it loaded when you switch tabs or come back to the app: use **Refresh** to pick up changes other people made (the time of the last load is shown). The address shows the game and tab (for example `#lorcana/catalog`), so reloads, links and the back button return to the same screen.

**Sharing:** owners invite people by email as Owner or Viewer. Someone who already has an account is added immediately; otherwise the invitation is accepted automatically when they sign in with that email. Owners can change access levels and remove people, and a collection always keeps at least one owner. Collections you were invited to appear in the same menu; view-only ones are marked. If you used the previous list-based inventory, a collection named after its list was created for you with the same members.

## Hunt

Open **Hunt** with Disney Lorcana selected. It lists the cards your wishlists are looking for, loaded when you open it (use **Refresh** to reload). Tick the wishlists to include (your choice is remembered per account), then filter by set, kind of want or text.

- **Need ×n:** n is what is still missing (the quantity minus the copies the linked collection holds). A character want counts copies of any card of that character.
- **Upgrade ×n:** shown with its full quantity, even if you own the card.
- **Collect:** shown for every matching card the collection lacks.
- **Got it** (list owners): adds one copy to the linked collection, in the finish you choose, and lowers an Upgrade want (a Need want only when there is no collection to add to). Repeating a tap on a slow connection cannot add twice.
- **I found one** (viewers): tells the owners. They see it under **Found cards** with **Accept** (same as Got it, adding the card to the collection) or **Decline**; senders see the answer and mark it as seen.

Hunt needs a connection and an account. Copies held in decks or binders are not subtracted yet.

Lorcana is English-only. Pokémon wishlist priorities do not automatically add or remove owned Lorcana copies; the two games only share the collection and wishlist infrastructure.

## Dreamborn CSV exchange

Use **Import Dreamborn CSV / backup** to select a file and review matched cards, finishes, old/new counts and skipped rows. Choose how the counts are applied: **Set to the file’s counts** (the default: matched cards get exactly the file’s value, including zero, and importing the same file again changes nothing) or **Add to the copies I already own** (the file’s counts are added; importing the same file twice adds them twice). The preview shows the count each card will have after the import. Unrepresented cards/finishes remain unchanged. Duplicate card/finish rows are skipped rather than summed. A report can be downloaded before importing. Imports do not run automatically when a file is attached in chat. Only the changed finishes are saved, so the Pokémon cards in the same collection are never touched.

The supplied `Wilds-Unknown-Starter-Decks-Dreamborn.csv` has this header:

```csv
Set Number,Card Number,Variant,Count
```

`normal` is regular/non-foil and `foil` is foil. The supplied file contains 55 rows and 120 copies; every row matches the English catalogue and round-trips through export/import without losing counts. A regression fixture is kept in `test/fixtures/lorcana-starter-decks.csv`.

**Export for Dreamborn** creates this CSV layout. Review the destination's import preview and quantity behavior before confirming there: this app does not control whether Dreamborn adds to or replaces existing quantities. No automatic account sync, login or account modification is performed.

Promo and other special-product mappings have not been verified by the supplied file. They can be tracked in inventory, but CSV imports skip unsupported coordinates with a reason. Exports download a skipped-entry report and ask before exporting only mapped cards. They never substitute a retail printing. **Export full backup** retains every entry, including unmapped or unavailable catalogue records, in a separate `pokedex-hunt-lorcana` v1 JSON file. Restore that file through the same preview/import button. Pokémon backups remain separate.

## Catalogue and storage

**Signed-in apps read the catalogue from the database** (`catalog_snapshot`, migration 022). The snapshot is cached in the browser keyed by its revision, so a reload only downloads the cards again when an administrator has published something new; offline or on a flaky connection the cached copy is used. Images are linked to provider-supplied HTTPS URLs; they are not bundled or covered by the Pokémon offline-image download button. Attribution is in [third-party notices](../THIRD_PARTY_NOTICES.md).

**Local-only apps** (no Supabase configured) still use the bundled `data/lorcana-en.json` (3,556 English printings from [LorcanaJSON](https://lorcanajson.org/), generated 2026-11-08, format 2.4.1) so the screen works without an account. The bundle is only refreshed with `npm run update:lorcana` (or `node scripts/update-lorcana.mjs path/to/allCards.json`); it no longer needs to be touched for cloud users, who get new sets through the admin panel below.

Owned counts are saved to the selected collection (`collection_set_items`, migrations 017/022). Writes are atomic and compare the loaded revision; a concurrent edit causes a refresh/review message instead of silently overwriting counts. Successful operation retries cannot reapply an old snapshot. Unknown save outcomes require refreshing before further edits. These edits are not queued offline. A successful read saves an account/collection-scoped snapshot for up to seven days; signed-out views hide it, and server access is checked when reconnecting. Browser storage failures do not imply cloud save failure.

Backups and Dreamborn exports keep the provider IDs (`lorcana:lorcanajson:en:N`); on import they are mapped to the database's card IDs, so backups made by earlier versions still restore.

Local-only apps save to this browser using Web Locks and revision checks. Export full backups regularly. Local inventory is not automatically transferred when configuring Supabase; explicitly export and import the JSON backup into the intended collection.

## Updating the card database (administrators)

After migration 012, catalogue administrators see **Card database administration** in Profile. To publish a new Lorcana set (or refresh existing ones):

1. Download the English `allCards.json` from [LorcanaJSON](https://lorcanajson.org/) (the file is not fetched by the app).
2. Choose it in the panel. The file is checked locally, then each set is compared with the database as *not in the database*, *database has N* (changed) or *in the database*.
3. Choose **Publish new or changed sets** (or **Publish all sets** to refresh text and images). Each set is one atomic save and is safe to publish again; an interruption leaves finished sets saved.
4. Give any **new rarity name** a tier (common, uncommon, rare, premium, secret, promo). Tiers drive future filters such as bulk or standard cards; imports never fail on an unknown rarity.

Publishing never deletes: printings missing from a file are marked retired, so owned copies and wants keep their identity. Old text IDs such as `lorcana:lorcanajson:en:1` remain resolvable. Signed-in Lorcana screens read the database, so a published set appears for everyone the next time they open the app (their cached catalogue is replaced because the revision changed). See the [data model](DATA_MODEL.md).

## Rollout and validation

Lorcana needs migrations 011–029 of the chain in [SUPABASE_SETUP.md](SUPABASE_SETUP.md) (collections 022, wishlists 026–027, Hunt 028), the Lorcana sets published from **Card database administration**, and a hard reload of the app (the service-worker cache name advances with every version). A quick acceptance pass on a phone:

1. Sign in, open Lorcana, create a collection, add cards, reload and check the counts persist.
2. Preview the supplied CSV (`test/fixtures/lorcana-starter-decks.csv`), confirm 55 matched rows / 120 copies, import, repeat and verify unchanged totals. Export the CSV and inspect Dreamborn's preview before confirming any real import there.
3. Share the collection with a second account as Viewer: it should appear in their menu as view-only with editing disabled. Invite an e-mail without an account and check it is claimed at sign-in.
4. Create a wishlist linked to the collection, add a card, a character and a set, and check Hunt: Need shows what is still missing, Collect shows what the collection lacks, **Got it** adds a copy and a viewer's **I found one** reaches the owner's inbox.
5. Verify offline reload of a recently opened collection, regular/foil quantities and the phone layout. Switching to Pokémon must behave as before.

Local validation: unit tests cover the supplied-file round trip, parsing, invalid/ambiguous inputs, zero/duplicate handling, retired records, scoped snapshots, stale reads, account switching, the collection picker, the revision-keyed catalogue cache, backup ID mapping, wishlists and Hunt; the isolated SQL suite covers catalogue, accounts, collections, wishlists, Hunt and sharing. Not performed: signed-in acceptance on a phone of the newest screens and a Dreamborn-side import preview.

## Product decks and wishlist relevance

Database, Collection and Hunt offer a product-deck filter and a **Browse product decks** panel. The bundled catalogue contains published Lorcana product lists, including starter decks, Quest decks and Gateway contents. Selecting a product filters the cards in the current tab; other filters still apply. Database and Collection show how many copies the selected product contains and mark cards that are still wanted. Hunt shows only wanted finishes the product supplies.

Each product reports useful copies separately for every applicable wishlist (all accessible Lorcana lists in Database/Collection, selected lists in Hunt). These counts reuse Hunt's remaining quantities after the wishlist's linked collection, including finish preferences and grouped versus master-set printings. Counts are capped by the product's fixed contents and each want's remaining quantity; a physical copy is not counted twice for overlapping wants. Upgrade wants retain Hunt's upgrade behavior. Random booster contents and live retailer availability are not included.

Wishlist relevance requires an account and a connection. Loading failures show an unavailable state, and truncated Hunt results are labeled as partial counts. Returning to Hunt refreshes ownership. Product contents and official type icons are bundled for offline browsing.

Refresh product contents with `node scripts/update-decks.mjs` after updating `data/lorcana-en.json`. The importer validates every printing before replacing `deck-data.js`; each product retains its upstream source URL. The shared product model has a game field for future Pokémon products; no Pokémon deck lists are bundled yet. This feature uses existing catalogue and wishlist RPCs and requires no SQL migration.
