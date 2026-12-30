-- Availability and active deck accounting (Phase 2 of docs/POKEDEX_HUNT_PLAN.md, contracts in docs/BINDER_CONTRACTS.md). Apply after 040.
-- Additive. Owned copies stay in collection.item. A deck (and, from Phase 4, a binder) is a container of requirements; an assignment places one
-- concrete owned copy (card + finish) on a requirement. Only assignments in ACTIVE containers reserve copies:
--   reserved = sum of active assignments, available = owned - reserved, 0 <= reserved <= owned.
-- Reservations are gated: collection.feature 'reservations' is off, so no container can become active until an operator enables it:
--   update collection.feature set enabled = true where key = 'reservations';
-- The deck document of 037-039 stays the deck editor's store. collection_decks_save now mirrors every deck into a container with one requirement per
-- entry (inactive by default); entries whose card cannot be resolved stay in the document only. Existing decks are mirrored below.
-- Every writer of copies or reservations serializes on the collection lock (collection-writes:<id>). Triggers retake it, so a direct SQL writer is safe too.
begin;

create table collection.feature (key text primary key, enabled boolean not null default false, updated_at timestamptz not null default now());
insert into collection.feature(key) values ('reservations');
alter table collection.feature enable row level security;
revoke all on collection.feature from public, anon, authenticated;

create function collection.reservations_enabled() returns boolean
language sql stable security definer set search_path = '' as $$ select coalesce((select f.enabled from collection.feature f where f.key = 'reservations'), false); $$;

-- ---------------------------------------------------------------- tables
create table collection.container (
 id uuid primary key default gen_random_uuid(),
 collection_id uuid not null references collection.collection(id) on delete cascade,
 game_id text not null references catalog.game(id),
 kind text not null check (kind in ('deck', 'binder')),
 deck_id uuid,                                    -- the id inside the deck document (decks only)
 name text not null check (char_length(name) between 1 and 80),
 description text not null default '' check (char_length(description) <= 500),
 active boolean not null default false,
 metadata jsonb not null default '{}' check (jsonb_typeof(metadata) = 'object'),
 revision bigint not null default 1 check (revision >= 1),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique (collection_id, deck_id)
);
create index container_by_collection on collection.container (collection_id);

-- A requirement is what a deck or binder asks for. It is not an owned copy.
create table collection.requirement (
 id uuid primary key default gen_random_uuid(),
 container_id uuid not null references collection.container(id) on delete cascade,
 entry_key text,                                  -- deck entries: '<card id>|<finish code or any>'; keeps the row stable across saves
 position integer not null default 0,
 target_kind text not null check (target_kind in ('card', 'subject')),
 card_id uuid references catalog.card(id),
 subject_id uuid references catalog.subject(id),
 language text,
 finish_id smallint references catalog.finish(id), -- null = any finish
 rarity_policy text not null default 'any' check (rarity_policy in ('any', 'normal', 'special')),
 variants text not null default 'exact' check (variants in ('exact', 'family')),
 quantity integer not null check (quantity between 1 and 999),
 suggestion jsonb check (suggestion is null or jsonb_typeof(suggestion) = 'object'),   -- a placement that lost a conflict at activation
 completed_at timestamptz,
 completed_by uuid references auth.users(id) on delete set null,
 check (num_nonnulls(card_id, subject_id) = 1 and (target_kind = 'card') = (card_id is not null)),
 check (target_kind = 'card' or language is not null)
);
create unique index requirement_entry on collection.requirement (container_id, entry_key) where entry_key is not null;
create index requirement_by_container on collection.requirement (container_id, position, id);

create table collection.assignment (
 id uuid primary key default gen_random_uuid(),
 requirement_id uuid not null references collection.requirement(id) on delete cascade,
 card_id uuid not null, finish_id smallint not null,
 quantity integer not null check (quantity between 1 and 999),
 foreign key (card_id, finish_id) references catalog.card_finish (card_id, finish_id),
 unique (requirement_id, card_id, finish_id)
);
create index assignment_by_copy on collection.assignment (card_id, finish_id);

-- Reviewed suitability exceptions (docs/BINDER_CONTRACTS.md section 3.2). Administrators only, through catalog_review_card.
create table catalog.card_suitability (
 card_id uuid primary key references catalog.card(id),
 policy text not null check (policy in ('normal', 'special', 'excluded')),
 reason text not null check (char_length(reason) between 1 and 200),
 reviewed_by uuid references auth.users(id) on delete set null,
 reviewed_at timestamptz not null default now()
);

alter table collection.container enable row level security;
alter table collection.requirement enable row level security;
alter table collection.assignment enable row level security;
alter table catalog.card_suitability enable row level security;
revoke all on collection.container, collection.requirement, collection.assignment, catalog.card_suitability from public, anon, authenticated;

-- ---------------------------------------------------------------- stock helpers
create function collection.reserved(p_collection_id uuid, p_card_id uuid, p_finish_id smallint, p_except_container uuid default null) returns integer
language sql security definer set search_path = '' as $$
 select coalesce(sum(a.quantity), 0)::integer
 from collection.assignment a join collection.requirement r on r.id = a.requirement_id join collection.container c on c.id = r.container_id
 where c.collection_id = p_collection_id and c.active and a.card_id = p_card_id and a.finish_id = p_finish_id and c.id is distinct from p_except_container;
$$;

create function collection.owned(p_collection_id uuid, p_card_id uuid, p_finish_id smallint) returns integer
language sql security definer set search_path = '' as $$
 select coalesce((select i.quantity from collection.item i where i.collection_id = p_collection_id and i.card_id = p_card_id and i.finish_id = p_finish_id), 0)::integer;
$$;

create function collection.reservation_detail(p_collection_id uuid, p_card_id uuid, p_finish_id smallint) returns jsonb
language sql security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('containerId', c.id, 'name', c.name, 'kind', c.kind, 'quantity', q.quantity) order by c.name, c.id), '[]'::jsonb)
 from (select r.container_id, sum(a.quantity)::integer as quantity from collection.assignment a join collection.requirement r on r.id = a.requirement_id
   where a.card_id = p_card_id and a.finish_id = p_finish_id group by r.container_id) q
 join collection.container c on c.id = q.container_id where c.collection_id = p_collection_id and c.active;
$$;

create function collection.lock_stock(p_collection_id uuid) returns void
language sql security definer set search_path = '' as $$ select pg_advisory_xact_lock(hashtextextended('collection-writes:' || p_collection_id::text, 0)); $$;

-- ---------------------------------------------------------------- guards: no double reservation, no negative availability
-- Reducing owned copies below what active containers reserve is refused with the containers listed; it never clamps or drops an assignment.
create function collection.guard_item_reserved() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_reserved integer;
begin
 if new.quantity >= old.quantity then return new; end if;
 perform collection.lock_stock(new.collection_id);
 v_reserved := collection.reserved(new.collection_id, new.card_id, new.finish_id);
 if new.quantity < v_reserved then
  raise check_violation using message = 'Copies are reserved by active decks or binders',
   detail = jsonb_build_object('reserved', v_reserved, 'owned', new.quantity, 'containers', collection.reservation_detail(new.collection_id, new.card_id, new.finish_id))::text;
 end if;
 return new;
end;
$$;
create trigger guard_item_reserved before update of quantity on collection.item for each row execute function collection.guard_item_reserved();

create function collection.guard_assignment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_container collection.container%rowtype; v_requirement collection.requirement%rowtype; v_game text;
begin
 select r.* into v_requirement from collection.requirement r where r.id = new.requirement_id;
 select c.* into v_container from collection.container c where c.id = v_requirement.container_id;
 select c.game_id into v_game from catalog.card c where c.id = new.card_id;
 if v_game is distinct from v_container.game_id then raise check_violation using message = 'This card belongs to another game'; end if;
 if (select coalesce(sum(a.quantity), 0) from collection.assignment a where a.requirement_id = new.requirement_id) > v_requirement.quantity then
  raise check_violation using message = 'More copies are assigned than the requirement asks for';
 end if;
 if v_container.active then
  perform collection.lock_stock(v_container.collection_id);
  if collection.reserved(v_container.collection_id, new.card_id, new.finish_id) > collection.owned(v_container.collection_id, new.card_id, new.finish_id) then
   raise check_violation using message = 'No available copy',
    detail = jsonb_build_object('owned', collection.owned(v_container.collection_id, new.card_id, new.finish_id),
     'containers', collection.reservation_detail(v_container.collection_id, new.card_id, new.finish_id))::text;
  end if;
 end if;
 return null;
end;
$$;
create constraint trigger guard_assignment after insert or update of quantity, card_id, finish_id, requirement_id on collection.assignment
 deferrable initially immediate for each row execute function collection.guard_assignment();

create function collection.guard_requirement() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if (select coalesce(sum(a.quantity), 0) from collection.assignment a where a.requirement_id = new.id) > new.quantity then
  raise check_violation using message = 'More copies are assigned than the requirement asks for';
 end if;
 return null;
end;
$$;
create trigger guard_requirement after update of quantity on collection.requirement for each row execute function collection.guard_requirement();

create function collection.guard_container_active() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_a record;
begin
 if not (new.active and not old.active) then return null; end if;
 perform collection.lock_stock(new.collection_id);
 for v_a in select distinct a.card_id, a.finish_id from collection.assignment a join collection.requirement r on r.id = a.requirement_id where r.container_id = new.id loop
  if collection.reserved(new.collection_id, v_a.card_id, v_a.finish_id) > collection.owned(new.collection_id, v_a.card_id, v_a.finish_id) then
   raise check_violation using message = 'Not enough available copies to activate',
    detail = jsonb_build_object('cardId', v_a.card_id, 'containers', collection.reservation_detail(new.collection_id, v_a.card_id, v_a.finish_id))::text;
  end if;
 end loop;
 return null;
end;
$$;
create trigger guard_container_active after update of active on collection.container for each row execute function collection.guard_container_active();

-- ---------------------------------------------------------------- suitability and the shared matcher
create function catalog.card_suitability_of(p_card_id uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
 v_card catalog.card%rowtype; v_tier text; v_reviewed boolean; v_species integer; v_rule boolean; v_stage boolean; v_finish boolean; v_policy text; v_derived text;
begin
 select * into v_card from catalog.card c where c.id = p_card_id;
 if not found then return null; end if;
 select r.tier, r.reviewed into v_tier, v_reviewed from catalog.rarity r where r.id = v_card.rarity_id;
 select count(*) into v_species from catalog.card_subject cs join catalog.subject s on s.id = cs.subject_id where cs.card_id = p_card_id and s.kind = 'species';
 v_rule := exists (select 1 from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id join catalog.trait_type tt on tt.id = t.trait_type_id
  where ct.card_id = p_card_id and tt.code = 'rule_box');
 v_finish := exists (select 1 from catalog.card_finish cf join catalog.finish f on f.id = cf.finish_id
  where cf.card_id = p_card_id and cf.listed and (v_card.game_id <> 'pokemon' or f.code in ('normal', 'reverse', 'holo')));
 -- Stages that are special treatments even when the rule-box trait is missing (checked against the production audit).
 v_stage := exists (select 1 from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id join catalog.trait_type tt on tt.id = t.trait_type_id
  where ct.card_id = p_card_id and tt.code = 'stage' and t.code in ('vmax', 'vstar', 'break', 'level-up', 'mega'));
 v_derived := case
  when (v_card.game_id = 'pokemon' and (v_rule or v_stage)) or v_tier in ('premium', 'secret') then 'special'
  when v_card.game_id = 'pokemon' and v_species > 1 then 'multi_species'
  when not v_finish then 'no_eligible_finish'
  when v_tier = 'promo' then case when v_card.game_id = 'pokemon' then 'review_promo' else 'special' end
  when v_tier is null or v_tier = 'unknown' or not v_reviewed then 'needs_classification'
  else 'suitable' end;
 select s.policy into v_policy from catalog.card_suitability s where s.card_id = p_card_id;
 if v_policy = 'excluded' then return 'excluded'; end if;
 if v_policy = 'special' then return 'special'; end if;
 if v_policy = 'normal' then return case when v_derived in ('multi_species', 'no_eligible_finish') then v_derived else 'suitable' end; end if;
 return v_derived;
end;
$$;

-- The one definition of "this copy satisfies this requirement" (reference: scripts/binder-reference.mjs copyMatches).
create function collection.copy_matches(p_requirement_id uuid, p_card_id uuid, p_finish_id smallint) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare r collection.requirement%rowtype; v_game text; c catalog.card%rowtype; v_code text; v_suit text;
begin
 select * into r from collection.requirement q where q.id = p_requirement_id;
 if not found then return false; end if;
 select ct.game_id into v_game from collection.container ct where ct.id = r.container_id;
 select * into c from catalog.card k where k.id = p_card_id;
 if not found or c.game_id <> v_game then return false; end if;
 select f.code into v_code from catalog.card_finish cf join catalog.finish f on f.id = cf.finish_id where cf.card_id = p_card_id and cf.finish_id = p_finish_id;
 if not found then return false; end if;
 if r.language is not null and r.language <> c.language then return false; end if;
 if r.finish_id is not null and r.finish_id <> p_finish_id then return false; end if;
 if r.target_kind = 'card' then
  if c.id <> r.card_id and not (r.variants = 'family' and c.family_id is not null and c.family_id = (select k.family_id from catalog.card k where k.id = r.card_id)) then return false; end if;
 elsif not exists (select 1 from catalog.card_subject cs where cs.card_id = c.id and cs.subject_id = r.subject_id) then
  return false;
 end if;
 if r.rarity_policy = 'any' then return true; end if;
 v_suit := catalog.card_suitability_of(c.id);
 if r.rarity_policy = 'normal' then return v_suit = 'suitable' and (v_game <> 'pokemon' or v_code in ('normal', 'reverse', 'holo')); end if;
 return v_suit = 'special';
end;
$$;

create function public.catalog_review_card(p_card_id uuid, p_policy text, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_reason text := btrim(coalesce(p_reason, '')); v_affected integer;
begin
 if not catalog.is_admin() then raise insufficient_privilege using message = 'Catalogue administrator required.'; end if;
 if not exists (select 1 from catalog.card c where c.id = p_card_id) then raise exception 'Unknown card.'; end if;
 if p_policy is not null and p_policy not in ('normal', 'special', 'excluded') then raise exception 'Unknown suitability policy.'; end if;
 if p_policy is null then
  delete from catalog.card_suitability where card_id = p_card_id;
 else
  if char_length(v_reason) not between 1 and 200 then raise exception 'A reason of 1 to 200 characters is required.'; end if;
  insert into catalog.card_suitability(card_id, policy, reason, reviewed_by) values (p_card_id, p_policy, v_reason, auth.uid())
  on conflict (card_id) do update set policy = excluded.policy, reason = excluded.reason, reviewed_by = excluded.reviewed_by, reviewed_at = now();
 end if;
 -- Assignments that no longer satisfy their requirement are reported, never released.
 select count(*) into v_affected from collection.assignment a join collection.requirement r on r.id = a.requirement_id
  where a.card_id = p_card_id and r.rarity_policy <> 'any' and not collection.copy_matches(r.id, a.card_id, a.finish_id);
 return jsonb_build_object('cardId', p_card_id, 'policy', p_policy, 'suitability', catalog.card_suitability_of(p_card_id), 'assignmentsNoLongerMatching', v_affected);
end;
$$;

-- Many reviewed decisions in one transaction (a promo review sheet, a regional-form list): [{cardId, policy | null, reason}], at most 500.
create function public.catalog_review_cards(p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_item jsonb; v_card uuid; v_policy text; v_reason text; v_applied integer := 0; v_affected integer;
begin
 if not catalog.is_admin() then raise insufficient_privilege using message = 'Catalogue administrator required.'; end if;
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 500 then raise exception 'Review between 1 and 500 cards at a time.'; end if;
 for v_item in select value from jsonb_array_elements(p_items) loop
  if jsonb_typeof(v_item) is distinct from 'object' or coalesce(v_item->>'cardId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Invalid review item.'; end if;
  v_card := (v_item->>'cardId')::uuid; v_policy := nullif(v_item->>'policy', ''); v_reason := btrim(coalesce(v_item->>'reason', ''));
  if not exists (select 1 from catalog.card c where c.id = v_card) then raise exception 'Unknown card %.', v_card; end if;
  if v_policy is not null and v_policy not in ('normal', 'special', 'excluded') then raise exception 'Unknown suitability policy.'; end if;
  if v_policy is null then
   delete from catalog.card_suitability where card_id = v_card;
  else
   if char_length(v_reason) not between 1 and 200 then raise exception 'A reason of 1 to 200 characters is required.'; end if;
   insert into catalog.card_suitability(card_id, policy, reason, reviewed_by) values (v_card, v_policy, v_reason, auth.uid())
   on conflict (card_id) do update set policy = excluded.policy, reason = excluded.reason, reviewed_by = excluded.reviewed_by, reviewed_at = now();
  end if;
  v_applied := v_applied + 1;
 end loop;
 select count(*) into v_affected from collection.assignment a join collection.requirement r on r.id = a.requirement_id
  where r.rarity_policy <> 'any' and not collection.copy_matches(r.id, a.card_id, a.finish_id);
 return jsonb_build_object('applied', v_applied, 'assignmentsNoLongerMatching', v_affected);
end;
$$;

-- ---------------------------------------------------------------- receipts
create function collection.replay(p_collection_id uuid, p_operation_id uuid, p_kind text, p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_prev collection.operation%rowtype;
begin
 select * into v_prev from collection.operation o where o.operation_id = p_operation_id;
 if not found then return null; end if;
 if v_prev.collection_id <> p_collection_id or v_prev.user_id <> auth.uid() or v_prev.kind <> p_kind or v_prev.request <> p_request then
  raise integrity_constraint_violation using message = 'Operation ID was already used for a different request';
 end if;
 return v_prev.result;
end;
$$;
create function collection.remember(p_collection_id uuid, p_operation_id uuid, p_kind text, p_request jsonb, p_result jsonb) returns jsonb
language sql security definer set search_path = '' as $$
 insert into collection.operation(operation_id, collection_id, user_id, kind, request, result) values (p_operation_id, p_collection_id, auth.uid(), p_kind, p_request, p_result) returning p_result;
$$;

-- ---------------------------------------------------------------- placing and releasing copies
-- Assumes the collection lock is held and permissions are checked. Adds p_quantity of one concrete copy to a requirement.
create function collection.do_assign(p_requirement_id uuid, p_card_id uuid, p_finish_id smallint, p_quantity integer) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_container collection.container%rowtype; v_requirement collection.requirement%rowtype;
begin
 if p_quantity is null or p_quantity < 1 or p_quantity > 999 then raise check_violation using message = 'Invalid quantity'; end if;
 select * into v_requirement from collection.requirement r where r.id = p_requirement_id;
 if not found then raise check_violation using message = 'This requirement no longer exists'; end if;
 select * into v_container from collection.container c where c.id = v_requirement.container_id;
 if not collection.copy_matches(p_requirement_id, p_card_id, p_finish_id) then raise check_violation using message = 'This copy does not match the requirement'; end if;
 if (select coalesce(sum(a.quantity), 0) from collection.assignment a where a.requirement_id = p_requirement_id) + p_quantity > v_requirement.quantity then
  raise check_violation using message = 'The requirement is already filled';
 end if;
 if v_container.active and collection.owned(v_container.collection_id, p_card_id, p_finish_id) - collection.reserved(v_container.collection_id, p_card_id, p_finish_id) < p_quantity then
  raise check_violation using message = 'No available copy',
   detail = jsonb_build_object('owned', collection.owned(v_container.collection_id, p_card_id, p_finish_id),
    'containers', collection.reservation_detail(v_container.collection_id, p_card_id, p_finish_id))::text;
 end if;
 insert into collection.assignment as a(requirement_id, card_id, finish_id, quantity) values (p_requirement_id, p_card_id, p_finish_id, p_quantity)
 on conflict (requirement_id, card_id, finish_id) do update set quantity = a.quantity + excluded.quantity returning a.id into v_id;
 update collection.requirement set suggestion = null where id = p_requirement_id and suggestion is not null;
 update collection.container set revision = revision + 1, updated_at = now() where id = v_container.id;
 return v_id;
end;
$$;

create function collection.finish_id_of(p_card_id uuid, p_finish text) returns smallint
language sql stable security definer set search_path = '' as $$
 select cf.finish_id from catalog.card c join catalog.finish f on f.game_id = c.game_id and f.code = p_finish join catalog.card_finish cf on cf.card_id = c.id and cf.finish_id = f.id where c.id = p_card_id;
$$;

create function public.collection_assign(p_requirement_id uuid, p_card_id uuid, p_finish text, p_quantity integer, p_operation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_collection uuid; v_request jsonb; v_result jsonb; v_finish smallint; v_id uuid;
begin
 if p_operation_id is null then raise check_violation using message = 'Operation ID is required'; end if;
 select c.collection_id into v_collection from collection.requirement r join collection.container c on c.id = r.container_id where r.id = p_requirement_id;
 if not found then raise insufficient_privilege using message = 'This requirement is unavailable'; end if;
 perform collection.lock_write(v_collection, p_operation_id);
 v_request := jsonb_build_object('requirement', p_requirement_id, 'cardId', p_card_id, 'finish', p_finish, 'quantity', p_quantity);
 v_result := collection.replay(v_collection, p_operation_id, 'assign', v_request);
 if v_result is not null then return v_result; end if;
 v_finish := collection.finish_id_of(p_card_id, p_finish);
 if v_finish is null then raise check_violation using message = 'This card does not come in that finish'; end if;
 v_id := collection.do_assign(p_requirement_id, p_card_id, v_finish, p_quantity);
 v_result := jsonb_build_object('assignmentId', v_id, 'requirementId', p_requirement_id,
  'assigned', (select coalesce(sum(a.quantity), 0) from collection.assignment a where a.requirement_id = p_requirement_id),
  'owned', collection.owned(v_collection, p_card_id, v_finish), 'reserved', collection.reserved(v_collection, p_card_id, v_finish));
 return collection.remember(v_collection, p_operation_id, 'assign', v_request, v_result);
end;
$$;

create function public.collection_release(p_assignment_ids uuid[], p_operation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_collection uuid; v_request jsonb; v_result jsonb; v_ids uuid[]; v_count integer; v_matched integer;
begin
 if p_operation_id is null then raise check_violation using message = 'Operation ID is required'; end if;
 v_ids := coalesce(array(select distinct t from unnest(p_assignment_ids) t where t is not null), '{}');
 if cardinality(v_ids) not between 1 and 1000 then raise check_violation using message = 'Release between 1 and 1000 assignments at a time'; end if;
 select c.collection_id into v_collection from collection.assignment a join collection.requirement r on r.id = a.requirement_id join collection.container c on c.id = r.container_id
  where a.id = v_ids[1];
 if not found then raise insufficient_privilege using message = 'This assignment is unavailable'; end if;
 perform collection.lock_write(v_collection, p_operation_id);
 v_request := jsonb_build_object('assignments', to_jsonb((select array_agg(x order by x) from unnest(v_ids) x)));
 v_result := collection.replay(v_collection, p_operation_id, 'release', v_request);
 if v_result is not null then return v_result; end if;
 select count(*) into v_matched from collection.assignment a join collection.requirement r on r.id = a.requirement_id join collection.container c on c.id = r.container_id
  where a.id = any(v_ids) and c.collection_id = v_collection;
 if v_matched <> cardinality(v_ids) then raise check_violation using message = 'An assignment is missing or belongs to another collection'; end if;
 update collection.container set revision = revision + 1, updated_at = now()
  where id in (select r.container_id from collection.assignment a join collection.requirement r on r.id = a.requirement_id where a.id = any(v_ids));
 delete from collection.assignment where id = any(v_ids);
 get diagnostics v_count = row_count;
 return collection.remember(v_collection, p_operation_id, 'release', v_request, jsonb_build_object('released', v_count));
end;
$$;

-- Moves copies from one requirement to another in the same collection in one transaction (the source is reduced first, so two active
-- containers never hold the copy twice, not even for a moment).
create function public.collection_transfer(p_assignment_id uuid, p_to_requirement_id uuid, p_quantity integer, p_operation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_collection uuid; v_target_collection uuid; v_request jsonb; v_result jsonb; v_a collection.assignment%rowtype; v_new uuid; v_from_container uuid;
begin
 if p_operation_id is null then raise check_violation using message = 'Operation ID is required'; end if;
 select c.collection_id into v_collection from collection.assignment a join collection.requirement r on r.id = a.requirement_id join collection.container c on c.id = r.container_id where a.id = p_assignment_id;
 if not found then raise insufficient_privilege using message = 'This assignment is unavailable'; end if;
 perform collection.lock_write(v_collection, p_operation_id);
 v_request := jsonb_build_object('assignment', p_assignment_id, 'to', p_to_requirement_id, 'quantity', p_quantity);
 v_result := collection.replay(v_collection, p_operation_id, 'transfer', v_request);
 if v_result is not null then return v_result; end if;
 select c.collection_id into v_target_collection from collection.requirement r join collection.container c on c.id = r.container_id where r.id = p_to_requirement_id;
 if v_target_collection is distinct from v_collection then raise check_violation using message = 'The target requirement belongs to another collection'; end if;
 select * into v_a from collection.assignment a where a.id = p_assignment_id;
 if not found then raise check_violation using message = 'This assignment no longer exists'; end if;
 if p_quantity is null or p_quantity < 1 or p_quantity > v_a.quantity then raise check_violation using message = 'Invalid quantity'; end if;
 if v_a.requirement_id = p_to_requirement_id then raise check_violation using message = 'The copy is already on this requirement'; end if;
 select r.container_id into v_from_container from collection.requirement r where r.id = v_a.requirement_id;
 if p_quantity = v_a.quantity then delete from collection.assignment where id = v_a.id;
 else update collection.assignment set quantity = quantity - p_quantity where id = v_a.id; end if;
 update collection.container set revision = revision + 1, updated_at = now() where id = v_from_container;
 v_new := collection.do_assign(p_to_requirement_id, v_a.card_id, v_a.finish_id, p_quantity);
 return collection.remember(v_collection, p_operation_id, 'transfer', v_request, jsonb_build_object('assignmentId', v_new, 'requirementId', p_to_requirement_id, 'quantity', p_quantity));
end;
$$;

-- ---------------------------------------------------------------- activation
-- What activating would reserve: placements in order, each with the quantity that is still available. Reads only.
create function collection.activation_plan(p_container_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_c collection.container%rowtype; v_a record; v_used jsonb := '{}'; v_key text; v_avail integer; v_grant integer; v_list jsonb := '[]'; v_conflicts integer := 0;
begin
 select * into v_c from collection.container c where c.id = p_container_id;
 for v_a in select a.id, a.requirement_id, a.card_id, a.finish_id, a.quantity, f.code as finish
  from collection.assignment a join collection.requirement r on r.id = a.requirement_id join catalog.finish f on f.id = a.finish_id
  where r.container_id = p_container_id order by r.position, r.id, a.id loop
  v_key := v_a.card_id::text || '|' || v_a.finish_id::text;
  v_avail := greatest(collection.owned(v_c.collection_id, v_a.card_id, v_a.finish_id) - collection.reserved(v_c.collection_id, v_a.card_id, v_a.finish_id, p_container_id)
   - coalesce((v_used->>v_key)::integer, 0), 0);
  v_grant := least(v_a.quantity, v_avail);
  v_used := jsonb_set(v_used, array[v_key], to_jsonb(coalesce((v_used->>v_key)::integer, 0) + v_grant));
  if v_grant < v_a.quantity then v_conflicts := v_conflicts + 1; end if;
  v_list := v_list || jsonb_build_object('assignmentId', v_a.id, 'requirementId', v_a.requirement_id, 'cardId', v_a.card_id, 'finish', v_a.finish,
   'quantity', v_a.quantity, 'grantable', v_grant, 'conflict', v_grant < v_a.quantity,
   'reservedElsewhere', case when v_grant < v_a.quantity then collection.reservation_detail(v_c.collection_id, v_a.card_id, v_a.finish_id) else '[]'::jsonb end);
 end loop;
 return jsonb_build_object('containerId', p_container_id, 'active', v_c.active, 'revision', v_c.revision, 'placements', v_list, 'conflicts', v_conflicts);
end;
$$;

create function public.collection_container_activation_preview(p_container_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_collection uuid;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 select c.collection_id into v_collection from collection.container c where c.id = p_container_id;
 if not found or collection.permission(v_collection) is null then raise insufficient_privilege using message = 'This container is unavailable'; end if;
 return collection.activation_plan(p_container_id);
end;
$$;

create function public.collection_container_set_active(p_container_id uuid, p_active boolean, p_expected_revision bigint, p_operation_id uuid, p_confirm_conflicts boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_collection uuid; v_request jsonb; v_result jsonb; v_c collection.container%rowtype; v_plan jsonb; v_p jsonb; v_released jsonb := '[]'; v_revision bigint;
begin
 if p_operation_id is null or p_expected_revision is null or p_active is null then raise check_violation using message = 'Invalid request'; end if;
 select c.collection_id into v_collection from collection.container c where c.id = p_container_id;
 if not found then raise insufficient_privilege using message = 'This container is unavailable'; end if;
 perform collection.lock_write(v_collection, p_operation_id);
 v_request := jsonb_build_object('container', p_container_id, 'active', p_active, 'expectedRevision', p_expected_revision, 'confirm', coalesce(p_confirm_conflicts, false));
 v_result := collection.replay(v_collection, p_operation_id, 'set-active', v_request);
 if v_result is not null then return v_result; end if;
 select * into v_c from collection.container c where c.id = p_container_id;
 if not found then raise check_violation using message = 'This container no longer exists'; end if;
 if v_c.revision <> p_expected_revision then raise serialization_failure using message = 'This deck changed elsewhere. Refresh and review your edit again'; end if;
 if p_active and not v_c.active then
  if not collection.reservations_enabled() then raise feature_not_supported using message = 'Reservations are not enabled yet'; end if;
  v_plan := collection.activation_plan(p_container_id);
  if (v_plan->>'conflicts')::integer > 0 and not coalesce(p_confirm_conflicts, false) then
   raise check_violation using message = 'Some placements are no longer available', detail = v_plan::text;
  end if;
  -- Conflicting placements stay unfilled; the requirement keeps the card that was wanted as its suggestion.
  for v_p in select value from jsonb_array_elements(v_plan->'placements') where (value->>'conflict')::boolean loop
   update collection.requirement set suggestion = jsonb_build_object('cardId', v_p->>'cardId', 'finish', v_p->>'finish', 'quantity', (v_p->>'quantity')::integer - (v_p->>'grantable')::integer)
    where id = (v_p->>'requirementId')::uuid;
   if (v_p->>'grantable')::integer = 0 then delete from collection.assignment where id = (v_p->>'assignmentId')::uuid;
   else update collection.assignment set quantity = (v_p->>'grantable')::integer where id = (v_p->>'assignmentId')::uuid; end if;
   v_released := v_released || v_p;
  end loop;
 end if;
 update collection.container set active = p_active, revision = revision + 1, updated_at = now() where id = p_container_id returning revision into v_revision;
 return collection.remember(v_collection, p_operation_id, 'set-active', v_request,
  jsonb_build_object('containerId', p_container_id, 'active', p_active, 'revision', v_revision, 'unfilled', v_released));
end;
$$;

-- ---------------------------------------------------------------- suggested fill
-- A preview over the available pool, never a reservation. Exact (single-candidate) requirements first, then the rest in deck order; a wider
-- requirement takes from the copy with most left and is flagged ambiguous when several copies could serve it. Pool = owned - reserved by active
-- containers - this container's own placements, and nothing is suggested twice.
create function public.collection_container_suggest(p_container_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_c collection.container%rowtype; v_req record; v_k jsonb; v_left jsonb := '{}'; v_key text; v_avail integer; v_need integer; v_take integer; v_best text; v_best_n integer;
 v_out jsonb := '[]'; v_unfilled jsonb := '[]'; v_usable text[]; v_ambiguous boolean; v_taken jsonb;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 select * into v_c from collection.container c where c.id = p_container_id;
 if not found or collection.permission(v_c.collection_id) is null then raise insufficient_privilege using message = 'This container is unavailable'; end if;
 for v_req in
  select * from (
   select r.id, r.position, r.quantity - s.assigned as outstanding,
    coalesce((select jsonb_agg(jsonb_build_object('card', i.card_id, 'finish', i.finish_id) order by i.card_id, i.finish_id)
     from collection.item i
     where i.collection_id = v_c.collection_id and i.quantity > 0
      and ((r.target_kind = 'card' and (i.card_id = r.card_id or r.variants = 'family'))
        or (r.target_kind = 'subject' and exists (select 1 from catalog.card_subject cs where cs.card_id = i.card_id and cs.subject_id = r.subject_id)))
      and collection.copy_matches(r.id, i.card_id, i.finish_id)), '[]'::jsonb) as keys
   from collection.requirement r
   cross join lateral (select coalesce(sum(a.quantity), 0)::integer as assigned from collection.assignment a where a.requirement_id = r.id) s
   where r.container_id = p_container_id and r.quantity > s.assigned) x
  order by (case when jsonb_array_length(x.keys) = 1 then 0 else 1 end), x.position, x.id
 loop
  v_need := v_req.outstanding; v_taken := '[]'; v_ambiguous := false;
  for v_k in select value from jsonb_array_elements(v_req.keys) loop
   v_key := (v_k->>'card') || '|' || (v_k->>'finish');
   if not v_left ? v_key then
    v_avail := greatest(collection.owned(v_c.collection_id, (v_k->>'card')::uuid, (v_k->>'finish')::smallint)
     - collection.reserved(v_c.collection_id, (v_k->>'card')::uuid, (v_k->>'finish')::smallint, case when v_c.active then null else p_container_id end)
     - case when v_c.active then 0 else coalesce((select sum(a.quantity) from collection.assignment a join collection.requirement r2 on r2.id = a.requirement_id
         where r2.container_id = p_container_id and a.card_id = (v_k->>'card')::uuid and a.finish_id = (v_k->>'finish')::smallint), 0)::integer end, 0);
    v_left := jsonb_set(v_left, array[v_key], to_jsonb(v_avail));
   end if;
  end loop;
  select array_agg(((k->>'card') || '|' || (k->>'finish')) order by ((k->>'card') || '|' || (k->>'finish'))) into v_usable
   from jsonb_array_elements(v_req.keys) k where (v_left->>((k->>'card') || '|' || (k->>'finish')))::integer > 0;
  v_ambiguous := coalesce(cardinality(v_usable), 0) > 1;
  while v_need > 0 and coalesce(cardinality(v_usable), 0) > 0 loop
   v_best := null; v_best_n := 0;
   for v_key in select unnest(v_usable) loop
    if (v_left->>v_key)::integer > v_best_n then v_best := v_key; v_best_n := (v_left->>v_key)::integer; end if;
   end loop;
   exit when v_best is null;
   v_take := least(v_need, v_best_n);
   v_left := jsonb_set(v_left, array[v_best], to_jsonb(v_best_n - v_take));
   v_need := v_need - v_take;
   v_taken := v_taken || jsonb_build_object('cardId', split_part(v_best, '|', 1), 'finish', (select f.code from catalog.finish f where f.id = split_part(v_best, '|', 2)::smallint), 'quantity', v_take);
   if v_best_n - v_take = 0 then v_usable := array_remove(v_usable, v_best); end if;
  end loop;
  if jsonb_array_length(v_taken) > 0 then
   v_out := v_out || (select jsonb_agg(t || jsonb_build_object('requirementId', v_req.id, 'ambiguous', v_ambiguous)) from jsonb_array_elements(v_taken) t);
  end if;
  if v_need > 0 then v_unfilled := v_unfilled || jsonb_build_object('requirementId', v_req.id, 'missing', v_need); end if;
 end loop;
 return jsonb_build_object('containerId', p_container_id, 'revision', v_c.revision, 'suggestions', v_out, 'unfilled', v_unfilled);
end;
$$;

-- Confirms a (possibly edited) suggestion in one transaction. Stock and matching are checked again under the lock; if anything changed since the
-- preview nothing is applied and the caller must preview again. It never takes a copy from another container.
create function public.collection_assign_confirm(p_container_id uuid, p_operation_id uuid, p_placements jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_collection uuid; v_request jsonb; v_result jsonb; v_p jsonb; v_finish smallint; v_count integer := 0;
begin
 if p_operation_id is null then raise check_violation using message = 'Operation ID is required'; end if;
 if jsonb_typeof(p_placements) is distinct from 'array' or jsonb_array_length(p_placements) > 1000 then raise check_violation using message = 'Placements must be an array of at most 1000'; end if;
 select c.collection_id into v_collection from collection.container c where c.id = p_container_id;
 if not found then raise insufficient_privilege using message = 'This container is unavailable'; end if;
 perform collection.lock_write(v_collection, p_operation_id);
 v_request := jsonb_build_object('container', p_container_id, 'placements', p_placements);
 v_result := collection.replay(v_collection, p_operation_id, 'assign-confirm', v_request);
 if v_result is not null then return v_result; end if;
 for v_p in select value from jsonb_array_elements(p_placements) loop
  if jsonb_typeof(v_p) is distinct from 'object' or coalesce(v_p->>'requirementId', '') !~ '^[0-9a-f-]{36}$' or coalesce(v_p->>'cardId', '') !~ '^[0-9a-f-]{36}$'
   or jsonb_typeof(v_p->'quantity') is distinct from 'number' then raise check_violation using message = 'Invalid placement'; end if;
  if not exists (select 1 from collection.requirement r where r.id = (v_p->>'requirementId')::uuid and r.container_id = p_container_id) then
   raise check_violation using message = 'A placement names a requirement of another container';
  end if;
  v_finish := collection.finish_id_of((v_p->>'cardId')::uuid, v_p->>'finish');
  if v_finish is null then raise check_violation using message = 'This card does not come in that finish'; end if;
  begin
   perform collection.do_assign((v_p->>'requirementId')::uuid, (v_p->>'cardId')::uuid, v_finish, (v_p->>'quantity')::integer);
  exception when check_violation then
   raise serialization_failure using message = 'Availability changed since the preview. Review a new suggestion', detail = jsonb_build_object('placement', v_p, 'reason', sqlerrm)::text;
  end;
  v_count := v_count + 1;
 end loop;
 return collection.remember(v_collection, p_operation_id, 'assign-confirm', v_request, jsonb_build_object('containerId', p_container_id, 'placed', v_count));
end;
$$;

-- ---------------------------------------------------------------- reads
create function public.collection_availability(p_collection_id uuid, p_card_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[] := coalesce(array(select distinct t from unnest(p_card_ids) t where t is not null), '{}');
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 if collection.permission(p_collection_id) is null then raise insufficient_privilege using message = 'This collection is unavailable'; end if;
 if cardinality(v_ids) > 120 then raise exception 'Ask for at most 120 cards at a time.'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('cardId', k.card_id, 'finish', f.code, 'owned', k.owned, 'reserved', k.reserved, 'available', k.owned - k.reserved,
   'reservations', collection.reservation_detail(p_collection_id, k.card_id, k.finish_id)) order by k.card_id, f.id)
  from (select u.card_id, u.finish_id, collection.owned(p_collection_id, u.card_id, u.finish_id) as owned, collection.reserved(p_collection_id, u.card_id, u.finish_id) as reserved
   from (select i.card_id, i.finish_id from collection.item i where i.collection_id = p_collection_id and i.card_id = any(v_ids) and i.quantity > 0
    union select a.card_id, a.finish_id from collection.assignment a join collection.requirement r on r.id = a.requirement_id join collection.container c on c.id = r.container_id
     where c.collection_id = p_collection_id and a.card_id = any(v_ids)) u) k
  join catalog.finish f on f.id = k.finish_id), '[]'::jsonb);
end;
$$;

create function public.collection_containers(p_collection_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 if collection.permission(p_collection_id) is null then raise insufficient_privilege using message = 'This collection is unavailable'; end if;
 return jsonb_build_object('reservationsEnabled', collection.reservations_enabled(), 'containers', coalesce((select jsonb_agg(jsonb_build_object(
   'id', c.id, 'deckId', c.deck_id, 'kind', c.kind, 'game', c.game_id, 'name', c.name, 'description', c.description, 'active', c.active, 'revision', c.revision,
   'metadata', c.metadata, 'requirements', s.requirements, 'required', s.required, 'assigned', s.assigned, 'missing', s.required - s.assigned) order by c.kind, c.name, c.id)
  from collection.container c
  cross join lateral (select count(*)::integer as requirements, coalesce(sum(r.quantity), 0)::integer as required,
    coalesce(sum((select coalesce(sum(a.quantity), 0) from collection.assignment a where a.requirement_id = r.id)), 0)::integer as assigned
   from collection.requirement r where r.container_id = c.id) s
  where c.collection_id = p_collection_id), '[]'::jsonb));
end;
$$;

create function public.collection_container_get(p_container_id uuid, p_offset integer default 0, p_limit integer default 500) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_c collection.container%rowtype; v_offset integer := greatest(coalesce(p_offset, 0), 0); v_limit integer := least(greatest(coalesce(p_limit, 500), 1), 1000);
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 select * into v_c from collection.container c where c.id = p_container_id;
 if not found or collection.permission(v_c.collection_id) is null then raise insufficient_privilege using message = 'This container is unavailable'; end if;
 return jsonb_build_object('id', v_c.id, 'kind', v_c.kind, 'game', v_c.game_id, 'name', v_c.name, 'description', v_c.description, 'active', v_c.active, 'revision', v_c.revision,
  'metadata', v_c.metadata, 'total', (select count(*) from collection.requirement r where r.container_id = v_c.id),
  'requirements', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'targetKind', q.target_kind, 'cardId', q.card_id, 'subjectId', q.subject_id, 'language', q.language,
    'finish', (select f.code from catalog.finish f where f.id = q.finish_id), 'rarityPolicy', q.rarity_policy, 'variants', q.variants, 'quantity', q.quantity,
    'assigned', coalesce((select sum(a.quantity) from collection.assignment a where a.requirement_id = q.id), 0), 'suggestion', q.suggestion, 'completedAt', q.completed_at,
    'assignments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'cardId', a.card_id, 'finish', f.code, 'quantity', a.quantity) order by a.id)
      from collection.assignment a join catalog.finish f on f.id = a.finish_id where a.requirement_id = q.id), '[]'::jsonb)) order by q.position, q.id)
   from (select * from collection.requirement r where r.container_id = v_c.id order by r.position, r.id offset v_offset limit v_limit) q), '[]'::jsonb));
end;
$$;

-- collection_cards (040) also returns, per finish, how many copies are reserved and available.
create or replace function public.collection_cards(p_collection_id uuid, p_card_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[] := coalesce(array(select u.t from unnest(p_card_ids) with ordinality u(t, n) where u.t is not null group by u.t order by min(u.n)), '{}'); v_result jsonb;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 if collection.permission(p_collection_id) is null then raise insufficient_privilege using message = 'This collection is unavailable'; end if;
 if cardinality(v_ids) > 120 then raise exception 'Ask for at most 120 cards at a time.'; end if;
 select jsonb_build_object('cards', coalesce(jsonb_agg(p.value || jsonb_build_object(
   'owned', coalesce((select jsonb_object_agg(f.code, i.quantity) from collection.item i join catalog.finish f on f.id = i.finish_id
     where i.collection_id = p_collection_id and i.card_id = (p.value->>'id')::uuid and i.quantity > 0), '{}'::jsonb),
   'reserved', coalesce((select jsonb_object_agg(f.code, collection.reserved(p_collection_id, i.card_id, i.finish_id)) from collection.item i join catalog.finish f on f.id = i.finish_id
     where i.collection_id = p_collection_id and i.card_id = (p.value->>'id')::uuid and i.quantity > 0), '{}'::jsonb),
   'available', coalesce((select jsonb_object_agg(f.code, i.quantity - collection.reserved(p_collection_id, i.card_id, i.finish_id)) from collection.item i join catalog.finish f on f.id = i.finish_id
     where i.collection_id = p_collection_id and i.card_id = (p.value->>'id')::uuid and i.quantity > 0), '{}'::jsonb)) order by p.n), '[]'::jsonb))
 into v_result
 from jsonb_array_elements(catalog.card_payload(v_ids)) with ordinality p(value, n);
 return v_result;
end;
$$;

-- ---------------------------------------------------------------- decks mirrored into containers
-- Internal: makes the containers of one collection match a deck document. Decks are matched by their document id, requirements by entry key.
-- Reservations are never dropped silently: a change that would release copies of an ACTIVE container raises unless p_confirm_release is true.
create function collection.sync_deck_containers(p_collection_id uuid, p_state jsonb, p_previous jsonb, p_confirm_release boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_deck jsonb; v_entry jsonb; v_container uuid; v_game text; v_card uuid; v_finish smallint; v_key text; v_index integer; v_unresolved integer := 0; v_released jsonb;
 v_old jsonb; v_meta jsonb; v_changed boolean; v_r record; v_excess integer; v_a record;
begin
 create temporary table if not exists _deck_entries (container_id uuid, entry_key text, position integer, card_id uuid, finish_id smallint, quantity integer) on commit drop;
 truncate pg_temp._deck_entries;
 for v_deck in select value from jsonb_array_elements(p_state->'decks') loop
  v_game := v_deck->>'game';
  v_meta := jsonb_build_object('cover', v_deck->'cover', 'owned', v_deck->'owned', 'addedAt', v_deck->'addedAt', 'updatedAt', v_deck->'updatedAt');
  select d into v_old from jsonb_array_elements(coalesce(p_previous->'decks', '[]'::jsonb)) d where d->>'id' = v_deck->>'id';
  v_changed := v_old is distinct from v_deck;
  insert into collection.container as c(collection_id, game_id, kind, deck_id, name, description, metadata)
  values (p_collection_id, v_game, 'deck', (v_deck->>'id')::uuid, v_deck->>'name', v_deck->>'description', v_meta)
  on conflict (collection_id, deck_id) do update set name = excluded.name, description = excluded.description, metadata = excluded.metadata,
   revision = c.revision + case when v_changed then 1 else 0 end, updated_at = case when v_changed then now() else c.updated_at end
  returning c.id into v_container;
  v_index := 0;
  for v_entry in select value from jsonb_array_elements(v_deck->'entries') loop
   v_index := v_index + 1;
   if v_game = 'pokemon' then
    select c.id into v_card from catalog.card c where c.id = (v_entry->>'cardId')::uuid and c.game_id = 'pokemon';
    v_key := (v_entry->>'cardId') || '|' || (v_entry->>'finish');
   else
    select c.id into v_card from catalog.card c where c.game_id = 'lorcana' and c.provider_id = 'lorcanajson' and c.language = 'en' and c.external_id = v_entry->>'externalId';
    v_key := v_card::text || '|' || (v_entry->>'finish');
   end if;
   if not found then v_unresolved := v_unresolved + 1; continue; end if;
   v_finish := null;
   if v_entry->>'finish' <> 'any' then
    select f.id into v_finish from catalog.finish f where f.game_id = v_game and f.code = v_entry->>'finish';
    if not found then v_unresolved := v_unresolved + 1; continue; end if;
   end if;
   insert into pg_temp._deck_entries values (v_container, v_key, v_index, v_card, v_finish, (v_entry->>'quantity')::integer);
  end loop;
 end loop;

 -- Active reservations that this save would release (a removed deck or entry, or a lowered quantity).
 select coalesce(jsonb_agg(jsonb_build_object('container', x.container_id, 'name', x.name, 'requirement', x.id, 'card', x.card_id, 'release', x.assigned - x.wanted)), '[]'::jsonb) into v_released
 from (select r.id, r.container_id, c.name, r.card_id, coalesce(d.quantity, 0) as wanted, (select coalesce(sum(a.quantity), 0) from collection.assignment a where a.requirement_id = r.id)::integer as assigned
  from collection.requirement r join collection.container c on c.id = r.container_id
  left join pg_temp._deck_entries d on d.container_id = r.container_id and d.entry_key = r.entry_key
  where c.collection_id = p_collection_id and c.kind = 'deck' and c.active and r.entry_key is not null) x
 where x.assigned > x.wanted;
 if jsonb_array_length(v_released) > 0 and not coalesce(p_confirm_release, false) then
  raise check_violation using message = 'Saving would release copies reserved by an active deck', detail = v_released::text;
 end if;

 -- Lower quantities: trim assignments of requirements that stay but ask for less.
 for v_r in select r.id, d.quantity from collection.requirement r join collection.container c on c.id = r.container_id
  join pg_temp._deck_entries d on d.container_id = r.container_id and d.entry_key = r.entry_key
  where c.collection_id = p_collection_id and c.kind = 'deck' and r.quantity <> d.quantity loop
  v_excess := (select coalesce(sum(a.quantity), 0) from collection.assignment a where a.requirement_id = v_r.id) - v_r.quantity;
  for v_a in select a.id, a.quantity from collection.assignment a where a.requirement_id = v_r.id order by a.id desc loop
   exit when v_excess <= 0;
   if v_a.quantity <= v_excess then delete from collection.assignment where id = v_a.id; v_excess := v_excess - v_a.quantity;
   else update collection.assignment set quantity = quantity - v_excess where id = v_a.id; v_excess := 0; end if;
  end loop;
 end loop;
 delete from collection.requirement r using collection.container c
  where c.id = r.container_id and c.collection_id = p_collection_id and c.kind = 'deck' and r.entry_key is not null
   and not exists (select 1 from pg_temp._deck_entries d where d.container_id = r.container_id and d.entry_key = r.entry_key);
 insert into collection.requirement as r(container_id, entry_key, position, target_kind, card_id, finish_id, quantity)
 select d.container_id, d.entry_key, d.position, 'card', d.card_id, d.finish_id, d.quantity from pg_temp._deck_entries d
 on conflict (container_id, entry_key) where entry_key is not null do update set position = excluded.position, quantity = excluded.quantity;
 delete from collection.container c where c.collection_id = p_collection_id and c.kind = 'deck'
  and c.deck_id::text <> all (coalesce(array(select d->>'id' from jsonb_array_elements(p_state->'decks') d), '{}'));
 return jsonb_build_object('unresolved', v_unresolved, 'released', v_released);
end;
$$;

drop function public.collection_decks_save(uuid, bigint, uuid, jsonb);
create function public.collection_decks_save(p_collection_id uuid, p_expected_revision bigint, p_operation_id uuid, p_state jsonb, p_confirm_release boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_previous collection.deck_operation%rowtype; v_revision bigint; v_owned jsonb; v_bad text; v_deck jsonb; v_before jsonb;
begin
 if p_operation_id is null or p_expected_revision is null or p_expected_revision < 0 then raise check_violation using message = 'Invalid deck revision or operation'; end if;
 perform collection.lock_write(p_collection_id, p_operation_id);
 if jsonb_typeof(p_state) is distinct from 'object' then raise check_violation using message = 'Invalid deck state'; end if;
 if (select count(*) from jsonb_object_keys(p_state)) <> 2 or not (p_state ? 'ownedProducts') or not (p_state ? 'decks')
  or jsonb_typeof(p_state->'ownedProducts') is distinct from 'object'
  or jsonb_typeof(p_state->'decks') is distinct from 'array'
  then raise check_violation using message = 'Invalid deck state'; end if;
 if length(p_state::text) > 300000 then raise check_violation using message = 'Deck state is too large'; end if;
 v_owned := p_state->'ownedProducts';
 if (select count(*) from jsonb_object_keys(v_owned)) > 200 then raise check_violation using message = 'Too many owned decks'; end if;
 select string_agg(e.key, ', ') into v_bad from jsonb_each(v_owned) e
  where e.key !~ '^[A-Za-z0-9._-]{1,40}$' or jsonb_typeof(e.value) is distinct from 'string' or (e.value #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(T[0-9:.]+Z)?$';
 if v_bad is not null then raise check_violation using message = 'Invalid owned deck: ' || left(v_bad, 80); end if;
 if jsonb_array_length(p_state->'decks') > 100 then raise check_violation using message = 'A collection holds at most 100 decks'; end if;
 for v_deck in select value from jsonb_array_elements(p_state->'decks') loop
  if not collection.deck_is_valid(v_deck) then raise check_violation using message = 'Invalid deck'; end if;
 end loop;
 if (select count(distinct d->>'id') from jsonb_array_elements(p_state->'decks') d) <> jsonb_array_length(p_state->'decks') then raise check_violation using message = 'Duplicate deck'; end if;

 select * into v_previous from collection.deck_operation o where o.operation_id = p_operation_id;
 if found then
  if v_previous.collection_id <> p_collection_id or v_previous.user_id <> auth.uid() or v_previous.expected_revision <> p_expected_revision or v_previous.state <> p_state then
   raise integrity_constraint_violation using message = 'Operation ID was already used for a different request';
  end if;
  return public.collection_decks_get(p_collection_id);
 end if;
 select s.revision, s.state into v_revision, v_before from collection.deck_state s where s.collection_id = p_collection_id;
 v_revision := coalesce(v_revision, 0);
 if v_revision <> p_expected_revision then raise serialization_failure using message = 'Decks changed on another device. Refresh and review your edit again'; end if;
 perform collection.sync_deck_containers(p_collection_id, p_state, v_before, p_confirm_release);
 insert into collection.deck_state as s (collection_id, revision, state) values (p_collection_id, v_revision + 1, p_state)
 on conflict (collection_id) do update set revision = excluded.revision, state = excluded.state, updated_at = now();
 insert into collection.deck_operation (operation_id, collection_id, user_id, expected_revision, state)
 values (p_operation_id, p_collection_id, auth.uid(), p_expected_revision, p_state);
 return public.collection_decks_get(p_collection_id);
end;
$$;

-- Existing decks become inactive containers; nothing is reserved and no inventory changes. Documents saved before 038 were not validated, so
-- only decks that pass the current rules are mirrored (the others stay in the document).
do $$
declare v_s record;
begin
 for v_s in select s.collection_id, s.state from collection.deck_state s where jsonb_typeof(s.state->'decks') = 'array' loop
  perform collection.sync_deck_containers(v_s.collection_id, jsonb_build_object('ownedProducts', '{}'::jsonb,
   'decks', coalesce((select jsonb_agg(d) from jsonb_array_elements(v_s.state->'decks') d where collection.deck_is_valid(d)), '[]'::jsonb)), null, true);
 end loop;
end $$;

-- ---------------------------------------------------------------- grants
revoke all on all functions in schema collection from public, anon, authenticated;
revoke all on function catalog.card_suitability_of(uuid) from public, anon, authenticated;
revoke all on function public.collection_decks_save(uuid, bigint, uuid, jsonb, boolean), public.collection_cards(uuid, uuid[]),
 public.collection_assign(uuid, uuid, text, integer, uuid), public.collection_release(uuid[], uuid), public.collection_transfer(uuid, uuid, integer, uuid),
 public.collection_container_activation_preview(uuid), public.collection_container_set_active(uuid, boolean, bigint, uuid, boolean),
 public.collection_container_suggest(uuid), public.collection_assign_confirm(uuid, uuid, jsonb), public.collection_availability(uuid, uuid[]),
 public.collection_containers(uuid), public.collection_container_get(uuid, integer, integer), public.catalog_review_card(uuid, text, text), public.catalog_review_cards(jsonb) from public, anon, authenticated;
grant execute on function public.collection_decks_save(uuid, bigint, uuid, jsonb, boolean), public.collection_cards(uuid, uuid[]),
 public.collection_assign(uuid, uuid, text, integer, uuid), public.collection_release(uuid[], uuid), public.collection_transfer(uuid, uuid, integer, uuid),
 public.collection_container_activation_preview(uuid), public.collection_container_set_active(uuid, boolean, bigint, uuid, boolean),
 public.collection_container_suggest(uuid), public.collection_assign_confirm(uuid, uuid, jsonb), public.collection_availability(uuid, uuid[]),
 public.collection_containers(uuid), public.collection_container_get(uuid, integer, integer), public.catalog_review_card(uuid, text, text), public.catalog_review_cards(jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
