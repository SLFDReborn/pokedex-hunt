# Data model

Status: **implemented through migration 044** (see [section 12](#12-implementation-status)). Sections 1–11 are the original design, kept as the reference for why things are shaped this way; where implementation deviated, section 12 says so. Remaining design items: retiring the legacy-named RPC wrappers and the binders extension (section 13). This model replaced the Pokémon-only `public.catalogue_*` / `species_wants` / `exact_card_wants` tables and the Lorcana JSON inventory with one model for every trading card game (TCG).

## 1. Principles

1. **Four domains, four Postgres schemas:** `catalog`, `collection`, `wishlist`, `accounts`.
2. **Game- and language-neutral.** A game is data (`catalog.game`), not a table prefix. Pokémon and Lorcana use the same tables.
3. **The atom of identity is a language-specific printing** (`catalog.card`). A reprint, a promo and a Japanese print are different cards. Cross-language linking is optional and only added when verified.
4. **Internal UUIDs everywhere.** Provider IDs are attributes, never keys. Old IDs stay resolvable through `catalog.card_alias`.
5. **Nothing is deleted from the catalogue.** Upstream removals set `source_listed = false`, so wants, finds and owned copies never dangle.
6. **No copied card data.** Wants, finds and collection rows reference `catalog.card` instead of storing name/set/number.
7. **The database is the only catalogue source.** No bundled Pokémon or Lorcana data files. Clients cache by dataset revision.
8. **Domain schemas are not exposed to the client API.** `public` keeps only RPC functions (today's pattern). Domain tables use RLS (enabled and forced) and no direct grants, except read-only `catalog` access for authenticated users.

## 2. Overview

```text
accounts   profile · app_role · test_pair · test_sample_list
catalog    game · provider · language · series · card_set · card · card_finish · finish
           rarity · rarity_alias · subject · subject_label · card_subject
           trait_type · trait · trait_label · card_trait · card_external_ref · card_alias
           card_family · import_run · dataset_revision
collection collection · member · invite · item · operation
wishlist   list · member · invite · want · find · operation
```

Relationships:

```text
catalog.card ─ set ─ series            card ─< card_finish >─ finish
catalog.card >─< subject  (card_subject)       card >─< trait (card_trait)
collection.item  → card_finish (card, finish)  quantity
wishlist.want    → card | subject | trait | card_set      mode need|upgrade|collect
wishlist.list    → collection (optional "compare against")
```

## 3. `catalog`: every card that exists

### 3.1 Lookups

```sql
create schema catalog;

create table catalog.game      (id text primary key, name text not null);                -- 'pokemon', 'lorcana'
create table catalog.provider  (id text primary key, game_id text not null references catalog.game, name text not null,
                                attribution text not null);                              -- 'tcgdex', 'lorcanajson'
create table catalog.language  (code text primary key check (code ~ '^[a-z]{2}(-[A-Za-z]{2,4})?$'), name text not null);

-- Finishes are per game. "Any finish" is NOT a row; wants use finish_id = null.
create table catalog.finish (
  id smallint generated always as identity primary key,
  game_id text not null references catalog.game,
  code text not null,                    -- pokemon: normal, reverse, holo, first_edition, w_promo; lorcana: normal, foil
  label text not null,
  unique (game_id, code));

create table catalog.rarity (
  id smallint generated always as identity primary key,
  game_id text not null references catalog.game,
  code text not null,                    -- 'common', 'double_rare', 'enchanted'
  rank smallint not null,                -- ordering inside the game
  tier text not null check (tier in ('common','uncommon','rare','premium','secret','promo','unknown')),
  reviewed boolean not null default true,   -- false for values created by an import until an administrator confirms the tier
  label text not null,
  unique (game_id, code));
-- Maps the provider's raw string (any language) to a rarity. Unmapped values are created as unreviewed 'unknown' rarities.
create table catalog.rarity_alias (
  provider_id text not null references catalog.provider, raw_value text not null,
  rarity_id smallint not null references catalog.rarity, primary key (provider_id, raw_value));
```

`tier` replaces the hard-coded `bulk` / `standard` rarity lists currently in `model.js` and `app.js`.

### 3.2 Sets and cards

```sql
create table catalog.series (
  id uuid primary key default gen_random_uuid(),
  game_id text not null references catalog.game, provider_id text not null references catalog.provider,
  external_id text not null, name text not null,
  unique (provider_id, external_id));

-- Language-specific set edition. A Japanese set and an English set are separate rows.
create table catalog.card_set (
  id uuid primary key default gen_random_uuid(),
  game_id text not null references catalog.game,
  provider_id text not null references catalog.provider,
  language text not null references catalog.language,
  external_id text not null,             -- tcgdex 'sv03.5' / lorcanajson set code '1'
  series_id uuid references catalog.series,
  code text not null, name text not null,
  release_date date, printed_total integer, source_total integer not null check (source_total >= 0),
  source_listed boolean not null default true,
  attributes jsonb not null default '{}',
  imported_at timestamptz not null default now(),
  unique (provider_id, language, external_id),
  unique (id, language));

create table catalog.card_family (id uuid primary key default gen_random_uuid());   -- same card across languages; filled only when verified

create table catalog.card (
  id uuid primary key default gen_random_uuid(),
  game_id text not null references catalog.game,
  provider_id text not null references catalog.provider,
  language text not null references catalog.language,
  set_id uuid not null,
  external_id text not null,             -- 'base1-4' / '1'
  collector_number text not null,
  name text not null,
  search_text text not null,             -- Unicode-normalized, folded; see 3.6
  rarity_id smallint references catalog.rarity,
  illustrator text,
  image_url text check (image_url is null or image_url ~ '^https://'),
  image_revision text,
  family_id uuid references catalog.card_family,
  source_listed boolean not null default true,
  attributes jsonb not null default '{}',   -- display-only: lorcana cost/lore/strength/willpower/inkwell/version, pokemon hp/retreat…
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  foreign key (set_id, language) references catalog.card_set (id, language),
  unique (provider_id, language, external_id),
  unique (id, game_id));
create index card_set_number on catalog.card (set_id, collector_number);
create index card_search on catalog.card using gin (search_text gin_trgm_ops);   -- added with the search RPCs (needs pg_trgm); not in migration 012
create index card_by_family on catalog.card (family_id) where family_id is not null;

-- Which finishes exist for a printing. Never deleted: listed = false when upstream drops it.
create table catalog.card_finish (
  card_id uuid not null references catalog.card, finish_id smallint not null references catalog.finish,
  listed boolean not null default true, primary key (card_id, finish_id));
```

### 3.3 Subjects (what you collect)

Pokémon species and Lorcana characters share one mechanism.

```sql
create table catalog.subject (
  id uuid primary key default gen_random_uuid(),
  game_id text not null references catalog.game,
  kind text not null check (kind in ('species','character')),
  code text not null,                    -- species: dex number as text; character: normalized English base name
  sort_key integer,                      -- dex number
  name text not null,                    -- canonical English
  unique (game_id, kind, code));
create table catalog.subject_label (
  subject_id uuid not null references catalog.subject, language text not null references catalog.language,
  name text not null, primary key (subject_id, language));
create table catalog.card_subject (
  card_id uuid not null references catalog.card, subject_id uuid not null references catalog.subject,
  primary key (card_id, subject_id));
create index card_subject_by_subject on catalog.card_subject (subject_id, card_id);
```

- The hard-coded `dex between 1 and 1025` limit disappears.
- A Lorcana character is the English `name` ("Mickey Mouse") of a Character card. The upstream data holds 714 characters across 2,710 character cards, with `version` ("True Friend") kept in `card.attributes`.
- A non-English Lorcana character is attached through `card_family` or an explicit reviewed mapping, never by name matching.

### 3.4 Traits (classification you filter and hunt by)

```sql
create table catalog.trait_type (
  id smallint generated always as identity primary key,
  game_id text not null references catalog.game, code text not null, label text not null,
  unique (game_id, code));
create table catalog.trait (
  id integer generated always as identity primary key,
  trait_type_id smallint not null references catalog.trait_type, code text not null, label text not null,
  unique (trait_type_id, code));
create table catalog.trait_label (
  trait_id integer not null references catalog.trait, language text not null references catalog.language,
  label text not null, primary key (trait_id, language));
create table catalog.card_trait (
  card_id uuid not null references catalog.card, trait_id integer not null references catalog.trait,
  primary key (card_id, trait_id));
create index card_trait_by_trait on catalog.card_trait (trait_id, card_id);
```

Seeded trait types and where the values come from:

| Game | Trait type | Values | Source field |
|---|---|---|---|
| Pokémon | `card_kind` | pokemon, trainer, energy | TCGdex `category` |
| Pokémon | `pokemon_type` | Fire, Water, … (multi) | TCGdex `types` (also on Energy cards) |
| Pokémon | `stage` | basic, stage1, stage2, … | TCGdex `stage` |
| Pokémon | `rule_box` | ex, V, VMAX, VSTAR, GX, … | TCGdex `suffix` |
| Pokémon | `trainer_kind` | item, supporter, stadium, tool | TCGdex `trainerType` (to verify) |
| Pokémon | `energy_class` | basic, special | TCGdex `energyType` |
| Lorcana | `card_kind` | character, action, item, location | LorcanaJSON `type` |
| Lorcana | `subtype` | song, hero, princess, storyborn, … | `subtypes` (Song is a subtype of Action) |
| Lorcana | `ink` | amber, amethyst, emerald, ruby, sapphire, steel (multi) | `color`, split on `-`; 188 cards are dual-ink |
| Lorcana | `franchise` | "The Little Mermaid", … (64) | `story` |

Numeric stats (cost, lore, strength, willpower, hp) stay in `card.attributes`. A numeric filter can get a column later.

**Plain basic card** (for example, your Pokédex binder: no ex, V or full art) = no `rule_box` trait **and** `rarity.tier` in (common, uncommon, rare). Verify against real data: Illustration Rare and similar art rarities must map to `premium` in the rarity seed. A separate `art_style` trait is added only if rarity proves insufficient.

### 3.5 References, aliases, imports

```sql
-- External coordinates: Dreamborn set/number, DexTCG id, Cardmarket id, … (replaces the JSON 'dreamborn' field)
create table catalog.card_external_ref (
  card_id uuid not null references catalog.card, system text not null, ref text not null,
  primary key (system, ref));                        -- dreamborn: '1/1' (set number / card number)
create index card_external_ref_card on catalog.card_external_ref (card_id);

-- Old TCGdex text IDs and old 'lorcana:lorcanajson:en:N' IDs, kept for offline queues, backups, receipts.
create table catalog.card_alias (alias text primary key, card_id uuid not null references catalog.card);

create table catalog.import_run (
  id bigint generated always as identity primary key,
  game_id text not null references catalog.game, provider_id text not null references catalog.provider,
  language text references catalog.language, scope text not null,       -- 'set:sv03.5' / 'all'
  status text not null check (status in ('running','succeeded','failed')),
  sets_added int not null default 0, cards_added int not null default 0, cards_updated int not null default 0,
  cards_retired int not null default 0, warnings jsonb not null default '[]',
  requested_by uuid references auth.users on delete set null,
  started_at timestamptz not null default now(), finished_at timestamptz);

-- Clients cache the catalogue per (game, language) and refresh when this changes.
create table catalog.dataset_revision (
  game_id text not null references catalog.game, language text not null references catalog.language,
  revision bigint not null default 0, updated_at timestamptz not null default now(),
  primary key (game_id, language));
```

### 3.6 Search

- `search_text` is `NFKC` normalized, lowercased and accent-folded at import time. It is **not** stripped to `[a-z0-9]` as the current `catalogue_fold` does, because Japanese and Chinese names must stay searchable.
- Search uses `pg_trgm`. The existing exact-number matching (leading zeros, `001/165`) moves into the search RPC unchanged.
- Subject search goes through `subject_label` for the active language.

### 3.7 Admin: updating the catalogue

- **Role:** `accounts.app_role` with role `catalog_admin` replaces `private.catalogue_admins`.
- **RPC:** `catalog_import_set(game, provider, language, set, cards, expected_ids)` generalizes today's `catalogue_import_set`. It is one transaction per set with an advisory lock, a manifest-count check, and an upsert that never deletes. Cards missing from upstream get `source_listed = false`. An unknown rarity name is created as an unreviewed `unknown` rarity (and reported in `import_run.warnings`) so an import never fails on new vocabulary; open trait vocabularies (subtype, franchise…) are created on first sight. Unknown games, languages, finishes, trait **types**, subject kinds and conflicting aliases/references reject the whole set. It bumps `dataset_revision` and writes an `import_run` row.
- **UI:** the existing admin import screen gains a game and language picker.
  - **Pokémon:** TCGdex is fetched per set, as today.
  - **Lorcana:** the admin selects a LorcanaJSON `allCards.json`, or the app fetches it if reachable. The client normalizes it and posts one set at a time, because the raw 9.6 MB file is too large for one request.
  - **Release of a new set:** one import run, with no deploy.
- A later Edge Function can fetch and normalize server-side. It is not needed for v1.

## 4. `collection`: what we own (all games)

```sql
create schema collection;

create table collection.collection (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  owner_id uuid not null references auth.users,
  revision bigint not null default 0,      -- bumped by bulk imports
  created_at timestamptz not null default now());

create table collection.member (
  collection_id uuid not null references collection.collection on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  permission text not null check (permission in ('owner','editor','viewer')),
  created_at timestamptz not null default now(), primary key (collection_id, user_id));

create table collection.invite (
  id uuid primary key default gen_random_uuid(),
  collection_id uuid not null references collection.collection on delete cascade,
  email text not null check (char_length(email) between 3 and 254 and email = lower(email)),
  permission text not null default 'editor' check (permission in ('editor','viewer')),
  invited_by uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(), expires_at timestamptz not null default now() + interval '30 days',
  accepted_at timestamptz, accepted_by uuid references auth.users on delete set null);

create table collection.item (
  collection_id uuid not null references collection.collection on delete cascade,
  card_id uuid not null, finish_id smallint not null,
  quantity integer not null default 0 check (quantity between 0 and 9999),   -- total owned, including binder copies
  version bigint not null default 1, updated_at timestamptz not null default now(),
  primary key (collection_id, card_id, finish_id),
  foreign key (card_id, finish_id) references catalog.card_finish);
create index item_owned on collection.item (card_id, finish_id) where quantity > 0;

create table collection.operation (            -- idempotency receipts, same shape as wishlist.operation
  operation_id uuid primary key, collection_id uuid not null references collection.collection on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  kind text not null, request jsonb not null, result jsonb not null, created_at timestamptz not null default now());
```

- Rows with quantity 0 stay as sync tombstones. Queries use the partial index.
- **Writes** are two RPC kinds:
  - **Adjust:** a per-row idempotent delta, like Pokémon quantity operations today.
  - **Bulk set:** CSV or backup import, with `expected_revision`, atomic and with a receipt.
- This replaces the Lorcana whole-list JSON snapshot. The whole-snapshot concurrency rule becomes `collection.revision` for bulk operations only.

## 5. `wishlist`: lists, sharing and wants

```sql
create schema wishlist;

create table wishlist.list (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  marker text not null default 'LST' check (marker ~ '^[A-Z]{1,3}$'),
  owner_id uuid not null references auth.users,
  collection_id uuid references collection.collection on delete set null,   -- "compare against this collection"
  created_at timestamptz not null default now());

create table wishlist.member (list_id uuid references wishlist.list on delete cascade, user_id uuid references auth.users on delete cascade,
  permission text not null check (permission in ('owner','editor','viewer')), created_at timestamptz not null default now(),
  primary key (list_id, user_id));
create table wishlist.invite (                -- same shape as collection.invite, keyed by list_id
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references wishlist.list on delete cascade,
  email text not null check (char_length(email) between 3 and 254 and email = lower(email)),
  permission text not null default 'editor' check (permission in ('editor','viewer')),
  invited_by uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(), expires_at timestamptz not null default now() + interval '30 days',
  accepted_at timestamptz, accepted_by uuid references auth.users on delete set null);
```

### 5.1 One want table

```sql
create table wishlist.want (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references wishlist.list on delete cascade,
  mode text check (mode in ('need','upgrade','collect')),                -- null = cleared (sync tombstone)
  target_kind text not null check (target_kind in ('card','subject','trait','set')),
  card_id uuid references catalog.card,
  subject_id uuid references catalog.subject,
  trait_id integer references catalog.trait,
  set_id uuid references catalog.card_set,
  finish_id smallint references catalog.finish,                          -- null = any finish
  quantity integer not null default 0,
  version bigint not null default 1, quantity_version bigint not null default 1,
  updated_at timestamptz not null default now(),
  foreign key (card_id, finish_id) references catalog.card_finish,       -- skipped when finish_id is null
  check (num_nonnulls(card_id, subject_id, trait_id, set_id) = 1),
  check ((target_kind = 'card') = (card_id is not null) and (target_kind = 'subject') = (subject_id is not null)
     and (target_kind = 'trait') = (trait_id is not null) and (target_kind = 'set') = (set_id is not null)),
  check (mode is null or (target_kind = 'card' and mode in ('need','upgrade'))
     or (target_kind = 'subject') or (target_kind in ('trait','set') and mode = 'collect')),
  check ((mode is null and quantity = 0) or (mode in ('need','upgrade') and quantity between 1 and 999) or (mode = 'collect' and quantity = 0)));
-- One want per target and finish, regardless of mode (as today: one priority per target).
create unique index want_card    on wishlist.want (list_id, card_id,    coalesce(finish_id, 0)) where card_id is not null;
create unique index want_subject on wishlist.want (list_id, subject_id, coalesce(finish_id, 0)) where subject_id is not null;
create unique index want_trait   on wishlist.want (list_id, trait_id,   coalesce(finish_id, 0)) where trait_id is not null;
create unique index want_set     on wishlist.want (list_id, set_id,     coalesce(finish_id, 0)) where set_id is not null;
```

Allowed combinations:

| Target | need | upgrade | collect |
|---|---|---|---|
| card | ✓ | ✓ | |
| subject (Pokémon species / Lorcana character) | ✓ | ✓ | ✓ |
| trait (e.g. all ruby Songs) | | | ✓ |
| set | | | ✓ |

### 5.2 Meaning, evaluated at read time

Ownership is always read from the linked collection. A want is never mutated automatically.

| Mode | Hunt shows it when | Quantity |
|---|---|---|
| **need** | the collection holds **no** matching card (matching = the card, or any card of the subject, optionally limited to a finish) | copies still to find, normally 1 |
| **upgrade** | always, until its quantity is found, even if we own matching cards | copies still to find |
| **collect** | for every card in scope that we own none of (for the chosen finish, or any finish); owned cards are hidden | none |

- A Need whose collection already holds a match is "satisfied" and drops out of Hunt. To keep wanting another copy, the user converts it to Upgrade, which is one action.
- **Collect requires a linked collection.** The UI disables Collect on a list without one. Lists without a collection still support Need and Upgrade exactly as today (nothing is satisfied automatically, because there is no ownership data).
- Finding a card (accepting a social find or adding a copy) reduces the quantity of a matching Need or Upgrade, as today, and records an idempotent operation.

### 5.3 Finds and receipts

```sql
create table wishlist.find (                -- today's public.hunt_finds
  id uuid primary key, list_id uuid not null references wishlist.list on delete cascade,
  sender_id uuid references auth.users on delete set null, finder_name text not null,   -- display-name snapshot
  want_id uuid references wishlist.want on delete set null,
  card_id uuid not null references catalog.card, subject_id uuid references catalog.subject,
  finish_id smallint references catalog.finish,
  note text not null default '' check (char_length(note) <= 1000),
  status text not null default 'pending' check (status in ('pending','accepted','declined')),
  feedback text not null default '' check (char_length(feedback) <= 1000),
  reviewed_by uuid references auth.users on delete set null, reviewer_name text, reviewed_at timestamptz,
  sender_seen_at timestamptz, remaining_after integer, created_at timestamptz not null default now());

create table wishlist.operation (            -- replaces the 4 species/exact receipt tables
  operation_id uuid primary key, list_id uuid not null references wishlist.list on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  kind text not null, request jsonb not null, result jsonb not null, created_at timestamptz not null default now());
```

`image_url`, `card_name`, `set_id` and `collector_number` are no longer copied into finds. They come from `catalog.card`.

## 6. `accounts`

```sql
create schema accounts;
create table accounts.profile (
  user_id uuid primary key references auth.users on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table accounts.app_role (
  user_id uuid not null references auth.users on delete cascade, role text not null check (role in ('catalog_admin')),
  granted_by uuid references auth.users on delete set null, granted_at timestamptz not null default now(),
  primary key (user_id, role));
-- test_pair and test_sample_list move here with the list tables in phase 3/5 (they stay in private for now); test_sample_list.list_id then references wishlist.list.
```

- Invitations remain per resource. `accounts.claim_invites()` claims both list and collection invites in one call.
- Helpers (all `security definer`, `search_path = ''`): `accounts.is_admin(role)`, `wishlist.permission(list_id)`, `collection.permission(collection_id)`.
- Lock order stays `list → collection`. Any RPC touching both locks the list first.

## 7. Access and API surface

- Every table: `enable row level security` plus `force row level security`. `catalog` grants `select` to `authenticated` through `using (true)` policies; `wishlist`, `collection` and `accounts` grant nothing, and are reachable only through `security definer` RPCs that check membership.
- Public RPCs are renamed by domain. Implemented: `catalog_info`, `catalog_search`, `catalog_cards_by_ids`, `catalog_resolve_aliases`, `catalog_subjects`, `catalog_traits`, `catalog_import_set`, `catalog_update_rarity`, `accounts_my_profile`, `accounts_set_display_name`, `accounts_claim_invites`, `collection_list_mine`, `collection_create`, `collection_rename`, `collection_get`, `collection_adjust_item`, `collection_set_items`, `wishlist_list_mine`, `wishlist_create`, `wishlist_rename`, `wishlist_set_collection`, `wishlist_invite`, `wishlist_get_sharing`, `wishlist_set_member_permission`, `wishlist_remove_member`, `wishlist_cancel_invite`, `wishlist_get`, `wishlist_set_want`, `wishlist_adjust_want`, `wishlist_import_card_wants`, `wishlist_hunt`, `wishlist_submit_find`, `wishlist_find_inbox`, `wishlist_review_find`, `wishlist_read_find_feedback`, plus the operator RPCs `wishlist_sync_from_legacy` and `wishlist_reconciliation`. Collection sharing RPCs arrived in migration 022 (`collection_invite`, `collection_get_sharing`, …), the legacy-named wrappers in migration 024, and the later stages added `wishlist_found`, `wishlist_find_inbox(game)`, `collection_search`, `catalog_index`, `catalog_cards_by_external_ids` and `catalog_snapshot`. Still to come: retiring the wrappers.
- During migration the **existing RPC names remain as wrappers** over the new tables, so the app keeps working until the client moves.
- Grants follow the existing rule: `revoke all … from public, anon, authenticated`, then grant `execute` only on the intended RPCs.

## 8. Migration plan

One maintenance cutover is acceptable for a family-sized app, which avoids dual writes. Phases 1–3 are additive and can be built and tested before cutover.

| # | Step | Detail |
|---|---|---|
| 0 | Preparation | Back up the database. Verify TCGdex fields (`trainerType`, art rarities) and finalize the rarity/trait seeds. |
| 1 | Create schemas and `catalog` (**done locally**) | Seed games, providers, languages, finishes, rarities, trait types. Backfill Pokémon from `catalogue_*` with new UUIDs and fill `card_alias` (old text ID → new UUID). Import Lorcana from LorcanaJSON through the new admin importer. Reconcile counts: sets, cards, species links per set. |
| 2 | `accounts` (**done locally**; test tables move in phase 3/5) | Backfill `profile` from `auth.users` (display name from email/Google name). Move `catalogue_admins` → `app_role`. The test tables stay in `private` until the list tables they reference are replaced. |
| 3 | `wishlist` + `collection` (**done locally**, migrations 015–020) | Tables, guards and helpers; an idempotent mirror of the legacy data (same list UUIDs, members, invites, wants, finds, receipts, Lorcana inventories as collections) with a reconciliation report; and the collection, list, sharing, want, Hunt and find RPCs. Red → `need`, orange → `upgrade`; `variant = 'standard'` → `finish_id = null`; other variants map by code. Rows that cannot be represented are reported, not dropped. |
| 4 | Receipts (**done in the mirror**) | Old operation tables are copied into `wishlist.operation` / `collection.operation` as `legacy:*` kinds, so the wrappers can keep retried offline operations idempotent. |
| 5 | RPC facade | Install domain-named RPCs and legacy-named wrappers. Legacy wrappers accept old text card IDs through `card_alias` for at least two releases. |
| 6 | Cutover | Freeze writes briefly, run the reconciliation queries, switch the client to the new RPCs, reload old tabs. |
| 7 | Cleanup (**done in migration 025**) | Drops the `*_legacy` list tables, the legacy catalogue tables, `private.lorcana_*`, the old receipts, the mirror and the legacy functions; the legacy-named wrappers stay until the app moves to the new RPCs. |

Reconciliation queries (must return zero rows): wants without a mapped target; lists without matching members; owned Lorcana quantity totals before and after; cards without a finish; unmapped rarities and variants.

Rollback: phases 1–5 do not alter existing tables, so they can be abandoned. Rollback after cutover means restoring the phase 0 backup. The cutover window is therefore short and scripted.

## 9. Client impact

- **IDs:** cards are referenced by UUID. `cardTargetKey` becomes `cardId` + `finishId`, because `language` is implied by the card. A want's language is no longer a separate field.
- **Backups:** JSON backups v3 store the natural key `{provider, language, externalId}` plus `finish`, never the internal UUID, so backups restore across environments. Old v1/v2 backups and Dreamborn/DexTCG imports resolve through `card_alias` and `card_external_ref`.
- **Catalogue cache:** keyed by `(game, language, dataset_revision)`. The bundled `data/lorcana-en.json` and the Pokémon bundle are removed after cutover; `scripts/update-lorcana.mjs` becomes a developer-only fixture generator or is deleted.
- **Rarity filters:** `bulk` and `standard` become tier filters on `catalog.rarity`.
- **Lorcana inventory UI** is rewritten on `collection_get` / `collection_adjust_item` / `collection_apply_items`, and gains the Pokémon sync engine's offline queue as an option later.
- **Hunt:** Lorcana Hunt becomes possible, because both games share `wishlist_hunt`.

## 10. Tests

Extend the isolated SQL suites (`scripts/test-database.mjs`, `scripts/test-lorcana-database.mjs`) with:

- Owner/editor/viewer/anonymous boundaries for all three membership domains.
- Import atomicity: manifest mismatch, rerun idempotence, no deletes, retired cards stay addressable.
- Constraint tests for `want` target/mode combinations and finish validity.
- Hunt semantics: Need satisfied by ownership, Upgrade unaffected, Collect shows only missing cards, finish-specific Collect.
- Idempotent retries for adjust and bulk operations, including legacy receipts.
- Migration reconciliation on a copy of real data.
- Native-script search and cross-language ID collisions.

## 11. Open decisions

1. **Need with quantity above 1.** Decided: keep legacy Need wants as Need with that quantity (satisfied by the first owned copy).
2. **Plain-basic definition** (section 3.4): deferred. The filter will be defined separately in a later version; rarity tiers and `rule_box` traits provide the inputs. Pokémon `rule_box`, `pokemon_type`, `stage`, `trainer_kind` and `energy_class` traits are filled for every set published or re-published through the admin importer since the read-API step; sets that were only mirrored from the legacy tables carry just the card kind until they are re-imported (use Import / refresh selected).
3. **Dreamborn promos.** `card_external_ref` can store verified promo mappings as they are confirmed; unverified ones stay skipped.
4. **Edge Function import**: decided: start client-side (done), revisit later.

## 12. Implementation status

### Phase 1: catalogue (migration 012)

Built in `supabase/migrations/202612210012_catalog.sql`, `catalog-lorcana.js`, `catalog-admin.js`, `scripts/test-catalog-database.mjs` and `test/catalog-lorcana.test.js`:

- **Schema, seeds and privileges** as in section 3, plus `catalog.slug`, `catalog.fold_text` and `catalog.is_admin` (currently backed by `private.catalogue_admins`; `accounts.app_role` replaces it in phase 2). Seeded: 2 games, 2 providers, 11 languages, 7 finishes, 44 Pokémon and 9 Lorcana rarities with provisional tiers, trait types and closed trait vocabularies (card kind, ink, Pokémon type, energy class, trainer kind).
- **RPCs:** `catalog_import_set`, `catalog_info`, `catalog_update_rarity`, and the temporary `catalog_sync_pokemon_set`. All are administrator-gated except `catalog_info`, and only `catalog_info` is meaningful to ordinary users.
- **Pokémon mirror:** `catalog.sync_pokemon_from_legacy` copies the legacy tables idempotently (sets, printings, aliases, finishes from variant flags, species subjects and links, card-kind trait). The Pokémon admin importer calls it after each set. Tested at 26,400 cards: about 7 seconds for the migration backfill, 136 ms for a single set.
- **Lorcana importer:** administrators choose a LorcanaJSON file; `buildLorcanaCatalogueImport` produces one batch per set. The real 3,556-printing file imports in about 6 seconds into 17 sets, 714 character subjects, 64 franchises, 50 subtypes (including Song), ink traits (dual ink gives two), 3,231 Dreamborn references and 3,556 legacy-ID aliases; re-import is idempotent.
- **Verification:** 70 unit tests and 30 PostgreSQL checks, including privileges, mirror idempotence, atomic rollback of eleven invalid-import cases, retirement, image-revision tracking and concurrent imports. The SQL harness now initialises a UTF-8 cluster, matching Supabase.

Deviations from the proposal, and cleanup obligations:

- Unknown rarities no longer stop an import; they are created unreviewed and surfaced for an administrator (`rarity.reviewed`).
- The trigram search index and `pg_trgm` are deferred to the phase that adds search RPCs. `search_text` is already populated.
- Rarity tiers are provisional and editable. Super Rare maps to `rare`; Legendary and Epic to `premium`; Enchanted and Iconic to `secret`; Special to `promo`.
- Lorcana characters and traits exist for English only, as the importer rejects other languages for now.
- `catalog.legacy_pokemon_finish`, `catalog.sync_pokemon_from_legacy` and `catalog_sync_pokemon_set` existed only to mirror the legacy catalogue and were dropped with it in migration 025.
- The Lorcana and Pokémon screens now read `catalog.*` (stages 1 and 2); the lists, wants, Hunt and finds run on the new tables behind the legacy function names (stage 3).

### Phase 2: accounts (migration 013)

- `accounts.profile` (display name, backfilled for every Auth user, created automatically at sign-up by a trigger that can never block sign-up; `accounts_my_profile` also creates a missing profile on demand) and `accounts.app_role` (currently only `catalog_admin`).
- Roles moved from `private.catalogue_admins` into `app_role`. `private.catalogue_admins` is now a compatibility view with insert/delete triggers, so the legacy functions, migration 010 and the operator instruction `insert into private.catalogue_admins` keep working; `catalog.is_admin()` reads `accounts.has_role('catalog_admin')`.
- RPCs `accounts_my_profile` and `accounts_set_display_name` (1–60 characters, no control characters). Both tables have no client grants; the schema is not exposed.
- Deviation: `private.test_pairs` and `private.test_sample_lists` stay where they are. They are referenced by name from migration 010's functions and point at `public.shopping_lists`, so they move together with the list tables. The profile name is not yet used by social finds, which still store `finder_name`; that changes with `wishlist.find`.
- Drop `private.catalogue_admins` (the view) and its trigger together with the other legacy objects in phase 7.

### Catalogue read API (migration 014, `catalog-api.js`, `catalog-pokemon.js`)

- RPCs `catalog_search` (game, language, name or species number, sets, collector number, subject, traits, rarity tiers, retired printings, paging), `catalog_cards_by_ids` (order preserving, up to 500), `catalog_resolve_aliases` (old text IDs to card IDs, up to 1,000), `catalog_subjects`, `catalog_traits`, and a richer `catalog_info` (release date, printed total, series, symbol/logo, revisions). Every card is returned in one canonical shape: IDs, set, rarity with tier, listed finishes, traits, subjects and attributes, with localised names and labels falling back to English.
- Search folds case, accents and punctuation, treats `%` and `_` literally, and matches names plus subject names or Pokédex numbers. No trigram index was needed: about 27,000 cards search in well under 100 ms of database time. Add one if more languages make the table much larger.
- The Pokémon admin importer now also publishes each set through `catalog_import_set` with the richer record. Verified with real TCGdex data (Scarlet & Violet, 151 and Base Set, 567 cards): types, stage, rule box (ex), trainer kind (item, supporter, stadium, tool), energy class and the five finishes are filled and every rarity was already seeded. A failure of this second publish is reported but never undoes the legacy publish; `catalog_sync_pokemon_set` can repair it.
- `catalog-api.js` validates arguments, chunks large lookups and keeps order; the Lorcana screens use the snapshot and the Pokémon search uses `catalog-pokemon-read.js` (stage 2).

### Phase 3: wishlist and collection (migrations 015–020)

Built in `202612210015_wishlist_collection_schema.sql` (tables, guards, helpers), `…016_wishlist_backfill.sql` (legacy mirror and reconciliation), `…017_collection_api.sql`, `…018_wishlist_lists_api.sql`, `…019_wishlist_wants_api.sql` and `…020_wishlist_finds_api.sql`, with tests in `scripts/test-wishlist-database.mjs`, `test-collection-database.mjs`, `test-wishlist-lists-database.mjs`, `test-wishlist-wants-database.mjs` and `test-wishlist-finds-database.mjs`. Until the cut-over (stage 3, below) nothing in the app calls the list, want and find parts; the legacy tables stay authoritative.

- **Tables** as in sections 4 and 5, private to their schemas (RLS enabled, no grants). Permissions stay `owner` and `viewer`: the legacy model already made editors equal co-owners, so there is no `editor`. The last-owner rule, the test-identity guards (sample lists only; never collections) and the `[TEST]` list marker are re-implemented as triggers on the new tables.
- **Mirror:** `wishlist.sync_from_legacy()` (operator, or the administrator RPC `wishlist_sync_from_legacy`) copies lists with their UUIDs, members, invites, species wants (as subject wants), exact wants (as card wants), finds and the four receipt tables, and turns each Lorcana inventory into a collection linked to its list (members copied, items per card and finish). It is repeatable: unchanged rows keep their IDs, legacy removals propagate, and a legacy Lorcana revision change recopies that inventory. `collect` wants and trait/set targets have no legacy equivalent and are never removed by it. It refuses to run once `wishlist.migration_state` holds a `cutover` key. At 6,150 species wants, 5,190 card wants and 6 finds the whole backfill takes about 2.4 seconds.
- **Nothing is silently dropped.** A legacy row whose card is not in the catalogue for its language, whose finish is unknown, or that would duplicate another after mapping is recorded in `wishlist.migration_exception` with its quantity. A wanted finish the catalogue does not list becomes an unlisted finish. `wishlist.reconcile()` (administrator RPC `wishlist_reconciliation`) states that every legacy count and quantity total equals migrated plus excepted. Lorcana inventory entries stay exceptions until the Lorcana catalogue is published, then a new sync copies them.
- **Collection RPCs:** owner/viewer reads and writes; `collection_adjust_item` is additive and idempotent per operation; `collection_set_items` sets or replaces whole snapshots against the loaded revision (a concurrent edit fails with a serialization error), which covers CSV imports and the legacy whole-inventory save. Collection sharing RPCs (invite, members) arrive in migration 022 (stage 1 below); before that, members come from the mirror.
- **Wishlist RPCs:** lists, sharing and invitations behave like the legacy functions, with display names from `accounts.profile`. `wishlist_set_want` (expected version) and `wishlist_adjust_want` (additive delta, mode to restore a cleared want) keep the legacy version rules, so offline queues can be ported; `collect` needs a linked collection and has no quantity. `wishlist_import_card_wants` is the repeatable DexTCG-style merge.
- **Hunt:** `wishlist_hunt` evaluates each list against its linked collection. Need hides a target once the collection holds a matching card (any card of the subject for subject wants); upgrade always shows; collect shows every card in scope the collection lacks, per finish when one is chosen. Subject, trait and set expansions skip retired printings, and subject and trait expansions are limited to one language (default `en`) until a language preference exists. A page of 200 cards for a 1,025-species list takes about 0.2–0.4 seconds of database time at 26,000 cards.
- **Finds** apply to need and upgrade wants. Accepting lowers the want once (first owner decision wins) and clears it at zero. Accepting a find does not add the card to the collection (decided: it stays that way). Migration 024 extends finds to Collect wants: a viewer can report a card that matches the want's subject, trait or set, and accepting records the find without touching the want or the collection.
- **Not ported:** the test-account functions (`reset_test_samples`, `test_account_status`, `list_my_lists_v3`, `provision_test_pair`) and their tables still target the legacy lists and move at cut-over. Sample lists mirrored here are for reference only.
- **Verification:** 58 PostgreSQL checks cover the mirror (identity, versions, edits, exceptions, Lorcana copy, cut-over stop), privileges, idempotent receipts, concurrency (revision races, demotion races, concurrent reviews) and every Hunt rule. A concurrency test also caught a deadlock between a `FOR KEY SHARE` writer and a `FOR UPDATE` revision check; the revision is now read under the advisory lock only.

### Stage 1: Lorcana on the database (migration 022)

The Lorcana screens are the first client switched to the new model, and they deviate slightly from the legacy shape on purpose: Lorcana is **collection-based**, not list-based. Signed-in users pick a collection, create new ones and manage members on a sharing screen (`collection_invite`, `collection_get_sharing`, `collection_set_member_permission`, `collection_remove_member`, `collection_cancel_invite`; invitations are claimed at sign-in by `collection_claim_invites`). The catalogue comes from `catalog_snapshot(game, language, set_ids)`, which returns a revision and every active printing (limit 20,000) and is cached in the browser by revision. Local-only mode keeps the bundled file. Backups still use `lorcana:lorcanajson:en:N` IDs, mapped to and from the card IDs through `catalog.card_alias`. The legacy `get/save_lorcana_inventory` RPCs are no longer called; if an old tab still writes to them, a later `wishlist.sync_from_legacy()` would create a collection for that list. `catalog_snapshot` is meant for small catalogues; Pokémon (26,000 cards) loads by search instead.

### Stage 2: Pokémon catalogue reads (migration 023, version 0.13.3)

Pokémon card search, the set and species index and the refresh of cards saved on a device now read the `catalog` schema. `catalog_index(game, language)` returns the sets, display names by subject, traits, rarities and the dataset revision in one call; `catalog_cards_by_external_ids` reloads saved cards by their TCGdex IDs; searches use the existing `catalog_search`. `catalog-pokemon-read.js` adapts these to the shapes the Pokémon screens use: a card keeps its TCGdex ID as `id` (wants, offline queues and backups still use it) and carries the catalogue ID as `uuid`, plus `rarityTier`. The add-card search offers rarity-group and card-type filters built from the catalogue. Hunt (`catalogue_hunt`) and every list, want and find function stay on the legacy tables until stage 3, so the importer publishes each set to both catalogues and a failure of either now fails that set (retry resumes). Sets copied from the legacy catalogue carry only the broad card type until they are published again; **Refresh all imported sets** in the administration panel fills Pokémon type, stage, rule box and trainer or energy kind (a long run: about 26,000 card downloads). New filters beyond rarity group and card type, and a plain-basic definition, are deferred.

### Stage 3, step 1: the wishlist cut-over (migration 024, version 0.13.4)

One transaction moves the app's lists, sharing, wants, finds and Hunt onto the new schemas with **no change in the app**:

- **Guarded switch.** It locks the legacy tables, runs `wishlist.sync_from_legacy()` one last time and `wishlist.reconcile()`, and stops (changing nothing) if any check differs, or if rows cannot be represented and no `accept_exceptions` key was recorded. It then records `wishlist.migration_state` key `cutover`, which also makes the mirror refuse to run again. The Lorcana copy check is excluded: Lorcana already lives in collections.
- **Legacy tables retired, not dropped.** `shopping_lists`, `list_members`, `list_invites`, `species_wants`, `exact_card_wants` and `hunt_finds` are renamed `*_legacy`, revoked from the app roles and stripped of their triggers (which would otherwise block deleting an Auth user). `private.test_sample_lists` is re-pointed to `wishlist.list`; list IDs are unchanged, so every queued operation and sample list stays valid.
- **Legacy-named wrappers.** Every function the app calls keeps its name, arguments, results and error classes and now delegates to the `wishlist_*` API: `create_family_list`, `list_my_lists_v3`, `rename_family_list`, the sharing functions, `claim_list_invites`, `apply_species_want`, `adjust_species_want_quantity`, `apply_exact_card_want`, `adjust_exact_card_quantity`, `import_exact_card_wants`, `catalogue_hunt`, `submit_hunt_find`, `hunt_find_inbox`, `review_hunt_find`, `read_hunt_find_feedback` and the test-account functions. Priorities map red to need and orange to upgrade; the variant `standard` is "any finish"; a TCGdex card ID resolves to the catalogue card. A species number without a catalogue subject gets a placeholder subject. Receipts copied from before the cut-over (`legacy:*` kinds) make a retried request return the current state instead of an error.
- **Compatibility views.** `public.species_wants` and `public.exact_card_wants` are member-filtered, read-only views over `wishlist.want` with the old column names, so the app's direct reads (and tabs that are still open) keep working.
- **Hunt.** `catalogue_hunt` evaluates `wishlist.hunt_matches` and returns the same card records as the legacy catalogue did; retired printings no longer appear for species wants.
- **Finds** now also work for Collect wants (decision: accepting never changes the collection).

Verified by 72 PostgreSQL checks, including the aborted and accepted cut-over, every wrapper's version, idempotency and permission rules, the hunt records against the client adapter's output, and the test accounts on the new tables. Still to do: the app itself moves to the new RPCs and UI (Lorcana lists and Hunt, need/upgrade/collect, the Pokémon Collection tab).

### Stage 3, step 2: clean-up (migration 025, version 0.13.5)

After the cut-over had run correctly, migration 025 removes everything that only served the old model, in one transaction that first refuses to run unless the cut-over is recorded, every legacy catalogue card exists in the multi-game catalogue (otherwise: `select catalog.sync_pokemon_from_legacy();` then retry) and every non-empty legacy Lorcana inventory has its collection. It drops the `*_legacy` tables, the legacy catalogue tables, `private.lorcana_*`, the four old receipt tables and `private.catalogue_imports`; the mirror and reconciliation functions and the migration exception report; and the legacy functions (old list and catalogue RPCs, the `*_v008` implementations, the old lock and owner helpers). `catalog_seed_species` replaces `catalogue_seed_pokemon`, and the Pokémon importer now publishes only to the multi-game catalogue. Kept for now: the legacy-named wrappers (`create_family_list`, `apply_species_want`, `catalogue_hunt`, ...), the two compatibility views, the `legacy:*` receipts and the cut-over record. The 76 PostgreSQL checks include the guards, what is removed, and a pass over everything the app calls afterwards.

### Stage 3, step 3: Lorcana wishlists (migration 026, version 0.13.6)

Decisions: a list belongs to **one game** (the Manage lists tab shows the lists of the selected game), Need compares its quantity with owned copies (decks need four; later the copies sitting in decks and binders will be subtracted from what counts as owned), and an owner's "Got it" in Hunt adds the card to the linked collection. Accepting a viewer's find does the same as "Got it", so Need never double-counts a card that is both accepted and added (Hunt itself follows in step 4).

Migration 026 adds `wishlist.list.game_id` (existing lists stay Pokémon), a trigger rejecting any want that targets another game than its list, `wishlist_create(name, marker, game, collection)`, `wishlist_list_mine(game)`, `wishlist_delete`, and a display label, detail line and image on every want returned by `wishlist_get`. Characters, sets, inks and card types have no artwork, so migration 027 adds `catalog.subject_image`, `trait_image` and `set_image`, which pick a representative card; the same image is returned by `wishlist_get`, `catalog_subjects` and `catalog_traits`. The Pokémon wrappers (`list_my_lists_v3`, `create_family_list`) only see and create Pokémon lists. The client side is `lorcana-wishlists.js` (RPC helpers) and `lorcana-lists.js` (the Manage lists screen: wishlist picker, collection link, sharing and settings, and one dialog to add a card, a character, a set or an ink/card type). Collections are not tied to a game, so one collection can serve lists of both games. 81 PostgreSQL checks and 102 unit tests cover it.

### Stage 3, step 4: Lorcana Hunt (migration 028, version 0.13.7)

`wishlist.want_owned(want)` counts owned copies (a card want: that card, matching finish if given; a character want: any card of that character). `wishlist.hunt_matches` now returns `remaining`: Need = quantity − owned (only when above 0), Upgrade = its quantity, Collect = 1 per missing card; `wishlist_hunt` passes it on. `wishlist.apply_found(want, card, finish, op)` is shared by "Got it" and accepted finds: if the caller can edit the linked collection it adds one copy through `collection_adjust_item` and lowers an Upgrade want; otherwise it lowers an Upgrade or Need want. `public.wishlist_found` is owner-only and idempotent through `wishlist.operation` (kind `found`) and checks that the card fits the want and the finish is allowed. `wishlist_review_find` calls `apply_found` with the find id as operation id, and now allows Collect finds. `wishlist_find_inbox(game)` filters by game. The client is `lorcana-hunt.js`; `lorcana-wishlists.js` gains `loadHunt`, `huntRows`, `foundOperation` and `reportFind`. 85 PostgreSQL checks and 109 unit tests cover it.

### Stage 3, step 5: Pokémon collections (migration 029, version 0.13.8)

Both games now manage owned cards the same way: a collection is not tied to a game, one picker lists the same collections in both Collection tabs, and each tab shows only its own game's cards. `collection_get` returns the game of each item, so the Lorcana screen ignores Pokémon items; it also now saves **only the changed finishes** (`collection_set_items` without replace) instead of replacing the whole collection, which would have zeroed the Pokémon copies. The Pokémon catalogue is too large to download as one snapshot, so `collection_search(collection, game, language, ownership, query, sets, number, traits, rarity tiers, limit, offset)` filters and pages the catalogue against the collection on the server (`owned`, `missing` = listed cards not owned, or `all`), returning each card with the copies owned per finish, plus the collection revision, the caller's permission and a summary (copies and distinct cards) of that game. The Pokémon screen edits with `collection_adjust_item` (additive, idempotent, no revision needed) and imports with `collection_set_items` against the revision it previewed. DexTCG exports are read as copies owned (Quantity), mapped to the catalogue finishes `normal`, `reverse`, `holo`, `first_edition` and `w_promo`; the Lorcana and Pokémon imports both offer *set* or *add*. Backups use provider IDs (TCGdex IDs for Pokémon). The client is `pokemon-collection.js` (screen), `pokemon-collection-core.js` (finishes, import plan, exports) and `collection-sharing.js` (picker, create, rename and sharing, shared with Lorcana). 89 PostgreSQL checks and 122 unit tests cover it.

### Stage 4: a second Pokémon data source (migration 030, version 0.13.12)

TCGdex lacks many older Japanese sets, so the catalogue accepts **packs**: one JSON file (format `pokedex-hunt-catalogue-pack`, built offline by `scripts/build-catalogue-pack.mjs` from the open PTCG-database project) with sets and cards for one language. A pack is imported with the same `catalog_import_set` function and safety rules as TCGdex, under its own provider (`ptcgdb`), so IDs (`<folder>:<source id>`) never collide with TCGdex's. Sets another provider already holds are skipped by the client (`catalog_index` now returns each set's `providerId`). Sets carry DexTCG spellings of their code in `attributes.aliases`; cards carry the printed total in `attributes.setTotal`, which lets DexTCG rows such as `5/414` pick the right card in a set that mixes several card lists. The pure conversion, validation and planning code is `catalog-pack.js`; 92 PostgreSQL checks and 135 unit tests cover it.

### Stage 4b: languages (version 0.13.11, no migration)

Each language is a separate catalogue in the same tables (`catalog.card_set.language`, `catalog.card.language`); `catalog.language` already seeded 11 languages. The TCGdex importer takes a language, reads `api.tcgdex.net/v2/<language>/…` and publishes through `catalog_import_set`; species subjects stay shared and English, the card name carries the language, and non-English card aliases are stored as `<language>:<id>`. `catalog_index(game, language)` and `collection_search(…, language, …)` are language-scoped, and collection backups v2 store a language per entry.

### Stage 4c: DexTCG-built packs (migration 031, versions 0.13.16–0.13.18)

Migration 031 adds the provider `dextcg` (one insert). Packs of this provider are built offline from a user's DexTCG export for products no source carries (`scripts/build-dextcg-pack.mjs`, logic in `catalog-pack.js`). `--tcgcsv` completes English and Japanese sets from TCGplayer's dump (TCGCSV) with all numbered cards, rarity and image links, but only when a group verifies against the export's cards. `--supplement` builds small sets from just the cards a source set lacks: the set record carries `attributes.supplement = true`, `planPackImport` does not skip it as "already in the catalogue", and the DexTCG matcher (`dextcg-core.js`) prefers the original set and only falls back to the supplement. The matcher additionally resolves shared set codes by looking inside every candidate set, twin printings under one number, unnumbered basic energies and numberless old sets (by Pokémon species). None of this needed a schema change.

### Stage 4d: browsing every language (migration 032)

Migration 032 replaces two functions in place (same signatures, grants and security). `collection_search` treats a null or empty `p_language` as **all languages** (a language still validates and filters as before; the signature default stays `'en'`, the client passes null explicitly). The default order is now the oldest set first (`release_date` ascending, nulls last), then set `external_id`, then the numeric collector number, the collector number and the card ID, so a set reads in card-number order. The text query additionally matches the folded label of a `franchise` trait (Lorcana story; the base label or a label in the requested language, any language when none is requested) and, without a language, a subject's base name or any of its `subject_label` names; the name, subject and Pokédex-number rules are unchanged, and `own` and the summary stay language independent. `catalog_snapshot` keeps every key and adds per card `releaseDate`, `franchise` (labels, ordered by code), `kind` (the card-kind label or null) and `subtypes` (labels, ordered by code). 95 PostgreSQL checks cover it.

### Stage 4e: image supplements (migration 033)

Migration 033 adds one function, `catalog_set_images(game, provider, language, set_external_id, images jsonb)`, so a second source can fill in card images a set still lacks (for example TCGplayer or pokemontcg.io images for a Japanese TCGdex set). Same security as `catalog_import_set`: `security definer`, empty `search_path`, catalogue administrators only, executable by `authenticated`. `images` is an array of at most 1000 `{number, url}` entries; the game/provider, language and set must exist (`Unknown set.`), each number is 1–40 characters and each URL an `https://` link of at most 500 characters on `tcgplayer-cdn.tcgplayer.com` or `images.pokemontcg.io` (no spaces, user info or port), otherwise the whole call is rejected and nothing changes. A number finds the set's cards whose `collector_number` equals it exactly, else, when both are plain digits, equals it without leading zeros (`001` finds `1`); every match with a null `image_url` gets the URL and a new `image_revision`, and an existing image is never overwritten. The `(game, language)` dataset revision is bumped once, only when a card changed, so cached catalogues refresh. The result counts entries: `{updated, alreadyHadImage, unmatched}`. Each call writes a `catalog.import_run` row (`scope` `images:<set>`, `cards_updated` = cards changed). 99 PostgreSQL checks cover it.

### Stage 4f: variants (migration 034)

A **variant** is a printing with exactly the same art as another (a reprint, a promo with the same artwork: Lorcana *Tigger - Hunny Barbarian* 126/207 Rare and 12/P4 Special). Different art (Enchanted, Epic, Iconic, a promo by another artist) is never a variant. Variants share a `catalog.card_family` (the existing table and `catalog.card.family_id`); a card without a family is alone, so Pokémon cards are unaffected.

- **Linking.** `catalog_link_families(game, provider, language, groups jsonb) returns {groups, cards, cleared, changed}` (catalogue administrators only, `security definer`, executable by `authenticated`) *replaces* the family assignment of every card of that game, provider and language. `groups` is an array of at most 5000 groups, each an array of 2–20 card `external_id`s; an ID may appear in one group only and must exist (`Unknown card <id>.`), otherwise nothing changes. Family IDs stay stable: a group whose members already share exactly one family that no earlier group of the call reused keeps it, otherwise a new family is created. Cards in no group get `family_id = null`, and families left without cards are deleted. `cleared` counts cards that lost their family and `changed` every card whose `family_id` changed (so a repeated call returns `changed: 0`). The `(game, language)` dataset revision is bumped once, only when something changed. The call takes the same per-set advisory locks as `catalog_import_set`, so it serialises with imports, and writes a `catalog.import_run` row (`scope` `families`, `cards_updated` = `changed`).
- **Reads.** Each `catalog_snapshot` card gains `family` (the family ID or null); `catalog.card_payload` (search, hunt, collection search) gains `familyId`.
- **Wishlists.** `wishlist.list.variants` is `'grouped'` (default) or `'all'`; `wishlist_set_variants(list, variants) returns {id, variants}` is for list owners (`wishlist.lock_write`), and `wishlist_get` and `wishlist_list_mine` return `variants`. In a **grouped** list owning *any* printing of a card's family satisfies a want for it, in the wanted finish: `wishlist.want_owned` sums the copies of every card of the family; `wishlist.hunt_matches` offers the want's card and every other card of its family for an exact-card want, and a Collect candidate is left out when the collection holds any card of its family; `wishlist_found` and `wishlist_submit_find` accept a card of the same family as an exact-card want's card. An **all** list (master set) behaves as before: every printing counts separately. Output columns of `hunt_matches` are unchanged.
- **Tests.** `scripts/test-card-variants-database.mjs` (11 checks, run after the 033 checks because it needs the Lorcana Hunt functions of 028).

### Stage 4g: any-of trait filter (migration 035)

`public.collection_search` gains a 12th argument `p_any_trait_ids integer[] default null` so a screen can offer an energy-type multiselect next to the single card-kind filter. When it is not empty a card must carry **at least one** of those trait ids; it combines with the existing all-of `p_trait_ids` rule (every one of those traits) and with every other filter, ownership, paging and ordering unchanged. Null, an empty array and null entries are ignored, and a trait nobody carries matches nothing. The final signature is `collection_search(uuid, text, text, text, text, uuid[], text, integer[], text[], integer, integer, integer[])`; migration 035 drops the 11-argument function and re-grants execute to `authenticated` only. The result shape is unchanged, and callers that pass named arguments without the new one keep working through the default. Tests: `scripts/test-collection-search-database.mjs`.

Migration 036 (`202612210036_hunt_card_types.sql`) replaces `wishlist.legacy_card_json` so `catalogue_hunt` cards also carry `types` (the `pokemon_type` trait labels, sorted by code), matching `pokemonCardFromCatalog`.

### Stage 4h: deck state (migration 037)

Migration 037 (`202612270037_collection_decks.sql`) adds `collection.deck_state` (one row per collection: `revision`, `state` jsonb) and `collection.deck_operation` (idempotency, like `collection.operation`), both private, and two functions: `collection_decks_get(collection)` for any member (an unsaved collection returns revision 0 and the empty state) and `collection_decks_save(collection, expected_revision, operation_id, state)` for owners. The state is `{ownedProducts:{<deck code>:<date>}, decks:[]}`: at most 200 owned codes (`^[A-Za-z0-9._-]{1,40}` with an ISO date) and at most 100 deck objects, 300,000 characters in all. A stale revision fails with a serialization error, a repeated operation returns the stored result, and a reused operation ID with a different request is rejected. The deck objects are only checked to be objects for now; the build-your-own-deck release tightens that. Tests: `scripts/test-collection-decks-database.mjs`.

### Stage 4i: built decks (migration 038)

Migration 038 (`202612270038_collection_decks_custom.sql`) adds `collection.deck_is_valid(jsonb)` and replaces `collection_decks_save` so every deck in the state is validated: `{id (uuid), game 'lorcana', name (trimmed, 1–80), description (≤500), addedAt/updatedAt (UTC timestamps), owned (boolean), cover (≤2 distinct card IDs), entries:[{externalId (LorcanaJSON id), finish 'normal'|'foil'|'any', quantity 1–60}]}` with no extra keys, no duplicate (card, finish) entries and **at most 60 copies in all**; deck ids are unique and a state holds at most 100 decks. A failed check raises `check_violation` ("Invalid deck"). Cards are named by LorcanaJSON id rather than card UUID so a deck means the same in every collection, in backups and in the local collection. Tests: `scripts/test-collection-decks-database.mjs`.

### Stage 4j: Pokémon Characters and Decks (migration 039)

Migration 039 (`202612280039_pokemon_species_decks.sql`) makes the deck document of 037/038 hold the decks of every game, because a collection is not tied to a game. `collection.deck_is_valid` now takes `game` `lorcana` or `pokemon`: a Pokémon deck is `{id, game:'pokemon', name, description, addedAt, updatedAt, owned, cover (≤2 distinct card UUIDs), entries:[{cardId (catalogue card UUID, one printing in one language), finish 'any' or a finish code, quantity 1–60}]}`, again with **at most 60 copies in all**; Lorcana decks keep their rules. Three read functions are new: `collection_species(collection, language)` lists every Pokémon species that has cards with the card count and how many of those cards the collection holds (one count per card, in any finish; unlisted cards count only when owned) and a representative image; `collection_species_cards(collection, species, language, ownership, limit, offset)` pages the cards of one species like `collection_search` (oldest set first, copies owned per finish); `collection_cards(collection, card ids)` returns at most 120 cards in the order asked with their copies, which is what a deck page shows. All need membership; none changes data. Completion of a species counts printings (every printing is its own card). Tests: `scripts/test-pokemon-species-decks-database.mjs` (118 checks in all).

Migration 040 (`202612280040_collection_cards_order.sql`) replaces `collection_cards` so the cards come back in the order asked (first occurrence of each id); 039 de-duplicated with `select distinct`, which returned them in UUID order. Signature and grants are unchanged.

### Stage 4k: availability and active deck accounting (migration 041)

Migration 041 (`202612280041_availability_and_containers.sql`) implements Phase 2 of [POKEDEX_HUNT_PLAN.md](POKEDEX_HUNT_PLAN.md); the contracts and deviations from the Phase 1 sketch are in [BINDER_CONTRACTS.md section 11](BINDER_CONTRACTS.md). It adds `collection.container`, `collection.requirement`, `collection.assignment` and `catalog.card_suitability` (all private), the gate `collection.feature`, and the functions `collection_containers`, `collection_container_get`, `collection_availability`, `collection_assign`, `collection_release`, `collection_transfer`, `collection_container_activation_preview`, `collection_container_set_active`, `collection_container_suggest`, `collection_assign_confirm` and `catalog_review_card`. `collection_decks_save` gets an optional `p_confirm_release` argument and mirrors each deck into a container; `collection_cards` also returns `reserved` and `available` per finish. Triggers on `collection.item`, `assignment`, `requirement` and `container` keep `0 <= reserved <= owned` for every writer. Tests: `scripts/test-availability-database.mjs`.

### Stage 4l: Need semantics, shared coverage and the workspace (migration 042)

Migration 042 (`202612280042_need_semantics_workspace.sql`) is Phase 3a ([BINDER_CONTRACTS.md section 12](BINDER_CONTRACTS.md)). `wishlist.want` gains `language`, `rarity_policy`, `use_available`, `completed_at` and `completed_by` (also returned by `want_json`). New: `collection.match_core` (shared by `copy_matches` and `wishlist.want_matches`), `wishlist.want_available`, `wishlist.want_covered`, `collection.coverage_plan` / `coverage_wants` (one pool of available copies for unfilled active-container requirements and standalone Needs), and the RPCs `wishlist_set_want_constraints`, `wishlist_set_completed` and `wishlist_workspace`. `wishlist.hunt_matches` (same output) skips completed wants, honours a persisted language, rarity policy and Collect `use_available`, and counts a Need through the shared pool while reservations are enabled; `wishlist.apply_found` reports what is left the same way. The per-game split, one wishlist per collection and Upgrade to Need are Phase 3b. Tests: `scripts/test-wishlist-needs-database.mjs`.

### Stage 4m: per-game cutover, database layer (migration 043)

Migration 043 (`202612280043_per_game_cutover.sql`, [BINDER_CONTRACTS.md section 13](BINDER_CONTRACTS.md)) adds `collection.collection.game_id` (null until the cutover), guards (a collection holds one game's cards; containers and the linked wishlist follow its game), `wishlist.legacy_upgrade`, `collection_create(name, game)` and the operator function `collection.cutover(approval, apply)` that splits mixed collections per game, links one wishlist per collection, mirrors membership (collection roles become the only authority), archives Upgrade wants without converting them and reconciles every owned copy. After it runs, direct list sharing, creating a list or collection without its game, and writing Upgrade are refused. It is not run by the migration. Tests: `scripts/test-cutover-per-game-database.mjs`.

### Stage 4n: binders and the screens (migration 044)

Migration 044 (`202612280044_binders.sql`, [BINDER_CONTRACTS.md section 15](BINDER_CONTRACTS.md#15-phase-4-as-built-migration-044-and-the-screens)) adds `collection.container.page_size`, `collection.layout_entry`, the binder create/save RPCs with the `pokedex` template, `collection_candidates`, `wishlist_linked_hunt`, `app_features`, `gameId`/`wishlistId` in `collection_list_mine`, layout windows in `collection_container_get`, and a set-based allocation engine. Tests: `scripts/test-binders-database.mjs`.

## 13. Future extension: binders (not in the first migration)

The concrete Phase 1 schema and RPC contracts are in [BINDER_CONTRACTS.md](BINDER_CONTRACTS.md).

The original ideas below are historical. The current product decisions and
implementation phases are in [POKEDEX_HUNT_PLAN.md](POKEDEX_HUNT_PLAN.md).
In that plan Collect uses ownership by default, binder requirements surface as
linked Needs, and collections become game-specific.

The model deliberately leaves room, without changes to the tables above:

- **Collection side:** `collection.binder (id, collection_id, name)` and `collection.binder_allocation (binder_id, card_id, finish_id, quantity)`. `item.quantity` stays the total owned. **Available = owned − allocated to binders**, and "available" is what Need and Collect compare against.
- **Wishlist side:** a binder to build is a Collect want with optional constraints, in `wishlist.want_constraint (want_id, kind, trait_id, rarity_min, rarity_max, exclude)`. Example: "one common-to-rare card per Pokémon, no rule box". Missing slots appear in Hunt. A slot that is owned but only in another binder can surface as an Upgrade suggestion.
- Binder slots (`binder_slot`) can later record which card fills which subject.
