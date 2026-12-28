# Feature guide

Everything the app does today (version 0.14.0), screen by screen, including how it is presented. For how it works inside, see [ARCHITECTURE.md](ARCHITECTURE.md); for setup and history, [PROJECT_GUIDE.md](PROJECT_GUIDE.md) and [CHANGELOG.md](CHANGELOG.md).

## 1. The app at a glance

```text
┌────────────────────────────────────────────────────────┐
│ [logo] TCG Hunt   [ ◉ Pokémon | 💧 Lorcana ]  [ online ●]│  fixed top bar: brand, game icons, connection pill
├────────────────────────────────────────────────────────┤
│                                                        │
│   … the selected tab's content …                       │
│                                                        │
├────────────────────────────────────────────────────────┤
│ ⌕ Database │ Collection │ Lists │ 🗺 Hunt (2) │ Profile │  bottom navigation, badge = unread finds
└────────────────────────────────────────────────────────┘
```

- **Two games, five tabs.** Both games have the same tabs: **Database** (every card, owned ones in colour, the rest in greyscale), **Collection** (only the cards you own), **Lists** (wishlists), **Hunt** (what to look for) and **Profile**. The game is chosen with the two icons in the fixed top bar; the tab stays the same when the game changes. Panels that belong to one game are hidden for the other.
- **Database and Collection** share one screen per game: a search box (card name, Pokémon, character, franchise or number), set, ownership (Database only), energy type (Lorcana: ink) and rarity as multiselects, and "More filters" (language, card type, number). Cards show small energy/ink icons; Hunt has the same energy/ink and rarity multiselects. Cards show their basic info and "N copies owned" / "No copies owned". Cards are listed by set release date (oldest first), then card number, in all languages unless one is chosen.
- **Pokémon Characters and Decks.** The Pokémon Database and Collection tabs have the same sub-tabs as Lorcana (Cards, Decks, Characters). **Characters** lists every Pokémon species with its Pokédex number, picture and how many of its cards the collection holds (a bar and a percentage; every printing counts as its own card); a species page shows all its cards, owned ones in colour (Database: All / Owned / Missing; Collection: owned only). **Decks** are decks you build: a name, a description, up to 60 cards (any language and finish, owned or not), two cards chosen as the picture, an **I own this deck** flag, and a completion percentage against the collection. A warning appears above four copies of a name (basic Energy is exempt) but the deck can still be saved. Collection lists only owned decks. Decks are saved per collection and need a connection; viewers see them but only owners edit. There are no published Pokémon decks, no wishlist actions on these views yet, and no deck list import.
- **Card popup.** Tapping a card opens the card in colour with its details, the copies owned per finish (owners change them with − / + or by typing; Collection owners can also remove all copies) and **Add to list…** (Need/Upgrade for Pokémon, Need/Upgrade for a Lorcana card). Copies are never edited in the grid. The collection picker, sharing, import and export live under **Manage…** at the top of Database/Collection.
- **Variants (Lorcana).** Printings with the same art (a rare and its promo, a reprint) are one *art group*. Database and Collection group them by default (toggle **Group variants**): one tile, "N versions", copies added up; the popup lists each version. Different art (Enchanted, Epic, Iconic, another artist) is never grouped. A wishlist's **Cards with the same art** setting chooses between *count as one* and *every printing (master set)*; Hunt shows grouped printings as one card.
- **Lists** shows the selected list (or wishlist) in one line with **Edit or change list**, which opens the picker, "create" and "settings & sharing".
- **Hunt** selects the lists with one multiselect button ("Hunting in: All 3 lists ▾") for both games.
- **Routes.** The address records game and tab (`#lorcana/catalog`, `#pokemon/database`), so reloads, links and the browser's back button return to the same screen.
- **Connection pill** (top right) shows online/offline. A light-blue banner (`notice`) under the navigation reports results and errors; errors turn it red.
- **Installable and offline-capable**: add to the home screen; the shell, saved lists and the downloaded catalogue keep working offline (see §8).

## 2. Visual language

| Element | Meaning |
| --- | --- |
| 🔴 **Red** (`#c53b49`) | **Need**: you have nothing for this yet. |
| 🟠 **Orange** (`#d98119`) | **Upgrade**: you want another or better copy. |
| ● **Circle** marker | A **species** want (any card of that Pokémon). |
| ■ **Square** marker | An **exact card** want (this printing, language and optionally finish). |
| Letters in a marker (1–3) | The **list's abbreviation**, so many lists can share one Hunt result. |
| Faded marker | A **view-only** list (you can see it, you cannot change it). |
| Small number badge on a marker | Outstanding **quantity**. |
| Teal (`#1b6370`) buttons | Primary actions; light blue-grey buttons are secondary. |
| Card tile | Card image (63 × 88 ratio), name, `Set · number · rarity`, then actions. A coloured top border repeats red/orange. |
| "No image available" | The source has no scan; the tile still works. |
| Lorcana mode chips | **Need ×n** / **Upgrade ×n** / **Collect** on Hunt tiles. |

Layout rules: a responsive grid of tiles (2 columns on phones, 165–190 px minimum otherwise); panels with rounded corners on a light blue-grey background; the Hunt flow is two steps on phones (step bars with counters) and one page on large screens; dialogs are used for search, create/edit list, sharing, import, found-card choice and the inbox. Controls are at least 44 px high, focus rings are visible, and live regions announce status text. The **Print placeholders** action produces an A4 sheet of 63 × 88 mm placeholder cards (3 × 3) for binders.

## 3. Accounts, lists and sharing (both games)

- **Sign in with Google** (Profile). Without configuration the app runs local-only on one device (Pokémon list on the device, Lorcana from the bundled catalogue).
- **Lists and collections** each have members: **Owner** (edits everything, manages members) and **Viewer** (reads, can report finds). A list or collection always keeps at least one owner. Owners are equals, with no "creator" privilege.
- **Invitations by e-mail.** An existing account is added immediately; otherwise the invitation is claimed automatically at sign-in (confirmed e-mail required).
- **Wishlists** belong to one game; **collections** belong to nobody in particular, so one collection can serve Pokémon and Lorcana lists and both Collection tabs share the same picker.
- **Profile** shows your Google name and avatar, counts of collections you own/can view, every list you can open, and the sync state (pending edits can be exported or discarded). Sign-out hides private views; it does not erase browser data.
- **Test identity.** An administrator can pair an e-mail/password account with a Google tester; Profile then creates two resettable `[TEST]` wishlists with opposite roles so both sides of finds can be exercised alone. See [TEST_ACCOUNT.md](TEST_ACCOUNT.md).

## 4. Pokémon

### 4.1 Manage lists

The selected list (a picker at the top; **Edit list** and **＋ Create list** dialogs for name, 1–3 letter marker and sharing) has two sub-tabs:

- **Pokémon** — species wants. Tiles show the Pokémon, its number, red/orange status and − / ＋ quantity and Found actions. **＋ Add Pokémon** searches by name or Pokédex number. Search and priority filters sit above the grid.
- **Cards** — exact-card wants. One tile per card with its finishes grouped underneath, each with quantity, priority and actions. **＋ Add card** searches the shared catalogue by Pokémon name/number, set name or abbreviation, collector number, rarity group and card type (Pokémon, Trainer, Energy). **Import DexTCG CSV** adds *missing* copies (see §4.4).
- **Print placeholders** prints stand-in cards for the binder.
- Statuses: **Need** (red), **Upgrade** (orange). A card matching both a species and an exact want offers separate actions. Quantities are 0–999; finding one copy lowers it by one.

### 4.2 Hunt (shopping mode)

Two steps, designed for standing in front of a card table:

1. **Choose sets.** Tick which lists to hunt for (all your owned and viewed lists by default), then pick the sets in front of you (search by code, name or era, or select an entire series; your collections' sets come first). The step bar shows how many cards, sets, missing and upgrade targets you have selected.
2. **Find cards.** All matching cards from the checked lists, owned lists first, with circle/square markers per list. Filters: text (name, number, Pokémon #), rarity (all / common & uncommon / common, uncommon & regular rare) and priority.
- **Found** records a copy. With several matching lists or targets it opens a chooser; on a list you own it updates directly; on a list you only view it opens a **notification composer** ("found for someone") with an optional note.
- **Hunt inbox** (map-icon badge on the tab and a button at the top): one card per page, who found it, the note, and **Accept / Decline** with optional feedback. Finders see the decision and feedback in the same inbox. Notifications refresh while the app is open; there is no e-mail or push.

### 4.3 Collection (owned copies)

- Pick a **collection** (create, rename, share) and, once a second catalogue language exists, a **card language**.
- Browse **Owned cards**, **All cards** or **Not owned**, filtered by set, name/Pokédex number, card number, rarity group and card type. Each tile lists every finish the card has (Regular, Reverse holo, Holo, 1st edition, …) with **− / number / ＋**; changes save immediately and are idempotent.
- A summary line shows owned copies and distinct cards.
- **Import DexTCG CSV / backup**, **Export spreadsheet** (one row per card finish with a Language column) and **Export full backup** (JSON v2 with a language per entry; v1 still restores).

### 4.4 Importing from DexTCG

Two imports exist, with opposite meanings of the same file:

| Import | Where | Reads | Result |
| --- | --- | --- | --- |
| Wishlist | Manage lists → Cards | Folder Quantity − Quantity (missing copies) | Need/Upgrade wants; can **ignore variants** (Any finish) |
| Owned copies | Collection | Quantity | Counts per card finish; **set** (repeatable) or **add**; finish mode **Match** (approximate unknown finishes), **Strict** or **Ignore** |

Both preview first (nothing changes until Import), list skipped rows with reasons and offer a downloadable report. The owned import handles several languages, 200,000 rows and saves in blocks of 5,000. Details and matching rules: [DEXTCG_IMPORT.md](DEXTCG_IMPORT.md).

### 4.5 Languages and catalogue sources

English is the default catalogue. Japanese, Simplified/Traditional Chinese, Korean and European languages are separate catalogues (set and card names in that language), filled by catalogue administrators. Gaps in TCGdex are filled by packs (older Japanese sets, Half Decks, Energies, Battle Academy, special Japanese products, Simplified Chinese). See [SHARED_CATALOGUE.md](SHARED_CATALOGUE.md).

## 5. Disney Lorcana

### 5.1 Collection

Pick a collection (or work locally without an account). Browse owned / all / not owned by set, name, number or ink. Each printing has an independent **Regular** and **Foil** count (0–9999) with a Save button. **Import Dreamborn CSV / backup**, **Export for Dreamborn** and **Export full backup** (JSON). The import is a preview with matched cards, old/new counts and skipped rows; modes **Set to the file's counts** (default) and **Add to what I own**. Only changed finishes are saved, so Pokémon copies in the same collection are never touched.

### 5.2 Wishlists (Manage lists)

A Lorcana wishlist can be compared with one of your collections. **＋ Add to wishlist** offers four kinds of wants, each with an optional finish:

| You look for | Modes |
| --- | --- |
| A specific card | Need or Upgrade, with quantity |
| A character | Need (any card of the character), Upgrade or Collect |
| A whole set | Collect |
| An ink, card type or subtype (e.g. Songs) | Collect |

Rows show a picture (characters, sets and inks borrow a representative card), the label, detail and finish, with − / ＋, a mode selector and remove. **Settings & sharing…** renames, invites (Owner/Viewer) or deletes. Wishlists need a connection.

### 5.3 Hunt

Cards your wishlists still look for, with checkboxes per wishlist, filters (text, set, kind of want) and a **Refresh**. Each tile shows chips such as **Need ×2**, **Upgrade ×1**, **Collect**, the wishlist name and finish. Owners press **Got it** (adds a copy to the linked collection, in a chosen finish, and lowers an Upgrade want); viewers press **I found one**. A **Found cards** inbox at the top lets owners **Accept** (same as Got it) or **Decline**, and lets finders see the answer.

Rules: **Need** = quantity − copies owned (any card of the character for character wants); **Upgrade** always shows its full quantity; **Collect** shows every matching card the collection lacks.

## 6. Administration (catalogue administrators only)

Panels appear in **Profile** when your account has the `catalog_admin` role.

- **Shared catalogue administration (Pokémon).** Choose a **language**, *Check for sets* (compares TCGdex with the database), *Import missing sets*, import or refresh one set, *Refresh all imported sets*, stop and resume. **Catalogue pack**: choose a pack file, see which sets would be imported and which are skipped (already held by another provider), import it (retries each set three times; running again resumes); a checkbox forces a refresh.
- **Card database administration (Lorcana).** Choose a LorcanaJSON `allCards.json`; each set is compared with the database (*not in the database*, *database has N*, *in the database*) and published atomically; new rarity names get a tier. This is how a new Lorcana set is released to everyone without a deployment.
- Publication never deletes: printings missing from a source are marked retired so wants and owned copies keep their identity.

## 7. Backups and exports

| What | Format |
| --- | --- |
| Pokémon wishlist (selected list) | JSON v2 (v1 imports still work); merge (red wins, larger quantity) or replace (type REPLACE) |
| Pokémon collection | JSON v2 backup; spreadsheet (CSV) |
| Lorcana collection | JSON `pokedex-hunt-lorcana` v1; Dreamborn CSV |
| Import reports | CSV, from the preview of either DexTCG import |

## 8. Offline behaviour

| Works offline | Needs a connection |
| --- | --- |
| Opening the app shell and saved Pokémon wishlists (restored sign-in is honoured for seven days after membership was verified) | New Pokémon card searches, DexTCG matching and saving |
| Editing Pokémon wants (queued, replayed safely when back online) | Collection edits and imports for both games, Lorcana wishlists and Hunt |
| Hunt over metadata saved by **Download / update offline cards** | Social finds and the inbox |
| Reading a recently loaded Lorcana collection | Sharing and administration |

Scans are separate from metadata: **Save wanted images for offline use** caches them; **Clear downloaded images** frees space; **Protect offline data** asks the browser not to evict storage. Server access is checked again before any queued write is sent.

## 9. What is intentionally not there

No e-mail or push notifications, no automatic Dreamborn/DexTCG sync, no deck or binder tracking yet (copies in decks are not subtracted from "owned"), no cross-language card linking, no offline queue for collections. See [ROADMAP.md](ROADMAP.md).
