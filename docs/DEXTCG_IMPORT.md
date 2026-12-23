# DexTCG CSV import

> **Two imports.** This page describes the wishlist import (Manage lists), which reads *missing* copies, and the owned-copies import (Collection tab, since 0.13.8; see [Importing owned copies](#importing-owned-copies-collection-tab-since-0138)), which reads the Quantity column. The wishlist-import sections below keep their original wording (0.9–0.10); where they mention "migrations 001–009" or Japanese rows being skipped, the current rules are the ones in the owned-copies section and in the [project guide](PROJECT_GUIDE.md).

## Enable and use

The wishlist import needs migration 008 (an owner-only merge function; no new tables or keys) and the later shared write locking of migration 009; both are part of the normal chain in [SUPABASE_SETUP.md](SUPABASE_SETUP.md) and the function now runs on the `wishlist` schema.

In **Manage lists → Cards**, choose a list you own and click **Import DexTCG CSV**. Select one or several files, choose Need or Upgrade for new wants, and choose whether to **Ignore variants — accept any finish**. Click **Preview import**, review the rows and their skip reasons, then click **Import matched cards**. Use **Skipped rows only** to see unsupported/unmatched entries and **Download overview** to retain the report. The overview keeps the CSV variant and shows the separate **Import as** target.

Ignore variants is enabled by default and remembered on this device. Changing it updates an existing preview without downloading the catalogue again. The variant option was introduced in 0.9.2; current installation requirements are migrations 001–009.

## Import rules

- Missing copies are `max(Folder Quantity − Quantity, 0)`, as requested. Zero missing copies are skipped. Counts must be integers from 0 to 999.
- `International`, English and recognized English locale codes are matched to the English catalogue. Japanese, Chinese and every other unsupported/unknown locale are skipped with a reason. Known non-English card-ID prefixes are also rejected even if the locale claims International.
- Set names are matched conservatively, with source set IDs as a fallback/disambiguation hint. Card name and collector number must then match exactly after punctuation/case/leading-zero normalization. This handles differing IDs when the set name matches (for example DexTCG's `sm35` versus TCGdex's `sm3.5`). Ambiguous, unavailable and unmatched cards are skipped rather than guessed. Importing missing English sets through catalogue administration may resolve some skipped rows.
- With **Ignore variants** enabled, matched rows for the same card and language become one `standard` target, displayed as **Any finish**. It keeps the largest row-level missing quantity, not the sum: Normal ×1 + Reverse Holo ×1 becomes Any finish ×1; ×2 + ×3 becomes Any finish ×3. Existing Any finish targets retain their priority and larger quantity. This changes new imports only; previously imported finish-specific targets are not deleted or converted automatically.
- With **Ignore variants** disabled, Holo, Reverse Holo, Normal, Cosmos Holo, Expansion Stamp and other finish labels remain separate exact wants. Labels are trimmed, lowercased and limited to 40 characters. The base card is verified against the catalogue; special finish labels are preserved from the export, not independently authenticated against TCGdex's incomplete variant flags.
- Manage lists displays one tile/image per card, with each wanted finish/language and its quantity, status and actions underneath. This also groups previously imported wants; no re-import or database cleanup is needed. Priority/search filters show only the matching finish rows.
- An existing generic `standard` want remains distinct from a specifically imported `normal` or `holo` want. Hunt shows all matching finish targets and the Found chooser identifies which one to record or report to another owner.
- Duplicate rows for the same card/language/variant, including across selected files, keep the larger missing quantity. Existing wants keep their status and the larger quantity. Re-imports are repeatable merges, not additions of every copy again. A new import can restore a card already marked collected if the source CSV still says it is missing.
- The selected Need/Upgrade status applies to new or restored targets. Existing outstanding targets keep their status. Other cards and species wants are untouched.
- Placeholders, unsupported row types, malformed records and invalid quantities are shown as skipped. DexTCG folder names, positions, custom notes and illustrator columns do not modify list settings or create app notes.

The original implementation notes describe a user-supplied `Voltorb & Electrode.csv` with 34 rows (28 International and 6 Japanese). That file is not bundled in this repository and was not revalidated during the audit. Use your own export for manual checks; unsupported Japanese rows should be skipped and English rows matched against the catalogue actually available in your project.

## Clear old card wants and re-import

The manual utility [reset_list_card_wants.sql](../supabase/scripts/reset_list_card_wants.sql) clears **all exact-card wants in one selected list**, across finishes, languages and priorities. It preserves the list, members, general Pokémon wants and shared card catalogue. It has not been run by Codex.

1. Let pending changes for the list finish syncing on all devices, then close the app. Export the selected collection first if you want to keep a backup.
2. In the Supabase SQL Editor, run the script's initial SELECT to find the intended list ID.
3. Replace `NULL` in `v_list_id` with that quoted UUID and run the DO block. It reports the list name and number of cleared wants. Leaving the ID blank prevents changes.
4. Reopen or refresh the app online and confirm the Cards tab is empty. Preview/import the CSV with **Ignore variants** checked.

The cleanup sets quantities to zero and clears priorities while advancing sync versions. These retained sync records are hidden from the Cards tab; the script deliberately preserves operation history so retries remain safe. Old unsent offline edits can restore wants, so complete pending sync before the reset. This utility is separate from migrations and should only be run when you want to clear that list's card wants.

Version 0.10.0 preserves exact tombstone versions for normal card-search re-adds after collection/reset. CSV restoration remains a separate maximum-merge path. The reset script has not been changed or executed as part of the remediation.

## Storage and reliability

CSV files are parsed on the device. Only matched card identities, variant labels, desired quantity and priority are sent to Supabase. Files are not stored in the repository or uploaded in full. The parser supports semicolon, comma or tab separators; quoted separators and multiline fields; escaped quotes; UTF-8/BOM and UTF-16 BOM exports. Limits are 30 files, 5 MB per file, 10,000 rows, and 5,000 distinct variants per import.

Configured apps need a connection for matching and saving. Pending edits to the selected list must finish syncing first. The server verifies current ownership and catalogue IDs, obtains card metadata itself, and merges the entire batch in one transaction. Repeating the import converges to the same maximum quantities when wants are otherwise unchanged; this is not an operation-ID retry. If someone records a find between requests, re-importing the same CSV can restore the CSV's missing quantity. Concurrent imports retain the larger quantity. If another owner edits a target while the request runs, the merge keeps its current outstanding status. Large lists are read back with pagination.

Changing account/list or losing editing access invalidates the preview. The popup prevents closing during matching/saving; previews make no want changes. A local-only installation can match against its saved catalogue and merge locally, with unmatched records in the same overview.

## Importing owned copies (Collection tab, since 0.13.8)

In **Collection** (Pokémon), choose a collection you own and click **Import DexTCG CSV / backup**. Select one or several DexTCG exports (or a Pokédex Hunt backup, see below), choose the options and click **Preview import**. Nothing changes until you click **Import**.

- **Copies owned are the Quantity column.** Folder Quantity (what a folder wants) is ignored here; rows with Quantity 0 are skipped. The wishlist import above is the opposite: it reads Folder Quantity minus Quantity as missing copies.
- **How the counts are applied.** *Set to the file’s counts* (the default) gives each card in the file exactly that many copies, so repeating the import changes nothing. *Add to the copies I already own* adds the file’s counts; importing the same file twice adds them twice. Cards that are not in the file are never touched. The preview shows the count each card will have afterwards, and rows that would not change anything are marked as already owned.
- **Row types.** A DexTCG export mixes several row types. *Collection* rows hold the copies you own and *standard* (folder) rows repeat them (the larger count wins, never the sum); *deck* and *smart* rows are ignored; placeholder rows are cards in a folder that you do not own. Only the Locale decides the language: International (English) rows go to the English catalogue and Japanese, Chinese and other rows to their own catalogue once an administrator has imported it, otherwise they are skipped with a reason and a count per language.
- **Finishes.** DexTCG’s *Standard*, *Normal*, *Unlimited*, *Shadowless* and *Expansion Stamp* are the card’s regular printing (Normal, or Holo for holo-only cards), *Reverse Holo* is Reverse holo, *Holo* is Holo, *1st Edition* and *W Promo* map to their finishes. Special holo patterns (Cosmos Holo, Poké Ball Holo, Master Ball Holo, Cracked Ice Holo, …) count as Holo when the card has that finish, otherwise as Reverse holo, otherwise as the regular finish. A label that is not recognised (for example an event stamp such as “Pokémon TCG Gym” or “25th Anniversary”), or a finish the card does not list, is by default **counted as the card’s regular finish and flagged “Approximated”** in the Result column, so the copy is not lost; the **Strict** option skips such copies instead. **Ignore finishes** counts every copy as the card’s regular finish; different variants of one card then add up.
- **Skipped rows.** A DexTCG export has many rows with Quantity 0 (wishlist and folder entries). The preview counts them separately as “rows without copies owned”, and lists the reasons owned rows could not be imported with their counts (set not in the catalogue, card not found, …). Those are the rows worth looking at; **Download report** has every row.
- **Repeated rows.** The same card and finish in several files (a collection export and its folders repeat the owned count) keeps the largest count, never the sum.
- **Matching** follows the wishlist rules for English rows: the set by name (the source ID as a hint), the card by collector number and name together; ambiguous or unknown cards are skipped, never guessed. Placeholders and unsupported rows are skipped. **Other languages (since 0.13.11):** the row’s *Locale* picks the catalogue language (Japanese → `ja`, Simplified Chinese → `zh-cn`, Traditional Chinese → `zh-tw`, Korean → `ko`, …). DexTCG names are English while those catalogues are not, so a set is matched by its code (DexTCG `jpn_sv1a` is TCGdex `SV1a`; `scn_30th` is `30th`) and a card by its number alone. The language catalogue must have been imported first; otherwise the preview says “No Japanese catalogue yet” with a row count, and sets whose code is unknown are listed with that code so a mismatch can be diagnosed. Limits: 30 files, 40 MB per file and 200,000 rows for collection imports (the wishlist import keeps its smaller limits). Matching and saving need a connection.
- **Older and special sets (since 0.13.18).** For non-English rows, when a plain number match is not enough, the importer goes on in this order, and flags every such row “Approximated” in the report:
  1. *Two sets share a DexTCG code* (Emerald Break is both `XY6` and `XY6-B`): the cards decide which set it is (number and printed total first, then number).
  2. *The same card listed twice under one number* (Start Deck 100 prints one card per deck): the first printing stands for them.
  3. *Basic energies* with a printed number beyond the catalogue's list (30th Celebration's 169–176/103) are matched to the set's unnumbered basic energy of that type.
  4. *Sets without printed numbers* (Diamond & Pearl era, Entry Pack): the card is matched by Pokémon species (the English name from DexTCG) when only one card of that Pokémon is in the set. This is only tried for sets whose cards mostly have no number.
  A **supplement** set (provider `dextcg`, see docs/SHARED_CATALOGUE.md) holds cards that a source lacks. It never takes a card that its own set already has; the import prefers the original set and uses the supplement only for what the original cannot match.
- **Large collections.** Rows are matched set by set, the preview table shows the first 1,000 rows (skipped rows first; **Download report** has every row), and saving is split into blocks of 5,000 card finishes, each in its own request with a progress message. If a block fails, the earlier blocks stay saved and the message says how many; preview the files again to see what is left (in *add* mode never re-import without previewing, or counts are added twice).
- **Saving** sends only the changed card finishes in one request against the collection revision you previewed. If someone else changed the collection in the meantime, the import stops and asks you to preview again. **Download report** lists every row with its result.
- **Backups.** **Export full backup** downloads a `pokedex-hunt-pokemon-collection` JSON file (version 2: TCGdex card IDs plus a language per entry, every language in the collection); importing it through the same dialog restores those counts (the same options apply). Version 1 backups (English only) still restore. **Export spreadsheet** downloads one row per card finish with a Language column.

## Manual checks

1. Preview an export: Japanese rows should have explicit skip reasons. With Ignore variants checked, finish rows should combine into Any finish using the largest quantity; uncheck it and verify separate finish targets.
2. Try a Chinese row, a quoted semicolon/newline in a note, a leading-zero number, an unmatched set and an already-owned row.
3. Import into an owned list, then import the same files again: quantities should stay unchanged. Add overlapping files and verify duplicate rows keep the larger value.
4. Verify Need/Upgrade for new entries, preserved existing priorities, and the correct variant choices in Hunt/Found and social notifications.
5. Try a viewed list, switch lists before import, and retry after an interrupted response.
6. Collection import: preview a DexTCG export, import with *Set*, import again (no change), then with *Add* (counts double). Check a Reverse Holo row lands on the Reverse holo finish and the Pokémon Collection tab shows the copies.

Automated tests now cover CSV parsing, unsupported locales, ambiguity, variant/language identity, maximum quantities and priority rules. Isolated PostgreSQL checks cover import authorization and races with direct quantity writes. See the [remediation record](AUDIT_REMEDIATION.md); real exports, interactive app behavior and deployed Supabase acceptance remain with the user.
