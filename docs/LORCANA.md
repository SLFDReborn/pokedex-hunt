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

**Need:** you need this many; it counts as found once the linked collection holds that many copies. **Upgrade:** you want another copy even if you own one. **Collect:** you want every matching card; the ones the collection lacks are what Hunt shows. Collect requires a linked collection, because without one there is nothing to compare against. Wants are shown as tiles like the Decks and Characters views: the two cards that stand for a character, franchise, set, ink or card type (the rarest ones with different art; a single card for a card want), its name, the card count and, for Collect, how far along it is (5 / 43 · 11% with a bar; see [Characters, franchises and sets](#characters-franchises-and-sets)). Each tile has a small pencil icon at the top right (owners only) that opens the **edit screen**: change how the want counts (Need, Upgrade or Collect), adjust the quantity with − and ＋ (Need and Upgrade) or **Remove from wishlist**. The search results and the preview of what you are about to add use the same images. Wishlists need a connection; there is no offline queue yet. The screen keeps what it loaded when you switch tabs or come back to the app: use **Refresh** to pick up changes other people made (the time of the last load is shown). The address shows the game and tab (for example `#lorcana/catalog`), so reloads, links and the back button return to the same screen.

**Sharing:** owners invite people by email as Owner or Viewer. Someone who already has an account is added immediately; otherwise the invitation is accepted automatically when they sign in with that email. Owners can change access levels and remove people, and a collection always keeps at least one owner. Collections you were invited to appear in the same menu; view-only ones are marked. If you used the previous list-based inventory, a collection named after its list was created for you with the same members.

## Characters, franchises and sets

Database has the sub-tabs **Cards, Decks, Characters, Franchises and Sets** (the tab bar scrolls sideways on a narrow screen). **Collection** has **Cards, Decks and Characters** for now, and shows only what you own: its Characters gallery lists the characters of which you hold a card, and a character's page lists only the cards you own (the progress still counts all of them). Each of the last three is a gallery of *card groups* with a picture (the two rarest cards with different art), the number of cards and how much of the group the selected collection holds. Opening one shows its page: the progress bar, a filter (all, missing, owned) and every card of the group, in colour when the collection holds it and grey when it does not. The same screen opens for the inks, card types and subtypes a wishlist can collect (`#lorcana/database/inks/amber`); they have no tab of their own.

- **Groups.** *Characters* are the Character-type cards grouped by the name before " - " (as the server's character wants are; an action or item is not a character). *Franchises* come from the card's franchise, *Sets* from its set. Characters with a single card are hidden until you tick **Include characters with one card** (866 of about 1,400). Galleries can be searched and sorted (most cards, name, most or least complete; sets also by release date). Addresses are `#lorcana/database/characters/elsa`, `…/franchises/frozen`, `…/sets/1`; Characters also exists under Collection (owned cards only).
- **★ Still wanted** marks the cards of a group page that are still wanted on one of your wishlists (the same data as the badge in the Cards tab; it needs a connection). The galleries do not show it.
- **Wishlist icon and adding.** A small bookmark on a gallery tile (characters, franchises, sets) says the group itself is on one of your wishlists in any mode (Need, Upgrade or Collect); hover for which. A group's page says the same and has **＋ Add to wishlist…**: choose a wishlist you own and how it counts. A character can be a Need (with a quantity), Upgrade or Collect; a franchise, set, ink, card type or subtype can only be collected, which needs a wishlist with a linked collection. A group that is already wanted is not added twice (the message says in which mode). The group is found in the database by its name, so this needs a connection.
- **Counting** follows the rule Hunt uses for Collect: a card counts as owned when the collection holds at least one copy in any finish, and with **Group variants** on, printings with the same art count once (off: every printing counts). The switch is shared with the Cards tab.
- **From a wishlist.** In **Lists**, a character, set, franchise, ink or type want is a link to its group, and every **Collect** want shows `12 / 30 · 40%` with a bar, counted in the wishlist's linked collection with the wishlist's own printing rule (grouped or master set). Clicking the link switches the selected collection on Database and Collection to the wishlist's collection (it is remembered like any selection), sets Group variants to the wishlist's rule so both screens show the same numbers, and opens the group on the Database tab. A wishlist without a linked collection, or one you cannot read, still links but shows no percentage.
- **Offline file.** The bundled catalogue has no card types or franchises, so without the database Characters and Franchises explain that they need the online catalogue; Sets and Inks work.
- No migration is needed: groups are worked out on your device from the catalogue and the collection you already load.

## Hunt
Open **Hunt** with Disney Lorcana selected. It lists the cards your wishlists are looking for, loaded when you open it (use **Refresh** to reload). Tick the wishlists to include (your choice is remembered per account), then filter by set, kind of want or text.

- **Need ×n:** n is what is still missing (the quantity minus the copies the linked collection holds). A character want counts copies of any card of that character.
- **Upgrade ×n:** shown with its full quantity, even if you own the card.
- **Collect:** shown for every matching card the collection lacks.
- **One tile per card.** Printings with the same art are one tile (`N versions`); filtering on a set shows the printing from that set. Card tiles everywhere show the name, subtitle, `Set name (Set N)` (other codes such as Q1 stay as they are) and the card number on its own row. On a phone the filters fold behind a **Filters** button.
- **One button per card.** Every Hunt tile has a single **Got it** button (**I found one** when only viewer lists want the card). When it is clear what you hold (one printing, one want, one finish) it is recorded at once. Otherwise a popup asks which **version** you got (a card with several printings of the same art lists them, with pictures), the **finish** (regular or foil, when the card and the want allow both) and, when several wishlists or wants ask for the card, which one it **counts for**.
- **Got it** (list owners): adds one copy to the linked collection, in the finish you choose, and lowers an Upgrade want (a Need want only when there is no collection to add to). Repeating a tap on a slow connection cannot add twice.
- **I found one** (viewers): tells the owners. They see it under **Found cards** with **Accept** (same as Got it, adding the card to the collection) or **Decline**; senders see the answer and mark it as seen.

Hunt needs a connection and an account. Copies held in decks or binders are not subtracted yet.

Lorcana is English-only. Pokémon wishlist priorities do not automatically add or remove owned Lorcana copies; the two games only share the collection and wishlist infrastructure.

## Dreamborn CSV exchange

The import preview has **Rows** and **Summary** tabs. Summary shows added copies and new unique printings per set (regular and foil combined), based on the selected Set/Add mode; decreases and skipped rows do not count as additions. It also counts newly owned printings still wanted on wishlists linked to the collection being imported, respecting requested finishes and counting each printing once across lists. Wishlist results load separately; incomplete results are marked as a minimum, and failures are shown rather than reported as zero.

**Wishlist Needs** shows exact before/after coverage for affected Needs, including already-owned cards that gain copies, partially covered Needs and coverage lost by reducing counts. Needs that become fully covered are **Ready to complete**; the import never marks them Completed. The database uses the same coverage engine as Hunt, including reservations, competing Needs, active deck/binder slots, finishes and printing rules. This requires migration **047** (after 046); until applied the preview explicitly says coverage is unavailable. Set/Add changes reload the projection, and older responses are ignored. The preview temporarily runs the stock writer in a rolled-back database subtransaction, leaving inventory, revisions, operation receipts and completion markers unchanged.

**Download report** exports one CSV with a **Section** column: row results (including Owned now and After import), per-set totals, the linked-wishlist summary, and each affected Need's required quantity and before/after coverage. Loading, partial and unavailable results are explicitly included. Download after the preview finishes loading for a complete report; it describes the selected import mode's projection, not a confirmation that the import has been saved.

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

The bundled `data/lorcana-en.json` (3,556 English printings from [LorcanaJSON](https://lorcanajson.org/), generated 2026-11-08, format 2.4.1) is no longer shipped to the browser; it feeds the deck tooling (`scripts/update-decks.mjs`) and the tests. Refresh it with `npm run update:lorcana` (or `node scripts/update-lorcana.mjs path/to/allCards.json`); signed-in people get new sets through the admin panel below.

Owned counts are saved to the selected collection (`collection_set_items`, migrations 017/022). Writes are atomic and compare the loaded revision; a concurrent edit causes a refresh/review message instead of silently overwriting counts. Successful operation retries cannot reapply an old snapshot. Unknown save outcomes require refreshing before further edits. These edits are not queued offline. A successful read saves an account/collection-scoped snapshot for up to seven days; signed-out views hide it, and server access is checked when reconnecting. Browser storage failures do not imply cloud save failure.

Backups and Dreamborn exports keep the provider IDs (`lorcana:lorcanajson:en:N`); on import they are mapped to the database's card IDs, so backups made by earlier versions still restore.

Signed-in people keep an offline copy of the last collection they loaded in this browser (valid for a week, read-only while offline). Export full backups regularly.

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

Database and Collection each have two sub-tabs, **Cards** and **Decks**, and all three of Database, Collection and Hunt keep a deck filter. The bundled catalogue contains published Lorcana product lists, including starter decks, Quest decks and Gateway contents. Selecting a deck in the filter narrows the cards of the current tab; other filters still apply. Database and Collection show how many copies the selected deck contains and mark cards that are still wanted. Hunt shows only wanted finishes the deck supplies.

### The Decks tab

The Decks sub-tab is a gallery. Each deck shows its picture (two cards), name, type (Starter, Gateway, Quest, later Custom), ink icons, release date, an **Owned** badge and a completion bar. Opening a deck (#lorcana/database/decks/<code>, so links and the back button work) lists every card with the copies owned against the copies needed, foils marked and missing cards in grey. The page also offers **I own this deck**, **Show in Cards tab** (applies the deck filter), the deck-list source and the wishlist relevance below.

- **Pictures.** Published decks have no product photo in any source, so the picture is two of the deck's own cards: its foils (the featured cards of starter and Quest decks), and for Gateway and scenario decks the characters named in the deck's name, then the rarest cards. `deck-meta.js` can override this per deck with `cover: [<LorcanaJSON card id>, <card id>]`.
- **Gateway is two decks.** LorcanaJSON lists the two Gateway starter decks and the four reward packs as six decks. The importer (`scripts/deck-bundles.mjs`) merges them into the two starter decks: each reward-pack card goes to the starter deck that shares its ink (the packs hold cards of all four inks), so each deck has 30 + 36 = 66 cards and says which packs it includes.
- **Release dates** are curated in `deck-meta.js` (LorcanaJSON has none for decks). Starter decks use the retail date of their set. Decks without an entry show no date.
- **Completion** is the share of the deck's copies the selected collection holds: each entry needs its own finish (a foil entry is not filled by a regular copy). It is measured per deck against the whole collection, so a copy shared by two decks counts in both; copies are not reserved for decks yet.
- **Owned** is a flag saved with the collection (it does not change the inventory). When a deck is owned but not complete, the page offers **Add N missing copies to my collection**, which adds exactly the missing finishes to the inventory in one save.
- **★ Still wanted** marks a deck tile when copies of it are still wanted on one of your wishlists (hover for which; counted like the lines on the deck page) and the card tiles of a deck page that are still wanted. It needs a connection.
- **Visibility.** Database lists every deck (filters: all, sold, mine, owned, not owned). Collection lists only the owned decks of the selected collection, and its deck filter offers only those. Hunt's deck filter and panel list published decks that are **not** owned in any collection linked to the selected wishlists, plus the decks you built in those collections while at least one of their cards is still wanted (a deck with nothing left to find has nothing to hunt).
- **Storage.** Deck state is one small document per collection (`{ownedProducts:{<code>:<date>}, decks:[…]}`) with its own revision, saved like the inventory: `collection_decks_get` / `collection_decks_save` for database collections (migrations 037 and 038), this browser for the local collection. Only collection owners can change it; viewers see it. Without migration 037 the Decks tab still works, but ownership is read-only.

### Your own decks

**＋ New deck** (Decks tab; owners only) opens the builder: a name (up to 80 characters), a description (up to 500), **I own this deck** (on by default), a card search (name, number, set or ink, the same search as Cards) and the list of cards in the deck.

- Each row is a card with a **finish** and a count: *Any finish* (a regular or foil copy both count), *Regular* or *Foil*. Add the same card twice with different finishes for separate regular and foil counts. A deck holds at most **60 cards** in all; adding more is refused. More than **four copies of one card name** (any printing or finish) is flagged but can still be saved.
- Cards you do not own can be added; they are marked *Not owned: N missing* and lower the deck's completion.
- **★** marks up to two cards as the deck's picture; without a choice the same automatic rule as for published decks applies.
- A built deck shows **Custom**, its inks and the date it was added. Its page has the Owned toggle (owned decks appear under Collection), **Edit**, **Delete** (the cards stay in the collection), **Show in Cards tab** and the missing-copies action.
- Decks are saved with the collection and shared with its members; viewers see them but cannot change them. A collection holds at most 100 decks.
- **Backups.** **Export full backup** now writes version 2, which also carries the owned decks and your own decks; version 1 files still restore. Restoring a version 2 file adds its decks to the ones already there (same deck id: the file wins) and unites the owned decks. Cards in decks are stored by their LorcanaJSON ID, so a backup restores into any collection and into the local one.

### Missing cards, copies and deck lists

- **Add missing to wishlist…** (deck page, when cards are missing; needs an account and a connection) adds every missing card as a **Need** to a wishlist you own: one want per card and finish (an *any finish* entry becomes a want for either finish). A Need compares its quantity with the copies in the wishlist's linked collection, so when the wishlist compares with the collection the deck was measured against, each Need asks for the copies the deck **needs** and Hunt shows what is still missing; for a wishlist with another or no collection it asks for the copies still **missing**. A Need that already exists only grows to that quantity, never shrinks; a card that is already wanted as Upgrade or Collect is left alone. The dialog reports how many wants were added, raised, already there or left alone.
- **Copy as my deck** (published decks) opens the builder with the deck's cards, finishes and picture as a new deck called "Copy of …". A deck over 60 cards (the Gateway decks have 66) has to lose the extra cards before it can be saved.
- **Copy list** (every deck) puts the deck on the clipboard (or downloads a `.txt` file) as plain text, sorted by name: `3 Elsa - Snow Queen`, `1 Elsa - Snow Queen (foil)`. Regular and any-finish entries have no mark, so *regular* and *any finish* are not told apart in the list.
- **Paste a deck list** in the builder adds cards from such text: an optional quantity (`3`, `3x`, `3 ×`), the card name (case, accents and punctuation are ignored, so `elsa snow queen` works), and an optional `(foil)` or `(regular)`; blank lines and lines starting with `#` or `//` are ignored. A name with several printings takes the regular one from the oldest set (never a promo or Enchanted); change the finish in the list afterwards. Names that are not found are listed and nothing is guessed; cards beyond 60 are reported and skipped.

Each deck reports useful copies separately for every applicable wishlist (all accessible Lorcana lists in Database/Collection, selected lists in Hunt). These counts reuse Hunt's remaining quantities after the wishlist's linked collection, including finish preferences and grouped versus master-set printings. Counts are capped by the product's fixed contents and each want's remaining quantity; a physical copy is not counted twice for overlapping wants. Upgrade wants retain Hunt's upgrade behavior. Random booster contents and live retailer availability are not included.

Wishlist relevance requires an account and a connection; it is shown on a deck's page in the Decks tab and in Hunt's deck panel. Loading failures show an unavailable state, and truncated Hunt results are labeled as partial counts. Returning to Hunt refreshes ownership. Product contents and official type icons are bundled for offline browsing.

Refresh product contents with `node scripts/update-decks.mjs` after updating `data/lorcana-en.json`. The importer validates every printing before replacing `deck-data.js`; each product retains its upstream source URL. The shared product model has a game field for future Pokémon products; no Pokémon deck lists are bundled yet. Browsing decks uses existing catalogue and wishlist RPCs; saving which decks are owned needs migration 037, and building your own decks needs 038.
