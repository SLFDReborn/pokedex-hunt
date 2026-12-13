-- Shared English physical-card metadata. Apply after migration 005.
-- No changes to private lists, quantities, memberships, or existing card IDs.
begin;

create table public.catalogue_series (
 id text primary key,
 name text not null
);
create table public.catalogue_sets (
 id text primary key,
 series_id text references public.catalogue_series(id),
 name text not null,
 code text not null,
 data jsonb not null,
 source_count integer not null check(source_count >= 0),
 imported_at timestamptz not null default now()
);
create table public.catalogue_pokemon (
 dex_number integer primary key check(dex_number between 1 and 1025),
 name text not null
);
create table public.catalogue_cards (
 id text primary key,
 set_id text not null references public.catalogue_sets(id),
 name text not null,
 collector_number text not null,
 rarity text not null,
 category text not null,
 -- Display payload includes image URL and variant flags, not image binaries.
 data jsonb not null,
 updated_at timestamptz not null default now()
);
create index catalogue_cards_set_number on public.catalogue_cards(set_id,collector_number,id);
create table public.catalogue_card_pokemon (
 card_id text not null references public.catalogue_cards(id) on delete cascade,
 dex_number integer not null check(dex_number between 1 and 1025),
 primary key(card_id,dex_number)
);
create index catalogue_card_pokemon_dex on public.catalogue_card_pokemon(dex_number,card_id);

create table private.catalogue_admins (
 user_id uuid primary key references auth.users(id) on delete cascade
);
create table private.catalogue_imports (
 id bigint generated always as identity primary key,
 set_id text not null,
 card_count integer not null,
 imported_by uuid references auth.users(id) on delete set null,
 imported_at timestamptz not null default now()
);
revoke all on private.catalogue_admins,private.catalogue_imports from public,anon,authenticated;

alter table public.catalogue_series enable row level security;
alter table public.catalogue_sets enable row level security;
alter table public.catalogue_pokemon enable row level security;
alter table public.catalogue_cards enable row level security;
alter table public.catalogue_card_pokemon enable row level security;
create policy catalogue_series_read on public.catalogue_series for select to authenticated using(true);
create policy catalogue_sets_read on public.catalogue_sets for select to authenticated using(true);
create policy catalogue_pokemon_read on public.catalogue_pokemon for select to authenticated using(true);
create policy catalogue_cards_read on public.catalogue_cards for select to authenticated using(true);
create policy catalogue_links_read on public.catalogue_card_pokemon for select to authenticated using(true);
revoke all on public.catalogue_series,public.catalogue_sets,public.catalogue_pokemon,public.catalogue_cards,public.catalogue_card_pokemon from public,anon,authenticated;
grant select on public.catalogue_series,public.catalogue_sets,public.catalogue_pokemon,public.catalogue_cards,public.catalogue_card_pokemon to authenticated;

create function public.catalogue_fold(p_text text) returns text
language sql immutable strict set search_path = '' as $$
 select regexp_replace(lower(translate(p_text,'éèêëáàâäíìîïóòôöúùûüñÉÈÊËÁÀÂÄÍÌÎÏÓÒÔÖÚÙÛÜÑ','eeeeaaaaiiiioooouuuunEEEEAAAAIIIIOOOOUUUUN')),'[^a-z0-9]','','g');
$$;

create function public.catalogue_info() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise exception 'Sign in to read the catalogue.'; end if;
 return jsonb_build_object(
  'admin',exists(select 1 from private.catalogue_admins a where a.user_id=auth.uid()),
  'sets',coalesce((select jsonb_agg(s.data || jsonb_build_object('importedAt',s.imported_at,'sourceCount',s.source_count) order by s.id) from public.catalogue_sets s),'[]'::jsonb),
  'species',coalesce((select jsonb_object_agg(p.dex_number,p.name) from public.catalogue_pokemon p),'{}'::jsonb),
  'cardCount',(select count(*) from public.catalogue_cards),
  'revision',(select max(i.id) from private.catalogue_imports i)
 );
end;
$$;

-- Paginated exact search. An empty Pokémon filter includes Trainer/Energy cards.
create function public.catalogue_search(p_pokemon text default '',p_set_ids text[] default null,p_number text default '',p_limit integer default 24,p_offset integer default 0) returns jsonb
language sql stable security invoker set search_path = '' as $$
 with filters as (
  select public.catalogue_fold(coalesce(p_pokemon,'')) term,
   regexp_replace(public.catalogue_fold(split_part(coalesce(p_number,''),'/',1)),'^0+(?=[0-9])','') number
 ), matched as materialized (
  select c.id,c.data from public.catalogue_cards c cross join filters f
  where (p_set_ids is null or c.set_id=any(p_set_ids))
   and (f.number='' or regexp_replace(public.catalogue_fold(c.collector_number),'^0+(?=[0-9])','')=f.number)
   and (f.term='' or (f.term !~ '^[0-9]+$' and public.catalogue_fold(c.name) like '%'||f.term||'%')
    or exists(select 1 from public.catalogue_card_pokemon cp left join public.catalogue_pokemon p on p.dex_number=cp.dex_number
     where cp.card_id=c.id and (cp.dex_number::text=ltrim(f.term,'0') or public.catalogue_fold(p.name) like '%'||f.term||'%')))
 ), page as (select m.* from matched m order by m.id limit least(greatest(coalesce(p_limit,24),1),500) offset greatest(coalesce(p_offset,0),0))
 select jsonb_build_object('total',(select count(*) from matched),'cards',coalesce((select jsonb_agg(p.data order by p.id) from page p),'[]'::jsonb));
$$;

-- RLS is evaluated as the caller, including all joins to private list data.
-- Return matching metadata only; list names/members/wants never enter the cache.
create function public.catalogue_hunt(p_list_ids uuid[] default null,p_set_ids text[] default null,p_after text default '',p_limit integer default 500) returns jsonb
language sql stable security invoker set search_path = '' as $$
 with selected_lists as materialized (
  select m.list_id from public.list_members m
  where m.user_id=auth.uid() and (p_list_ids is null or m.list_id=any(p_list_ids))
 ), wanted_ids as (
  select cp.card_id from public.catalogue_card_pokemon cp
   join public.species_wants w on w.dex_number=cp.dex_number
   join selected_lists l on l.list_id=w.list_id
   where w.quantity>0 and w.priority in ('red','orange')
  union
  select w.card_id from public.exact_card_wants w join selected_lists l on l.list_id=w.list_id
   where w.quantity>0 and w.priority in ('red','orange')
 ), page as (
  select c.id,c.data from public.catalogue_cards c join wanted_ids w on w.card_id=c.id
  where c.id>coalesce(p_after,'') and (p_set_ids is null or c.set_id=any(p_set_ids))
  order by c.id limit least(greatest(coalesce(p_limit,500),1),500)
 ) select coalesce(jsonb_agg(p.data order by p.id),'[]'::jsonb) from page p;
$$;

create function public.catalogue_seed_pokemon(p_species jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if not exists(select 1 from private.catalogue_admins a where a.user_id=auth.uid()) then raise exception 'Catalogue administrator required.'; end if;
 insert into public.catalogue_pokemon(dex_number,name)
 select key::integer,value from jsonb_each_text(p_species)
 on conflict(dex_number) do update set name=excluded.name;
end;
$$;

-- Publish a complete set in one transaction. A failed/interrupted transaction
-- leaves the previous version intact; rerunning is safe and keeps existing IDs.
create function public.catalogue_import_set(p_set jsonb,p_cards jsonb,p_expected_ids text[]) returns integer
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
 select c->>'id',v_set_id,c->>'name',c->>'localId',coalesce(c->>'rarity','Unknown'),coalesce(c->>'category','Unknown'),c
 from jsonb_array_elements(p_cards) c
 on conflict(id) do update set name=excluded.name,collector_number=excluded.collector_number,rarity=excluded.rarity,category=excluded.category,data=excluded.data,updated_at=now();
 delete from public.catalogue_card_pokemon cp where cp.card_id=any(p_expected_ids);
 insert into public.catalogue_card_pokemon(card_id,dex_number)
 select distinct c->>'id',d.value::integer from jsonb_array_elements(p_cards) c cross join lateral jsonb_array_elements_text(c->'dexIds') d;
 insert into private.catalogue_imports(set_id,card_count,imported_by) values(v_set_id,v_count,auth.uid());
 return v_count;
end;
$$;

revoke all on function public.catalogue_fold(text),public.catalogue_info(),public.catalogue_search(text,text[],text,integer,integer),public.catalogue_hunt(uuid[],text[],text,integer),public.catalogue_seed_pokemon(jsonb),public.catalogue_import_set(jsonb,jsonb,text[]) from public,anon,authenticated;
grant execute on function public.catalogue_fold(text),public.catalogue_info(),public.catalogue_search(text,text[],text,integer,integer),public.catalogue_hunt(uuid[],text[],text,integer),public.catalogue_seed_pokemon(jsonb),public.catalogue_import_set(jsonb,jsonb,text[]) to authenticated;
notify pgrst,'reload schema';
commit;
