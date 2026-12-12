# Pokédex Hunt roadmap

## Released locally: 0.4.1 — exact cards and quantities

- Google sign-in through Supabase Auth with persistent browser sessions.
- Private owner/editor/viewer memberships, multiple lists, one-tap switching, and owner-managed invitations.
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

Hosted verification and release publication remain separate approval-gated steps; see `docs/SUPABASE_SETUP.md`.

## Next feature only: recipient markers

Wait for the owner to choose when implementation begins.

## Later sequence (headlines only)

1. Full master-set checklist planning.

Each later release needs its own UI/data/migration/edge-case/acceptance plan after the preceding feature is shipped.
