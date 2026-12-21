-- Wishlist wants and Hunt API (phase 3e of docs/DATA_MODEL.md). Apply after 018. Additive: nothing in the app calls these yet.
-- Modes: need (satisfied once the linked collection holds a match), upgrade (always wanted until found) and collect
-- (every card in scope that the collection does not hold). Version rules match the legacy priority/quantity operations.
begin;

create function wishlist.finish_code(p_finish_id smallint) returns text
language sql stable security definer set search_path = '' as $$
 select f.code from catalog.finish f where f.id = p_finish_id;
$$;

create function wishlist.want_json(p_want wishlist.want) returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('id', p_want.id, 'mode', p_want.mode, 'kind', p_want.target_kind, 'cardId', p_want.card_id, 'subjectId', p_want.subject_id,
  'traitId', p_want.trait_id, 'setId', p_want.set_id, 'finish', wishlist.finish_code(p_want.finish_id), 'quantity', p_want.quantity,
  'version', p_want.version, 'quantityVersion', p_want.quantity_version, 'updatedAt', p_want.updated_at);
$$;

-- Validates a target {kind, id, finish} against the catalogue and resolves its finish within the target's game.
create function wishlist.resolve_target(p_target jsonb) returns table (kind text, card_id uuid, subject_id uuid, trait_id integer, set_id uuid, finish_id smallint)
language plpgsql stable security definer set search_path = '' as $$
declare
 v_kind text; v_id text; v_game text; v_finish text; v_finish_id smallint; v_card uuid; v_subject uuid; v_trait integer; v_set uuid;
begin
 if jsonb_typeof(p_target) is distinct from 'object' then raise check_violation using message = 'Invalid want target'; end if;
 v_kind := p_target->>'kind'; v_id := coalesce(p_target->>'id', ''); v_finish := nullif(btrim(coalesce(p_target->>'finish', '')), '');
 if v_kind in ('card', 'subject', 'set') and v_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise check_violation using message = 'Invalid want target'; end if;
 if v_kind = 'card' then
  v_card := v_id::uuid; select c.game_id into v_game from catalog.card c where c.id = v_card;
  if not found then raise check_violation using message = 'Unknown card'; end if;
 elsif v_kind = 'subject' then
  v_subject := v_id::uuid; select s.game_id into v_game from catalog.subject s where s.id = v_subject;
  if not found then raise check_violation using message = 'Unknown subject'; end if;
 elsif v_kind = 'set' then
  v_set := v_id::uuid; select s.game_id into v_game from catalog.card_set s where s.id = v_set;
  if not found then raise check_violation using message = 'Unknown set'; end if;
 elsif v_kind = 'trait' then
  if v_id !~ '^[0-9]{1,9}$' then raise check_violation using message = 'Invalid want target'; end if;
  v_trait := v_id::integer; select tt.game_id into v_game from catalog.trait t join catalog.trait_type tt on tt.id = t.trait_type_id where t.id = v_trait;
  if not found then raise check_violation using message = 'Unknown trait'; end if;
 else
  raise check_violation using message = 'Invalid want target';
 end if;
 if v_finish is not null then
  select f.id into v_finish_id from catalog.finish f where f.game_id = v_game and f.code = v_finish;
  if not found then raise check_violation using message = 'Unknown finish'; end if;
  if v_kind = 'card' and not exists (select 1 from catalog.card_finish cf where cf.card_id = v_card and cf.finish_id = v_finish_id)
   then raise check_violation using message = 'This card does not come in that finish'; end if;
 end if;
 return query select v_kind, v_card, v_subject, v_trait, v_set, v_finish_id;
end;
$$;

create function wishlist.target_json(p_kind text, p_card uuid, p_subject uuid, p_trait integer, p_set uuid, p_finish smallint) returns jsonb
language sql immutable set search_path = '' as $$
 select jsonb_build_object('kind', p_kind, 'id', coalesce(p_card::text, p_subject::text, p_trait::text, p_set::text), 'finish', p_finish);
$$;

-- Snapshot for any member: list details and every want row, including cleared ones (their versions matter to queued edits).
create function public.wishlist_get(p_list_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_permission text;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a list'; end if;
 v_permission := wishlist.permission(p_list_id);
 if v_permission is null then raise insufficient_privilege using message = 'This list is unavailable'; end if;
 return (select jsonb_build_object('id', l.id, 'name', l.name, 'marker', l.marker, 'permission', v_permission, 'collectionId', l.collection_id,
  'wants', coalesce((select jsonb_agg(wishlist.want_json(w) order by w.target_kind, w.updated_at, w.id) from wishlist.want w where w.list_id = l.id), '[]'::jsonb))
  from wishlist.list l where l.id = p_list_id);
end;
$$;

-- Choose the mode of one target with optimistic concurrency (expected version 0 creates the row). A null mode clears the want.
create function public.wishlist_set_want(p_list_id uuid, p_target jsonb, p_mode text, p_expected_version bigint, p_operation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_t record; v_request jsonb; v_prev wishlist.operation%rowtype; v_row wishlist.want%rowtype; v_quantity integer; v_result jsonb;
begin
 if p_operation_id is null then raise check_violation using message = 'Operation ID is required'; end if;
 if p_expected_version is null or p_expected_version < 0 then raise check_violation using message = 'Invalid expected version'; end if;
 if p_mode is not null and p_mode not in ('need', 'upgrade', 'collect') then raise check_violation using message = 'Invalid want mode'; end if;
 select * into v_t from wishlist.resolve_target(p_target);
 if p_mode is not null and not (v_t.kind = 'subject' or (v_t.kind = 'card' and p_mode in ('need', 'upgrade')) or (v_t.kind in ('trait', 'set') and p_mode = 'collect'))
  then raise check_violation using message = 'This target cannot use that mode'; end if;
 perform wishlist.lock_write(p_list_id, p_operation_id);
 v_request := jsonb_build_object('target', wishlist.target_json(v_t.kind, v_t.card_id, v_t.subject_id, v_t.trait_id, v_t.set_id, v_t.finish_id), 'mode', p_mode, 'expectedVersion', p_expected_version);
 select * into v_prev from wishlist.operation o where o.operation_id = p_operation_id;
 if found then
  if v_prev.list_id <> p_list_id or v_prev.user_id <> auth.uid() or v_prev.kind <> 'set-want' or v_prev.request <> v_request then
   raise integrity_constraint_violation using message = 'Operation ID was already used for a different request';
  end if;
  return v_prev.result;
 end if;
 if p_mode = 'collect' and (select l.collection_id from wishlist.list l where l.id = p_list_id) is null
  then raise check_violation using message = 'Link a collection to this list before collecting'; end if;

 select * into v_row from wishlist.want w where w.list_id = p_list_id and w.card_id is not distinct from v_t.card_id and w.subject_id is not distinct from v_t.subject_id
  and w.trait_id is not distinct from v_t.trait_id and w.set_id is not distinct from v_t.set_id and coalesce(w.finish_id, 0) = coalesce(v_t.finish_id, 0) for update;
 if not found then
  if p_expected_version <> 0 then raise serialization_failure using message = 'Want version conflict'; end if;
  insert into wishlist.want(list_id, mode, target_kind, card_id, subject_id, trait_id, set_id, finish_id, quantity)
  values (p_list_id, p_mode, v_t.kind, v_t.card_id, v_t.subject_id, v_t.trait_id, v_t.set_id, v_t.finish_id, case when p_mode in ('need', 'upgrade') then 1 else 0 end)
  returning * into v_row;
 else
  if v_row.version <> p_expected_version then raise serialization_failure using message = 'Want version conflict'; end if;
  v_quantity := case when p_mode in ('need', 'upgrade') then (case when v_row.quantity = 0 then 1 else v_row.quantity end) else 0 end;
  update wishlist.want w set mode = p_mode, quantity = v_quantity, version = w.version + 1,
   quantity_version = w.quantity_version + case when v_quantity <> w.quantity then 1 else 0 end, updated_at = now()
  where w.id = v_row.id returning * into v_row;
 end if;
 v_result := wishlist.want_json(v_row);
 insert into wishlist.operation(operation_id, list_id, user_id, kind, request, result) values (p_operation_id, p_list_id, auth.uid(), 'set-want', v_request, v_result);
 return v_result;
end;
$$;

-- Additive quantity change for need and upgrade wants. A quantity of zero clears the want; a positive delta on a cleared want
-- needs the mode to restore it with.
create function public.wishlist_adjust_want(p_list_id uuid, p_target jsonb, p_quantity_delta integer, p_revive_mode text, p_operation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_t record; v_request jsonb; v_prev wishlist.operation%rowtype; v_row wishlist.want%rowtype; v_quantity integer; v_mode text; v_result jsonb;
begin
 if p_operation_id is null then raise check_violation using message = 'Operation ID is required'; end if;
 if p_quantity_delta is null or p_quantity_delta = 0 or abs(p_quantity_delta) > 999 then raise check_violation using message = 'Invalid quantity adjustment'; end if;
 if p_revive_mode is not null and p_revive_mode not in ('need', 'upgrade') then raise check_violation using message = 'Invalid want mode'; end if;
 select * into v_t from wishlist.resolve_target(p_target);
 if v_t.kind in ('trait', 'set') then raise check_violation using message = 'This target has no quantity'; end if;
 perform wishlist.lock_write(p_list_id, p_operation_id);
 v_request := jsonb_build_object('target', wishlist.target_json(v_t.kind, v_t.card_id, v_t.subject_id, v_t.trait_id, v_t.set_id, v_t.finish_id), 'delta', p_quantity_delta, 'reviveMode', p_revive_mode);
 select * into v_prev from wishlist.operation o where o.operation_id = p_operation_id;
 if found then
  if v_prev.list_id <> p_list_id or v_prev.user_id <> auth.uid() or v_prev.kind <> 'adjust-want' or v_prev.request <> v_request then
   raise integrity_constraint_violation using message = 'Operation ID was already used for a different request';
  end if;
  return v_prev.result;
 end if;

 select * into v_row from wishlist.want w where w.list_id = p_list_id and w.card_id is not distinct from v_t.card_id and w.subject_id is not distinct from v_t.subject_id
  and w.finish_id is not distinct from v_t.finish_id for update;
 if not found then
  v_quantity := greatest(0, p_quantity_delta); v_mode := case when v_quantity = 0 then null else p_revive_mode end;
  if v_quantity > 0 and v_mode is null then raise check_violation using message = 'A mode is required for a new want'; end if;
  insert into wishlist.want(list_id, mode, target_kind, card_id, subject_id, finish_id, quantity)
  values (p_list_id, v_mode, v_t.kind, v_t.card_id, v_t.subject_id, v_t.finish_id, v_quantity) returning * into v_row;
 else
  if v_row.mode = 'collect' then raise check_violation using message = 'Collect wants have no quantity'; end if;
  v_quantity := least(999, greatest(0, v_row.quantity + p_quantity_delta));
  v_mode := case when v_quantity = 0 then null else coalesce(v_row.mode, p_revive_mode) end;
  if v_quantity > 0 and v_mode is null then raise check_violation using message = 'A mode is required to restore a want'; end if;
  update wishlist.want w set quantity = v_quantity, mode = v_mode, quantity_version = w.quantity_version + 1,
   version = w.version + case when w.mode is distinct from v_mode then 1 else 0 end, updated_at = now()
  where w.id = v_row.id returning * into v_row;
 end if;
 v_result := wishlist.want_json(v_row);
 insert into wishlist.operation(operation_id, list_id, user_id, kind, request, result) values (p_operation_id, p_list_id, auth.uid(), 'adjust-want', v_request, v_result);
 return v_result;
end;
$$;

-- Repeatable merge (DexTCG and similar imports): takes the larger quantity, keeps an existing mode and never lowers anything.
create function public.wishlist_import_card_wants(p_list_id uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_item jsonb; v_t record; v_row wishlist.want%rowtype; v_quantity integer; v_added integer := 0; v_increased integer := 0; v_unchanged integer := 0;
begin
 if jsonb_typeof(p_items) is distinct from 'array' then raise check_violation using message = 'Items must be an array'; end if;
 if jsonb_array_length(p_items) > 5000 then raise check_violation using message = 'Import at most 5,000 card wants at a time'; end if;
 if (select count(distinct (e->>'cardId', coalesce(e->>'finish', ''))) from jsonb_array_elements(p_items) e) <> jsonb_array_length(p_items)
  then raise check_violation using message = 'Combine duplicate card finishes before importing'; end if;
 perform wishlist.lock_write(p_list_id);
 for v_item in select e from jsonb_array_elements(p_items) e order by e->>'cardId', coalesce(e->>'finish', '') loop
  if coalesce(v_item->>'quantity', '') !~ '^[0-9]{1,3}$' or coalesce(v_item->>'mode', '') not in ('need', 'upgrade') or (v_item->>'quantity')::integer < 1
   then raise check_violation using message = 'Invalid quantity or mode'; end if;
  v_quantity := (v_item->>'quantity')::integer;
  select * into v_t from wishlist.resolve_target(jsonb_build_object('kind', 'card', 'id', v_item->>'cardId', 'finish', v_item->'finish'));
  select * into v_row from wishlist.want w where w.list_id = p_list_id and w.card_id = v_t.card_id and w.finish_id is not distinct from v_t.finish_id for update;
  if not found then
   insert into wishlist.want(list_id, mode, target_kind, card_id, finish_id, quantity) values (p_list_id, v_item->>'mode', 'card', v_t.card_id, v_t.finish_id, v_quantity);
   v_added := v_added + 1;
  else
   if v_row.quantity = 0 then v_added := v_added + 1; elsif v_row.quantity < v_quantity then v_increased := v_increased + 1; else v_unchanged := v_unchanged + 1; end if;
   update wishlist.want w set quantity = greatest(w.quantity, v_quantity), mode = coalesce(w.mode, v_item->>'mode'),
    version = w.version + case when w.mode is null then 1 else 0 end,
    quantity_version = w.quantity_version + case when w.quantity < v_quantity then 1 else 0 end,
    updated_at = case when w.quantity < v_quantity or w.mode is null then now() else w.updated_at end
   where w.id = v_row.id;
  end if;
 end loop;
 return jsonb_build_object('added', v_added, 'increased', v_increased, 'unchanged', v_unchanged);
end;
$$;

-- ---------------------------------------------------------------- Hunt
-- Cards to look for across the caller's lists. need/upgrade/collect are evaluated against each list's linked collection.
-- Subject, trait and set expansions skip retired printings; subject and trait expansions are limited to one language.
create function wishlist.hunt_matches(p_list_ids uuid[], p_language text) returns table (list_id uuid, want_id uuid, card_id uuid, mode text, kind text, finish_id smallint, quantity integer)
language sql stable security definer set search_path = '' as $$
 with lists as (
  select l.id, l.collection_id from wishlist.list l join wishlist.member m on m.list_id = l.id and m.user_id = auth.uid()
  where p_list_ids is null or l.id = any(p_list_ids)
 ), wants as (
  select w.*, l.collection_id from wishlist.want w join lists l on l.id = w.list_id
  where w.mode is not null and (w.mode = 'collect' and l.collection_id is not null or w.mode in ('need', 'upgrade') and w.quantity > 0)
 ), candidates as (
  select w.list_id, w.id as want_id, w.card_id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, w.subject_id
  from wants w where w.target_kind = 'card'
  union all
  select w.list_id, w.id, c.id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, w.subject_id
  from wants w join catalog.card_subject cs on cs.subject_id = w.subject_id join catalog.card c on c.id = cs.card_id and c.language = p_language and c.source_listed
  where w.target_kind = 'subject'
  union all
  select w.list_id, w.id, c.id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, null::uuid
  from wants w join catalog.card_trait ct on ct.trait_id = w.trait_id join catalog.card c on c.id = ct.card_id and c.language = p_language and c.source_listed
  where w.target_kind = 'trait'
  union all
  select w.list_id, w.id, c.id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, null::uuid
  from wants w join catalog.card c on c.set_id = w.set_id and c.source_listed
  where w.target_kind = 'set'
 )
 select k.list_id, k.want_id, k.card_id, k.mode, k.target_kind, k.finish_id, k.quantity
 from candidates k
 where (k.finish_id is null or k.target_kind <> 'card' and exists (select 1 from catalog.card_finish cf where cf.card_id = k.card_id and cf.finish_id = k.finish_id and cf.listed)
        or k.target_kind = 'card')
  and case k.mode
   when 'upgrade' then true
   when 'need' then not (
     case when k.target_kind = 'subject'
      then exists (select 1 from collection.item i join catalog.card_subject cs2 on cs2.card_id = i.card_id
       where i.collection_id = k.collection_id and cs2.subject_id = k.subject_id and i.quantity > 0 and (k.finish_id is null or i.finish_id = k.finish_id))
      else exists (select 1 from collection.item i where i.collection_id = k.collection_id and i.card_id = k.card_id and i.quantity > 0 and (k.finish_id is null or i.finish_id = k.finish_id))
     end)
   else not exists (select 1 from collection.item i where i.collection_id = k.collection_id and i.card_id = k.card_id and i.quantity > 0 and (k.finish_id is null or i.finish_id = k.finish_id))
  end;
$$;

create function public.wishlist_hunt(p_list_ids uuid[] default null, p_language text default 'en', p_after uuid default null, p_limit integer default 200) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_limit integer := least(greatest(coalesce(p_limit, 200), 1), 500); v_result jsonb;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to hunt'; end if;
 if not exists (select 1 from catalog.language l where l.code = p_language) then raise exception 'Unknown language.'; end if;
 with m as materialized (select * from wishlist.hunt_matches(p_list_ids, p_language)),
  page as (select array(select distinct x.card_id from m x where p_after is null or x.card_id > p_after order by x.card_id limit v_limit) as ids)
 select jsonb_build_object('cards', catalog.card_payload((select p.ids from page p)),
  'matches', coalesce((select jsonb_agg(jsonb_build_object('cardId', y.card_id, 'listId', y.list_id, 'wantId', y.want_id, 'mode', y.mode, 'kind', y.kind,
    'finish', wishlist.finish_code(y.finish_id), 'quantity', y.quantity) order by y.card_id, y.list_id, y.want_id) from m y where y.card_id = any(((select p.ids from page p))::uuid[])), '[]'::jsonb),
  'next', case when cardinality((select p.ids from page p)) = v_limit then to_jsonb(((select p.ids from page p))[v_limit]) else 'null'::jsonb end)
 into v_result;
 return v_result;
end;
$$;

revoke all on all functions in schema wishlist from public, anon, authenticated;
revoke all on function public.wishlist_get(uuid), public.wishlist_set_want(uuid, jsonb, text, bigint, uuid), public.wishlist_adjust_want(uuid, jsonb, integer, text, uuid),
 public.wishlist_import_card_wants(uuid, jsonb), public.wishlist_hunt(uuid[], text, uuid, integer) from public, anon, authenticated;
grant execute on function public.wishlist_get(uuid), public.wishlist_set_want(uuid, jsonb, text, bigint, uuid), public.wishlist_adjust_want(uuid, jsonb, integer, text, uuid),
 public.wishlist_import_card_wants(uuid, jsonb), public.wishlist_hunt(uuid[], text, uuid, integer) to authenticated;

notify pgrst, 'reload schema';
commit;
