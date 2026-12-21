-- English owned inventory; deliberately separate from Pokemon wishlist targets.
begin;
create table private.lorcana_inventory (
 list_id uuid primary key references public.shopping_lists(id) on delete cascade,
 revision bigint not null default 0 check(revision>=0),
 entries jsonb not null default '[]' check(jsonb_typeof(entries)='array'),
 updated_at timestamptz not null default now()
);
create table private.lorcana_inventory_operations (
 list_id uuid not null references public.shopping_lists(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 operation_id uuid not null,
 expected_revision bigint not null,
 entries jsonb not null,
 primary key(list_id,user_id,operation_id)
);
alter table private.lorcana_inventory enable row level security;
alter table private.lorcana_inventory_operations enable row level security;
revoke all on private.lorcana_inventory,private.lorcana_inventory_operations from public,anon,authenticated;

create function public.get_lorcana_inventory(p_list_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_result jsonb;
begin
 if auth.uid() is null then raise insufficient_privilege using message='Sign in to view inventory'; end if;
 perform 1 from public.list_members where list_id=p_list_id and user_id=auth.uid() for share;
 if not found then raise insufficient_privilege using message='This list is unavailable'; end if;
 select jsonb_build_object('revision',revision,'entries',entries) into v_result from private.lorcana_inventory where list_id=p_list_id;
 return coalesce(v_result,jsonb_build_object('revision',0,'entries','[]'::jsonb));
end;
$$;

create function public.save_lorcana_inventory(p_list_id uuid,p_expected_revision bigint,p_operation_id uuid,p_entries jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_revision bigint; v_row jsonb; v_previous private.lorcana_inventory_operations%rowtype;
begin
 perform private.lock_list_write(p_list_id,p_operation_id);
 if p_operation_id is null or p_expected_revision is null or p_expected_revision<0 then raise exception 'Invalid inventory revision or operation'; end if;
 if jsonb_typeof(p_entries) is distinct from 'array' then raise exception 'Inventory must be an array'; end if;
 if jsonb_array_length(p_entries)>10000 then raise exception 'Inventory exceeds 10,000 finishes'; end if;
 for v_row in select value from jsonb_array_elements(p_entries) loop
  if jsonb_typeof(v_row) is distinct from 'object'
    or coalesce(v_row->>'cardId','') !~ '^lorcana:lorcanajson:en:[1-9][0-9]{0,8}$'
    or coalesce(v_row->>'variant','') not in ('normal','foil')
    or jsonb_typeof(v_row->'quantity') is distinct from 'number'
    or coalesce(v_row->>'quantity','') !~ '^[0-9]{1,4}$'
    or (select count(*) from jsonb_object_keys(v_row))<>3
    then raise exception 'Invalid English Lorcana inventory entry'; end if;
 end loop;
 if (select count(distinct (value->>'cardId',value->>'variant')) from jsonb_array_elements(p_entries))<>jsonb_array_length(p_entries)
  then raise exception 'Duplicate inventory finish'; end if;
 select * into v_previous from private.lorcana_inventory_operations where list_id=p_list_id and user_id=auth.uid() and operation_id=p_operation_id;
 if found then
  if v_previous.expected_revision<>p_expected_revision or v_previous.entries<>p_entries then raise exception 'Operation ID already used for a different edit'; end if;
  return public.get_lorcana_inventory(p_list_id);
 end if;
 select revision into v_revision from private.lorcana_inventory where list_id=p_list_id;
 v_revision:=coalesce(v_revision,0);
 if v_revision<>p_expected_revision then raise serialization_failure using message='Inventory changed on another device. Refresh and review your edit again.'; end if;
 insert into private.lorcana_inventory(list_id,revision,entries) values(p_list_id,v_revision+1,p_entries)
 on conflict(list_id) do update set revision=excluded.revision,entries=excluded.entries,updated_at=now();
 insert into private.lorcana_inventory_operations values(p_list_id,auth.uid(),p_operation_id,p_expected_revision,p_entries);
 return public.get_lorcana_inventory(p_list_id);
end;
$$;
revoke all on function public.get_lorcana_inventory(uuid),public.save_lorcana_inventory(uuid,bigint,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.get_lorcana_inventory(uuid),public.save_lorcana_inventory(uuid,bigint,uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
