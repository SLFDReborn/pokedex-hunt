# DexTCG CSV import (0.9.0)

## Enable and use

Apply `supabase/migrations/202612160008_dextcg_import.sql` once after the previous migrations, then reload the app. This adds an owner-only merge function; it requires no new tables or keys. Codex has not applied it to your live project.

In **Manage lists → Cards**, choose a list you own and click **Import DexTCG CSV**. Select one or several files, choose Need or Upgrade for new wants, and click **Preview import**. Review the rows and their skip reasons, then click **Import matched cards**. Use **Skipped rows only** to see unsupported/unmatched entries and **Download overview** to retain the report.

## Import rules

- Missing copies are `max(Folder Quantity − Quantity, 0)`, as requested. Zero missing copies are skipped. Counts must be integers from 0 to 999.
- `International`, English and recognized English locale codes are matched to the English catalogue. Japanese, Chinese and every other unsupported/unknown locale are skipped with a reason. Known non-English card-ID prefixes are also rejected even if the locale claims International.
- Set names are matched conservatively, with source set IDs as a fallback/disambiguation hint. Card name and collector number must then match exactly after punctuation/case/leading-zero normalization. This handles differing IDs when the set name matches (for example DexTCG's `sm35` versus TCGdex's `sm3.5`). Ambiguous, unavailable and unmatched cards are skipped rather than guessed. Importing missing English sets through catalogue administration may resolve some skipped rows.
- Holo, Reverse Holo, Normal, Cosmos Holo, Expansion Stamp and other finish labels remain separate exact wants. Labels are trimmed, lowercased and limited to 40 characters. The base card is verified against the catalogue; special finish labels are preserved from the export, not independently authenticated against TCGdex's incomplete variant flags.
- Manage lists displays one tile/image per card, with each wanted finish/language and its quantity, status and actions underneath. This also groups previously imported wants; no re-import or database cleanup is needed. Priority/search filters show only the matching finish rows.
- An existing generic `standard` want remains distinct from a specifically imported `normal` or `holo` want. Hunt shows all matching finish targets and the Found chooser identifies which one to record or report to another owner.
- Duplicate rows for the same card/language/variant, including across selected files, keep the larger missing quantity. Existing wants keep their status and the larger quantity. Re-imports are repeatable merges, not additions of every copy again. A new import can restore a card already marked collected if the source CSV still says it is missing.
- The selected Need/Upgrade status applies to new or restored targets. Existing outstanding targets keep their status. Other cards and species wants are untouched.
- Placeholders, unsupported row types, malformed records and invalid quantities are shown as skipped. DexTCG folder names, positions, custom notes and illustrator columns do not modify list settings or create app notes.

The supplied `Voltorb & Electrode.csv` has 34 rows: 28 International and 6 Japanese. Those six Japanese rows are deliberately skipped; the remaining rows are matched against the catalogue actually available in your project. This is format inspection, not a live import result.

## Storage and reliability

CSV files are parsed on the device. Only matched card identities, variant labels, desired quantity and priority are sent to Supabase. Files are not stored in the repository or uploaded in full. The parser supports semicolon, comma or tab separators; quoted separators and multiline fields; escaped quotes; UTF-8/BOM and UTF-16 BOM exports. Limits are 30 files, 5 MB per file, 10,000 rows, and 5,000 distinct variants per import.

Configured apps need a connection for matching and saving. Pending edits to the selected list must finish syncing first. The server verifies current ownership and catalogue IDs, obtains card metadata itself, and merges the entire batch in one transaction. Retry after a lost response is safe because quantities use the maximum rather than a delta. Concurrent imports retain the larger quantity. If another owner edits a target while the request runs, the merge keeps its current outstanding status. Large lists are read back with pagination.

Changing account/list or losing editing access invalidates the preview. The popup prevents closing during matching/saving; previews make no want changes. A local-only installation can match against its saved catalogue and merge locally, with unmatched records in the same overview.

## Manual checks

1. Preview the example file: Japanese rows should have explicit skip reasons and international finish rows should remain separate.
2. Try a Chinese row, a quoted semicolon/newline in a note, a leading-zero number, an unmatched set and an already-owned row.
3. Import into an owned list, then import the same files again: quantities should stay unchanged. Add overlapping files and verify duplicate rows keep the larger value.
4. Verify Need/Upgrade for new entries, preserved existing priorities, and the correct variant choices in Hunt/Found and social notifications.
5. Try a viewed list, switch lists before import, and retry after an interrupted response.

App/browser/database tests remain with the user. Codex performs syntax and static-reference checks only.
