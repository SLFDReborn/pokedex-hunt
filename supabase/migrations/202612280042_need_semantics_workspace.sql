-- Need semantics, shared-pool coverage, sticky completion and the wishlist workspace (Phase 3a of docs/POKEDEX_HUNT_PLAN.md). Apply after 041.
-- Additive and inert until used: new columns default to "no constraint", the shared coverage pool only replaces the per-want count in Hunt while
-- collection.feature 'reservations' is enabled, and nothing here moves data. The cutover (one collection per game, one wishlist per collection,
-- Upgrade -> Need, collection roles as the only authority, gating the legacy writers) is Phase 3b and needs the reviewed dry-run report.
--  * wishlist.want gains language, rarity_policy, use_available (Collect) and a sticky manual completion. Constraints are persisted on the want,
--    not only on the Hunt screen. Hunt honours them (a persisted language replaces the browsing language) and skips completed wants.
--  * One matcher core (collection.match_core) serves requirements (copy_matches) and wants (wishlist.want_matches).
--  * collection.coverage_plan: ONE pool of available copies (owned - reserved) shared by the unfilled requirements of active containers and the
--    standalone Needs of the collection, exact demands first, containers before standalone Needs, ambiguous alternatives flagged.
--  * wishlist_workspace(list): standalone and linked rows with required / covered / available-to-fill / must-acquire and their state.
begin;

-- ---------------------------------------------------------------- want constraints and completion
alter table wishlist.want
 add column language text check (language is null or language ~ '^[a-z]{2}(-[A-Za-z]{2,4})?$'),
 add column rarity_policy text not null default 'any' check (rarity_policy in ('any', 'normal', 'special')),
 add column use_available boolean not null default false,
 add column completed_at timestamptz,
 add column completed_by uuid references auth.users(id) on delete set null;

create or replace function wishlist.want_json(p_want wishlist.want) returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('id', p_want.id, 'mode', p_want.mode, 'kind', p_want.target_kind, 'cardId', p_want.card_id, 'subjectId', p_want.subject_id,
  'traitId', p_want.trait_id, 'setId', p_want.set_id, 'finish', wishlist.finish_code(p_want.finish_id), 'quantity', p_want.quantity,
  'version', p_want.version, 'quantityVersion', p_want.quantity_version, 'updatedAt', p_want.updated_at,
  'language', p_want.language, 'rarityPolicy', p_want.rarity_policy, 'useAvailable', p_want.use_available, 'completedAt', p_want.completed_at);
$$;

-- ---------------------------------------------------------------- one matcher core
-- Mirrors copyMatches in scripts/binder-reference.mjs. p_variants: 'family' also accepts the same-art printings of an exact card.
create function collection.match_core(p_game text, p_target_kind text, p_card_id uuid, p_subject_id uuid, p_language text, p_finish_id smallint,
 p_policy text, p_variants text, p_card uuid, p_finish smallint) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare c catalog.card%rowtype; v_code text; v_suit text;
begin
 select * into c from catalog.card k where k.id = p_card;
 if not found or c.game_id <> p_game then return false; end if;
 select f.code into v_code from catalog.card_finish cf join catalog.finish f on f.id = cf.finish_id where cf.card_id = p_card and cf.finish_id = p_finish;
 if not found then return false; end if;
 if p_language is not null and p_language <> c.language then return false; end if;
 if p_finish_id is not null and p_finish_id <> p_finish then return false; end if;
 if p_target_kind = 'card' then
  if c.id <> p_card_id and not (p_variants = 'family' and c.family_id is not null and c.family_id = (select k.family_id from catalog.card k where k.id = p_card_id)) then return false; end if;
 elsif p_target_kind = 'subject' then
  if not exists (select 1 from catalog.card_subject cs where cs.card_id = c.id and cs.subject_id = p_subject_id) then return false; end if;
 else
  return false;
 end if;
 if p_policy = 'any' then return true; end if;
 v_suit := catalog.card_suitability_of(c.id);
 if p_policy = 'normal' then return v_suit = 'suitable' and (p_game <> 'pokemon' or v_code in ('normal', 'reverse', 'holo')); end if;
 return v_suit = 'special';
end;
$$;

create or replace function collection.copy_matches(p_requirement_id uuid, p_card_id uuid, p_finish_id smallint) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare r collection.requirement%rowtype; v_game text;
begin
 select * into r from collection.requirement q where q.id = p_requirement_id;
 if not found then return false; end if;
 select ct.game_id into v_game from collection.container ct where ct.id = r.container_id;
 return collection.match_core(v_game, r.target_kind, r.card_id, r.subject_id, r.language, r.finish_id, r.rarity_policy, r.variants, p_card_id, p_finish_id);
end;
$$;

-- Same rule for a standalone want; a grouped list accepts same-art printings of an exact card. Trait and set wants are Collect-only and never match here.
create function wishlist.want_matches(p_want_id uuid, p_card_id uuid, p_finish_id smallint) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare w wishlist.want%rowtype; l wishlist.list%rowtype;
begin
 select * into w from wishlist.want x where x.id = p_want_id;
 if not found then return false; end if;
 select * into l from wishlist.list y where y.id = w.list_id;
 return collection.match_core(l.game_id, w.target_kind, w.card_id, w.subject_id, w.language, w.finish_id, w.rarity_policy,
  case when l.variants = 'grouped' then 'family' else 'exact' end, p_card_id, p_finish_id);
end;
$$;

-- Matching copies one want could use on its own: owned - reserved by active containers, no sharing with other demands. A completed want
-- still reports this, so a lost coverage can be shown.
create function wishlist.want_available(p_want_id uuid) returns integer
language sql stable security definer set search_path = '' as $$
 select coalesce(sum(greatest(i.quantity - collection.reserved(l.collection_id, i.card_id, i.finish_id), 0)), 0)::integer
 from wishlist.want w join wishlist.list l on l.id = w.list_id
 join collection.item i on i.collection_id = l.collection_id and i.quantity > 0
  and ((w.target_kind = 'card' and (i.card_id = w.card_id or (l.variants = 'grouped' and exists
        (select 1 from catalog.card a join catalog.card b on b.family_id = a.family_id where a.id = w.card_id and b.id = i.card_id))))
    or (w.target_kind = 'subject' and exists (select 1 from catalog.card_subject cs where cs.card_id = i.card_id and cs.subject_id = w.subject_id)))
 where w.id = p_want_id and w.target_kind in ('card', 'subject') and wishlist.want_matches(w.id, i.card_id, i.finish_id);
$$;

-- ---------------------------------------------------------------- the shared coverage pool
-- One pool of available copies per collection (owned - reserved by active containers). Demands: the unfilled, uncompleted requirements of ACTIVE
-- containers, then the standalone Needs of every list linked to the collection. Exact (single-candidate) demands go first, then containers before
-- standalone Needs, then stored order. A wider demand takes from the copy with most left and is flagged ambiguous when several could serve it.
-- Reference: planCoverage in scripts/binder-reference.mjs. A preview only: explicit assignments remain the only reservations.
create function collection.coverage_plan(p_collection_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
 v_d record; v_k jsonb; v_left jsonb := '{}'; v_key text; v_avail integer; v_need integer; v_take integer; v_usable text[]; v_best text; v_best_n integer;
 v_ambiguous boolean; v_out jsonb := '[]';
begin
 for v_d in
  select * from (
   select 'requirement'::text as source, r.id, 0 as class, r.position as pos, r.quantity - s.assigned as outstanding,
    coalesce((select jsonb_agg(jsonb_build_object('card', i.card_id, 'finish', i.finish_id) order by i.card_id, i.finish_id)
     from collection.item i
     where i.collection_id = p_collection_id and i.quantity > 0
      and ((r.target_kind = 'card' and (i.card_id = r.card_id or r.variants = 'family'))
        or (r.target_kind = 'subject' and exists (select 1 from catalog.card_subject cs where cs.card_id = i.card_id and cs.subject_id = r.subject_id)))
      and collection.copy_matches(r.id, i.card_id, i.finish_id)), '[]'::jsonb) as keys
   from collection.requirement r join collection.container c on c.id = r.container_id
   cross join lateral (select coalesce(sum(a.quantity), 0)::integer as assigned from collection.assignment a where a.requirement_id = r.id) s
   where c.collection_id = p_collection_id and c.active and r.completed_at is null and r.quantity > s.assigned
   union all
   select 'want', w.id, 1, 0, w.quantity,
    coalesce((select jsonb_agg(jsonb_build_object('card', i.card_id, 'finish', i.finish_id) order by i.card_id, i.finish_id)
     from collection.item i
     where i.collection_id = p_collection_id and i.quantity > 0
      and ((w.target_kind = 'card' and (i.card_id = w.card_id or l.variants = 'grouped'))
        or (w.target_kind = 'subject' and exists (select 1 from catalog.card_subject cs where cs.card_id = i.card_id and cs.subject_id = w.subject_id)))
      and wishlist.want_matches(w.id, i.card_id, i.finish_id)), '[]'::jsonb)
   from wishlist.want w join wishlist.list l on l.id = w.list_id
   where l.collection_id = p_collection_id and w.mode = 'need' and w.quantity > 0 and w.completed_at is null and w.target_kind in ('card', 'subject')) x
  order by (case when jsonb_array_length(x.keys) = 1 then 0 else 1 end), x.class, x.pos, x.id
 loop
  v_need := v_d.outstanding;
  for v_k in select value from jsonb_array_elements(v_d.keys) loop
   v_key := (v_k->>'card') || '|' || (v_k->>'finish');
   if not v_left ? v_key then
    v_avail := greatest(collection.owned(p_collection_id, (v_k->>'card')::uuid, (v_k->>'finish')::smallint)
     - collection.reserved(p_collection_id, (v_k->>'card')::uuid, (v_k->>'finish')::smallint), 0);
    v_left := jsonb_set(v_left, array[v_key], to_jsonb(v_avail));
   end if;
  end loop;
  select array_agg(((k->>'card') || '|' || (k->>'finish')) order by ((k->>'card') || '|' || (k->>'finish'))) into v_usable
   from jsonb_array_elements(v_d.keys) k where (v_left->>((k->>'card') || '|' || (k->>'finish')))::integer > 0;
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
   if v_best_n - v_take = 0 then v_usable := array_remove(v_usable, v_best); end if;
  end loop;
  v_out := v_out || jsonb_build_object('source', v_d.source, 'id', v_d.id, 'outstanding', v_d.outstanding, 'covered', v_d.outstanding - v_need, 'ambiguous', v_ambiguous);
 end loop;
 return jsonb_build_object('demands', v_out);
end;
$$;

-- Standalone Needs only (what Hunt needs). Empty while reservations are not enabled, so the legacy per-want count stays in force.
create function collection.coverage_wants(p_collection_id uuid) returns table (want_id uuid, covered integer)
language sql stable security definer set search_path = '' as $$
 select (d->>'id')::uuid, (d->>'covered')::integer
 from jsonb_array_elements(case when collection.reservations_enabled() and p_collection_id is not null then collection.coverage_plan(p_collection_id)->'demands' else '[]'::jsonb end) d
 where d->>'source' = 'want';
$$;

-- What a want counts towards its quantity: the shared pool when reservations are enabled, otherwise the copies it could use on its own.
create function wishlist.want_covered(p_want_id uuid) returns integer
language sql stable security definer set search_path = '' as $$
 select case when collection.reservations_enabled()
  then coalesce((select cw.covered from wishlist.want w join wishlist.list l on l.id = w.list_id cross join lateral collection.coverage_wants(l.collection_id) cw
   where w.id = p_want_id and cw.want_id = w.id), 0)
  else wishlist.want_available(p_want_id) end;
$$;

-- ---------------------------------------------------------------- Hunt
-- Same output as before. Differences: completed wants are skipped; a persisted language replaces the browsing language for subject, trait and set
-- expansions; a persisted rarity policy filters candidates; Collect with use_available hides a printing only while an AVAILABLE copy exists; and a Need
-- counts its coverage from the shared pool when reservations are enabled (the copies the want could use on its own otherwise).
create or replace function wishlist.hunt_matches(p_list_ids uuid[], p_language text) returns table (list_id uuid, want_id uuid, card_id uuid, mode text, kind text,
 finish_id smallint, quantity integer, remaining integer)
language sql stable security definer set search_path = '' as $$
 with lists as (
  select l.id, l.collection_id, l.variants from wishlist.list l join wishlist.member m on m.list_id = l.id and m.user_id = auth.uid()
  where p_list_ids is null or l.id = any(p_list_ids)
 ), plans as materialized (
  select cw.want_id, cw.covered from (select distinct x.collection_id from lists x where x.collection_id is not null) c cross join lateral collection.coverage_wants(c.collection_id) cw
 ), wants as (
  select w.*, l.collection_id, l.variants,
   case when w.mode = 'need' then w.quantity - case when collection.reservations_enabled() then coalesce((select p.covered from plans p where p.want_id = w.id), 0)
     else wishlist.want_available(w.id) end else w.quantity end as left_to_find
  from wishlist.want w join lists l on l.id = w.list_id
  where w.mode is not null and w.completed_at is null and (w.mode = 'collect' and l.collection_id is not null or w.mode in ('need', 'upgrade') and w.quantity > 0)
 ), open_wants as (
  select * from wants w where w.mode <> 'need' or w.left_to_find > 0
 ), candidates as (
  select w.list_id, w.id as want_id, w.card_id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, w.left_to_find, w.variants, w.rarity_policy, w.use_available
  from open_wants w where w.target_kind = 'card'
  union all
  select w.list_id, w.id, b.id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, w.left_to_find, w.variants, w.rarity_policy, w.use_available
  from open_wants w join catalog.card a on a.id = w.card_id join catalog.card b on b.family_id = a.family_id and b.id <> a.id
  where w.target_kind = 'card' and w.variants = 'grouped'
   and (w.finish_id is null or exists (select 1 from catalog.card_finish cf where cf.card_id = b.id and cf.finish_id = w.finish_id and cf.listed))
  union all
  select w.list_id, w.id, c.id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, w.left_to_find, w.variants, w.rarity_policy, w.use_available
  from open_wants w join catalog.card_subject cs on cs.subject_id = w.subject_id join catalog.card c on c.id = cs.card_id and c.language = coalesce(w.language, p_language) and c.source_listed
  where w.target_kind = 'subject'
  union all
  select w.list_id, w.id, c.id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, w.left_to_find, w.variants, w.rarity_policy, w.use_available
  from open_wants w join catalog.card_trait ct on ct.trait_id = w.trait_id join catalog.card c on c.id = ct.card_id and c.language = coalesce(w.language, p_language) and c.source_listed
  where w.target_kind = 'trait'
  union all
  select w.list_id, w.id, c.id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, w.left_to_find, w.variants, w.rarity_policy, w.use_available
  from open_wants w join catalog.card c on c.set_id = w.set_id and c.source_listed and (w.language is null or c.language = w.language)
  where w.target_kind = 'set'
 )
 select k.list_id, k.want_id, k.card_id, k.mode, k.target_kind, k.finish_id, k.quantity,
  case k.mode when 'collect' then 1 else k.left_to_find end
 from candidates k
 where (k.finish_id is null or k.target_kind = 'card'
        or exists (select 1 from catalog.card_finish cf where cf.card_id = k.card_id and cf.finish_id = k.finish_id and cf.listed))
  and (k.rarity_policy = 'any' or catalog.card_suitability_of(k.card_id) = case k.rarity_policy when 'normal' then 'suitable' else 'special' end)
  and (k.mode <> 'collect' or not exists (select 1 from collection.item i where i.collection_id = k.collection_id and i.quantity > 0
   and i.quantity > case when k.use_available then collection.reserved(k.collection_id, i.card_id, i.finish_id) else 0 end
   and (k.finish_id is null or i.finish_id = k.finish_id)
   and (i.card_id = k.card_id or (k.variants = 'grouped' and exists (select 1 from catalog.card a join catalog.card b on b.family_id = a.family_id
    where a.id = k.card_id and b.id = i.card_id)))));
$$;

-- "Got it" counts what is left through the same coverage rule as Hunt.
create or replace function wishlist.apply_found(p_want_id uuid, p_card_id uuid, p_finish_id smallint, p_operation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_want wishlist.want%rowtype; v_list wishlist.list%rowtype; v_finish text; v_added boolean := false; v_remaining integer;
begin
 select * into v_want from wishlist.want w where w.id = p_want_id for update;
 select * into v_list from wishlist.list l where l.id = v_want.list_id;
 if v_list.collection_id is not null and collection.permission(v_list.collection_id) = 'owner' then
  select f.code into v_finish from catalog.finish f where f.id = coalesce(p_finish_id, v_want.finish_id,
   (select cf.finish_id from catalog.card_finish cf where cf.card_id = p_card_id and cf.listed order by cf.finish_id limit 1));
  if v_finish is null then raise check_violation using message = 'This card has no finish to add'; end if;
  perform public.collection_adjust_item(v_list.collection_id, p_card_id, v_finish, 1, p_operation_id);
  v_added := true;
 end if;
 if v_want.mode = 'upgrade' or (v_want.mode = 'need' and not v_added) then
  update wishlist.want w set quantity = w.quantity - 1, mode = case when w.quantity = 1 then null else w.mode end,
   quantity_version = w.quantity_version + 1, version = w.version + case when w.quantity = 1 then 1 else 0 end, updated_at = now()
  where w.id = v_want.id returning w.quantity into v_remaining;
 elsif v_want.mode = 'need' then
  v_remaining := greatest(v_want.quantity - wishlist.want_covered(v_want.id), 0);
 end if;
 return jsonb_build_object('addedToCollection', v_added, 'finish', v_finish, 'remaining', v_remaining);
end;
$$;

-- ---------------------------------------------------------------- constraints and completion
create function public.wishlist_set_want_constraints(p_list_id uuid, p_want_id uuid, p_expected_version bigint, p_language text, p_rarity_policy text,
 p_use_available boolean, p_operation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_request jsonb; v_prev wishlist.operation%rowtype; v_row wishlist.want%rowtype; v_language text := nullif(btrim(coalesce(p_language, '')), ''); v_result jsonb;
begin
 if p_operation_id is null or p_want_id is null then raise check_violation using message = 'Operation ID is required'; end if;
 if p_expected_version is null or p_expected_version < 1 then raise check_violation using message = 'Invalid expected version'; end if;
 if coalesce(p_rarity_policy, 'any') not in ('any', 'normal', 'special') then raise check_violation using message = 'Invalid rarity policy'; end if;
 if v_language is not null and not exists (select 1 from catalog.language l where l.code = v_language) then raise check_violation using message = 'Unknown language'; end if;
 perform wishlist.lock_write(p_list_id, p_operation_id);
 v_request := jsonb_build_object('want', p_want_id, 'expectedVersion', p_expected_version, 'language', v_language, 'rarityPolicy', coalesce(p_rarity_policy, 'any'),
  'useAvailable', coalesce(p_use_available, false));
 select * into v_prev from wishlist.operation o where o.operation_id = p_operation_id;
 if found then
  if v_prev.list_id <> p_list_id or v_prev.user_id <> auth.uid() or v_prev.kind <> 'set-constraints' or v_prev.request <> v_request then
   raise integrity_constraint_violation using message = 'Operation ID was already used for a different request';
  end if;
  return v_prev.result;
 end if;
 select * into v_row from wishlist.want w where w.id = p_want_id and w.list_id = p_list_id for update;
 if not found or v_row.mode is null then raise check_violation using message = 'This want no longer exists'; end if;
 if v_row.version <> p_expected_version then raise serialization_failure using message = 'Want version conflict'; end if;
 if v_row.target_kind = 'card' and v_language is not null then raise check_violation using message = 'An exact card already has its language'; end if;
 if coalesce(p_use_available, false) and v_row.mode <> 'collect' then raise check_violation using message = 'Only Collect can use available copies'; end if;
 update wishlist.want w set language = v_language, rarity_policy = coalesce(p_rarity_policy, 'any'), use_available = coalesce(p_use_available, false),
  version = w.version + 1, updated_at = now() where w.id = v_row.id returning * into v_row;
 v_result := wishlist.want_json(v_row);
 insert into wishlist.operation(operation_id, list_id, user_id, kind, request, result) values (p_operation_id, p_list_id, auth.uid(), 'set-constraints', v_request, v_result);
 return v_result;
end;
$$;

-- Sticky manual completion of a standalone Need ('want', compared with the want's version) or of a linked requirement ('requirement', compared with its
-- container's revision). It never adds, assigns or removes a copy; losing coverage later does not reopen it.
create function public.wishlist_set_completed(p_source text, p_id uuid, p_completed boolean, p_expected_version bigint, p_operation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_list uuid; v_collection uuid; v_request jsonb; v_prev wishlist.operation%rowtype; v_row wishlist.want%rowtype; v_container collection.container%rowtype; v_result jsonb;
begin
 if p_operation_id is null or p_id is null or p_completed is null then raise check_violation using message = 'Invalid request'; end if;
 if p_expected_version is null or p_expected_version < 1 then raise check_violation using message = 'Invalid expected version'; end if;
 v_request := jsonb_build_object('source', p_source, 'id', p_id, 'completed', p_completed, 'expected', p_expected_version);
 if p_source = 'want' then
  select w.list_id into v_list from wishlist.want w where w.id = p_id;
  if not found then raise insufficient_privilege using message = 'This want is unavailable'; end if;
  perform wishlist.lock_write(v_list, p_operation_id);
  select * into v_prev from wishlist.operation o where o.operation_id = p_operation_id;
  if found then
   if v_prev.list_id <> v_list or v_prev.user_id <> auth.uid() or v_prev.kind <> 'set-completed' or v_prev.request <> v_request then
    raise integrity_constraint_violation using message = 'Operation ID was already used for a different request';
   end if;
   return v_prev.result;
  end if;
  select * into v_row from wishlist.want w where w.id = p_id and w.list_id = v_list for update;
  if not found or v_row.mode is null then raise check_violation using message = 'This want no longer exists'; end if;
  if v_row.version <> p_expected_version then raise serialization_failure using message = 'Want version conflict'; end if;
  update wishlist.want w set completed_at = case when p_completed then now() end, completed_by = case when p_completed then auth.uid() end,
   version = w.version + 1, updated_at = now() where w.id = v_row.id returning * into v_row;
  v_result := jsonb_build_object('source', 'want', 'id', v_row.id, 'completedAt', v_row.completed_at, 'version', v_row.version);
  insert into wishlist.operation(operation_id, list_id, user_id, kind, request, result) values (p_operation_id, v_list, auth.uid(), 'set-completed', v_request, v_result);
  return v_result;
 elsif p_source = 'requirement' then
  select c.collection_id into v_collection from collection.requirement r join collection.container c on c.id = r.container_id where r.id = p_id;
  if not found then raise insufficient_privilege using message = 'This requirement is unavailable'; end if;
  perform collection.lock_write(v_collection, p_operation_id);
  v_result := collection.replay(v_collection, p_operation_id, 'set-completed', v_request);
  if v_result is not null then return v_result; end if;
  select c.* into v_container from collection.requirement r join collection.container c on c.id = r.container_id where r.id = p_id;
  if not found then raise check_violation using message = 'This requirement no longer exists'; end if;
  if v_container.revision <> p_expected_version then raise serialization_failure using message = 'This deck changed elsewhere. Refresh and review your edit again'; end if;
  update collection.requirement set completed_at = case when p_completed then now() end, completed_by = case when p_completed then auth.uid() end where id = p_id;
  update collection.container set revision = revision + 1, updated_at = now() where id = v_container.id returning * into v_container;
  return collection.remember(v_collection, p_operation_id, 'set-completed', v_request,
   jsonb_build_object('source', 'requirement', 'id', p_id, 'completed', p_completed, 'revision', v_container.revision));
 end if;
 raise check_violation using message = 'Unknown source';
end;
$$;

-- ---------------------------------------------------------------- the workspace
create function collection.requirement_label(p_requirement collection.requirement) returns jsonb
language sql stable security definer set search_path = '' as $$
 select coalesce(case p_requirement.target_kind
  when 'card' then (select jsonb_build_object('label', c.name, 'detail', s.code || ' · ' || c.collector_number, 'image', c.image_url)
   from catalog.card c join catalog.card_set s on s.id = c.set_id where c.id = p_requirement.card_id)
  else (select jsonb_build_object('label', coalesce(sl.name, sub.name), 'detail', case sub.kind when 'species' then 'Species' else 'Character' end)
   from catalog.subject sub left join catalog.subject_label sl on sl.subject_id = sub.id and sl.language = 'en' where sub.id = p_requirement.subject_id) end, '{}'::jsonb);
$$;

-- Everything a wishlist screen shows, for any member. Standalone rows are the list's wants; linked rows are the unfilled and filled requirements of the
-- ACTIVE decks and binders of its collection (same game). Coverage comes from the shared pool; with reservations off it is what each want could use on its own.
create function public.wishlist_workspace(p_list_id uuid, p_limit integer default 500) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_list wishlist.list%rowtype; v_limit integer := least(greatest(coalesce(p_limit, 500), 1), 1000); v_plan jsonb := '{"demands": []}'; v_enabled boolean := collection.reservations_enabled();
 v_standalone jsonb; v_linked jsonb; v_completed jsonb;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a list'; end if;
 select * into v_list from wishlist.list l where l.id = p_list_id;
 if not found or wishlist.permission(p_list_id) is null then raise insufficient_privilege using message = 'This list is unavailable'; end if;
 if v_list.collection_id is not null and v_enabled then v_plan := collection.coverage_plan(v_list.collection_id); end if;
 create temporary table if not exists _workspace_plan (id uuid, covered integer, ambiguous boolean) on commit drop;
 truncate pg_temp._workspace_plan;
 insert into pg_temp._workspace_plan select (d->>'id')::uuid, (d->>'covered')::integer, (d->>'ambiguous')::boolean from jsonb_array_elements(v_plan->'demands') d;

 create temporary table if not exists _workspace_rows (section text, sort_key text, row jsonb, mine boolean) on commit drop;
 truncate pg_temp._workspace_rows;
 insert into pg_temp._workspace_rows
 select case when s.completed_at is not null then 'completed' else 'standalone' end, s.target_kind || s.updated_at::text || s.id::text,
  wishlist.want_json(s.w) || wishlist.want_label(s.w) || jsonb_build_object('source', 'want', 'covered', s.covered, 'missing', greatest(s.quantity - s.covered, 0), 'ambiguous', coalesce(s.amb, false),
   'state', case when s.mode <> 'need' then s.mode when s.completed_at is not null then case when s.covered >= s.quantity then 'completed' else 'completed_coverage_lost' end
     when s.covered >= s.quantity then 'ready_to_complete' else 'open' end), true
 from (select w as w, w.id, w.mode, w.quantity, w.completed_at, w.target_kind, w.updated_at, case when w.mode <> 'need' then null
    when w.completed_at is not null or not v_enabled then wishlist.want_available(w.id)
    else coalesce((select p.covered from pg_temp._workspace_plan p where p.id = w.id), 0) end as covered,
   (select p.ambiguous from pg_temp._workspace_plan p where p.id = w.id) as amb
  from wishlist.want w where w.list_id = p_list_id and w.mode is not null) s;
 insert into pg_temp._workspace_rows
 select case when q.completed_at is not null then 'completed' else 'linked' end, q.cname || q.id::text,
  jsonb_build_object('source', 'requirement', 'id', q.id, 'containerId', q.container_id, 'containerName', q.cname, 'containerKind', q.kind, 'containerRevision', q.revision,
   'required', q.quantity, 'assigned', q.assigned, 'missing', greatest(q.quantity - q.assigned, 0), 'availableToFill', q.fill,
   'mustAcquire', greatest(q.quantity - q.assigned, 0) - q.fill, 'ambiguous', coalesce(q.amb, false), 'completedAt', q.completed_at, 'suggestion', q.suggestion,
   'language', q.language, 'rarityPolicy', q.rarity_policy, 'finish', wishlist.finish_code(q.finish_id),
   'state', case when q.completed_at is not null then case when q.assigned >= q.quantity then 'completed' else 'completed_assignment_missing' end
     when q.assigned >= q.quantity then 'filled' when q.fill >= q.quantity - q.assigned then 'available_to_fill' else 'open' end) || collection.requirement_label(q.r), false
 from (select r as r, r.id, r.quantity, r.completed_at, r.suggestion, r.language, r.rarity_policy, r.finish_id, c.id as container_id, c.name as cname, c.kind, c.revision,
    (select coalesce(sum(a.quantity), 0) from collection.assignment a where a.requirement_id = r.id)::integer as assigned,
    least(greatest(r.quantity - (select coalesce(sum(a.quantity), 0) from collection.assignment a where a.requirement_id = r.id), 0),
     coalesce((select p.covered from pg_temp._workspace_plan p where p.id = r.id), 0))::integer as fill,
    (select p.ambiguous from pg_temp._workspace_plan p where p.id = r.id) as amb
  from collection.requirement r join collection.container c on c.id = r.container_id
  where c.collection_id = v_list.collection_id and c.game_id = v_list.game_id and c.active) q;

 select coalesce(jsonb_agg(row order by sort_key), '[]') into v_standalone from (select row, sort_key from pg_temp._workspace_rows where section = 'standalone' order by sort_key limit v_limit) x;
 select coalesce(jsonb_agg(row order by sort_key), '[]') into v_linked from (select row, sort_key from pg_temp._workspace_rows where section = 'linked' order by sort_key limit v_limit) x;
 select coalesce(jsonb_agg(row order by sort_key), '[]') into v_completed from (select row, sort_key from pg_temp._workspace_rows where section = 'completed' order by sort_key limit v_limit) x;
 return jsonb_build_object('listId', v_list.id, 'collectionId', v_list.collection_id, 'gameId', v_list.game_id, 'reservationsEnabled', v_enabled,
  'standalone', v_standalone, 'linked', v_linked, 'completed', v_completed,
  'totals', jsonb_build_object(
   'standaloneMissing', coalesce((select sum((row->>'missing')::integer) from pg_temp._workspace_rows where section = 'standalone' and row->>'mode' = 'need'), 0),
   'linkedMustAcquire', coalesce((select sum((row->>'mustAcquire')::integer) from pg_temp._workspace_rows where section = 'linked'), 0),
   'linkedAvailableToFill', coalesce((select sum((row->>'availableToFill')::integer) from pg_temp._workspace_rows where section = 'linked'), 0),
   'readyToComplete', (select count(*) from pg_temp._workspace_rows where row->>'state' = 'ready_to_complete'),
   'completedWithWarning', (select count(*) from pg_temp._workspace_rows where section = 'completed' and row->>'state' in ('completed_coverage_lost', 'completed_assignment_missing'))));
end;
$$;

revoke all on all functions in schema collection from public, anon, authenticated;
revoke all on all functions in schema wishlist from public, anon, authenticated;
revoke all on function public.wishlist_set_want_constraints(uuid, uuid, bigint, text, text, boolean, uuid), public.wishlist_set_completed(text, uuid, boolean, bigint, uuid),
 public.wishlist_workspace(uuid, integer) from public, anon, authenticated;
grant execute on function public.wishlist_set_want_constraints(uuid, uuid, bigint, text, text, boolean, uuid), public.wishlist_set_completed(text, uuid, boolean, bigint, uuid),
 public.wishlist_workspace(uuid, integer) to authenticated;

notify pgrst, 'reload schema';
commit;
