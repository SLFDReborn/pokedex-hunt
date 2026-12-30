-- Binders, candidate search and the reads the screens need (Phase 4 of docs/POKEDEX_HUNT_PLAN.md, with the Pokedex template). Apply after 043.
-- Additive. A binder is a container (kind 'binder') with a page size, an ordered layout of slots (requirements), explicit blanks and explicit page
-- breaks; padding is computed, never stored. Slots are exact-card or subject requirements with the same matcher, assignments and reservations as decks,
-- and no 60-copy limit. Reservations still need collection.feature 'reservations': a new binder is active only while it is on.
--  * collection_binder_create / collection_binder_save: create (optionally from the 'pokedex' template: species 1-1025 in Pokedex order, English, normal
--    rarity, a page break before each generation after the first) and edit a binder in bounded transactional batches; a change that would release copies of an
--    active binder needs confirmRelease.
--  * collection_container_get also returns a binder's page size and layout, collection_containers its progress and page count.
--  * collection_candidates: the printings that can fill a requirement, with the copies owned, reserved and available (paged).
--  * wishlist_linked_hunt: the unfilled slots of active decks and binders that still need a copy, with candidate printings, for Hunt.
--  * app_features and collection_list_mine (game and wishlist) tell a client which model it talks to.
--  * catalog.card_suitability_of is now one SQL statement (it runs per candidate printing on every coverage preview).
begin;

alter table collection.container add column page_size smallint check (page_size is null or page_size in (4, 6, 9, 12, 16, 18));
alter table collection.container add constraint container_page_size_kind check ((kind = 'binder') = (page_size is not null));

create table collection.layout_entry (
 id uuid primary key default gen_random_uuid(),
 container_id uuid not null references collection.container(id) on delete cascade,
 position integer not null check (position >= 0),
 kind text not null check (kind in ('requirement', 'blank', 'break')),
 requirement_id uuid unique references collection.requirement(id) on delete cascade,
 check ((kind = 'requirement') = (requirement_id is not null)),
 unique (container_id, position) deferrable initially deferred
);
alter table collection.layout_entry enable row level security;
revoke all on collection.layout_entry from public, anon, authenticated;

-- ---------------------------------------------------------------- suitability as one statement
create or replace function catalog.card_suitability_of(p_card_id uuid) returns text
language sql stable security definer set search_path = '' as $$
 select case rv.policy
   when 'excluded' then 'excluded'
   when 'special' then 'special'
   when 'normal' then case when d.derived in ('multi_species', 'no_eligible_finish') then d.derived else 'suitable' end
   else d.derived end
 from catalog.card c
 left join catalog.rarity r on r.id = c.rarity_id
 left join catalog.card_suitability rv on rv.card_id = c.id
 cross join lateral (select
   (select count(*) from catalog.card_subject cs join catalog.subject s on s.id = cs.subject_id where cs.card_id = c.id and s.kind = 'species') as species,
   exists (select 1 from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id join catalog.trait_type tt on tt.id = t.trait_type_id where ct.card_id = c.id and tt.code = 'rule_box') as rule,
   exists (select 1 from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id join catalog.trait_type tt on tt.id = t.trait_type_id
     where ct.card_id = c.id and tt.code = 'stage' and t.code in ('vmax', 'vstar', 'break', 'level-up', 'mega')) as stage,
   exists (select 1 from catalog.card_finish cf join catalog.finish f on f.id = cf.finish_id
     where cf.card_id = c.id and cf.listed and (c.game_id <> 'pokemon' or f.code in ('normal', 'reverse', 'holo'))) as finish) f
 cross join lateral (select case
   when (c.game_id = 'pokemon' and (f.rule or f.stage)) or r.tier in ('premium', 'secret') then 'special'
   when c.game_id = 'pokemon' and f.species > 1 then 'multi_species'
   when not f.finish then 'no_eligible_finish'
   when r.tier = 'promo' then case when c.game_id = 'pokemon' then 'review_promo' else 'special' end
   when r.tier is null or r.tier = 'unknown' or not r.reviewed then 'needs_classification'
   else 'suitable' end as derived) d
 where c.id = p_card_id;
$$;

-- ---------------------------------------------------------------- layout helpers
create function collection.layout_insert(p_container uuid, p_at integer, p_kind text, p_requirement uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_n integer; v_at integer; v_id uuid;
begin
 select count(*) into v_n from collection.layout_entry e where e.container_id = p_container;
 v_at := least(greatest(coalesce(p_at, v_n), 0), v_n);
 update collection.layout_entry set position = position + 1 where container_id = p_container and position >= v_at;
 insert into collection.layout_entry(container_id, position, kind, requirement_id) values (p_container, v_at, p_kind, p_requirement) returning id into v_id;
 return v_id;
end;
$$;

create function collection.layout_remove(p_entry uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_e collection.layout_entry%rowtype;
begin
 delete from collection.layout_entry where id = p_entry returning * into v_e;
 if found then update collection.layout_entry set position = position - 1 where container_id = v_e.container_id and position > v_e.position; end if;
end;
$$;

-- Pages, padding and counts of a binder: a break pads the rest of a partly filled page, does nothing on an empty page or at the end, and the last page is completed.
create function collection.binder_pages(p_container uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_size integer; v_pockets integer := 0; v_pending boolean := false; v_e record; v_slots integer := 0; v_blanks integer := 0; v_pages integer;
begin
 select c.page_size into v_size from collection.container c where c.id = p_container;
 if v_size is null then return null; end if;
 for v_e in select e.kind from collection.layout_entry e where e.container_id = p_container order by e.position loop
  if v_e.kind = 'break' then v_pending := true; continue; end if;
  if v_pending then v_pockets := ((v_pockets + v_size - 1) / v_size) * v_size; v_pending := false; end if;
  v_pockets := v_pockets + 1;
  if v_e.kind = 'requirement' then v_slots := v_slots + 1; else v_blanks := v_blanks + 1; end if;
 end loop;
 v_pages := (v_pockets + v_size - 1) / v_size;
 return jsonb_build_object('pageSize', v_size, 'pages', v_pages, 'slots', v_slots, 'blanks', v_blanks, 'padding', v_pages * v_size - v_slots - v_blanks);
end;
$$;

-- One requirement as a screen needs it: target, label, counts and the copies placed on it (with the card they are).
create function collection.requirement_json(q collection.requirement) returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('id', q.id, 'targetKind', q.target_kind, 'cardId', q.card_id, 'subjectId', q.subject_id, 'language', q.language,
  'finish', (select f.code from catalog.finish f where f.id = q.finish_id), 'rarityPolicy', q.rarity_policy, 'variants', q.variants, 'quantity', q.quantity,
  'assigned', coalesce((select sum(a.quantity) from collection.assignment a where a.requirement_id = q.id), 0), 'suggestion', q.suggestion, 'completedAt', q.completed_at,
  'dex', (select s.sort_key from catalog.subject s where s.id = q.subject_id),
  'assignments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'cardId', a.card_id, 'finish', f.code, 'quantity', a.quantity, 'name', c.name, 'setCode', s.code,
     'number', c.collector_number, 'image', c.image_url, 'language', c.language) order by a.id)
    from collection.assignment a join catalog.finish f on f.id = a.finish_id join catalog.card c on c.id = a.card_id join catalog.card_set s on s.id = c.set_id where a.requirement_id = q.id), '[]'::jsonb))
  || collection.requirement_label(q);
$$;

-- ---------------------------------------------------------------- binders
create function public.collection_binder_create(p_collection_id uuid, p_name text, p_description text, p_page_size integer, p_game text, p_template text, p_operation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_request jsonb; v_result jsonb; v_name text := btrim(coalesce(p_name, '')); v_game text; v_id uuid := gen_random_uuid(); v_missing integer;
 v_active boolean := collection.reservations_enabled(); v_size integer := coalesce(p_page_size, 9);
begin
 if p_operation_id is null then raise check_violation using message = 'Operation ID is required'; end if;
 perform collection.lock_write(p_collection_id, p_operation_id);
 v_request := jsonb_build_object('name', v_name, 'description', coalesce(p_description, ''), 'pageSize', v_size, 'game', p_game, 'template', p_template);
 v_result := collection.replay(p_collection_id, p_operation_id, 'binder-create', v_request);
 if v_result is not null then return v_result; end if;
 if char_length(v_name) not between 1 and 80 then raise check_violation using message = 'Binder name must be between 1 and 80 characters'; end if;
 if char_length(coalesce(p_description, '')) > 500 then raise check_violation using message = 'The description is too long'; end if;
 if v_size not in (4, 6, 9, 12, 16, 18) then raise check_violation using message = 'A page holds 4, 6, 9, 12, 16 or 18 pockets'; end if;
 select coalesce(c.game_id, p_game) into v_game from collection.collection c where c.id = p_collection_id;
 if v_game is null or not exists (select 1 from catalog.game g where g.id = v_game) or (p_game is not null and p_game <> v_game) then raise check_violation using message = 'Unknown or mismatching game'; end if;
 if (select count(*) from collection.container c where c.collection_id = p_collection_id and c.kind = 'binder') >= 50 then raise program_limit_exceeded using message = 'A collection holds at most 50 binders'; end if;
 if p_template is not null and (p_template <> 'pokedex' or v_game <> 'pokemon') then raise check_violation using message = 'Unknown binder template'; end if;
 insert into collection.container(id, collection_id, game_id, kind, name, description, active, page_size) values (v_id, p_collection_id, v_game, 'binder', v_name, coalesce(p_description, ''), v_active, v_size);
 if p_template = 'pokedex' then
  select 1025 - count(*) into v_missing from catalog.subject s where s.game_id = 'pokemon' and s.kind = 'species' and s.sort_key between 1 and 1025;
  if v_missing > 0 then raise check_violation using message = 'The catalogue lacks ' || v_missing || ' of the 1,025 species'; end if;
  insert into collection.requirement(container_id, position, target_kind, subject_id, language, rarity_policy, quantity)
  select v_id, s.sort_key, 'subject', s.id, 'en', 'normal', 1 from catalog.subject s where s.game_id = 'pokemon' and s.kind = 'species' and s.sort_key between 1 and 1025;
  with gens(idx, lo, hi) as (values (1, 1, 151), (2, 152, 251), (3, 252, 386), (4, 387, 493), (5, 494, 649), (6, 650, 721), (7, 722, 809), (8, 810, 905), (9, 906, 1025))
  insert into collection.layout_entry(container_id, position, kind, requirement_id)
  select v_id, r.position - 1 + (g.idx - 1), 'requirement', r.id from collection.requirement r join gens g on r.position between g.lo and g.hi where r.container_id = v_id
  union all
  select v_id, g.lo - 1 + (g.idx - 2), 'break', null from gens g where g.idx > 1;
 end if;
 return collection.remember(p_collection_id, p_operation_id, 'binder-create', v_request, jsonb_build_object('id', v_id, 'name', v_name, 'game', v_game, 'active', v_active, 'revision', 1,
  'template', p_template, 'summary', collection.binder_pages(v_id), 'slots', (select count(*) from collection.requirement r where r.container_id = v_id)));
end;
$$;

-- patch: {name?, description?, pageSize?, confirmRelease?, ops: [ {op:'add_slot', at?, target:{kind:'subject'|'card', id}, language?, rarityPolicy?, finish?, variants?},
--   {op:'add_blank', at?}, {op:'add_break', at?}, {op:'move', entry, to}, {op:'remove', entry},
--   {op:'update_slot', entry, language?, rarityPolicy?, finish?, variants?} ]} with at most 500 ops.
create function public.collection_binder_save(p_container_id uuid, p_expected_revision bigint, p_operation_id uuid, p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_collection uuid; v_request jsonb; v_result jsonb; v_c collection.container%rowtype; v_op jsonb; v_kind text; v_entry collection.layout_entry%rowtype; v_req uuid; v_target jsonb;
 v_finish smallint; v_card catalog.card%rowtype; v_subject catalog.subject%rowtype; v_language text; v_policy text; v_variants text; v_released integer := 0; v_dropped integer;
 v_name text; v_slots integer; v_n integer; v_at integer;
begin
 if p_operation_id is null or p_expected_revision is null or jsonb_typeof(p_patch) is distinct from 'object' then raise check_violation using message = 'Invalid request'; end if;
 select c.collection_id into v_collection from collection.container c where c.id = p_container_id and c.kind = 'binder';
 if not found then raise insufficient_privilege using message = 'This binder is unavailable'; end if;
 perform collection.lock_write(v_collection, p_operation_id);
 v_request := jsonb_build_object('container', p_container_id, 'expectedRevision', p_expected_revision, 'patch', p_patch);
 v_result := collection.replay(v_collection, p_operation_id, 'binder-save', v_request);
 if v_result is not null then return v_result; end if;
 select * into v_c from collection.container c where c.id = p_container_id;
 if not found then raise check_violation using message = 'This binder no longer exists'; end if;
 if v_c.revision <> p_expected_revision then raise serialization_failure using message = 'This binder changed elsewhere. Refresh and review your edit again'; end if;
 if (p_patch - array['name', 'description', 'pageSize', 'confirmRelease', 'ops']) <> '{}'::jsonb then raise check_violation using message = 'Unknown binder change'; end if;
 if p_patch ? 'ops' and (jsonb_typeof(p_patch->'ops') is distinct from 'array' or jsonb_array_length(p_patch->'ops') > 500) then raise check_violation using message = 'At most 500 changes at a time'; end if;
 if p_patch ? 'name' then
  v_name := btrim(coalesce(p_patch->>'name', ''));
  if char_length(v_name) not between 1 and 80 then raise check_violation using message = 'Binder name must be between 1 and 80 characters'; end if;
  update collection.container set name = v_name where id = p_container_id;
 end if;
 if p_patch ? 'description' then
  if char_length(coalesce(p_patch->>'description', '')) > 500 then raise check_violation using message = 'The description is too long'; end if;
  update collection.container set description = coalesce(p_patch->>'description', '') where id = p_container_id;
 end if;
 if p_patch ? 'pageSize' then
  if coalesce(p_patch->>'pageSize', '') not in ('4', '6', '9', '12', '16', '18') then raise check_violation using message = 'A page holds 4, 6, 9, 12, 16 or 18 pockets'; end if;
  update collection.container set page_size = (p_patch->>'pageSize')::smallint where id = p_container_id;
 end if;

 for v_op in select value from jsonb_array_elements(coalesce(p_patch->'ops', '[]'::jsonb)) loop
  v_kind := v_op->>'op';
  if v_kind in ('add_blank', 'add_break') then
   perform collection.layout_insert(p_container_id, nullif(v_op->>'at', '')::integer, case v_kind when 'add_blank' then 'blank' else 'break' end, null);
  elsif v_kind = 'add_slot' then
   v_target := v_op->'target';
   if jsonb_typeof(v_target) is distinct from 'object' or coalesce(v_target->>'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise check_violation using message = 'Invalid slot target'; end if;
   v_policy := coalesce(v_op->>'rarityPolicy', 'any'); v_variants := coalesce(v_op->>'variants', 'exact'); v_language := nullif(btrim(coalesce(v_op->>'language', '')), '');
   if v_policy not in ('any', 'normal', 'special') or v_variants not in ('exact', 'family') then raise check_violation using message = 'Invalid slot constraints'; end if;
   if v_language is not null and not exists (select 1 from catalog.language l where l.code = v_language) then raise check_violation using message = 'Unknown language'; end if;
   v_finish := null;
   if nullif(v_op->>'finish', '') is not null then
    select f.id into v_finish from catalog.finish f where f.game_id = v_c.game_id and f.code = v_op->>'finish';
    if not found then raise check_violation using message = 'Unknown finish'; end if;
   end if;
   select count(*) into v_slots from collection.requirement r where r.container_id = p_container_id;
   if v_slots >= 2000 then raise program_limit_exceeded using message = 'A binder holds at most 2,000 slots'; end if;
   if v_target->>'kind' = 'card' then
    select * into v_card from catalog.card c where c.id = (v_target->>'id')::uuid and c.game_id = v_c.game_id;
    if not found then raise check_violation using message = 'Unknown card for this game'; end if;
    insert into collection.requirement(container_id, position, target_kind, card_id, language, finish_id, rarity_policy, variants, quantity)
    values (p_container_id, v_slots + 1, 'card', v_card.id, null, v_finish, v_policy, v_variants, 1) returning id into v_req;
   elsif v_target->>'kind' = 'subject' then
    select * into v_subject from catalog.subject s where s.id = (v_target->>'id')::uuid and s.game_id = v_c.game_id;
    if not found then raise check_violation using message = 'Unknown subject for this game'; end if;
    if v_language is null then raise check_violation using message = 'A subject slot needs a language'; end if;
    insert into collection.requirement(container_id, position, target_kind, subject_id, language, finish_id, rarity_policy, variants, quantity)
    values (p_container_id, v_slots + 1, 'subject', v_subject.id, v_language, v_finish, v_policy, 'exact', 1) returning id into v_req;
   else
    raise check_violation using message = 'Invalid slot target';
   end if;
   perform collection.layout_insert(p_container_id, nullif(v_op->>'at', '')::integer, 'requirement', v_req);
  elsif v_kind = 'move' then
   select * into v_entry from collection.layout_entry e where e.id = nullif(v_op->>'entry', '')::uuid and e.container_id = p_container_id;
   if not found then raise check_violation using message = 'Unknown layout entry'; end if;
   perform collection.layout_remove(v_entry.id);
   select count(*) into v_n from collection.layout_entry e where e.container_id = p_container_id;
   v_at := least(greatest(coalesce(nullif(v_op->>'to', '')::integer, v_n), 0), v_n);
   update collection.layout_entry set position = position + 1 where container_id = p_container_id and position >= v_at;
   insert into collection.layout_entry(id, container_id, position, kind, requirement_id) values (v_entry.id, p_container_id, v_at, v_entry.kind, v_entry.requirement_id);
  elsif v_kind = 'remove' then
   select * into v_entry from collection.layout_entry e where e.id = nullif(v_op->>'entry', '')::uuid and e.container_id = p_container_id;
   if not found then raise check_violation using message = 'Unknown layout entry'; end if;
   perform collection.layout_remove(v_entry.id);
   if v_entry.requirement_id is not null then
    if v_c.active then select coalesce(sum(a.quantity), 0) into v_dropped from collection.assignment a where a.requirement_id = v_entry.requirement_id; v_released := v_released + v_dropped; end if;
    delete from collection.requirement where id = v_entry.requirement_id;
   end if;
  elsif v_kind = 'update_slot' then
   select * into v_entry from collection.layout_entry e where e.id = nullif(v_op->>'entry', '')::uuid and e.container_id = p_container_id and e.requirement_id is not null;
   if not found then raise check_violation using message = 'Unknown slot'; end if;
   if v_op ? 'rarityPolicy' then
    if v_op->>'rarityPolicy' not in ('any', 'normal', 'special') then raise check_violation using message = 'Invalid rarity policy'; end if;
    update collection.requirement set rarity_policy = v_op->>'rarityPolicy' where id = v_entry.requirement_id;
   end if;
   if v_op ? 'variants' then
    if v_op->>'variants' not in ('exact', 'family') then raise check_violation using message = 'Invalid variants setting'; end if;
    update collection.requirement set variants = v_op->>'variants' where id = v_entry.requirement_id and target_kind = 'card';
   end if;
   if v_op ? 'language' then
    v_language := nullif(btrim(coalesce(v_op->>'language', '')), '');
    if v_language is not null and not exists (select 1 from catalog.language l where l.code = v_language) then raise check_violation using message = 'Unknown language'; end if;
    update collection.requirement set language = v_language where id = v_entry.requirement_id and (target_kind = 'subject' and v_language is not null or target_kind = 'card');
   end if;
   if v_op ? 'finish' then
    v_finish := null;
    if nullif(v_op->>'finish', '') is not null then
     select f.id into v_finish from catalog.finish f where f.game_id = v_c.game_id and f.code = v_op->>'finish';
     if not found then raise check_violation using message = 'Unknown finish'; end if;
    end if;
    update collection.requirement set finish_id = v_finish where id = v_entry.requirement_id;
   end if;
   -- Copies that no longer satisfy the changed slot are released.
   select coalesce(sum(a.quantity), 0) into v_dropped from collection.assignment a
    where a.requirement_id = v_entry.requirement_id and not collection.copy_matches(v_entry.requirement_id, a.card_id, a.finish_id);
   if v_c.active then v_released := v_released + v_dropped; end if;
   delete from collection.assignment a where a.requirement_id = v_entry.requirement_id and not collection.copy_matches(v_entry.requirement_id, a.card_id, a.finish_id);
  else
   raise check_violation using message = 'Unknown binder change';
  end if;
 end loop;

 if v_released > 0 and not coalesce((p_patch->>'confirmRelease')::boolean, false) then
  raise check_violation using message = 'Saving would release copies reserved by an active binder', detail = jsonb_build_object('copies', v_released)::text;
 end if;
 update collection.container set revision = revision + 1, updated_at = now() where id = p_container_id returning * into v_c;
 return collection.remember(v_collection, p_operation_id, 'binder-save', v_request, jsonb_build_object('id', v_c.id, 'revision', v_c.revision, 'released', v_released, 'summary', collection.binder_pages(v_c.id)));
end;
$$;

-- ---------------------------------------------------------------- allocation engine (set-based; replaces the loops of 041 and 042)
-- Candidate copies are found by joining owned copies to the slot's target (subject or card), never by scanning every owned copy per slot, and the pool
-- of available copies lives in a temp table, so a 1,025-slot binder previews in well under a second per few thousand owned copies.
create function collection.alloc_prepare() returns void
language plpgsql security definer set search_path = '' as $$
begin
 create temporary table if not exists _dem (did uuid primary key, kind text, class integer, pos integer, outstanding integer, nkeys integer not null default 0) on commit drop;
 create temporary table if not exists _cand (did uuid, card uuid, finish smallint) on commit drop;
 create temporary table if not exists _pool (card uuid, finish smallint, left_n integer, primary key (card, finish)) on commit drop;
 create temporary table if not exists _res (did uuid primary key, kind text, outstanding integer, covered integer, ambiguous boolean) on commit drop;
 create temporary table if not exists _take (did uuid, card uuid, finish smallint, quantity integer) on commit drop;
 truncate pg_temp._dem, pg_temp._cand, pg_temp._pool, pg_temp._res, pg_temp._take;
 create index if not exists _cand_by_demand on pg_temp._cand (did);
end;
$$;

-- Unfilled, uncompleted slots: of one container, or (p_container null) of every ACTIVE container of the collection.
create function collection.alloc_requirements(p_collection_id uuid, p_container uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 insert into pg_temp._dem(did, kind, class, pos, outstanding)
 select r.id, 'requirement', 0, r.position, r.quantity - s.assigned
 from collection.requirement r join collection.container c on c.id = r.container_id
 cross join lateral (select coalesce(sum(a.quantity), 0)::integer as assigned from collection.assignment a where a.requirement_id = r.id) s
 where c.collection_id = p_collection_id and (c.id = p_container or (p_container is null and c.active)) and r.completed_at is null and r.quantity > s.assigned;
 insert into pg_temp._cand(did, card, finish)
 select r.id, i.card_id, i.finish_id from pg_temp._dem d join collection.requirement r on r.id = d.did and d.kind = 'requirement' and r.target_kind = 'subject'
 join catalog.card_subject cs on cs.subject_id = r.subject_id join collection.item i on i.collection_id = p_collection_id and i.card_id = cs.card_id and i.quantity > 0
 where collection.copy_matches(r.id, i.card_id, i.finish_id);
 insert into pg_temp._cand(did, card, finish)
 select r.id, i.card_id, i.finish_id from pg_temp._dem d join collection.requirement r on r.id = d.did and d.kind = 'requirement' and r.target_kind = 'card'
 join collection.item i on i.collection_id = p_collection_id and i.card_id = r.card_id and i.quantity > 0
 where collection.copy_matches(r.id, i.card_id, i.finish_id);
 insert into pg_temp._cand(did, card, finish)
 select r.id, i.card_id, i.finish_id from pg_temp._dem d join collection.requirement r on r.id = d.did and d.kind = 'requirement' and r.target_kind = 'card' and r.variants = 'family'
 join catalog.card a on a.id = r.card_id join catalog.card b on b.family_id = a.family_id and b.id <> a.id
 join collection.item i on i.collection_id = p_collection_id and i.card_id = b.id and i.quantity > 0
 where collection.copy_matches(r.id, i.card_id, i.finish_id);
end;
$$;

-- Standalone Needs of every list linked to the collection.
create function collection.alloc_wants(p_collection_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 insert into pg_temp._dem(did, kind, class, pos, outstanding)
 select w.id, 'want', 1, 0, w.quantity from wishlist.want w join wishlist.list l on l.id = w.list_id
 where l.collection_id = p_collection_id and w.mode = 'need' and w.quantity > 0 and w.completed_at is null and w.target_kind in ('card', 'subject');
 insert into pg_temp._cand(did, card, finish)
 select w.id, i.card_id, i.finish_id from pg_temp._dem d join wishlist.want w on w.id = d.did and d.kind = 'want' and w.target_kind = 'subject'
 join catalog.card_subject cs on cs.subject_id = w.subject_id join collection.item i on i.collection_id = p_collection_id and i.card_id = cs.card_id and i.quantity > 0
 where wishlist.want_matches(w.id, i.card_id, i.finish_id);
 insert into pg_temp._cand(did, card, finish)
 select w.id, i.card_id, i.finish_id from pg_temp._dem d join wishlist.want w on w.id = d.did and d.kind = 'want' and w.target_kind = 'card'
 join collection.item i on i.collection_id = p_collection_id and i.card_id = w.card_id and i.quantity > 0
 where wishlist.want_matches(w.id, i.card_id, i.finish_id);
 insert into pg_temp._cand(did, card, finish)
 select w.id, i.card_id, i.finish_id from pg_temp._dem d join wishlist.want w on w.id = d.did and d.kind = 'want' and w.target_kind = 'card'
 join wishlist.list l on l.id = w.list_id and l.variants = 'grouped'
 join catalog.card a on a.id = w.card_id join catalog.card b on b.family_id = a.family_id and b.id <> a.id
 join collection.item i on i.collection_id = p_collection_id and i.card_id = b.id and i.quantity > 0
 where wishlist.want_matches(w.id, i.card_id, i.finish_id);
end;
$$;

-- The pool: owned - reserved by active containers (- the placements of p_own, a container that is not active yet), only for copies some demand could use.
create function collection.alloc_pool(p_collection_id uuid, p_own uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 update pg_temp._dem d set nkeys = (select count(*) from pg_temp._cand c where c.did = d.did) where d.did is not null;
 insert into pg_temp._pool(card, finish, left_n)
 select i.card_id, i.finish_id, greatest(i.quantity - coalesce(rs.n, 0) - coalesce(own.n, 0), 0)
 from collection.item i
 left join (select a.card_id, a.finish_id, sum(a.quantity)::integer n from collection.assignment a join collection.requirement r on r.id = a.requirement_id join collection.container c on c.id = r.container_id
   where c.collection_id = p_collection_id and c.active group by 1, 2) rs on rs.card_id = i.card_id and rs.finish_id = i.finish_id
 left join (select a.card_id, a.finish_id, sum(a.quantity)::integer n from collection.assignment a join collection.requirement r on r.id = a.requirement_id
   where p_own is not null and r.container_id = p_own group by 1, 2) own on own.card_id = i.card_id and own.finish_id = i.finish_id
 where i.collection_id = p_collection_id and i.quantity > 0 and exists (select 1 from pg_temp._cand c where c.card = i.card_id and c.finish = i.finish_id);
end;
$$;

-- Exact (single-candidate) demands first, then containers before standalone Needs, then stored order; wider demands take from the copy with most left.
create function collection.alloc_run() returns void
language plpgsql security definer set search_path = '' as $$
declare v_d record; v_k record; v_need integer; v_take integer; v_amb boolean;
begin
 for v_d in select * from pg_temp._dem order by (case when nkeys = 1 then 0 else 1 end), class, pos, did loop
  v_need := v_d.outstanding;
  select count(*) > 1 into v_amb from pg_temp._cand c join pg_temp._pool p on p.card = c.card and p.finish = c.finish where c.did = v_d.did and p.left_n > 0;
  loop
   exit when v_need <= 0;
   select c.card, c.finish, p.left_n into v_k from pg_temp._cand c join pg_temp._pool p on p.card = c.card and p.finish = c.finish
    where c.did = v_d.did and p.left_n > 0 order by p.left_n desc, c.card, c.finish limit 1;
   exit when not found;
   v_take := least(v_need, v_k.left_n);
   update pg_temp._pool set left_n = left_n - v_take where card = v_k.card and finish = v_k.finish;
   insert into pg_temp._take values (v_d.did, v_k.card, v_k.finish, v_take);
   v_need := v_need - v_take;
  end loop;
  insert into pg_temp._res values (v_d.did, v_d.kind, v_d.outstanding, v_d.outstanding - v_need, coalesce(v_amb, false));
 end loop;
end;
$$;

-- Same result as 042 ({demands: [{source, id, outstanding, covered, ambiguous}]}), now set-based. Not stable any more: it works in temp tables.
create or replace function collection.coverage_plan(p_collection_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
 perform collection.alloc_prepare();
 perform collection.alloc_requirements(p_collection_id, null);
 perform collection.alloc_wants(p_collection_id);
 perform collection.alloc_pool(p_collection_id, null);
 perform collection.alloc_run();
 return jsonb_build_object('demands', coalesce((select jsonb_agg(jsonb_build_object('source', r.kind, 'id', r.did, 'outstanding', r.outstanding, 'covered', r.covered, 'ambiguous', r.ambiguous)
   order by r.kind, r.did) from pg_temp._res r), '[]'::jsonb));
end;
$$;

create or replace function public.collection_container_suggest(p_container_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_c collection.container%rowtype; v_out jsonb; v_unfilled jsonb;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 select * into v_c from collection.container c where c.id = p_container_id;
 if not found or collection.permission(v_c.collection_id) is null then raise insufficient_privilege using message = 'This container is unavailable'; end if;
 perform collection.alloc_prepare();
 perform collection.alloc_requirements(v_c.collection_id, p_container_id);
 perform collection.alloc_pool(v_c.collection_id, case when v_c.active then null else p_container_id end);
 perform collection.alloc_run();
 select coalesce(jsonb_agg(jsonb_build_object('requirementId', t.did, 'cardId', t.card, 'finish', f.code, 'quantity', t.quantity, 'ambiguous', r.ambiguous) order by q.position, t.did, t.card, t.finish), '[]'::jsonb) into v_out
 from pg_temp._take t join pg_temp._res r on r.did = t.did join collection.requirement q on q.id = t.did join catalog.finish f on f.id = t.finish;
 select coalesce(jsonb_agg(jsonb_build_object('requirementId', r.did, 'missing', r.outstanding - r.covered) order by q.position, r.did), '[]'::jsonb) into v_unfilled
 from pg_temp._res r join collection.requirement q on q.id = r.did where r.covered < r.outstanding;
 return jsonb_build_object('containerId', p_container_id, 'revision', v_c.revision, 'suggestions', v_out, 'unfilled', v_unfilled);
end;
$$;

-- ---------------------------------------------------------------- reads
-- A binder returns its page size and a window of its layout with the requirements of that window; a deck returns its requirements.
create or replace function public.collection_container_get(p_container_id uuid, p_offset integer default 0, p_limit integer default 500) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_c collection.container%rowtype; v_offset integer := greatest(coalesce(p_offset, 0), 0); v_limit integer := least(greatest(coalesce(p_limit, 500), 1), 1000);
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 select * into v_c from collection.container c where c.id = p_container_id;
 if not found or collection.permission(v_c.collection_id) is null then raise insufficient_privilege using message = 'This container is unavailable'; end if;
 if v_c.kind = 'binder' then
  return jsonb_build_object('id', v_c.id, 'kind', v_c.kind, 'game', v_c.game_id, 'name', v_c.name, 'description', v_c.description, 'active', v_c.active, 'revision', v_c.revision,
   'metadata', v_c.metadata, 'pageSize', v_c.page_size, 'summary', collection.binder_pages(v_c.id), 'total', (select count(*) from collection.layout_entry e where e.container_id = v_c.id),
   'layout', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'position', e.position, 'kind', e.kind, 'requirementId', e.requirement_id) order by e.position)
     from (select * from collection.layout_entry x where x.container_id = v_c.id order by x.position offset v_offset limit v_limit) e), '[]'::jsonb),
   'requirements', coalesce((select jsonb_agg(collection.requirement_json(q) order by e.position)
     from (select * from collection.layout_entry x where x.container_id = v_c.id order by x.position offset v_offset limit v_limit) e
     join collection.requirement q on q.id = e.requirement_id), '[]'::jsonb));
 end if;
 return jsonb_build_object('id', v_c.id, 'kind', v_c.kind, 'game', v_c.game_id, 'name', v_c.name, 'description', v_c.description, 'active', v_c.active, 'revision', v_c.revision,
  'metadata', v_c.metadata, 'total', (select count(*) from collection.requirement r where r.container_id = v_c.id),
  'requirements', coalesce((select jsonb_agg(collection.requirement_json(q) order by q.position, q.id)
   from (select * from collection.requirement r where r.container_id = v_c.id order by r.position, r.id offset v_offset limit v_limit) q), '[]'::jsonb));
end;
$$;

create or replace function public.collection_containers(p_collection_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 if collection.permission(p_collection_id) is null then raise insufficient_privilege using message = 'This collection is unavailable'; end if;
 return jsonb_build_object('reservationsEnabled', collection.reservations_enabled(), 'containers', coalesce((select jsonb_agg(jsonb_build_object(
   'id', c.id, 'deckId', c.deck_id, 'kind', c.kind, 'game', c.game_id, 'name', c.name, 'description', c.description, 'active', c.active, 'revision', c.revision,
   'metadata', c.metadata, 'pageSize', c.page_size, 'requirements', s.requirements, 'required', s.required, 'assigned', s.assigned, 'missing', s.required - s.assigned,
   'filled', s.filled, 'completed', s.completed, 'summary', collection.binder_pages(c.id)) order by c.kind, c.name, c.id)
  from collection.container c
  cross join lateral (select count(*)::integer as requirements, coalesce(sum(r.quantity), 0)::integer as required,
    coalesce(sum(least(r.quantity, x.assigned)), 0)::integer as assigned, count(*) filter (where x.assigned >= r.quantity)::integer as filled, count(*) filter (where r.completed_at is not null)::integer as completed
   from collection.requirement r cross join lateral (select coalesce(sum(a.quantity), 0)::integer as assigned from collection.assignment a where a.requirement_id = r.id) x where r.container_id = c.id) s
  where c.collection_id = p_collection_id), '[]'::jsonb));
end;
$$;

-- What the screens need to know about the model they talk to.
create function public.app_features() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in first'; end if;
 return jsonb_build_object('reservations', collection.reservations_enabled(), 'perGameCollections', collection.cutover_done());
end;
$$;

create or replace function public.collection_list_mine() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read your collections'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'permission', m.permission, 'ownerId', c.owner_id, 'revision', c.revision, 'gameId', c.game_id,
   'wishlistId', (select l.id from wishlist.list l where l.collection_id = c.id and not exists (select 1 from private.test_sample_lists s where s.list_id = l.id)
     and (select count(*) from wishlist.list l2 where l2.collection_id = c.id) = 1))
  order by case when m.permission = 'owner' then 0 else 1 end, m.created_at, c.name)
  from collection.member m join collection.collection c on c.id = m.collection_id where m.user_id = auth.uid()), '[]'::jsonb);
end;
$$;

-- The printings that can fill a requirement, newest set first, printings with an available copy first. Each carries the copies of every matching finish.
create function public.collection_candidates(p_requirement_id uuid, p_owned_only boolean default false, p_offset integer default 0, p_limit integer default 24) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_r collection.requirement%rowtype; v_c collection.container%rowtype; v_offset integer := greatest(coalesce(p_offset, 0), 0); v_limit integer := least(greatest(coalesce(p_limit, 24), 1), 60);
 v_ids uuid[]; v_total integer;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 select * into v_r from collection.requirement r where r.id = p_requirement_id;
 if not found then raise insufficient_privilege using message = 'This requirement is unavailable'; end if;
 select * into v_c from collection.container c where c.id = v_r.container_id;
 if collection.permission(v_c.collection_id) is null then raise insufficient_privilege using message = 'This requirement is unavailable'; end if;
 create temporary table if not exists _candidates (card_id uuid, finish_id smallint, owned integer, reserved integer, available integer, rank_date date, number text) on commit drop;
 truncate pg_temp._candidates;
 insert into pg_temp._candidates
 select c.id, cf.finish_id, collection.owned(v_c.collection_id, c.id, cf.finish_id), collection.reserved(v_c.collection_id, c.id, cf.finish_id),
  collection.owned(v_c.collection_id, c.id, cf.finish_id) - collection.reserved(v_c.collection_id, c.id, cf.finish_id), s.release_date, c.collector_number
 from catalog.card c join catalog.card_set s on s.id = c.set_id join catalog.card_finish cf on cf.card_id = c.id
 where c.game_id = v_c.game_id and (c.source_listed or collection.owned(v_c.collection_id, c.id, cf.finish_id) > 0)
  and ((v_r.target_kind = 'card' and (c.id = v_r.card_id or (v_r.variants = 'family' and c.family_id is not null and c.family_id = (select k.family_id from catalog.card k where k.id = v_r.card_id))))
    or (v_r.target_kind = 'subject' and exists (select 1 from catalog.card_subject cs where cs.card_id = c.id and cs.subject_id = v_r.subject_id)))
  and (cf.listed or collection.owned(v_c.collection_id, c.id, cf.finish_id) > 0)
  and collection.copy_matches(v_r.id, c.id, cf.finish_id);
 if coalesce(p_owned_only, false) then delete from pg_temp._candidates where available <= 0; end if;
 select count(distinct card_id) into v_total from pg_temp._candidates;
 select coalesce(array_agg(x.card_id order by x.best desc, x.rank_date desc nulls last, x.number), '{}') into v_ids
 from (select card_id, max(available) as best, max(rank_date) as rank_date, min(number) as number from pg_temp._candidates group by card_id order by max(available) desc, max(rank_date) desc nulls last, min(number)
   offset v_offset limit v_limit) x;
 return jsonb_build_object('total', v_total, 'cards', coalesce((select jsonb_agg(p.value || jsonb_build_object('copies', coalesce((select jsonb_agg(jsonb_build_object('finish', f.code, 'owned', k.owned, 'reserved', k.reserved, 'available', k.available) order by f.id)
     from pg_temp._candidates k join catalog.finish f on f.id = k.finish_id where k.card_id = (p.value->>'id')::uuid), '[]'::jsonb)) order by p.n)
   from jsonb_array_elements(catalog.card_payload(v_ids)) with ordinality p(value, n)), '[]'::jsonb));
end;
$$;

-- For Hunt: the unfilled slots of the ACTIVE decks and binders of a wishlist's collection that the shared pool cannot fill, with a few printings to look for.
-- Paged over slots (p_offset, p_limit <= 50); optional p_container limits it to one deck or binder.
create function public.wishlist_linked_hunt(p_list_id uuid, p_container uuid default null, p_offset integer default 0, p_limit integer default 20) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_list wishlist.list%rowtype; v_plan jsonb; v_offset integer := greatest(coalesce(p_offset, 0), 0); v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50); v_total integer; v_rows jsonb;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to hunt'; end if;
 select * into v_list from wishlist.list l where l.id = p_list_id;
 if not found or wishlist.permission(p_list_id) is null then raise insufficient_privilege using message = 'This list is unavailable'; end if;
 if v_list.collection_id is null then return jsonb_build_object('total', 0, 'slots', '[]'::jsonb); end if;
 v_plan := collection.coverage_plan(v_list.collection_id);
 create temporary table if not exists _linked_hunt (requirement_id uuid, container_id uuid, cname text, position integer, missing integer, must_acquire integer) on commit drop;
 truncate pg_temp._linked_hunt;
 insert into pg_temp._linked_hunt
 select r.id, c.id, c.name, r.position, r.quantity - x.assigned, (r.quantity - x.assigned) - coalesce(res.covered, 0)
 from collection.requirement r join collection.container c on c.id = r.container_id
 cross join lateral (select coalesce(sum(a.quantity), 0)::integer as assigned from collection.assignment a where a.requirement_id = r.id) x
 left join pg_temp._res res on res.did = r.id
 where c.collection_id = v_list.collection_id and c.game_id = v_list.game_id and c.active and r.completed_at is null and r.quantity > x.assigned and (p_container is null or c.id = p_container);
 delete from pg_temp._linked_hunt where must_acquire <= 0;
 select count(*) into v_total from pg_temp._linked_hunt;
 select coalesce(jsonb_agg(jsonb_build_object('requirement', collection.requirement_json(q), 'containerId', h.container_id, 'containerName', h.cname, 'missing', h.missing, 'mustAcquire', h.must_acquire,
   'candidates', collection.requirement_candidates(q.id, 6)) order by h.cname, h.position), '[]'::jsonb) into v_rows
 from (select * from pg_temp._linked_hunt order by cname, position offset v_offset limit v_limit) h join collection.requirement q on q.id = h.requirement_id;
 return jsonb_build_object('total', v_total, 'slots', v_rows);
end;
$$;

-- A few printings that could fill a requirement (any card of the subject or the exact card), newest set first; used by Hunt.
create function collection.requirement_candidates(p_requirement_id uuid, p_limit integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_r collection.requirement%rowtype; v_c collection.container%rowtype; v_ids uuid[];
begin
 select * into v_r from collection.requirement r where r.id = p_requirement_id;
 select * into v_c from collection.container c where c.id = v_r.container_id;
 select coalesce(array_agg(x.id), '{}') into v_ids from (
  select c.id from catalog.card c join catalog.card_set s on s.id = c.set_id
  where c.game_id = v_c.game_id and c.source_listed and (v_r.language is null or c.language = v_r.language)
   and ((v_r.target_kind = 'card' and (c.id = v_r.card_id or (v_r.variants = 'family' and c.family_id is not null and c.family_id = (select k.family_id from catalog.card k where k.id = v_r.card_id))))
     or (v_r.target_kind = 'subject' and exists (select 1 from catalog.card_subject cs where cs.card_id = c.id and cs.subject_id = v_r.subject_id)))
   and exists (select 1 from catalog.card_finish cf where cf.card_id = c.id and cf.listed and collection.copy_matches(v_r.id, c.id, cf.finish_id))
  order by s.release_date desc nulls last, c.collector_number limit greatest(p_limit, 1)) x;
 return catalog.card_payload(v_ids);
end;
$$;

-- The wishlist workspace (042) with paging of the linked rows (unfilled first), their total, and a summary per active deck or binder, so a 1,025-slot
-- binder does not have to be listed to be understood. The old two-argument form is replaced by one with an offset.
drop function public.wishlist_workspace(uuid, integer);
create function public.wishlist_workspace(p_list_id uuid, p_limit integer default 500, p_offset integer default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_list wishlist.list%rowtype; v_limit integer := least(greatest(coalesce(p_limit, 500), 1), 1000); v_offset integer := greatest(coalesce(p_offset, 0), 0);
 v_plan jsonb := '{"demands": []}'; v_enabled boolean := collection.reservations_enabled(); v_standalone jsonb; v_linked jsonb; v_completed jsonb; v_containers jsonb;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a list'; end if;
 select * into v_list from wishlist.list l where l.id = p_list_id;
 if not found or wishlist.permission(p_list_id) is null then raise insufficient_privilege using message = 'This list is unavailable'; end if;
 if v_list.collection_id is not null and v_enabled then v_plan := collection.coverage_plan(v_list.collection_id); end if;
 create temporary table if not exists _workspace_plan (id uuid primary key, covered integer, ambiguous boolean) on commit drop;
 truncate pg_temp._workspace_plan;
 insert into pg_temp._workspace_plan select (d->>'id')::uuid, (d->>'covered')::integer, (d->>'ambiguous')::boolean from jsonb_array_elements(v_plan->'demands') d;

 create temporary table if not exists _workspace_rows (section text, sort_key text, row jsonb, container_id uuid) on commit drop;
 truncate pg_temp._workspace_rows;
 insert into pg_temp._workspace_rows
 select case when s.completed_at is not null then 'completed' else 'standalone' end, s.target_kind || s.updated_at::text || s.id::text,
  wishlist.want_json(s.w) || wishlist.want_label(s.w) || jsonb_build_object('source', 'want', 'covered', s.covered, 'missing', greatest(s.quantity - s.covered, 0), 'ambiguous', coalesce(s.amb, false),
   'state', case when s.mode <> 'need' then s.mode when s.completed_at is not null then case when s.covered >= s.quantity then 'completed' else 'completed_coverage_lost' end
     when s.covered >= s.quantity then 'ready_to_complete' else 'open' end), null
 from (select w as w, w.id, w.mode, w.quantity, w.completed_at, w.target_kind, w.updated_at, case when w.mode <> 'need' then null
    when w.completed_at is not null or not v_enabled then wishlist.want_available(w.id)
    else coalesce((select p.covered from pg_temp._workspace_plan p where p.id = w.id), 0) end as covered,
   (select p.ambiguous from pg_temp._workspace_plan p where p.id = w.id) as amb
  from wishlist.want w where w.list_id = p_list_id and w.mode is not null) s;
 insert into pg_temp._workspace_rows
 select case when q.completed_at is not null then 'completed' else 'linked' end,
  case when q.assigned >= q.quantity then '2' else '1' end || q.cname || lpad(q.position::text, 6, '0') || q.id::text,
  jsonb_build_object('source', 'requirement', 'id', q.id, 'containerId', q.container_id, 'containerName', q.cname, 'containerKind', q.kind, 'containerRevision', q.revision,
   'required', q.quantity, 'assigned', q.assigned, 'missing', greatest(q.quantity - q.assigned, 0), 'availableToFill', q.fill,
   'mustAcquire', greatest(q.quantity - q.assigned, 0) - q.fill, 'ambiguous', coalesce(q.amb, false), 'completedAt', q.completed_at, 'suggestion', q.suggestion,
   'language', q.language, 'rarityPolicy', q.rarity_policy, 'finish', wishlist.finish_code(q.finish_id), 'dex', (select s.sort_key from catalog.subject s where s.id = q.subject_id),
   'state', case when q.completed_at is not null then case when q.assigned >= q.quantity then 'completed' else 'completed_assignment_missing' end
     when q.assigned >= q.quantity then 'filled' when q.fill >= q.quantity - q.assigned then 'available_to_fill' else 'open' end) || collection.requirement_label(q.r), q.container_id
 from (select r as r, r.id, r.quantity, r.position, r.completed_at, r.suggestion, r.language, r.rarity_policy, r.finish_id, r.subject_id, c.id as container_id, c.name as cname, c.kind, c.revision,
    x.assigned, least(greatest(r.quantity - x.assigned, 0), coalesce(p.covered, 0))::integer as fill, p.ambiguous as amb
  from collection.requirement r join collection.container c on c.id = r.container_id
  cross join lateral (select coalesce(sum(a.quantity), 0)::integer as assigned from collection.assignment a where a.requirement_id = r.id) x
  left join pg_temp._workspace_plan p on p.id = r.id
  where c.collection_id = v_list.collection_id and c.game_id = v_list.game_id and c.active) q;

 select coalesce(jsonb_agg(row order by sort_key), '[]') into v_standalone from (select row, sort_key from pg_temp._workspace_rows where section = 'standalone' order by sort_key limit v_limit) x;
 select coalesce(jsonb_agg(row order by sort_key), '[]') into v_linked from (select row, sort_key from pg_temp._workspace_rows where section = 'linked' order by sort_key offset v_offset limit v_limit) x;
 select coalesce(jsonb_agg(row order by sort_key), '[]') into v_completed from (select row, sort_key from pg_temp._workspace_rows where section = 'completed' order by sort_key limit v_limit) x;
 select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'kind', c.kind, 'revision', c.revision,
   'slots', coalesce(t.slots, 0), 'filled', coalesce(t.filled, 0), 'availableToFill', coalesce(t.fill, 0), 'mustAcquire', coalesce(t.acquire, 0), 'completed', coalesce(t.done, 0)) order by c.kind, c.name), '[]') into v_containers
 from collection.container c left join (select container_id, count(*)::integer slots, count(*) filter (where row->>'state' in ('filled', 'completed'))::integer filled,
   sum((row->>'availableToFill')::integer)::integer fill, sum((row->>'mustAcquire')::integer)::integer acquire, count(*) filter (where section = 'completed')::integer done
   from pg_temp._workspace_rows where container_id is not null group by container_id) t on t.container_id = c.id
 where c.collection_id = v_list.collection_id and c.game_id = v_list.game_id and c.active;
 return jsonb_build_object('listId', v_list.id, 'collectionId', v_list.collection_id, 'gameId', v_list.game_id, 'reservationsEnabled', v_enabled,
  'standalone', v_standalone, 'linked', v_linked, 'completed', v_completed, 'containers', v_containers, 'linkedTotal', (select count(*) from pg_temp._workspace_rows where section = 'linked'),
  'totals', jsonb_build_object(
   'standaloneMissing', coalesce((select sum((row->>'missing')::integer) from pg_temp._workspace_rows where section = 'standalone' and row->>'mode' = 'need'), 0),
   'linkedMustAcquire', coalesce((select sum((row->>'mustAcquire')::integer) from pg_temp._workspace_rows where section = 'linked'), 0),
   'linkedAvailableToFill', coalesce((select sum((row->>'availableToFill')::integer) from pg_temp._workspace_rows where section = 'linked'), 0),
   'readyToComplete', (select count(*) from pg_temp._workspace_rows where row->>'state' = 'ready_to_complete'),
   'completedWithWarning', (select count(*) from pg_temp._workspace_rows where section = 'completed' and row->>'state' in ('completed_coverage_lost', 'completed_assignment_missing'))));
end;
$$;

revoke all on all functions in schema collection from public, anon, authenticated;
revoke all on function catalog.card_suitability_of(uuid) from public, anon, authenticated;
revoke all on function public.collection_binder_create(uuid, text, text, integer, text, text, uuid), public.collection_binder_save(uuid, bigint, uuid, jsonb),
 public.collection_container_get(uuid, integer, integer), public.collection_containers(uuid), public.app_features(), public.collection_list_mine(),
 public.collection_candidates(uuid, boolean, integer, integer), public.wishlist_linked_hunt(uuid, uuid, integer, integer), public.wishlist_workspace(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.collection_binder_create(uuid, text, text, integer, text, text, uuid), public.collection_binder_save(uuid, bigint, uuid, jsonb),
 public.collection_container_get(uuid, integer, integer), public.collection_containers(uuid), public.app_features(), public.collection_list_mine(),
 public.collection_candidates(uuid, boolean, integer, integer), public.wishlist_linked_hunt(uuid, uuid, integer, integer), public.wishlist_workspace(uuid, integer, integer) to authenticated;

notify pgrst, 'reload schema';
commit;
