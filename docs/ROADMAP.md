# Pokédex Hunt roadmap

## Implemented locally: 0.9.2 — optional variant-independent imports

- CSV imports default to Ignore variants, merging finishes into one Any finish want with the largest missing quantity. The toggle is remembered and can be changed in the preview.
- The overview/report preserves the CSV finish and shows the resulting import target.
- A manual, list-scoped SQL utility clears existing card wants for re-import while retaining sync versions, general Pokémon wants and catalogue data.
- No schema migration beyond 008 is needed. The cleanup script has not been executed; static checks only.

## Implemented locally: 0.9.1 — grouped card finishes

- Manage lists shows one image per card, grouping imported finishes underneath instead of displaying repeated card tiles.
- Each finish retains its quantity, priority and individual actions. Search also matches finish names and languages.
- Applies to existing wants without a database migration or re-import. Static checks only; interactive testing remains with the user.

## Implemented locally: 0.9.0 — DexTCG CSV imports

- Manage lists → Cards has a multi-file CSV preview and import into an owned list.
- Imports missing copies (Folder Quantity minus Quantity) with Need/Upgrade for new wants, preserving separate variant labels.
- Unsupported locales including Japanese/Chinese, malformed rows, unavailable cards and uncertain matches are skipped with a downloadable overview.
- Existing priorities and larger quantities are retained; overlapping files and repeat imports do not accumulate copies.
- Hunt/Found now handles every exact variant of a matching card, including social finds.
- Migration 008 adds an atomic owner-only merge RPC. No live migration or app tests run; see `docs/DEXTCG_IMPORT.md`.

## Implemented locally: 0.8.0 — social finds in Hunt

- The existing Found button supports owned and viewed lists in one chooser.
- Viewed-list finds notify owners about one copy with an optional note; wants stay unchanged until acceptance.
- Hunt has a map-icon badge and a top-of-page inbox button, with one card per popup page, finder details, note, and Accept/Decline actions with optional feedback.
- The finder receives the decision and feedback in the same inbox. Counts include pending received finds and unread responses.
- Owner decisions are atomic and retry-safe; co-owners cannot decrement the same report twice. Membership is checked on every RPC.
- Migration 007 is ready for the user to apply. No live database or interactive tests run; see `docs/SOCIAL_FINDS.md`.

## Implemented locally: 0.7.0 — shared Supabase catalogue

- Migration 006 adds English sets/series, card records, Pokémon names, indexed card-to-Pokémon links, and a separate catalogue administrator role.
- Shared SQL card search and membership-scoped Hunt queries replace normal TCGdex metadata requests for configured installations.
- Profile administration can discover new sets, import all missing sets, refresh a selected set, and stop/resume between atomic set publications.
- Trainer and Energy cards, rarity, variant flags, and image URLs are retained alongside Pokémon cards. Existing wants and IDs remain unchanged.
- Offline downloads fetch matching cards across all accessible lists; images stay separately cached.
- The user confirmed the shared catalogue works. Fresh installations still need migration 006, administrator assignment, and the initial import; see `docs/SHARED_CATALOGUE.md`.

## Released locally: 0.6.3 — catalogue search and responsive navigation

- Bottom navigation for Manage lists, Hunt and Profile, with responsive search dialogs.
- Separate Pokémon and Cards tabs, a visible selected collection, and Need/Upgrade search actions.
- Online TCGdex card discovery by Pokémon name/number, optional set name/abbreviation and collector number, independent of the local wants cache.
- Whole-series selection with partial-selection indication in the two-step Hunt flow.
- Hunt uses a Found button with a chooser for matching owned lists or target types, replacing the results-screen list selector.
- Collection ownership/viewer counts, Google account, sharing, selected-collection import/export and offline downloads under Profile.
- No schema migration for 0.6.3. Syntax and static-reference checks only; interactive testing is left to the user as requested.

## Existing collection functionality

- Google sign-in through Supabase Auth with persistent browser sessions.
- Private owner/viewer memberships, multiple lists, one-tap switching, and owner-managed invitations.
- Pending invitations are matched server-side to a confirmed Google email; browser roles cannot read invitation records or `auth.users`.
- Existing David & Arwen list and wants remain stable and receive an explicit administrator-assigned first owner.
- Anonymous reads and writes are removed; RLS and write RPCs require authenticated membership.
- Private wants are cached per user and list and hidden by the app on sign-out.
- Stable `(list_id, dex_number)` rows, tombstones, optimistic versions, and idempotent operation IDs.
- Durable shared-list offline queue, resume/refresh retries, first-connect preview, and v1 recovery backups.
- Existing catalogue, scans, red/orange UI, printing, JSON backups, and two-step shopping flow remain local and compatible.
- Exact physical printings use stable catalogue IDs plus set, collector number, language, and variant fields.
- Red/orange squares distinguish exact-card targets from red/orange species dots.
- Species and exact-card wants each support an outstanding quantity; finding one copy decrements one through an idempotent atomic operation.
- A physical card matching both target kinds presents separate actions and never clears both silently.
- v2 JSON exports retain exact cards and quantities while v1 imports remain supported.
- Every list has a 1–3 letter marker; existing editor memberships migrate to equal owner status.
- All owners can edit wants, list settings, and membership, while the database prevents an ownerless list.
- Shop by set combines every accessible list, sorts owned matches first, and shows red/orange circle or square markers with view-only markers faded.

Hosted verification and release publication are not part of this local implementation; see `docs/SUPABASE_SETUP.md`.

## Later sequence (headlines only)

1. Full master-set checklist planning.

Each later release needs its own UI/data/migration/edge-case/acceptance plan after the preceding feature is shipped.
