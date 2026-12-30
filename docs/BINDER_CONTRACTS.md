# Binder and availability: Phase 1 contracts

Status: **Phase 1 of [POKEDEX_HUNT_PLAN.md](POKEDEX_HUNT_PLAN.md), 2026-12-28.** This page fixes the
contracts that Phases 2-4 implement: the resolved policy decisions, the shared matching and coverage
rules, concrete schema and RPC shapes, locking, limits, and the migration rehearsal. Nothing here is
shipped except migration 040 (section 2). The executable reference for the rules is
[binder-reference.mjs](../scripts/binder-reference.mjs) with its tests in
[binder-reference.test.js](../test/binder-reference.test.js); the two read-only reports are
[audit_binder_readiness.sql](../supabase/scripts/audit_binder_readiness.sql) and
[binder_migration_dry_run.sql](../supabase/scripts/binder_migration_dry_run.sql), tested by
[test-binder-readiness-database.mjs](../scripts/test-binder-readiness-database.mjs).

## 1. Resolved policy decisions

Answered by the product owner on 2026-12-28 (plan section 12).

| # | Decision | Resolution |
| --- | --- | --- |
| 1 | Normal-art promos | Eligible **only if a reviewer marks** the card or rarity as normal. Until then they are review candidates. |
| 2 | Cards depicting several Pokemon | **Never eligible** for a species slot. They stay valid for general Needs on a subject. |
| 3 | Regional / alternate forms (Alolan, Galarian, Hisuian, Paldean) | **Excluded** from species slots. Identified through reviewed data, never through the card name at query time. |
| 4 | Coverage order | Exact-card/finish demands first, then container requirements, then standalone Needs. Broader alternatives are shown as ambiguous for owner review. |
| 5 | Membership | **Collection roles are the single authority.** Owners edit the collection, its decks/binders and its one wishlist; viewers read and report finds. Independent wishlist roles are retired. |
| 6 | Deck defaults | New and migrated decks are **inactive**; new binders are **active**. |
| 7 | Binder page size | Fixed choices **4, 6, 9, 12, 16, 18** pockets; default 9. |

Still open, because they need real data or a separate decision: the Lorcana normal/special boundary
(proposal in section 3.4), whether published product decks share the assignment flow (section 5.4), the
migration approvals of plan section 9 (they depend on the dry-run of section 9 run against production),
and the measured performance budgets (proposed in section 8, confirmed with a seeded benchmark in Phase 2).

## 2. Review of the existing species and deck work

The species and deck work (migrations 037-039, `pokemon-decks.js`, `pokemon-species.js`) was reviewed
against the plan. Findings that shape the design:

- **Collections are not game-bound.** `collection.collection` has no game; one collection holds Pokemon and
  Lorcana copies, and `collection.deck_state` holds the decks of every game. Per-game collections therefore
  need a split migration (section 9).
- **Decks are a JSON document per collection**, validated by `collection.deck_is_valid`, with at most 60
  copies per deck and 100 decks. Entries name a card (`cardId` for Pokemon, LorcanaJSON `externalId` for
  Lorcana). The `owned` flag marks a built product and is not an allocation. Reservations cannot live in
  this document: it has no per-copy accounting and no lock granularity finer than the whole collection.
- **Roles are `owner` and `viewer`.** There is no editor role in `collection.member` or `wishlist.member`.
- **Write serialization exists** as `collection.lock_write` (a row lock plus the advisory lock
  `collection-writes:<id>`), used by `collection_adjust_item`, `collection_set_items` and the deck save.
  `wishlist.apply_found` already takes the list lock and then calls `collection_adjust_item`, so the
  established order is **list, then collection**.
- **Defect found and fixed:** `collection_cards` promised the cards "in the order asked" but de-duplicated
  its input with `select distinct`, which sorts by UUID. The existing check in
  `test-pokemon-species-decks-database.mjs` failed on the baseline. Migration
  [040](../supabase/migrations/202612280040_collection_cards_order.sql) keeps first-occurrence order and
  leaves the signature and grants unchanged. If 039 is already applied to a database, apply 040 as well.
- **Species completion counts printings**, not species. The binder needs a different measure: one suitable
  card per species (section 3).

## 3. Catalogue policy

### 3.1 Classification

A **suitability** is stored per printing and is one of `suitable`, `special`, `review_promo`,
`needs_classification` or `excluded` (regional form or other reviewed exclusion). A species slot
(`rarity_policy = normal`) is filled only by a copy whose card is `suitable` **and** depicts exactly one
species **and** whose finish is `normal`, `reverse` or `holo`. `first_edition` and `w_promo` finishes do not
qualify. Language is part of the requirement and is never widened by the catalogue language being browsed.

Provisional derivation (what [audit_binder_readiness.sql](../supabase/scripts/audit_binder_readiness.sql) computes):

| Status | Rule |
| --- | --- |
| `special` | has a `rule_box` trait, or rarity tier `premium` / `secret` |
| `multi_species` | depicts several species (reported, never eligible) |
| `no_eligible_finish` | none of its listed finishes is normal, reverse or holo |
| `review_promo` | tier `promo`, no rule box |
| `needs_classification` | no rarity, tier `unknown`, or a rarity an administrator has not reviewed |
| `suitable` | tier common/uncommon/rare, reviewed rarity, no rule box, an eligible finish |

Finish and rarity stay independent: a holo rare or a reverse-holo common can be `suitable`; a full art in
normal finish is `special`. Rarity rank alone is not enough (older ex cards and promos carry misleading
labels), which is why the audit also lists names that look like a rule box without the trait.

### 3.2 Reviewed data

Where traits and rarity cannot express the rule, a reviewer records it. Contract:

```sql
create table catalog.card_suitability (
  card_id uuid primary key references catalog.card,
  policy text not null check (policy in ('normal','special','excluded')),
  reason text not null check (char_length(reason) between 1 and 200),   -- 'normal-art promo', 'regional form', ...
  reviewed_by uuid references auth.users on delete set null,
  reviewed_at timestamptz not null default now());
```

`catalog.card_suitability_of(card_id)` returns the reviewed policy when a row exists, otherwise the derived
status above. A reviewed `normal` can lift a promo or an unclassified rarity; `excluded` removes a
regional form. A reviewed row never overrides the finish and species-count rules. Rarity tiers continue to be
curated with `catalog_update_rarity`. Both are admin-only, `security definer`, and bump the dataset
revision. Changing a classification revalidates assignments and **reports** affected ones; it never releases
a reserved copy silently. Unreviewed cards show **Needs classification** and catalogue-gap warnings; a
species with no suitable card shows a catalogue gap, not a false completion.

### 3.3 Shared matcher

One server function, `collection.copy_matches(requirement, card_id, finish_id)`, is the only definition of
matching. Candidate search, assignment validation, Hunt, find acceptance and suggested fill all call it. It
checks game, target (exact card, or subject), language, finish, rarity policy and exclusions.
`copyMatches` in the reference module is its specification:

- An exact-card requirement matches only that card. Same-art alternatives apply only when `variants =
  family`, using the existing `catalog.card.family_id` grouping. Migrating a Lorcana variant preference
  sets `variants` accordingly; a binder assignment never substitutes another printing silently.
- A subject requirement with policy `any` keeps today's behaviour (any card carrying the subject, several
  species included). Policy `normal` and `special` use section 3.1.
- Unknown classification never satisfies `normal` or `special`.

### 3.4 Lorcana boundary (proposal, not yet decided)

Rarity tiers already exist (`common`, `uncommon`, `rare` are normal; `premium`, `secret` and `promo`
cover Legendary, Epic, Enchanted, Iconic and Special). Proposal: tiers common/uncommon/rare (Common,
Uncommon, Rare, Super Rare) are `normal`, everything else `special`, both finishes (`normal`, `foil`)
allowed, and the same reviewed-data table for exceptions. There is no rule-box analogue, so no trait test.
Confirm after running the Lorcana variant of the audit; do not copy Pokemon's tiers.

## 4. Availability and coverage

```text
reserved(collection, card, finish) = sum(assignment.quantity) over ACTIVE containers
available = owned - reserved,   0 <= reserved <= owned
```

Available is derived. It is returned beside owned in collection reads (`collection_search`,
`collection_cards`, `collection_species_cards`, exports) as `{owned, reserved, available}`. Adding a
requirement never changes any count; only assignments in active containers reserve. Inactive assignments
are labelled proposed placements.

### 4.1 Linked and standalone demand

```text
linked missing       = required - valid assignments in that active container
available to fill   = min(linked missing, preview coverage)
must acquire         = linked missing - available to fill
standalone missing   = max(required - preview coverage, 0)
```

The coverage preview is one shared pool of available copies, never one subtraction per row:
**exact-card/finish demands first, then container requirements, then standalone Needs**; inside a class,
stored order. A wider demand takes from the key with most copies left and is flagged **ambiguous** when
several keys could serve it. The preview is a suggestion, not an optimal assignment, and never reserves.
Explicit assignments are the only reservations. `planCoverage` is the specification; the acceptance case
"one free Pikachu, an empty binder slot, a standalone Need" yields demand 2, coverage 1, acquire 1, and
after assigning the copy the standalone Need still asks for one. Different collections never share a pool.

### 4.2 Need, Collect, completion

- **Need** is a stock target over available matching copies. **Upgrade is merged into Need** (section 9.3).
- **Collect** is satisfied by owned copies; `use_available = true` requires an available copy. Collect
  never reserves and is not a quantity substitute for binder building.
- **Completion** is a manual, sticky acknowledgement with a timestamp. Coverage reaching the target shows
  `ready_to_complete`; losing it later gives `completed_coverage_lost` with a Reopen action. Completion
  never adds, assigns or removes a copy, and is distinct from the existing deletion tombstone
  (`mode is null`). Linked Needs follow the same rule while physical progress still counts assignments.

## 5. Schema contract

Names are final enough to review; column details are settled in the Phase 2 migration, which takes the next
free number after 040. Do not edit applied migrations.

### 5.1 Collections and wishlists

```sql
alter table collection.collection add column game_id text references catalog.game;   -- not null after the split migration
-- every collection.item write must satisfy: card.game_id = collection.game_id  (guard trigger, like wishlist.guard_want_game)
alter table wishlist.list add constraint list_one_per_collection unique (collection_id);  -- collection_id not null after cutover
alter table wishlist.want add column language text, add column rarity_policy text not null default 'any'
  check (rarity_policy in ('any','normal','special')),
  add column completed_at timestamptz, add column completed_by uuid references auth.users on delete set null,
  add column use_available boolean not null default false;
-- want.mode loses 'upgrade'; need = stock target.
```

`wishlist.list.game_id` is derived from its collection and kept as a checked copy. Membership reads use
`collection.member`; `wishlist.member` and its invitations are retired after the reviewed cutover.

### 5.2 Containers, requirements, assignments

```sql
create table collection.container (
  id uuid primary key default gen_random_uuid(),
  collection_id uuid not null references collection.collection on delete cascade,
  kind text not null check (kind in ('deck','binder')),
  name text not null check (char_length(name) between 1 and 80), description text not null default '' check (char_length(description) <= 500),
  active boolean not null,                        -- decks default false, binders true
  page_size smallint check ((kind = 'binder') = (page_size is not null) and (page_size is null or page_size in (4,6,9,12,16,18))),
  metadata jsonb not null default '{}',           -- game-specific deck data: cover, product code, owned flag
  revision bigint not null default 1, created_at timestamptz not null default now(), updated_at timestamptz not null default now());

create table collection.requirement (            -- the stable id is the row identity and the social-find reference
  id uuid primary key default gen_random_uuid(),
  container_id uuid not null references collection.container on delete cascade,
  target_kind text not null check (target_kind in ('card','subject')),
  card_id uuid references catalog.card, subject_id uuid references catalog.subject,
  language text, finish_id smallint references catalog.finish,           -- null = any finish
  rarity_policy text not null default 'any' check (rarity_policy in ('any','normal','special')),
  variants text not null default 'exact' check (variants in ('exact','family')),
  quantity smallint not null check (quantity between 1 and 999),         -- binder slots are 1; deck totals keep the 60-card rule per game
  completed_at timestamptz, completed_by uuid references auth.users on delete set null,
  check (num_nonnulls(card_id, subject_id) = 1 and (target_kind = 'card') = (card_id is not null)),
  check (target_kind = 'card' or language is not null));

create table collection.layout_entry (           -- binders only; decks use requirement order
  container_id uuid not null references collection.container on delete cascade,
  position integer not null check (position >= 0),
  kind text not null check (kind in ('requirement','blank','break')),
  requirement_id uuid references collection.requirement on delete cascade,
  primary key (container_id, position), unique (requirement_id),
  check ((kind = 'requirement') = (requirement_id is not null)));

create table collection.assignment (
  id uuid primary key default gen_random_uuid(),
  requirement_id uuid not null references collection.requirement on delete cascade,
  card_id uuid not null, finish_id smallint not null,
  quantity integer not null check (quantity between 1 and 999),
  foreign key (card_id, finish_id) references catalog.card_finish,
  unique (requirement_id, card_id, finish_id));
```

Page breaks are explicit `break` entries; padding is computed (`layoutPages`), never stored. A break pads
the rest of a partly filled page, does nothing on an empty page or at the end, and the last page is always
completed. Changing page size recomputes padding without touching requirement ids, completion or
assignments. Blanks occupy pockets and generate no Need. The reservation invariant is enforced inside the
collection lock by a constraint trigger on `assignment` and on `container.active`, which compares the
reserved sum with `collection.item.quantity`; foreign keys and `check` constraints cover the rest.
`collection.operation` records idempotency for every new write kind. Private tables follow the existing
rule: RLS enabled and forced, no direct grants, reachable only through `security definer` RPCs.

### 5.3 Deck conversion

Each deck-document entry becomes a requirement: Pokemon `cardId` and finish, Lorcana `externalId` resolved
through the catalogue to a card UUID (unresolved entries are reported by the dry run and block cutover).
`finish: 'any'` becomes a null finish. The 60-copy and 100-deck limits stay as per-deck rules. The legacy
`owned` flag moves to `container.metadata` and never creates assignments or inventory. Migrated decks start
inactive.

### 5.4 Product decks (open)

A published product deck owned as a product is not stock. Recommendation: an active product deck uses the
same assignment flow as any deck once the user assigns copies; owning the product alone reserves nothing.
Multiple physical copies of one product need one container each. To be confirmed before Phase 2 ships.

## 6. RPC contract

All are `security definer`, `set search_path = ''`, executable by `authenticated` only. Reads need
membership; writes need `owner`. Failures use the established codes: `42501` permission, `40001` stale
revision or stale preview, `23514` validation, `23000` reused operation ID with a different request. A
reservation problem raises `23514` with a JSON `detail` listing the affected containers and cards.

| RPC | Purpose |
| --- | --- |
| `collection_workspace(collection)` | Light snapshot: collection with game and revision, every container with counts, no requirement rows. |
| `collection_container_get(container, offset, limit)` | Requirements, layout and assignments, paged (default 500). |
| `collection_container_save(collection, container or null, expected_revision, operation, patch)` | Create/edit; patch holds at most 500 requirement or layout changes. A change that would release an assignment fails unless `confirm_release` is true. Layout-only edits never release. |
| `collection_assign_preview(container, mode)` | Suggested fill, activation or reactivation preview: assignments, conflicts, ambiguous rows and a stock stamp. Read-only. |
| `collection_assign_confirm(container, expected_revision, operation, assignments)` | Rechecks stock and revisions in one transaction; a stale stamp raises `40001` and requires a new preview. Never steals from another container. |
| `collection_assign` / `collection_release` / `collection_transfer` | Single-copy operations; transfer between active containers is atomic. |
| `collection_container_set_active(container, active, expected_revision, operation, confirm)` | Activation reserves still-available proposed placements; conflicting ones stay unfilled. Deactivating releases. |
| `collection_availability(collection, card ids)` | `{owned, reserved, available, reservations[]}` per card and finish. |
| `collection_candidates(requirement, offset, limit)` | Paged candidate cards through the shared matcher. |
| `wishlist_workspace(collection, offset, limit)` | Standalone and linked rows with required/assigned/available-to-fill/must-acquire and state. |
| `wishlist_complete(want or requirement, expected_version, operation)` / `wishlist_reopen(...)` | Sticky completion. |

Bulk work is one bounded transactional call. A 1,025-slot binder is a single save of at most 500 entries
repeated under one operation id, or a dedicated server operation (Phase 5); there is never one RPC per
species and never a partial success presented as complete. Template creation, if approved, is idempotent:
replaying its operation id returns the same binder.

Finds reference `requirement_id` as well as `want_id`. A find that targets a completed or inactive source,
or a requirement that was removed, returns an explicit review outcome (`stale_target`) with notification
history kept; accepting a find already recorded as a purchase never adds the copy twice. **Record acquired
copy** and **Assign existing copy** are separate actions; acquire plus assign may be one atomic operation.

## 7. Locking and concurrency

- **One serialization point per collection:** `collection.lock_write` (row lock plus
  `collection-writes:<id>`). After the cutover a wishlist is one-to-one with its collection, so list and
  collection locks collapse into this one; until then the order stays **list, then collection**.
- **Every writer of owned copies or reservations takes it first:** `collection_adjust_item`,
  `collection_set_items` (including CSV and backup imports), `wishlist.apply_found`, deck/binder save,
  assign, release, transfer, activation, and the migration itself. Phase 2 must add the reservation check
  to the two inventory RPCs, otherwise an ordinary quantity edit could drive `available` negative.
- A quantity edit or import below the reserved count is rejected with the containers listed; the import
  stays atomic (no partial commit). An explicit release/reassign flow resolves it.
- Preview and confirm are separate transactions. The confirm recomputes under the lock and compares the
  stock stamp; two family members activating competing containers result in at most one reservation and one
  reported conflict.
- Operation receipts make retries return the stored result; a reused id with another payload is rejected.

Tests for Phase 2 must include two real concurrent owners (advisory-lock barrier like
`waitForAdvisory` in `test-database.mjs`), retry of every write kind, and the quantity-versus-activation
race.

## 8. Operational limits and budgets

Proposed; Phase 2 confirms them with a seeded benchmark (1,025 requirements, five competing containers,
500 owned cards) and fixes the numbers in this page.

| Item | Limit or budget |
| --- | --- |
| Page size | 4, 6, 9, 12, 16, 18 (default 9) |
| Requirements per binder / layout entries | 2,000 / 2,600 (blanks and breaks included) |
| Binders / decks per collection | 50 / 100 (the existing deck limit) |
| Copies per deck | 60 for decks only; none for binders |
| Requirement or layout changes per save call | 500 |
| Candidate search page | 48 (as `collection_species_cards`) |
| `collection_workspace` | p95 < 300 ms, < 20 KB |
| `collection_container_get` page of 500 | p95 < 500 ms, < 200 KB |
| `collection_assign_preview` with 1,025 requirements | p95 < 1 s |
| `collection_assign_confirm` | p95 < 2 s |

## 9. Migration and rehearsal

### 9.1 Dry run

[binder_migration_dry_run.sql](../supabase/scripts/binder_migration_dry_run.sql) is one read-only
`select`: run it in the Supabase SQL editor and paste the cell. It changes nothing and decides nothing.
Sections: overview, owned-copy reconciliation by destination, proposed per-game destinations, wishlists with
member differences, lists without a collection, lists to merge, same target on several lists, Upgrade
conversion previews, decks (including entries that no longer resolve), finds, the blocker counts, and
`cutover_ready`. Sample (`[TEST]`) lists are reported but never block.

### 9.2 Mapping rules the report implements

1. A collection's destinations are the games of its owned copies, its deck documents and its non-sample
   linked lists. One game keeps the name; several games split into one collection per game named
   `<name> · <Game>`; none needs the owner to choose a game. Owners review names and access.
2. Exactly one wishlist per destination, including empty ones. Several lists on one destination merge only
   after review. An unlinked list needs an explicit destination.
3. Zero-quantity tombstones travel with the game of their card.
4. Totals reconcile: copies and owned rows per game before equal the sum over destinations. The live
   migration produces the same report shape and compares before and after.

### 9.3 Merging wants and converting Upgrade

- The same target wanted on several lists is a **collision**. The report shows modes and quantities; an
  owner chooses per collision between additive (intentionally separate demands) and keep-the-larger
  (accidental duplicate). There is no automatic default. Distinct language, rarity policy and finish
  constraints stay distinct.
- Upgrade meant additional copies and Need is a stock target, so the converted target is **matching copies
  now plus the Upgrade quantity** (section 8 of the report; the matching count reuses `wishlist.want_owned`,
  so family grouping is respected). Without a linked collection the target cannot be computed and the row
  needs review. The original row stays in the mapping table. Pending finds on Upgrade wants are counted
  because their remaining-quantity semantics change.

### 9.4 Membership

Collection roles become the only authority. List-only members, collection-only members, differing roles and
open invitations are counted per list. None is unioned automatically: a list viewer does not gain inventory
access and nobody loses access silently. Unresolved differences block cutover.

### 9.5 Cutover order

1. Add the new tables and RPCs (additive); old clients keep working.
2. Export each device's queued offline operations (the pending sync queue in `dex-hunt-sync-v1` and the
   pre-sync backups); after cutover replay only supported translated requests and list rejected ones. The
   database cannot see these queues, so this is a per-device manual step recorded in the release notes.
3. Run the dry run, resolve every blocker with the owners, freeze writes, run the migration, rerun the report
   shape and reconcile.
4. Enable the new UI and gate the legacy mutating RPC wrappers with a cutover marker (a clear "update the
   app" error) so an old client cannot bypass reservations or recreate Upgrade.
5. Keep rollback mappings and backups. Rollback must account for post-cutover writes: an old client cannot
   interpret assignments, completion or per-game collections, so rollback restores from the pre-cutover
   backup plus a replay report, not a silent reversal.

Backups gain a version with game, counts, constraints, layout, assignments and completion; an older import
previews its mapping and any reservation conflicts. Stable list and want ids, or compatibility references,
are retained for finds, receipts, links and offline operations.

## 10. Phase 1 exit checklist

| Exit criterion | Status |
| --- | --- |
| Existing species/deck work, APIs and tests reviewed | Done (section 2); defect fixed by migration 040 |
| Policy gates resolved and contracts written | Done, with the open items listed in section 1 |
| Normal/special audit and species coverage 1-1025 | Tooling and rules done and tested on fixtures; **run the audit against production and review its output before Phase 2** |
| Dry-run mappings for collections, wishes, membership, finds, decks | Tooling done and tested; **run against production and approve the mappings with the owners** |
| Representative fixture reconciles every owned quantity | Done (`test-binder-readiness-database.mjs`) |
| One shared definition of matching and coverage | Done (sections 3.3 and 4, reference module and tests) |
| Measurable budgets agreed | Proposed (section 8); confirmed by the Phase 2 benchmark |

Not part of Phase 1: any production change other than migration 040, any UI, and the Phase 5 Pokedex
template (its 117 pages and 28 padding pockets are only a proposal, checked by the reference tests).

## 11. Phase 2 as built (migration 041)

Migration [041](../supabase/migrations/202612280041_availability_and_containers.sql), tested by
[test-availability-database.mjs](../scripts/test-availability-database.mjs). Where it differs from the
sketches above, this section wins.

**What exists.** `collection.container`, `requirement`, `assignment`, `catalog.card_suitability`,
`collection.feature`; `catalog.card_suitability_of`, `collection.copy_matches` (the shared matcher),
`collection.reserved`/`owned`; and the RPCs `collection_containers`, `collection_container_get`,
`collection_availability`, `collection_assign`, `collection_release`, `collection_transfer`,
`collection_container_activation_preview`, `collection_container_set_active`,
`collection_container_suggest`, `collection_assign_confirm`, `catalog_review_card`. Every write takes
`collection.lock_write` (owners only, operation receipts in `collection.operation`, kinds `assign`,
`release`, `transfer`, `set-active`, `assign-confirm`).

**Deviations from section 5.**

- A container carries `game_id` and `deck_id`, because collections are not game-bound until Phase 3. It
  has no `page_size` and there is no `layout_entry` table yet; both arrive with binders in Phase 4.
- A requirement has `entry_key` (`<card id>|<finish code or any>`, unique per container) and `position`.
  Deck entries keep their requirement across saves through the entry key; changing the card or finish is a
  new requirement. A requirement also has `suggestion`: the placement that lost a conflict at activation.
- Decks stay in the deck document, which the editor still saves. `collection_decks_save` mirrors every
  deck into a container in the same transaction, matched by the document's deck id; unresolved entries
  (an unknown Lorcana id) stay in the document only. A deck that did not change keeps its container
  revision. Existing documents are mirrored by the migration; only decks that pass the current validation
  are mirrored. All mirrored decks are inactive.
- Section 6 described `collection_assign_confirm` with a stock stamp. It rechecks each placement under
  the lock instead and raises `40001` (nothing applied) when any placement is no longer possible, with the
  placement and the reason in `detail`.
- Reserved and available are returned by `collection_cards` and by `collection_availability`. They are
  **not** added to `collection_search` or `collection_species_cards` (that would duplicate their long
  bodies a fourth time); a screen asks `collection_availability` for the cards it shows (at most 120).
- Lorcana suitability follows the proposal of section 3.4 and is still unconfirmed.

**Rules as implemented.**

- `0 <= reserved <= owned` is enforced by triggers, not only by the RPCs: lowering `collection.item`
  below the reserved count fails with `23514` and a JSON `detail` listing the containers, whoever writes
  (adjust, bulk set, replace import, found, or a direct statement). An import is therefore atomic: it
  fails whole. Releasing is a separate explicit call (`collection_release`).
- An active assignment needs an available copy; assignments in inactive containers are proposals and
  need no stock. A requirement never holds more copies than it asks for, and a card of another game is
  refused.
- Activation previews each placement's `grantable` quantity. Without `p_confirm_conflicts` a conflict
  refuses the activation; with it, the placements that fit are reserved, the others are removed and kept as
  the requirement's `suggestion`. Deactivating releases the reservation and keeps the placements.
- A deck save that would remove or lower a requirement of an **active** deck, or delete such a deck,
  raises `23514` unless `p_confirm_release` is true; trimming then releases the excess. Inactive decks
  change freely.
- Suggested fill is a read-only preview over `owned - reserved - this container's own placements`;
  exact (single-candidate) requirements go first, then deck order; wider requirements take from the copy
  with most left and are flagged ambiguous when several copies could serve them. It does not use other
  containers' suggestions, so two inactive containers may be suggested the same copy.

**Gate.** `collection.feature` row `reservations` is off. While it is off nothing can become active
(`0A000` on activation), so no reservation exists and the triggers are inert. Switch it on with
`update collection.feature set enabled = true where key = 'reservations';` only after the migration has
run on a copy of production and its report is clean.

**Not in Phase 2.** Any screen (owned/reserved/available counts in the interface, assignment and
activation controls), acquire-and-assign for purchases and finds, the wishlist and Need changes, per-game
collections, binders, and the measured benchmark of section 8. The client can already read everything it
needs: `collection_containers`, `collection_container_get`, `collection_availability` and the extended
`collection_cards`. The 1,025-requirement benchmark belongs with binders, when requirements of that size
exist; deck-sized requirement sets are exercised by the tests.

## 12. Phase 3a as built (migration 042)

Migration [042](../supabase/migrations/202612280042_need_semantics_workspace.sql), tested by
[test-wishlist-needs-database.mjs](../scripts/test-wishlist-needs-database.mjs). Phase 3 is split: **3a**
(this section) is the want and Hunt semantics, the shared coverage pool, completion and the workspace
read, all working on today's collections and lists. **3b** is the cutover and the clients (section 12.2).

### 12.1 What 3a delivers

- **Persisted constraints.** `wishlist.want` gains `language`, `rarity_policy` (`any`, `normal`,
  `special`), `use_available` (Collect only) and `completed_at`/`completed_by`. `wishlist_set_want_constraints`
  sets the first three (owner, expected version, operation receipt). Hunt honours them: a persisted
  language replaces the browsing language for subject, trait and set expansions, and the policy filters
  candidates through `catalog.card_suitability_of`. The one-want-per-target-and-finish rule is unchanged, so
  two wants on the same target with different constraints are not possible yet; the 3b merge decides how
  to represent them.
- **One matcher core.** `collection.match_core` backs both `collection.copy_matches` (requirements) and
  `wishlist.want_matches` (wants), so a grouped list's same-art alternatives, language, finish and policy
  follow one rule.
- **Shared pool.** `collection.coverage_plan(collection)` allocates one pool of available copies to the
  unfilled, uncompleted requirements of **active** containers and then to the standalone Needs of every list
  linked to the collection: exact demands first, containers before standalone Needs, ambiguous alternatives
  flagged (the SQL twin of `planCoverage`). `wishlist.want_covered` and Hunt use it **only while
  `collection.feature 'reservations'` is on**; otherwise each Need counts the copies it could use on its own
  (`wishlist.want_available`, owned minus reserved), which equals the previous count when nothing is reserved.
- **Sticky completion.** `wishlist_set_completed('want' | 'requirement', id, completed, expected_version,
  operation)` records or clears a manual acknowledgement. Completed wants leave Hunt and the shared pool;
  completed requirements leave the pool. Losing coverage later never reopens them. A want is compared with
  its version (completion bumps it, so a stale queued edit conflicts); a requirement with its container's
  revision. Completion never changes a copy.
- **Workspace.** `wishlist_workspace(list)` returns, for any member, `standalone` rows (Need, Upgrade and
  Collect with required, covered, missing, `state`: `open`, `ready_to_complete`, ...), `linked` rows (the
  requirements of the collection's active decks and binders of the list's game, with required, assigned,
  `availableToFill`, `mustAcquire` and `state`: `open`, `available_to_fill`, `filled`), a `completed` section
  (`completed`, `completed_coverage_lost`, `completed_assignment_missing`) and `totals`. A lone linked row
  never double counts a copy that a standalone Need also wants: with one free copy, one slot and one Need the
  slot is `available_to_fill`, the Need is `open` and the totals show one to fill and one missing.
- `wishlist.apply_found` ("Got it") reports what is left through the same coverage rule.

### 12.2 Not in 3a (Phase 3b)

The database part of this list is now migration 043 (section 13); the clients, finds on linked requirements, backups and the
remaining items are still open.

These need the reviewed production dry-run and the clients, and are deliberately not started:

1. The cutover itself: split mixed collections per game (`collection.game_id` plus a guard on item writes),
   one wishlist per collection, collection roles as the only authority (retire list membership and its
   invitations), reviewed merge of wishlists and of equivalent wants, and the Upgrade to Need conversion
   (target = matching copies now + Upgrade quantity). It runs as one operator-approved, reconciled,
   transactional operation fed by the approvals the dry-run report asks for.
2. Gating the legacy mutating RPC wrappers at cutover so an old client cannot bypass reservations or
   recreate Upgrade, and exporting and replaying offline queues.
3. Finds that name a linked requirement (`wishlist.find.requirement_id`), with the explicit stale outcome for
   completed or inactive sources, **Record acquired copy** versus **Assign existing copy**, and acquire plus
   assign in one step.
4. Backups at the new version, imports (the preview of reservation conflicts), sharing screens.
5. Every client screen: the Wishlist subview with the workspace rows, Completed overview and removal
   prompts, assign and activate controls, owned/reserved/available counts, and both games' Hunt.
6. Allowing several constraint variants of one target in one wishlist.

Until 3b, **leave `reservations` off in production.** With it off, 042 changes no visible behaviour:
new columns default to "no constraint", Hunt counts as before, and nothing reads the workspace.

## 13. Phase 3b database layer (migration 043) and the production decisions

Decisions of 2026-12-28 after the first production reports (section 14):

- **Upgrade wants are not converted.** They are archived in `wishlist.legacy_upgrade` and cleared as tombstones
  at the cutover (the 25 species Upgrades would have become "Need 19 Pikachu"). `archiveUpgrades: true` is an explicit part of the approval.
- **`sp` (Pokémon SP) cards are special**, as already derived. A reviewer can lift one with `catalog_review_card(..., 'normal', ...)`.
- **Promos are reviewed card by card.** [promo_review_sheet.sql](../supabase/scripts/promo_review_sheet.sql) lists them
  (per set, with the number of other suitable printings of the species); `catalog_review_cards` applies a batch.
- **Regional forms are excluded by name pattern** with
  [apply_regional_form_exclusions.sql](../supabase/scripts/apply_regional_form_exclusions.sql) (preview first, then apply). One
  refinement was necessary: the first run showed ten species (862-867, 902-904, 980) whose only suitable printings are regional forms
  (Obstagoon, Perrserker, Cursola, Sirfetch'd, Mr. Rime, Runerigus, Basculegion, Sneasler, Overqwil, Clodsire). The script keeps those forms, otherwise the
  binder could never be completed. Cards that somebody reviewed by hand are never overwritten.
- The two members of `David & Arwen` are exactly the two owners of `DNA` (the report lists it as the one candidate collection).

Migration [043](../supabase/migrations/202612280043_per_game_cutover.sql), tested by
[test-cutover-per-game-database.mjs](../scripts/test-cutover-per-game-database.mjs), adds the cutover **as an operator-run function that nothing
calls yet**, plus the guards that make the new model hold afterwards.

- `collection.collection.game_id` (null until the cutover) with guards: a collection holds one game's cards, containers and the linked wishlist follow its game.
- `collection.cutover(approval, apply)` (project owner only, not granted to any client role): `apply = false` runs everything in a
  sub-transaction, rolls it back and returns the plan; `apply = true` does it. It refuses, listing every case, what it cannot map without a guess: a list without a collection,
  a split without a name per game, an empty collection without a game, two wishlists for one collection, list members who are not collection members,
  pending finds on Upgrade wants and Upgrade wants without `archiveUpgrades`. It then: splits each collection per game (the game with a linked wishlist,
  else with most copies, keeps the id; further games get new collections with the same members and open invitations; copies including their
  zero tombstones, containers with their reservations and the decks of the document move with their game; published-deck ownership goes to the Lorcana
  collection), links every wishlist to the collection of its game, creates the missing wishlists, mirrors the membership, archives the Upgrade wants,
  reconciles owned copies per game before and after, checks every container, copy and list against its collection's game, and switches the guards on. Anything unreconciled raises and changes nothing.
- After the cutover: collection roles are the only authority (`collection.member` is mirrored into `wishlist.member`; list sharing and invitations are refused through every
  route), a collection needs a game and comes with its wishlist (`collection_create(name, game)`; the one-argument form and `wishlist_create` are refused),
  there is one wishlist per collection (unique index), and `upgrade` can no longer be written. Registered sample lists are exempt.
- Not in 043: the clients. Old clients break at the cutover in known ways (they cannot write Upgrade, share a list or create a
  collection without a game, and a Pokémon list links to a new collection id). **Do not run the cutover until the clients that use
  the new model are released.** The report returns the old-to-new collection ids for the device-side selection.

The approval for the production data of section 14 is:

```json
{
  "collections": {"7df76b6a-83cb-4102-b3c9-444c75c4c4ca": {"lorcana": "DNA · Lorcana", "pokemon": "DNA · Pokemon"}},
  "lists": {"9bd1443f-820d-4288-9249-a734fe8f10a9": "7df76b6a-83cb-4102-b3c9-444c75c4c4ca"},
  "archiveUpgrades": true
}
```

Run `select collection.cutover('<that json>', false);` first and read the report, then the same with `true`.
Expected: `DNA · Lorcana` keeps the id and the Lorcana wishlist, `DNA · Pokemon` is new with `David & Arwen`, 7,391 copies before and after (811 and 6,580 by
game), and 25 archived Upgrades.

## 14. First production reports (2026-12-28)

**Dry run.** One collection, `DNA`, with two owners, holding 7,391 copies in 6,696 rows (811 Lorcana,
6,580 Pokemon); the reconciliation is `ok`. Plan `split` into `DNA · Lorcana` and `DNA · Pokemon`. Two
wishlists: the Lorcana list is linked to DNA; the Pokemon list `David & Arwen` has **no collection** (135
Need, 25 Upgrade, 25 tombstones). No decks, no finds, no open invitations, nothing to merge and no
same-target collisions, so the only blockers are: confirm the split, link the Pokemon list, check that the
two list members are the two collection owners, and convert 25 Upgrades. All 25 are species (subject) wants
for any finish, quantity 1 (three have 2). Because a species Upgrade has no linked collection, the report could
not compute their targets; the refined report now suggests the candidate collection for an unlinked list and
previews the targets (matching copies now + Upgrade quantity) when there is exactly one.

**Audit.** 21,655 English cards, 18,078 Pokemon cards: 12,838 provisionally suitable, 4,102 special, 738
promos to review, 393 needing classification, 129 depicting several species. Every one of the 1,025 species has
a provisionally suitable printing, but that count is inflated: the report then showed that stage alone marks
some cards special (vmax 16, break 10, level-up 19, mega 17 among "suitable" ones), which the rules now
include; 384 names are regional forms; 404 cards have the rarity `None` (an unreviewed tier that needs a
per-card review), 310 Pokemon cards have no species, and the 31 `sp` rule-box cards are currently special.
The refined report adds the coverage that remains once regional forms are excluded, the `None` cards and the
speciesless cards by set, the cards made special by stage alone, and the delta-species and `sp` counts.

## 15. Phase 4 as built (migration 044 and the screens)

Migration [044](../supabase/migrations/202612280044_binders.sql), tested by `scripts/test-binders-database.mjs` (all 148 PostgreSQL checks pass, 1,025-slot
timings asserted under 8 seconds each).

- **Binders.** `collection.container.page_size` (4, 6, 9, 12, 16 or 18, default 9) and `collection.layout_entry` (position, kind `requirement`, `blank` or
  `break`, deferrable unique position). `collection_binder_create(collection, name, description, page_size, game, template, operation)`: at most 50 binders per
  collection and 2,000 slots per binder; active when reservations are enabled, inactive otherwise. The only template is `pokedex` (Pokémon): one subject
  slot per species 1 to 1025, language `en`, rarity policy `normal`, a page break before every generation after the first (117 pages of nine, 28 padding
  pockets). `collection_binder_save(container, expected_revision, operation, patch)`: rename, description, page size and at most 500 operations (`add_slot`,
  `add_blank`, `add_break`, `move`, `remove`, `update_slot`); removing a slot or changing it so that placed copies no longer fit releases them, which an
  active binder refuses without `confirmRelease`. `collection.binder_pages` computes pages and padding exactly as `layoutPages` in the reference model.
- **Reads.** `collection_container_get` (binders return the layout window and its requirements, 1,000 entries at most per call), `collection_containers`
  (with `summary`, `filled`, `completed`), `app_features` (`reservations`, `perGameCollections`), `collection_list_mine` (adds `gameId`, `wishlistId`),
  `collection_candidates` (the printings that fit a slot with owned, reserved and available per finish), `wishlist_linked_hunt` (the unfilled slots the shared
  pool cannot fill, with printings to look for) and `wishlist_workspace(list, limit, offset)` (the old two-argument form is replaced; linked rows come
  unfilled first, with their total and a summary per active deck or binder).
- **Performance.** The loops of the allocation engine are now set-based (temp tables `_dem`, `_cand`, `_pool`, `_res`, `_take`); `coverage_plan` is volatile
  because of it. `card_suitability_of` is one SQL statement. A 1,025-slot suggested fill previously timed out at 12 seconds.
- **Screens** (`workspace*.js`): Binders and Wishlist views in the Collection tab of both games (not in the Database tab); the deck page gets a Reservations
  section; the card popup shows reservations; collections are filtered by game and created with their game after the cutover; Upgrade, list creation and list
  sharing disappear after it. A deck save that would release reserved copies asks first. Tested with unit tests for the pure parts (`test/workspace-core.test.js`)
  and by loading the screens against a scripted database in a browser; **never against a real Supabase project from here**.
- **Known gaps.** Finds on linked requirements (`wishlist.find.requirement_id`), backups and CSV exports of binders, the offline queue for Pokémon wishlists
  (still the legacy sync engine), deleting a binder, editing individual placements of a suggested fill, moving a copy between slots in the screens
  (`collection_transfer` exists), and the Phase 5 template flow: the Pokédex template is only a creation option, not an approved workflow.
