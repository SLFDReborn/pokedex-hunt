begin;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table public.shopping_lists (
  id uuid primary key,
  name text not null check (char_length(name) between 1 and 80),
  created_at timestamptz not null default now()
);

create table public.species_wants (
  list_id uuid not null references public.shopping_lists(id) on delete cascade,
  dex_number smallint not null check (dex_number between 1 and 1025),
  priority text check (priority is null or priority in ('red', 'orange')),
  version bigint not null check (version >= 1),
  updated_at timestamptz not null default now(),
  primary key (list_id, dex_number)
);
comment on table public.species_wants is 'Stable per-species wants. A null priority is a retained collected tombstone, preventing stale offline writes from recreating a want.';
comment on column public.species_wants.version is 'Incremented by apply_species_want for optimistic concurrency control.';

create table private.species_want_operations (
  operation_id uuid primary key,
  list_id uuid not null,
  dex_number smallint not null,
  requested_priority text,
  expected_version bigint not null,
  resulting_priority text,
  resulting_version bigint not null,
  created_by text not null,
  created_at timestamptz not null default now()
);

alter table public.shopping_lists enable row level security;
alter table public.species_wants enable row level security;
alter table public.shopping_lists force row level security;
alter table public.species_wants force row level security;

create policy shopping_lists_shared_read on public.shopping_lists
for select to anon, authenticated
using (id = '71b85130-88c7-4a63-a5c6-49160e89d850'::uuid);

create policy species_wants_shared_read on public.species_wants
for select to anon, authenticated
using (list_id = '71b85130-88c7-4a63-a5c6-49160e89d850'::uuid);

revoke all on public.shopping_lists, public.species_wants from anon, authenticated;
grant select on public.shopping_lists, public.species_wants to anon, authenticated;

create or replace function public.apply_species_want(
  p_list_id uuid,
  p_dex_number integer,
  p_priority text,
  p_expected_version bigint,
  p_operation_id uuid
)
returns table (dex_number smallint, priority text, version bigint, updated_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_actor text := 'shared';
  v_current public.species_wants%rowtype;
  v_previous private.species_want_operations%rowtype;
begin
  if p_list_id is distinct from '71b85130-88c7-4a63-a5c6-49160e89d850'::uuid then raise insufficient_privilege using message = 'Only the shared list is available'; end if;
  if p_dex_number < 1 or p_dex_number > 1025 then raise check_violation using message = 'Invalid National Pokédex number'; end if;
  if p_priority is not null and p_priority not in ('red', 'orange') then raise check_violation using message = 'Invalid want priority'; end if;
  if p_expected_version is null or p_expected_version < 0 then raise check_violation using message = 'Invalid expected version'; end if;
  if p_operation_id is null then raise check_violation using message = 'Operation ID is required'; end if;

  select * into v_previous from private.species_want_operations where operation_id = p_operation_id;
  if found then
    if v_previous.list_id <> p_list_id or v_previous.dex_number <> p_dex_number or v_previous.created_by <> v_actor
       or v_previous.requested_priority is distinct from p_priority or v_previous.expected_version <> p_expected_version then
      raise integrity_constraint_violation using message = 'Operation ID was already used for a different request';
    end if;
    return query select v_previous.dex_number, v_previous.resulting_priority, v_previous.resulting_version, v_previous.created_at;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_list_id::text || ':' || p_dex_number::text, 0));

  select * into v_current from public.species_wants want
  where want.list_id = p_list_id and want.dex_number = p_dex_number
  for update;

  if not found then
    if p_expected_version <> 0 then raise serialization_failure using message = 'Want version conflict'; end if;
    insert into public.species_wants(list_id, dex_number, priority, version)
    values (p_list_id, p_dex_number, p_priority, 1)
    returning * into v_current;
  else
    if v_current.version <> p_expected_version then raise serialization_failure using message = 'Want version conflict'; end if;
    update public.species_wants want set priority = p_priority, version = want.version + 1, updated_at = now()
    where want.list_id = p_list_id and want.dex_number = p_dex_number
    returning * into v_current;
  end if;

  insert into private.species_want_operations(operation_id, list_id, dex_number, requested_priority, expected_version, resulting_priority, resulting_version, created_by)
  values (p_operation_id, p_list_id, p_dex_number, p_priority, p_expected_version, v_current.priority, v_current.version, v_actor);

  return query select v_current.dex_number, v_current.priority, v_current.version, v_current.updated_at;
end;
$$;

revoke all on function public.apply_species_want(uuid, integer, text, bigint, uuid) from public;
grant execute on function public.apply_species_want(uuid, integer, text, bigint, uuid) to anon, authenticated;

insert into public.shopping_lists(id, name)
values ('71b85130-88c7-4a63-a5c6-49160e89d850', 'David & Arwen')
on conflict (id) do update set name = excluded.name;

commit;
