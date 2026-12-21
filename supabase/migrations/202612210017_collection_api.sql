-- Collection API (phase 3c of docs/DATA_MODEL.md). Apply after 016. Additive: nothing in the app calls these yet.
-- Owner/viewer permissions match lists. Sharing RPCs for collections follow with the list sharing API; until then members
-- come from the legacy mirror. All functions require a signed-in user and are idempotent where they write.
begin;

create function public.collection_list_mine() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read your collections'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'permission', m.permission, 'ownerId', c.owner_id, 'revision', c.revision)
  order by case when m.permission = 'owner' then 0 else 1 end, m.created_at, c.name)
  from collection.member m join collection.collection c on c.id = m.collection_id where m.user_id = auth.uid()), '[]'::jsonb);
end;
$$;

create function public.collection_create(p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_name text := btrim(coalesce(p_name, '')); v_id uuid := gen_random_uuid();
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to create a collection'; end if;
 if char_length(v_name) not between 1 and 80 then raise check_violation using message = 'Collection name must be between 1 and 80 characters'; end if;
 if (select count(*) from collection.member m where m.user_id = auth.uid() and m.permission = 'owner') >= 20
  then raise program_limit_exceeded using message = 'Collection limit reached'; end if;
 insert into collection.collection(id, name, owner_id) values (v_id, v_name, auth.uid());
 insert into collection.member(collection_id, user_id, permission) values (v_id, auth.uid(), 'owner');
 return jsonb_build_object('id', v_id, 'name', v_name, 'permission', 'owner', 'ownerId', auth.uid(), 'revision', 0);
end;
$$;

create function public.collection_rename(p_collection_id uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_name text := btrim(coalesce(p_name, ''));
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to change collection settings'; end if;
 perform 1 from collection.collection c where c.id = p_collection_id for update;
 if collection.permission(p_collection_id) is distinct from 'owner' then raise insufficient_privilege using message = 'Only a collection owner can change settings'; end if;
 if char_length(v_name) not between 1 and 80 then raise check_violation using message = 'Collection name must be between 1 and 80 characters'; end if;
 update collection.collection set name = v_name where id = p_collection_id;
end;
$$;

-- Owned copies (quantity > 0) with the collection revision; any member may read.
create function public.collection_get(p_collection_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_permission text;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 v_permission := collection.permission(p_collection_id);
 if v_permission is null then raise insufficient_privilege using message = 'This collection is unavailable'; end if;
 return (select jsonb_build_object('id', c.id, 'name', c.name, 'permission', v_permission, 'revision', c.revision,
  'items', coalesce((select jsonb_agg(jsonb_build_object('cardId', i.card_id, 'finish', f.code, 'quantity', i.quantity, 'version', i.version) order by i.card_id, f.id)
   from collection.item i join catalog.finish f on f.id = i.finish_id where i.collection_id = c.id and i.quantity > 0), '[]'::jsonb))
  from collection.collection c where c.id = p_collection_id);
end;
$$;

-- Additive and idempotent: the same operation ID returns the stored result and never applies twice.
create function public.collection_adjust_item(p_collection_id uuid, p_card_id uuid, p_finish text, p_quantity_delta integer, p_operation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_request jsonb; v_prev collection.operation%rowtype; v_finish smallint; v_item collection.item%rowtype; v_result jsonb;
begin
 if p_operation_id is null then raise check_violation using message = 'Operation ID is required'; end if;
 if p_card_id is null or coalesce(btrim(p_finish), '') = '' then raise check_violation using message = 'Card and finish are required'; end if;
 if p_quantity_delta is null or p_quantity_delta = 0 or abs(p_quantity_delta) > 9999 then raise check_violation using message = 'Invalid quantity adjustment'; end if;
 perform collection.lock_write(p_collection_id, p_operation_id);
 v_request := jsonb_build_object('cardId', p_card_id, 'finish', p_finish, 'delta', p_quantity_delta);
 select * into v_prev from collection.operation o where o.operation_id = p_operation_id;
 if found then
  if v_prev.collection_id <> p_collection_id or v_prev.user_id <> auth.uid() or v_prev.kind <> 'adjust-item' or v_prev.request <> v_request then
   raise integrity_constraint_violation using message = 'Operation ID was already used for a different request';
  end if;
  return v_prev.result;
 end if;
 select cf.finish_id into v_finish from catalog.card c
  join catalog.finish f on f.game_id = c.game_id and f.code = p_finish
  join catalog.card_finish cf on cf.card_id = c.id and cf.finish_id = f.id where c.id = p_card_id;
 if not found then raise check_violation using message = 'This card does not come in that finish'; end if;
 insert into collection.item as i(collection_id, card_id, finish_id, quantity)
 values (p_collection_id, p_card_id, v_finish, least(9999, greatest(0, p_quantity_delta)))
 on conflict (collection_id, card_id, finish_id) do update set quantity = least(9999, greatest(0, i.quantity + p_quantity_delta)), version = i.version + 1, updated_at = now()
 returning * into v_item;
 v_result := jsonb_build_object('cardId', v_item.card_id, 'finish', p_finish, 'quantity', v_item.quantity, 'version', v_item.version);
 insert into collection.operation(operation_id, collection_id, user_id, kind, request, result) values (p_operation_id, p_collection_id, auth.uid(), 'adjust-item', v_request, v_result);
 return v_result;
end;
$$;

-- Bulk set (CSV or backup import) or whole-snapshot replace. Compares the revision the caller loaded, so a concurrent edit
-- fails with a serialization error instead of being silently overwritten. Retrying the same operation returns the stored result.
create function public.collection_set_items(p_collection_id uuid, p_expected_revision bigint, p_operation_id uuid, p_items jsonb, p_replace boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_request jsonb; v_prev collection.operation%rowtype; v_revision bigint; v_changed integer := 0; v_zeroed integer := 0; v_result jsonb; v_bad text;
begin
 if p_operation_id is null or p_expected_revision is null or p_expected_revision < 0 then raise check_violation using message = 'Invalid collection revision or operation'; end if;
 if jsonb_typeof(p_items) is distinct from 'array' then raise check_violation using message = 'Items must be an array'; end if;
 if jsonb_array_length(p_items) > 10000 then raise check_violation using message = 'At most 10,000 card finishes can be saved at once'; end if;
 perform collection.lock_write(p_collection_id, p_operation_id);
 v_request := jsonb_build_object('expectedRevision', p_expected_revision, 'replace', coalesce(p_replace, false), 'items', p_items);
 select * into v_prev from collection.operation o where o.operation_id = p_operation_id;
 if found then
  if v_prev.collection_id <> p_collection_id or v_prev.user_id <> auth.uid() or v_prev.kind <> 'set-items' or v_prev.request <> v_request then
   raise integrity_constraint_violation using message = 'Operation ID was already used for a different request';
  end if;
  return v_prev.result;
 end if;

 create temporary table if not exists _collection_items (card_id uuid, finish_id smallint, quantity integer) on commit drop;
 truncate pg_temp._collection_items;
 select string_agg(e::text, ', ') into v_bad from jsonb_array_elements(p_items) e
  where jsonb_typeof(e) is distinct from 'object' or coalesce(e->>'cardId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or coalesce(e->>'finish', '') = '' or jsonb_typeof(e->'quantity') is distinct from 'number' or coalesce(e->>'quantity', '') !~ '^[0-9]{1,4}$';
 if v_bad is not null then raise check_violation using message = 'Invalid collection item: ' || left(v_bad, 120); end if;
 if (select count(distinct (e->>'cardId', e->>'finish')) from jsonb_array_elements(p_items) e) <> jsonb_array_length(p_items)
  then raise check_violation using message = 'Duplicate card finish in items'; end if;
 insert into pg_temp._collection_items
 select c.id, f.id, (e->>'quantity')::integer from jsonb_array_elements(p_items) e
 join catalog.card c on c.id = (e->>'cardId')::uuid
 join catalog.finish f on f.game_id = c.game_id and f.code = e->>'finish'
 join catalog.card_finish cf on cf.card_id = c.id and cf.finish_id = f.id;
 if (select count(*) from pg_temp._collection_items) <> jsonb_array_length(p_items) then raise check_violation using message = 'An item refers to an unknown card or finish'; end if;

 -- Writers are already serialized by the advisory lock in collection.lock_write; a FOR UPDATE here could deadlock with a waiting writer's FOR KEY SHARE.
 select c.revision into v_revision from collection.collection c where c.id = p_collection_id;
 if v_revision <> p_expected_revision then raise serialization_failure using message = 'The collection changed elsewhere. Refresh and review your edit again'; end if;

 with changed as (
  insert into collection.item as i(collection_id, card_id, finish_id, quantity)
  select p_collection_id, t.card_id, t.finish_id, t.quantity from pg_temp._collection_items t
  left join collection.item cur on cur.collection_id = p_collection_id and cur.card_id = t.card_id and cur.finish_id = t.finish_id
  where coalesce(cur.quantity, 0) <> t.quantity
  on conflict (collection_id, card_id, finish_id) do update set quantity = excluded.quantity, version = i.version + 1, updated_at = now()
  returning 1)
 select count(*) into v_changed from changed;
 if coalesce(p_replace, false) then
  with zeroed as (
   update collection.item i set quantity = 0, version = i.version + 1, updated_at = now()
   where i.collection_id = p_collection_id and i.quantity > 0
    and not exists (select 1 from pg_temp._collection_items t where t.card_id = i.card_id and t.finish_id = i.finish_id)
   returning 1)
  select count(*) into v_zeroed from zeroed;
 end if;
 update collection.collection set revision = revision + 1 where id = p_collection_id returning revision into v_revision;
 v_result := jsonb_build_object('revision', v_revision, 'changed', v_changed + v_zeroed);
 insert into collection.operation(operation_id, collection_id, user_id, kind, request, result) values (p_operation_id, p_collection_id, auth.uid(), 'set-items', v_request, v_result);
 return v_result;
end;
$$;

revoke all on function public.collection_list_mine(), public.collection_create(text), public.collection_rename(uuid, text), public.collection_get(uuid),
 public.collection_adjust_item(uuid, uuid, text, integer, uuid), public.collection_set_items(uuid, bigint, uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.collection_list_mine(), public.collection_create(text), public.collection_rename(uuid, text), public.collection_get(uuid),
 public.collection_adjust_item(uuid, uuid, text, integer, uuid), public.collection_set_items(uuid, bigint, uuid, jsonb, boolean) to authenticated;

notify pgrst, 'reload schema';
commit;
