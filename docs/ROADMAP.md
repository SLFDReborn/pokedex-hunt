# Pokédex Hunt roadmap

## Implemented locally: 0.7.0 — shared Supabase catalogue

- Migration 006 adds English sets/series, card records, Pokémon names, indexed card-to-Pokémon links, and a separate catalogue administrator role.
- Shared SQL card search and membership-scoped Hunt queries replace normal TCGdex metadata requests for configured installations.
- Profile administration can discover new sets, import all missing sets, refresh a selected set, and stop/resume between atomic set publications.
- Trainer and Energy cards, rarity, variant flags, and image URLs are retained alongside Pokémon cards. Existing wants and IDs remain unchanged.
- Offline downloads fetch matching cards across all accessible lists; images stay separately cached.
- Deployment still requires applying migration 006, granting administrator access, and running the first import. See `docs/SHARED_CATALOGUE.md`. Interactive and live database testing remains with the user.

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

1. Social finds: tell another list's owners that you found a card for them. Discuss notifications and how the owner accepts a find in a later version; viewing a list does not currently allow changing its wants.
2. Full master-set checklist planning.

Each later release needs its own UI/data/migration/edge-case/acceptance plan after the preceding feature is shipped.
