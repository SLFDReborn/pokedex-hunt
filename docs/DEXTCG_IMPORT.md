# DexTCG CSV import (0.10.0)

## Enable and use

Apply `supabase/migrations/202612160008_dextcg_import.sql` once after the previous migrations, then reload the app. This adds an owner-only merge function; it requires no new tables or keys. For the current 0.10.0 client, also apply migration 009 after 008; its shared write locking covers CSV imports. Codex has not applied either migration to your live project.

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

## Manual checks

1. Preview an export: Japanese rows should have explicit skip reasons. With Ignore variants checked, finish rows should combine into Any finish using the largest quantity; uncheck it and verify separate finish targets.
2. Try a Chinese row, a quoted semicolon/newline in a note, a leading-zero number, an unmatched set and an already-owned row.
3. Import into an owned list, then import the same files again: quantities should stay unchanged. Add overlapping files and verify duplicate rows keep the larger value.
4. Verify Need/Upgrade for new entries, preserved existing priorities, and the correct variant choices in Hunt/Found and social notifications.
5. Try a viewed list, switch lists before import, and retry after an interrupted response.

Automated tests now cover CSV parsing, unsupported locales, ambiguity, variant/language identity, maximum quantities and priority rules. Isolated PostgreSQL checks cover import authorization and races with direct quantity writes. See the [remediation record](AUDIT_REMEDIATION.md); real exports, interactive app behavior and deployed Supabase acceptance remain with the user.
