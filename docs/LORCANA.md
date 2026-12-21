# Lorcana collection support

Implemented locally in 0.12.0. Not deployed; hosted migration and interactive acceptance remain outstanding.

## Use the collection

Choose **Disney Lorcana** in Card game, then select or create a list in Manage lists. Each list has a separate Lorcana inventory alongside its existing Pokémon wants. Owners edit counts; viewers can browse and export. Choose All cards to start adding copies, or filter by owned/missing, set, name, number or ink color. Regular and foil quantities are independent. Distinct printings remain distinct, including reprints and special rarities.

Lorcana is English-only owned inventory in this release. Hunt and Pokémon wishlist priorities do not automatically add or remove owned Lorcana copies. The navigation hides Hunt while Lorcana is selected. Switch back to Pokémon for its existing workflows.

## Dreamborn CSV exchange

Use **Import Dreamborn CSV / backup** to select a file and review matched cards, finishes, old/new counts and skipped rows. Confirming imports only the matched rows. Counts are set to the file values, including zero; unrepresented cards/finishes remain unchanged. Importing the same file again does not add copies. Duplicate card/finish rows are skipped rather than summed. A report can be downloaded before importing. Imports do not run automatically when a file is attached in chat.

The supplied `Wilds-Unknown-Starter-Decks-Dreamborn.csv` has this header:

```csv
Set Number,Card Number,Variant,Count
```

`normal` is regular/non-foil and `foil` is foil. The supplied file contains 55 rows and 120 copies; every row matches the English catalogue and round-trips through export/import without losing counts. A regression fixture is kept in `test/fixtures/lorcana-starter-decks.csv`.

**Export for Dreamborn** creates this CSV layout. Review the destination's import preview and quantity behavior before confirming there: this app does not control whether Dreamborn adds to or replaces existing quantities. No automatic account sync, login or account modification is performed.

Promo and other special-product mappings have not been verified by the supplied file. They can be tracked in inventory, but CSV imports skip unsupported coordinates with a reason. Exports download a skipped-entry report and ask before exporting only mapped cards. They never substitute a retail printing. **Export full backup** retains every entry, including unmapped or unavailable catalogue records, in a separate `pokedex-hunt-lorcana` v1 JSON file. Restore that file through the same preview/import button. Pokémon backups remain separate.

## Catalogue and storage

The bundle contains 3,556 English printing records normalized from [LorcanaJSON](https://lorcanajson.org/), generated upstream on 2026-11-08 (format 2.4.1). Metadata is served from this app's origin and cached with the shell, so browser CORS access to the upstream host is not required. Images are linked to provider-supplied HTTPS URLs; they are not bundled or covered by the Pokémon offline-image download button. Attribution is in [third-party notices](../THIRD_PARTY_NOTICES.md).

To refresh metadata, run `npm run update:lorcana`, review the diff, rerun tests and deploy the updated data with a new shell/version. For an already-downloaded upstream file, use `node scripts/update-lorcana.mjs path/to/allCards.json`. Retired records are retained so owned identities do not disappear. No credentials are required by the updater.

Configured apps save to the selected shared list through migration 011. Writes are atomic and compare the loaded inventory revision; a concurrent edit causes a refresh/review message instead of silently overwriting counts. Successful operation retries cannot reapply an old snapshot. Unknown save outcomes require refreshing before further edits. These edits are not queued offline. A successful read saves an account/list-scoped snapshot for up to seven days; signed-out views hide it, and server access is checked when reconnecting. Browser storage failures do not imply cloud save failure.

Unconfigured local-only apps save to this browser using Web Locks and revision checks. Export full backups regularly. Local inventory is not automatically transferred when configuring Supabase; explicitly export and import the JSON backup into the intended shared list.

## Updating the card database (administrators)

After migration 012, catalogue administrators see **Card database administration** in Profile. To publish a new Lorcana set (or refresh existing ones):

1. Download the English `allCards.json` from [LorcanaJSON](https://lorcanajson.org/) (the file is not fetched by the app).
2. Choose it in the panel. The file is checked locally, then each set is compared with the database as *not in the database*, *database has N* (changed) or *in the database*.
3. Choose **Publish new or changed sets** (or **Publish all sets** to refresh text and images). Each set is one atomic save and is safe to publish again; an interruption leaves finished sets saved.
4. Give any **new rarity name** a tier (common, uncommon, rare, premium, secret, promo). Tiers drive future filters such as bulk or standard cards; imports never fail on an unknown rarity.

Publishing never deletes: printings missing from a file are marked retired, so owned copies and wants keep their identity. Old text IDs such as `lorcana:lorcanajson:en:1` remain resolvable. The Lorcana screens still read the bundled catalogue until the client is switched to the database in a later release, so a new set appears in the database first. See the [data model](DATA_MODEL.md).

## Rollout and validation

1. Apply [migration 011](../supabase/migrations/202612210011_lorcana_inventory.sql) after migrations 001–010. It adds private inventory and receipts plus two authenticated RPCs; it does not modify existing Pokémon wants or provision accounts.
2. Deploy all 0.12.0 assets, including `data/lorcana-en.json`, and reload/close older tabs.
3. Open Lorcana under a test list. Preview the supplied CSV, confirm 55 matched rows/120 copies, import, repeat and verify unchanged totals. Export the CSV and inspect Dreamborn's preview before confirming any real collection import there.
4. Verify owner editing, viewer read-only access, list/account switching, reload, regular/foil quantities and phone layout. Verify that switching to Pokémon retains its normal behavior.

Local validation includes unit tests for the supplied-file round trip, parsing, invalid/ambiguous inputs, zero/duplicate handling, unknown IDs, retired records, scoped snapshots, stale reads and account-switch cancellation. The isolated SQL suite passes 23 checks including owner/viewer/anonymous boundaries, concurrency, retry safety, revoked access, invalid-data rollback and Pokémon data preservation. Static checks pass.

The browser automation host was unavailable during this implementation. Visual/browser acceptance, hosted PostgREST acceptance, a Dreamborn-side import preview and live deployment have not been performed. No user collection was imported into a live account.
