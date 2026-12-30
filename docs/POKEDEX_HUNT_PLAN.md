# Completing the Pokedex: implementation plan

Status: product direction agreed in discussion on 2026-12-28. **Phase 1 (contracts, catalogue policy,
migration rehearsal) is delivered as tooling and documents in [BINDER_CONTRACTS.md](BINDER_CONTRACTS.md);**
Phases 2-5 are not started. The policy gates of section 12 are resolved there, apart from the open items it
lists. This document records confirmed decisions, recommended engineering details, and phased delivery. It
does not describe features already shipped.

## 1. Goal and feedback

Build a physical binder with one suitable English card for each of the first 1,025
Pokemon species. A suitable card is a normal-rarity card, not a full art, ex, V,
GX, or similar special treatment. Normal, reverse-holo, and holo finishes are
allowed. Owning an unsuitable card, or a suitable copy reserved elsewhere, does
not fill the binder.

The proposed features fit together well, provided we separate three things:

1. **Ownership:** copies physically owned by a collection.
2. **Requirements:** what a binder, deck, or standalone Need asks for.
3. **Assignments:** which owned copies have actually been placed in a deck or binder.

The most important rule is that **a requirement is not an owned copy**. Adding
a planned card must neither increase ownership nor reserve a nonexistent copy.
Likewise, one copy cannot occupy two active containers.

A Pokedex binder should have 1,025 species requirements, not a Collect rule for
every printing of every species. Collect remains useful for collecting all
matching printings, but that is a different goal.

## 2. Confirmed product decisions

| Topic | Decision |
| --- | --- |
| Collection scope | Each collection belongs to one game. Users may have one shared Pokemon collection and several family-member Lorcana collections, or the reverse. |
| Wishlist relationship | Exactly one wishlist per collection; no independently selected or shared wishlist. |
| Need / Upgrade | Merge into **Need**. No priority feature in this delivery. |
| Need coverage | Use available matching copies, never total ownership alone. |
| Collect coverage | Use owned copies by default; an opt-in toggle uses available copies. |
| Assignments | Explicit assignment, assisted by a suggested-fill action. Purchases offer assignment rather than silently choosing a destination. |
| Separate demands | A standalone Need and a binder/deck requirement are separate demands; asking for one in each means two copies. |
| Completion | User manually marks a Need completed. Completion is sticky until explicitly reopened, even if coverage is later lost. |
| Linked completion | Sticky completion applies to linked Needs too. If a slot later becomes empty, warn without silently reopening its completed Need. |
| New binders | Active by default; custom only, no published/sold binder catalogue. |
| Reactivation | Preview conflicts, reserve copies still available, and leave conflicting assignments unfilled. |
| Pokedex template | Species 1-1025 in Pokedex order, English, normal rarity and no special rule-box/art treatment; allowed normal/reverse/holo finishes. |
| Binder layout | Configurable pockets per page, default 9; explicit empty spaces and a **Start new page** marker. Each generation can start on a new page. |

Recommended defaults not yet explicitly confirmed: new decks inactive, migrated
decks inactive, and collection membership governing all child features.
These protect existing ownership from unexpectedly becoming unavailable.

## 3. Existing implementation and impact

The current model is documented in [DATA_MODEL.md](DATA_MODEL.md):

- Owned quantities live in `collection.item`, keyed by collection, catalogue
  card UUID, and finish. Cards are language-specific printings.
- Collections currently span games. Wishlists have their own membership,
  optional collection link, game, and variant-grouping setting.
- Wants support exact cards, subjects, traits, and sets. Their mode can be
  Need, Upgrade, Collect, or a deletion tombstone.
- Hunt evaluates Need against ownership. Collect looks for missing printings,
  with same-art grouping where configured.
- Decks use a revisioned JSON document per collection; Lorcana entries use
  external IDs and an `owned` flag. That flag is not an allocation.
- Collection/deck writes already use operation IDs and revision/conflict checks.
  Pokemon wishlist edits also have legacy wrappers and an offline queue.
- Social finds refer to wishlist and want IDs; those references must survive
  the workspace migration.

Pending Pokemon species/deck work, including migration 039, was reviewed in the
original checkout during planning. It is not present in this isolated worktree.
Implementation must first integrate or rebase onto that work, inspect its final
contracts, and allocate new migration numbers after the actual latest migration.
Do not modify previously applied migrations to introduce this feature.

The older binder idea in [DATA_MODEL.md section 13](DATA_MODEL.md#13-future-extension-binders-not-in-the-first-migration)
is superseded for this delivery: Collect does not always use availability, and
missing binder slots are linked Needs, not automatically Upgrade or Collect.

## 4. Ownership and allocation rules

For each `(collection, card UUID, finish)`:

```text
owned = collection.item.quantity
reserved = sum of assignments in active decks and binders
available = owned - reserved

0 <= reserved <= owned
0 <= available <= owned
```

Available is a derived count, not another user-edited inventory field. Return it
with owned/reserved counts from collection reads and exports where appropriate.
Assignments always specify a real card UUID and real finish, even when their
requirement accepts any card or finish.

### State changes

- Adding a requirement alone does not change any inventory counts.
- Assigning one available copy to an active container reduces available by one.
- An active container may be incomplete; only its actual assignments reserve copies.
- Removing an assignment or deleting/deactivating its container releases copies.
- Moving a copy between active containers is one atomic operation.
- Inactive assignments are proposed placements, not reservations. Label them
  accordingly; they cannot count as physically secured copies.
- Reactivation previews which proposed placements remain possible. Confirmation
  activates with valid assignments; conflicting placements remain unfilled,
  with their requirements and suggested card choices preserved.
- Reducing ownership below active reservations is rejected with the affected
  containers listed. Offer an explicit release/reassignment flow, including
  during Set-mode imports. Never silently drop assignments or clamp availability.
- Changing a requirement to exclude its assigned card requires confirmation to
  release that assignment. Layout-only edits never release cards.

### Matching and suggested fill

Reuse one server-side matcher for candidate search, assignment validation, Hunt,
find acceptance, and suggested fill. It checks game, target, language, finish,
rarity policy, and excluded traits/treatments.

Suggested fill is a preview over the available pool, not a background allocator.
Do not offer a copy already reserved elsewhere. Allocate constrained exact-card/
finish demands before broader demands, and never reuse a copy within the preview.
Where broad requirements overlap, let the user resolve alternatives; do not claim
the first greedy suggestion is an optimal or complete assignment.

The confirmation transaction rechecks stock and revisions. If another family
member reserved a copy meanwhile, report the conflict and require a new preview.
Do not steal assignments from another container.

## 5. Requirements, Needs, Collect, and completion

### Requirement shape

A deck or binder entry is a requirement, whether its copies are owned or missing:

- Exact card: card UUID, quantity, optional finish restriction.
- Subject: Pokemon species or Lorcana character, quantity, language, optional
  rarity group and finish restrictions.
- A binder card slot requires one copy; decks can require multiple copies.
- Binder empty spaces and page markers are layout elements, not requirements.

For a subject requirement, filling a slot selects a concrete printing and finish.
An exact-card requirement must remain exact unless the user explicitly enables
same-art alternatives. Preserve existing Lorcana variant preferences during
migration; binder assignment must never silently substitute another printing.

### Outstanding quantities

```text
linked missing = required quantity - valid assignments in that active container
standalone missing = max(required quantity - available matching coverage, 0)
```

Linked Needs must use their own assignments, not just sum the free inventory.
For example, a free Pikachu can fill a binder slot, but the slot is still empty
until the owner assigns it. Show **Available to fill** separately from
**Must acquire** so Hunt does not encourage buying an already available card.

Standalone Needs also compete with unfilled active container requirements.
Coverage planning must use one shared pool of available copies, not subtract
the same free Pikachu independently from every row. Recommended rule: compute
a preview of distinct-copy coverage for open active requirements, constrained
ones first, then standalone Needs; retain per-source quantities. Explicit
assignments remain the only reservations. Ambiguous matches need owner review.
Confirm this coverage ordering before implementing the planner.

**Example:** one available Pikachu, an empty Pikachu binder slot, and a
standalone Pikachu Need each ask for one copy. Total demand is two, stock is one,
so one additional copy is needed. Once the existing copy is assigned to the
binder, available is zero and the standalone Need still asks for one.

Do not blindly sum candidate-card missing counts: several candidate printings
are alternatives for the same subject requirement, not separate purchases.
Different collections have separate pools and must never cover one another.

### Wishlist presentation

One collection workspace, with subviews for Cards, Decks, Binders, Wishlist,
and Hunt. The game chooses the relevant collection picker; no second list picker.
Wishlist rows show:

- Standalone or source deck/binder name, with a link to that source.
- Requirement and constraints, required/assigned/available-to-fill/missing counts.
- **Need** or **Collect**, and source-specific actions.
- Active, covered, completed, or completed-with-missing-assignment state.

Only active containers contribute linked Needs. Inactive containers retain their
requirements and completion acknowledgements but do not appear in active Hunt.
Derive linked rows from requirements rather than maintaining editable duplicate
wants. A stable requirement ID is the row identity and the social-find reference.
Editing/removing a linked requirement happens in its source.

### Completion is not coverage

- Reaching sufficient coverage shows **Ready to complete**, not automatic completion.
- **Mark completed** records an acknowledgement and timestamp; it does not add,
  assign, remove, or decrement any copies.
- Completed Needs leave active Hunt and appear in a Completed overview.
- Standalone completed Needs offer a dismissible **Remove completed Need** prompt.
  Removal is explicit; bulk removal requires confirmation.
- Removing a linked Need would remove a source requirement, so offer **Open
  binder/deck** instead of a generic delete prompt.
- If coverage is later lost, completion remains sticky. Show a warning and
  **Reopen** action. Physical binder/deck progress still counts actual assignments.
- Editing quantity or constraints on a completed requirement warns that its
  acknowledgement is retained unless the user chooses to reopen.
- A completed Need is distinct from an existing sync deletion tombstone.

### Collect

Collect asks for each matching printing, or each configured same-art group.
It does not reserve copies. **Use available copies** defaults to false.

Owned-based Collect is satisfied even if that copy is in an active deck/binder.
Available-based Collect shows that printing/group as missing when every matching
copy is reserved. It is not a quantity-based binder-building substitute.

## 6. Rarity and suitability

Persist filters on requirements, not only on the Hunt screen:

- **Any** (default for general wants).
- **Normal rarities**.
- **Special rarities**.

Finish and rarity are independent. A holo rare or reverse-holo common can be
normal-rarity; a normal-finish full art is still special.

Recommended Pokemon normal policy: reviewed common/uncommon/rare tiers, excluding
rule-box cards and special-art treatments. Rarity rank alone is insufficient:
older ex cards and promos can have misleading rarity labels. Inspect actual
catalogue mappings across eras, including EX, ex, V, GX, BREAK, Radiant, and
special-art cases. Add reviewed classification data only where current rarity/
trait data cannot express the rule; do not classify from card names at query time.
Define the Lorcana boundary separately rather than copying Pokemon's tiers.

Unknown/unreviewed classifications cannot silently satisfy a normal-only slot.
Show **Needs classification** and catalogue coverage warnings. Do not report a
species as impossible to acquire merely because its catalogue data is incomplete.
Revalidate and report assignments affected by classification corrections; do not
silently release reserved copies.

Language is stored with the requirement; English-only must remain English-only
regardless of the currently browsed catalogue language or same-art grouping.

## 7. Binders and the Pokedex template

A binder belongs to one collection/game and has a name, description, active flag,
revision, page size, ordered layout, requirements, and proposed/actual assignments.
It has no 60-card limit; existing deck size and copy-warning behavior stays separate.

The initial UI can be an ordered page/slot list, not a full drag-and-drop designer.
Include:

- Add exact-card or subject slot; add explicit blank; insert **Start new page**.
- Reorder/remove entries, preview pages, change page size.
- Choose/replace/release a slot's assigned card.
- Suggested fill with confirmation; active/inactive toggle with impact preview.
- Progress for filled suitable species slots, missing slots, available-to-fill,
  and completed-but-empty warnings.

Represent page breaks explicitly, not as permanently inserted padding blanks.
A break pads the remainder of a partially filled page; on an empty page it adds
no extra page. Explicit blanks occupy pockets and remain intentional content.
Changing page size recomputes padding without changing requirement IDs,
completion, or assignments.

### Generate the 1,025-species binder

Create all species requirements even if no suitable catalogue card exists yet.
Use canonical subject IDs/Pokedex numbers, never names as identity.

| Generation | Numbers |
| --- | --- |
| I | 1-151 |
| II | 152-251 |
| III | 252-386 |
| IV | 387-493 |
| V | 494-649 |
| VI | 650-721 |
| VII | 722-809 |
| VIII | 810-905 |
| IX | 906-1025 |

Insert a page-break marker before each generation after the first. With nine
pockets per page and no extra explicit blanks this produces **117 pages**:
17 + 12 + 15 + 12 + 18 + 8 + 10 + 11 + 14. There are **28 padding pockets**.
Padding/blanks do not increase the 1,025-species progress denominator.

Preview before creation. Creation is idempotent; replaying its operation must
not produce a second binder or duplicate species slots.

Policies still open: normal-art promos, regional/alternate forms, and cards
depicting multiple Pokemon. Until decided, ambiguous cards are review candidates,
not automatic suggested fills. One physical card must never fill multiple slots.

## 8. Proposed persistence and API direction

Recommended relational extension, rather than enlarging deck JSON to carry
inventory accounting. Concrete names/signatures are finalized during Phase 1.

| Resource | Purpose |
| --- | --- |
| Collection game | Required `game_id`, validated for every child and inventory write. |
| Wishlist | Required unique collection link; one game inherited from collection; no independent sharing. |
| Container | Shared deck/binder identity, collection, kind, active state, revision and metadata. |
| Requirement | Stable ID, container, exact-card/subject target, quantity, constraints, manual completion. |
| Assignment | Requirement, concrete card/finish, quantity; inactive placements are proposals. |
| Binder layout | Ordered requirement references, blanks and page breaks; page size on binder. |
| Manual want | Standalone Need/Collect, constraints, completion, Collect availability toggle. |
| Operation records | Idempotency for container, assignment, layout and completion writes. |

Keep game-specific deck rules and published-product metadata separate from the
shared accounting model. Prefer existing catalogue UUIDs and alias resolution;
convert legacy Lorcana external IDs through reviewed catalogue mappings.

Availability reads are server-authoritative. All ownership, allocation, transfer,
activation, and import writes use one consistent collection-level serialization
and lock order. This must include existing inventory RPCs, not just new endpoints.
Use constraints/foreign keys plus transaction validation for stock and matching.
Do not expose private domain tables; follow existing authenticated RPC/RLS rules.

Suggested operations: workspace snapshot, container/requirement save, assignment
preview/confirm/release/transfer, activation preview/confirm, manual completion,
and template creation. Return updated revisions and affected stock/requirements.
Bulk creation/fill uses bounded transactional batches or a dedicated server
operation; no partial success disguised as a completed 1,025-slot binder.

Collection membership is the proposed single authority: owners edit all child
features, viewers read and report finds. Server checks game, collection ownership,
constraints, completion, source activity, and stock again when accepting a find.
Accepting an already-recorded purchase must not add it twice. Distinguish
**Record acquired copy** from **Assign existing copy**. Acquisition plus chosen
assignment can be atomic; retrying a find/operation applies it once.

Completed or inactive source requirements cannot accept a stale find as if still
open. Give an explicit review outcome; preserve notification history.

## 9. Migration and rollout

This is a product/data migration, not a cosmetic rename.

1. Inventory collections, games, deck documents, wishlist links/members, invitations,
   wants, finds, backups and queued legacy operations. Produce a dry-run report.
2. Create destination collection-per-game mappings. Split mixed-game inventory
   and decks by catalogue game; preserve totals and provenance. Require owner
   review of destination names/grouping and access before cutover.
3. Create exactly one wishlist per destination collection, including empty ones.
   Resolve unlinked lists explicitly. Different old lists may merge only after
   owners review target collisions and membership differences.
4. Define merge rules for equivalent wants: additive quantities for intentionally
   separate demands versus deduplication for accidental duplicates. Preserve
   distinct language/rarity/finish constraints. Do not guess sum versus maximum.
5. Convert Upgrade to Need without blindly reusing its quantity. Upgrade currently
   represents additional desired copies, while Need is a stock target. Preview
   a target of matching available coverage plus outstanding Upgrade demand.
   Unlinked/ambiguous cases need review; preserve the original row in the mapping.
6. Preserve existing actual deck entries as requirements. An `owned` deck/product
   flag does not prove which copies are assigned and never increases inventory.
   Start migrated decks inactive and offer explicit activation/fill.
7. Map stable list/want IDs or retain compatibility references for finds, receipts,
   links and offline operations. Export pending queues before cutover; replay
   only supported translated requests, with rejected requests explicitly reported.
8. Collection members and old wishlist members can differ. Do not union them
   automatically, grant an old list viewer inventory access, or silently remove
   access. Resolve roles/invitations with owners; block unresolved cutover.
9. Version backups for game scope, requirements, layout, assignments, completion
   and Collect settings. Older imports preview mappings and reservation conflicts.
10. Add new APIs first, migrate verified data, then enable the new UI. Gate old
    mutating clients at cutover so they cannot bypass allocations or reintroduce
    Upgrade. Retain rollback mappings/backups; rollback must handle post-cutover
    writes rather than pretending an old client can interpret assignments.

Historical migrations and feature documentation remain historical until a phase
is implemented.

## 10. Delivery phases and dependencies

### Phase 1: contracts, catalogue policy, and migration rehearsal

**Status: delivered as documents and read-only tooling** (see
[BINDER_CONTRACTS.md](BINDER_CONTRACTS.md)). Production runs of the audit and the dry-run report, and owner
review of their output, remain before Phase 2.

- Review the existing species/deck work, its APIs and current tests.
- Resolve the remaining policy gates below and write concrete schema/RPC contracts.
- Audit normal/special classification and canonical species coverage 1-1025.
- Build dry-run mappings for per-game collections, wishes, membership and queues.
- Test a representative migration fixture and reconcile every owned quantity.

**Exit:** reviewed mappings, no silent access changes, no unresolved data loss,
and one shared definition of matching/coverage.

### Phase 2: availability and active deck accounting

**Status: database layer delivered** (migration 041, see
[BINDER_CONTRACTS.md section 11](BINDER_CONTRACTS.md#11-phase-2-as-built-migration-041)); reservations are
gated off and the owned/reserved/available display in the app is not built yet.

- Add normalized requirements/assignments and collection write serialization.
- Convert deck entries to requirements; add separate active status.
- Implement explicit assign/release/transfer and activation conflict previews.
- Display owned/reserved/available counts; protect edits and imports.
- Keep new accounting gated until stock and concurrency tests pass.

**Depends on:** Phase 1. **Exit:** no double reservation, no negative availability,
no change to total ownership from deck edits.

### Phase 3: unified workspace and wishlist semantics

**Status: split. 3a (migration 042) is delivered** at the database level: persisted want constraints, sticky
completion, the shared coverage pool and the workspace read
([BINDER_CONTRACTS.md section 12](BINDER_CONTRACTS.md#12-phase-3a-as-built-migration-042)). **3b: the database
layer is delivered** (migration 043: guards, `collection_create(name, game)` and the operator-run cutover, with
Upgrade archived instead of converted); **not started**: finds on linked requirements, backups and every screen.
The cutover must not be run in production before the new clients exist
([section 13](BINDER_CONTRACTS.md#13-phase-3b-database-layer-migration-043-and-the-production-decisions)).

- Cut over reviewed per-game collections and one wishlist per collection.
- Merge Need/Upgrade, persist filters, add Collect availability toggle.
- Add manual sticky completion and Completed overview/removal prompts.
- Expose active deck requirements as linked Needs; integrate shared-pool coverage.
- Update both games' Hunt, social finds, imports, backups, queues and sharing UI.

**Depends on:** Phase 2. **Exit:** standalone and linked demands remain distinct;
completed/inactive sources are not active Hunt targets; no legacy writer bypass.

### Phase 4: custom binders

**Status: delivered** (migration 044 and the screens, version 0.27.0; see
[BINDER_CONTRACTS.md section 15](BINDER_CONTRACTS.md#15-phase-4-as-built-migration-044-and-the-screens)). The Binders
and Wishlist views, the deck Reservations section and the per-game collection lists now exist in both games. Open items:
finds on linked requirements, binder backups, the Pokémon offline queue, deleting a binder.
- Reuse deck accounting/matching for binder requirements and assignments.
- Implement page size, ordered slots, blanks and page markers.
- Add active-by-default creation, fill preview, replacement, progress and warnings.
- Test large binders without applying deck-size limits.

**Depends on:** Phase 3. **Exit:** binder/deck copies share one pool correctly,
layout changes preserve assignments, and empty spaces never generate Needs.

### Phase 5: Pokedex binder (future to-do; discussion deferred)

First build the tools in Phases 1-4. Afterwards, discuss and agree on how to
create the actual Pokedex binder and validate its end-to-end workflow. Ideas
elsewhere in this document, including a 1,025-species template and generation
page breaks, are proposals for that future discussion, not approved Phase 5
implementation requirements.

**Depends on:** Phase 4. **Status:** to-do; scope and acceptance criteria to be
decided after the tools are ready.

This sequence delivers useful availability/deck improvements before the full
binder feature. Do not attempt unrelated catalogue, image, or deck-editor rewrites.

## 11. Acceptance cases

Use existing JS tests and database integration scripts; add focused fixtures for
new behavior. Database tests must include concurrent owners and transactional retry.
Pokedex-template-specific cases are examples for the deferred Phase 5 discussion,
not acceptance requirements for Phases 1-4.

| Case | Expected result |
| --- | --- |
| Own 3 of a printing/finish; assign 2 actively | Owned 3, reserved 2, available 1. |
| Activate two containers competing for one copy | At most one reservation; the other slot is unfilled with a reported conflict. |
| Add an unowned exact-card requirement x4 | Ownership unchanged; four linked missing copies while active. |
| Own only Japanese Pikachu or English Pikachu ex | English normal Pikachu slot remains unfilled and missing. |
| Own an English normal holo/reverse card | Eligible if reviewed normal classification; finish does not make it special. |
| Suitable copy is assigned to another binder | Missing here; name/link of the reserving container shown. |
| Free copy matches an unfilled binder slot | Available-to-fill, not a required new purchase; assignment is explicit. |
| Binder Need plus standalone Need, stock one | Demand two, coverage one, acquisition deficit one; no shared-copy double credit. |
| One card matches two species requirements | It can fill at most one physical slot. |
| Collect owns a reserved copy | Default Collect satisfied; available-based Collect missing. |
| Covered manual Need | Ready to complete, not automatically completed. |
| Mark Need completed, then lose coverage | Still completed and hidden from active Hunt; warning and Reopen offered. |
| Linked Need completed but slot empty | Physical progress remains incomplete; sticky completion warning visible. |
| Deactivate/delete a container | Reservations released; no active linked Hunt rows from that source. |
| Reduce owned below reserved, including import | Explicit conflict; no silent assignment loss or partial committed import. |
| Retry purchase/accepted find/template creation | One stock increment/assignment/binder, not duplicates. |
| Stale viewer find targets completed/inactive source | Explicit review failure/outcome; no silent inventory increment. |
| Nine-pocket Pokedex template | Exactly 1,025 species slots, 117 pages, 28 padding pockets; generation starts are page-aligned. |
| Insert blank or change page size | Blank has no Need; padding recalculates; assignments and IDs remain stable. |
| Species has no suitable catalogue entry | Slot exists and reports catalogue gap, not a false completion. |
| Two game-specific family collections | No stock, wants, reservations or unintended membership leaking between them. |
| Dry-run then migrated snapshot | Per-game owned totals reconcile; wants/find history preserved by mappings. |
| Backup round trip | Game, counts, constraints, layout, assignments and completion preserved. |

Validate binder performance with 1,025 requirements and multiple competing
containers, including paginated candidate search. Agree measurable response-time
and payload-size budgets in Phase 1; avoid one RPC per species.

## 12. Remaining decisions before implementation

Phase 1 resolved decisions 1-3 (partly), 5 and 6 on 2026-12-28; see
[BINDER_CONTRACTS.md section 1](BINDER_CONTRACTS.md#1-resolved-policy-decisions) for the answers.
Open: the Lorcana boundary, product-deck assignment, the migration review
(run the dry-run report first) and measured budgets. The original list follows.

1. **Normal card exceptions:** promos, regional forms, multi-Pokemon cards, and
   the per-game normal/special boundary. Which ambiguous cards can be assigned?
2. **Coverage ordering:** confirm suggested coverage precedence for competing open
   requirements and standalone Needs; decide how ambiguous alternatives are shown.
3. **Deck defaults/products:** confirm inactive defaults and whether active published
   product instances share the same assignment flow. Product ownership alone is
   not stock, and multiple physical copies must remain distinguishable.
4. **Migration review:** approve collection mappings, role/invitation decisions,
   equivalent-want merge rules, Upgrade target conversion, and offline cutover.
5. **Membership:** confirm collection roles are the single authority, replacing
   independent wishlist roles.
6. **Operational limits:** supported page-size range, container/requirement batch
   limits, and measured performance budgets. Do not inherit the deck's 60-card
   or JSON-size limits for a 1,025-slot binder.

Out of scope: priority, a sold-binder catalogue, individual physical-copy serial
numbers/condition grading, automatic optimal allocation, cross-language ownership
substitution, a full graphical page designer, and new offline collection editing.
