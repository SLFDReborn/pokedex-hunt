-- Audit reliability fixes. Apply once after 008; existing public signatures remain valid.
begin;

-- All writes lock the parent before membership, then serialize per list. This
-- covers absent target rows, concurrent imports and duplicate operation retries.
create function private.lock_list_write(p_list_id uuid,p_operation_id uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message='Sign in to edit a list'; end if;
 perform 1 from public.shopping_lists l where l.id=p_list_id for key share;
 if not found then raise insufficient_privilege using message='This list is unavailable'; end if;
 perform 1 from public.list_members m where m.list_id=p_list_id and m.user_id=auth.uid() and m.permission='owner' for share;
 if not found then raise insufficient_privilege using message='You cannot edit this list'; end if;
 if p_operation_id is not null then perform pg_advisory_xact_lock(hashtextextended('want-operation:'||p_operation_id::text,0)); end if;
 perform pg_advisory_xact_lock(hashtextextended('list-writes:'||p_list_id::text,0));
end;
$$;
revoke all on function private.lock_list_write(uuid,uuid) from public,anon,authenticated;

alter function public.apply_species_want(uuid, integer, text, bigint, uuid) set schema private;
alter function private.apply_species_want(uuid, integer, text, bigint, uuid) rename to apply_species_want_v008;
revoke all on function private.apply_species_want_v008(uuid, integer, text, bigint, uuid) from public,anon,authenticated;
create function public.apply_species_want(
  p_list_id uuid,
  p_dex_number integer,
  p_priority text,
  p_expected_version bigint,
  p_operation_id uuid
)
returns table (dex_number smallint, priority text, version bigint, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
 if p_operation_id is null then raise check_violation using message='Operation ID is required'; end if;
 if p_dex_number is null or p_dex_number not between 1 and 1025 then raise check_violation using message='Invalid National Pok?dex number'; end if;
 perform private.lock_list_write(p_list_id,p_operation_id);
 return query select * from private.apply_species_want_v008(p_list_id, p_dex_number, p_priority, p_expected_version, p_operation_id);
end;
$$;
revoke all on function public.apply_species_want(uuid, integer, text, bigint, uuid) from public,anon,authenticated;
grant execute on function public.apply_species_want(uuid, integer, text, bigint, uuid) to authenticated;

alter function public.adjust_species_want_quantity(uuid, integer, integer, text, uuid) set schema private;
alter function private.adjust_species_want_quantity(uuid, integer, integer, text, uuid) rename to adjust_species_want_quantity_v008;
revoke all on function private.adjust_species_want_quantity_v008(uuid, integer, integer, text, uuid) from public,anon,authenticated;
create function public.adjust_species_want_quantity(
  p_list_id uuid,
  p_dex_number integer,
  p_quantity_delta integer,
  p_revive_priority text,
  p_operation_id uuid
)
returns table (dex_number smallint, priority text, quantity integer, version bigint, quantity_version bigint, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
 if p_operation_id is null then raise check_violation using message='Operation ID is required'; end if;
 if p_dex_number is null or p_dex_number not between 1 and 1025 then raise check_violation using message='Invalid National Pok?dex number'; end if;
 if p_quantity_delta is null or p_quantity_delta not between -999 and 999 or p_quantity_delta=0 then raise check_violation using message='Invalid quantity adjustment'; end if;
 perform private.lock_list_write(p_list_id,p_operation_id);
 return query select * from private.adjust_species_want_quantity_v008(p_list_id, p_dex_number, p_quantity_delta, p_revive_priority, p_operation_id);
end;
$$;
revoke all on function public.adjust_species_want_quantity(uuid, integer, integer, text, uuid) from public,anon,authenticated;
grant execute on function public.adjust_species_want_quantity(uuid, integer, integer, text, uuid) to authenticated;

alter function public.apply_exact_card_want(uuid, text, text, text, text, text, text, text, bigint, uuid) set schema private;
alter function private.apply_exact_card_want(uuid, text, text, text, text, text, text, text, bigint, uuid) rename to apply_exact_card_want_v008;
revoke all on function private.apply_exact_card_want_v008(uuid, text, text, text, text, text, text, text, bigint, uuid) from public,anon,authenticated;
create function public.apply_exact_card_want(
  p_list_id uuid,
  p_card_id text,
  p_set_id text,
  p_collector_number text,
  p_card_name text,
  p_language text,
  p_variant text,
  p_priority text,
  p_expected_version bigint,
  p_operation_id uuid
)
returns table (card_id text, set_id text, collector_number text, card_name text, language text, variant text, priority text, quantity integer, version bigint, quantity_version bigint, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
 if p_operation_id is null then raise check_violation using message='Operation ID is required'; end if;
 p_language:=lower(btrim(p_language));p_variant:=lower(btrim(p_variant));
 if p_card_id is null or p_set_id is null or p_collector_number is null or p_card_name is null or p_language is null or p_variant is null
  then raise check_violation using message='Exact card identity is required'; end if;
 perform private.lock_list_write(p_list_id,p_operation_id);
 return query select * from private.apply_exact_card_want_v008(p_list_id, p_card_id, p_set_id, p_collector_number, p_card_name, p_language, p_variant, p_priority, p_expected_version, p_operation_id);
end;
$$;
revoke all on function public.apply_exact_card_want(uuid, text, text, text, text, text, text, text, bigint, uuid) from public,anon,authenticated;
grant execute on function public.apply_exact_card_want(uuid, text, text, text, text, text, text, text, bigint, uuid) to authenticated;

alter function public.adjust_exact_card_quantity(uuid, text, text, text, text, text, text, integer, text, uuid) set schema private;
alter function private.adjust_exact_card_quantity(uuid, text, text, text, text, text, text, integer, text, uuid) rename to adjust_exact_card_quantity_v008;
revoke all on function private.adjust_exact_card_quantity_v008(uuid, text, text, text, text, text, text, integer, text, uuid) from public,anon,authenticated;
create function public.adjust_exact_card_quantity(
  p_list_id uuid,
  p_card_id text,
  p_set_id text,
  p_collector_number text,
  p_card_name text,
  p_language text,
  p_variant text,
  p_quantity_delta integer,
  p_revive_priority text,
  p_operation_id uuid
)
returns table (card_id text, set_id text, collector_number text, card_name text, language text, variant text, priority text, quantity integer, version bigint, quantity_version bigint, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
 if p_operation_id is null then raise check_violation using message='Operation ID is required'; end if;
 if p_quantity_delta is null or p_quantity_delta not between -999 and 999 or p_quantity_delta=0 then raise check_violation using message='Invalid quantity adjustment'; end if;
 p_language:=lower(btrim(p_language));p_variant:=lower(btrim(p_variant));
 if p_card_id is null or p_set_id is null or p_collector_number is null or p_card_name is null or p_language is null or p_variant is null
  then raise check_violation using message='Exact card identity is required'; end if;
 perform private.lock_list_write(p_list_id,p_operation_id);
 return query select * from private.adjust_exact_card_quantity_v008(p_list_id, p_card_id, p_set_id, p_collector_number, p_card_name, p_language, p_variant, p_quantity_delta, p_revive_priority, p_operation_id);
end;
$$;
revoke all on function public.adjust_exact_card_quantity(uuid, text, text, text, text, text, text, integer, text, uuid) from public,anon,authenticated;
grant execute on function public.adjust_exact_card_quantity(uuid, text, text, text, text, text, text, integer, text, uuid) to authenticated;

alter function public.import_exact_card_wants(uuid,jsonb) set schema private;
alter function private.import_exact_card_wants(uuid,jsonb) rename to import_exact_card_wants_v008;
revoke all on function private.import_exact_card_wants_v008(uuid,jsonb) from public,anon,authenticated;
create function public.import_exact_card_wants(p_list_id uuid,p_cards jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
 perform private.lock_list_write(p_list_id);
 return private.import_exact_card_wants_v008(p_list_id,p_cards);
end;
$$;
revoke all on function public.import_exact_card_wants(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.import_exact_card_wants(uuid,jsonb) to authenticated;

alter function public.review_hunt_find(uuid,text,text) set schema private;
alter function private.review_hunt_find(uuid,text,text) rename to review_hunt_find_v008;
revoke all on function private.review_hunt_find_v008(uuid,text,text) from public,anon,authenticated;
create function public.review_hunt_find(p_id uuid,p_decision text,p_feedback text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_list_id uuid;
begin
 select list_id into v_list_id from public.hunt_finds where id=p_id;
 perform private.lock_list_write(v_list_id);
 return private.review_hunt_find_v008(p_id,p_decision,p_feedback);
end;
$$;
revoke all on function public.review_hunt_find(uuid,text,text) from public,anon,authenticated;
grant execute on function public.review_hunt_find(uuid,text,text) to authenticated;

-- Preserve the old create RPC while using the current membership-based limit.
create or replace function public.create_shopping_list(p_name text)
returns table(list_id uuid,name text,permission text,owner_id uuid)
language sql security invoker set search_path = '' as $$
 select f.list_id,f.name,f.permission,f.owner_id from public.create_family_list(p_name,'LST') f;
$$;

-- Also protect operator/Auth cascades and every membership-writing entry point.
-- Deleting the list itself is allowed; its parent row no longer exists.
create function private.keep_list_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if old.permission<>'owner' then
  if tg_op='UPDATE' then return new; end if;
  return old;
 end if;
 if tg_op='UPDATE' and new.permission='owner' and new.list_id=old.list_id then return new; end if;
 perform 1 from public.shopping_lists l where l.id=old.list_id for update;
 if found and not exists(select 1 from public.list_members m where m.list_id=old.list_id and m.permission='owner' and m.user_id<>old.user_id)
  then raise check_violation using message='Transfer ownership before removing the final owner or deleting their account'; end if;
 if tg_op='UPDATE' then return new; end if;
 return old;
end;
$$;
revoke all on function private.keep_list_owner() from public,anon,authenticated;
create trigger keep_list_owner before delete or update of permission,list_id on public.list_members
for each row execute function private.keep_list_owner();

-- Add upstream provenance and image publication revisions without changing IDs.
update public.catalogue_cards set data=data||jsonb_build_object('source','tcgdex','language','en','imageRevision',updated_at::text,'sourceListed',true);
create or replace function public.catalogue_import_set(p_set jsonb,p_cards jsonb,p_expected_ids text[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare
 v_set_id text := p_set->>'id';
 v_count integer;
begin
 if not exists(select 1 from private.catalogue_admins a where a.user_id=auth.uid()) then raise exception 'Catalogue administrator required.'; end if;
 if coalesce(v_set_id,'')='' or coalesce(p_set->>'name','')='' or coalesce(p_set->>'code','')='' or p_set->>'language' is distinct from 'en'
  or coalesce(p_set->>'serieId','')='tcgp' or v_set_id ~* '^([a-z][0-9]+[a-z]?|p-[a-z]|[a-z]-p)$'
  then raise exception 'Only named English physical sets may be imported.'; end if;
 if jsonb_typeof(p_cards) is distinct from 'array' then raise exception 'Cards must be an array.'; end if;
 v_count := jsonb_array_length(p_cards);
 if v_count=0 or v_count>2000 or cardinality(p_expected_ids) is distinct from v_count then raise exception 'Incomplete set: card count does not match the manifest.'; end if;
 if (select count(distinct value->>'id') from jsonb_array_elements(p_cards))<>v_count
  or exists(select 1 from jsonb_array_elements(p_cards) c where coalesce(c->>'id','')='' or c->>'setId' is distinct from v_set_id
   or not exists(select 1 from unnest(p_expected_ids) expected(id) where expected.id=c->>'id') or coalesce(c->>'name','')='' or coalesce(c->>'localId','')=''
   or jsonb_typeof(c->'dexIds') is distinct from 'array')
  then raise exception 'Invalid, duplicated, or mismatched card records.'; end if;
 -- Serialize concurrent imports of the same set. Never delete cards or wants.
 perform pg_advisory_xact_lock(hashtextextended(v_set_id,0));
 if nullif(p_set->>'serieId','') is not null then
  insert into public.catalogue_series(id,name) values(p_set->>'serieId',coalesce(p_set->>'serieName',p_set->>'serieId'))
  on conflict(id) do update set name=excluded.name;
 end if;
 insert into public.catalogue_sets(id,series_id,name,code,data,source_count)
 values(v_set_id,nullif(p_set->>'serieId',''),p_set->>'name',p_set->>'code',p_set,v_count)
 on conflict(id) do update set series_id=excluded.series_id,name=excluded.name,code=excluded.code,data=excluded.data,source_count=excluded.source_count,imported_at=now();
 if exists(select 1 from public.catalogue_cards c where c.id=any(p_expected_ids) and c.set_id<>v_set_id) then raise exception 'A card ID already belongs to a different set.'; end if;
 insert into public.catalogue_cards(id,set_id,name,collector_number,rarity,category,data)
 select c->>'id',v_set_id,c->>'name',c->>'localId',coalesce(c->>'rarity','Unknown'),coalesce(c->>'category','Unknown'),c||jsonb_build_object('source','tcgdex','language','en','imageRevision',now()::text,'sourceListed',true)
 from jsonb_array_elements(p_cards) c
 on conflict(id) do update set name=excluded.name,collector_number=excluded.collector_number,rarity=excluded.rarity,category=excluded.category,data=excluded.data,updated_at=now();
 update public.catalogue_cards set data=data||jsonb_build_object('sourceListed',false) where set_id=v_set_id and not (id=any(p_expected_ids));
 delete from public.catalogue_card_pokemon cp where cp.card_id=any(p_expected_ids);
 insert into public.catalogue_card_pokemon(card_id,dex_number)
 select distinct c->>'id',d.value::integer from jsonb_array_elements(p_cards) c cross join lateral jsonb_array_elements_text(c->'dexIds') d;
 insert into private.catalogue_imports(set_id,card_count,imported_by) values(v_set_id,v_count,auth.uid());
 return v_count;
end;
$$;


-- Refresh only metadata already saved on a device, in bounded batches.
create function public.catalogue_cards_by_ids(p_card_ids text[]) returns jsonb
language sql stable security invoker set search_path = '' as $$
 select coalesce(jsonb_agg(c.data order by c.id),'[]'::jsonb)
 from public.catalogue_cards c
 where c.id in (select id from unnest(p_card_ids) id limit 500);
$$;
revoke all on function public.catalogue_cards_by_ids(text[]) from public,anon,authenticated;
grant execute on function public.catalogue_cards_by_ids(text[]) to authenticated;

notify pgrst,'reload schema';
commit;
