# Pokédex Hunt roadmap

## Released locally: 0.2.0 — shared species wants

- No-login access to one fixed shared David & Arwen list through the public Supabase role.
- RLS limits access to that stable list ID; direct table writes remain disabled.
- Stable `(list_id, dex_number)` rows, tombstones, optimistic versions, and idempotent operation IDs.
- Durable shared-list offline queue, resume/refresh retries, first-connect preview, and v1 recovery backups.
- Existing catalogue, scans, red/orange UI, printing, JSON backups, and two-step shopping flow remain local and compatible.

Hosted verification and release publication remain separate approval-gated steps; see `docs/SUPABASE_SETUP.md`.

## Next feature only: family profiles and list switching

Wait for the owner to choose when implementation begins.

### UI

Introduce individual identity at this milestone, then add a compact one-tap list selector to the sync panel and header. It shows only lists the person may access, such as **David & Arwen** and a sister's list. Switching immediately updates counts, want/search results, and shopping matches. Display `View only` beside non-editable lists and disable add, priority, collected, and import-replace actions there.

### Data and migration

Add Supabase Auth and a `list_members` table with `owner`, `editor`, and `viewer` permissions. Migrate the current shared list without changing its ID or wants, then remove anonymous RPC access. A small migration may also add a stable display order or short label to `shopping_lists`. Persist the selected list per authenticated user on the device and keep every queued operation keyed by both user ID and list ID.

### Edge cases

- The selected list is removed or permission changes while offline.
- A user has zero, one, or many memberships.
- Pending edits exist for one list while the user switches to another.
- A viewer has old editor operations queued when permission is revoked.
- Counts, filters, selected sets, and dialogs are open during a switch.
- Sign-out leaves no pending write eligible for another account.

### Acceptance tests

- One tap switches lists and updates counts, want tiles, search results, and shopping matches.
- No username/password prompt appears during list switching.
- Viewers can read but every mutation path is disabled and rejected server-side.
- Queued edits sync only when their original user and list are active/authorized.
- Revoked access removes the list and never leaks cached remote state into another profile.
- The single-list 0.2.0 experience and v1 JSON import/export remain unchanged.

## Later sequence (headlines only)

1. Exact card wants, followed by a full master-set checklist plan.
2. Multiple copies.
3. Recipient markers.
4. Optional read-only friends' wants.

Each later release needs its own UI/data/migration/edge-case/acceptance plan after the preceding feature is shipped.
