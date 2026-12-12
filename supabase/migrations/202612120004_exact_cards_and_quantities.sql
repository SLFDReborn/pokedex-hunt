begin;

alter table public.species_wants
  add column if not exists quantity integer not null default 1,
  add column if not exists quantity_version bigint not null default 1;

update public.species_wants set quantity = 0 where priority is null and quantity <> 0;

alter table public.species_wants
  drop constraint if exists species_wants_quantity_check,
  drop constraint if exists species_wants_quantity_version_check;
alter table public.species_wants
  add constraint species_wants_quantity_check check (
    (priority is null and quantity = 0)
    or (priority in ('red', 'orange') and quantity between 1 and 999)
  ),
  add constraint species_wants_quantity_version_check check (quantity_version >= 1);

create table public.exact_card_wants (
  list_id uuid not null references public.shopping_lists(id) on delete cascade,
  card_id text not null check (char_length(card_id) between 1 and 120),
  set_id text not null check (char_length(set_id) between 1 and 80),
  collector_number text not null check (char_length(collector_number) between 1 and 40),
  card_name text not null check (char_length(card_name) between 1 and 160),
  language text not null default 'en' check (char_length(language) between 2 and 12),
  variant text not null default 'standard' check (char_length(variant) between 1 and 40),
  priority text check (priority is null or priority in ('red', 'orange')),
  quantity integer not null default 1,
  version bigint not null default 1 check (version >= 1),
  quantity_version bigint not null default 1 check (quantity_version >= 1),
  updated_at timestamptz not null default now(),
  primary key (list_id, card_id, language, variant),
  check (
    (priority is null and quantity = 0)
    or (priority in ('red', 'orange') and quantity between 1 and 999)
  )
);

comment on table public.exact_card_wants is 'Exact physical printings wanted by a private list. Null priority plus zero quantity is a retained tombstone.';

create table private.species_quantity_operations (
  operation_id uuid primary key,
  list_id uuid not null,
  dex_number smallint not null,
  quantity_delta integer not null,
  revive_priority text,
  resulting_priority text,
  resulting_quantity integer not null,
  resulting_version bigint not null,
  resulting_quantity_version bigint not null,
  created_by text not null,
  created_at timestamptz not null default now()
);

create table private.exact_card_operations (
  operation_id uuid primary key,
  list_id uuid not null,
  card_id text not null,
  language text not null,
  variant text not null,
  requested_priority text not null,
  expected_version bigint not null,
  resulting_priority text,
  resulting_quantity integer not null,
  resulting_version bigint not null,
  resulting_quantity_version bigint not null,
  created_by text not null,
  created_at timestamptz not null default now()
);

create table private.exact_card_quantity_operations (
  operation_id uuid primary key,
  list_id uuid not null,
  card_id text not null,
  language text not null,
  variant text not null,
  quantity_delta integer not null,
  revive_priority text,
  resulting_priority text,
  resulting_quantity integer not null,
  resulting_version bigint not null,
  resulting_quantity_version bigint not null,
  created_by text not null,
  created_at timestamptz not null default now()
);

alter table public.exact_card_wants enable row level security;
alter table public.exact_card_wants force row level security;

create policy exact_card_wants_member_read on public.exact_card_wants
for select to authenticated
using (
  exists (
    select 1
    from public.list_members member
    where member.list_id = exact_card_wants.list_id
      and member.user_id = (select auth.uid())
  )
);

revoke all on public.exact_card_wants from anon, authenticated;
grant select on public.exact_card_wants to authenticated;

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
  v_actor text := auth.uid()::text;
  v_current public.species_wants%rowtype;
  v_previous private.species_want_operations%rowtype;
begin
  if v_actor is null then raise insufficient_privilege using message = 'Sign in to edit a list'; end if;
  if not exists (
    select 1 from public.list_members member
    where member.list_id = p_list_id and member.user_id = auth.uid()
      and member.permission in ('owner', 'editor')
  ) then raise insufficient_privilege using message = 'You cannot edit this list'; end if;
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
   where want.list_id = p_list_id and want.dex_number = p_dex_number for update;

  if not found then
    if p_expected_version <> 0 then raise serialization_failure using message = 'Want version conflict'; end if;
    insert into public.species_wants(list_id, dex_number, priority, quantity, version, quantity_version)
    values (p_list_id, p_dex_number, p_priority, case when p_priority is null then 0 else 1 end, 1, 1)
    returning * into v_current;
  else
    if v_current.version <> p_expected_version then raise serialization_failure using message = 'Want version conflict'; end if;
    update public.species_wants want
       set priority = p_priority,
           quantity = case when p_priority is null then 0 when want.quantity = 0 then 1 else want.quantity end,
           version = want.version + 1,
           quantity_version = want.quantity_version + case when (p_priority is null and want.quantity <> 0) or (p_priority is not null and want.quantity = 0) then 1 else 0 end,
           updated_at = now()
     where want.list_id = p_list_id and want.dex_number = p_dex_number
    returning * into v_current;
  end if;

  insert into private.species_want_operations(operation_id, list_id, dex_number, requested_priority, expected_version, resulting_priority, resulting_version, created_by)
  values (p_operation_id, p_list_id, p_dex_number, p_priority, p_expected_version, v_current.priority, v_current.version, v_actor);
  return query select v_current.dex_number, v_current.priority, v_current.version, v_current.updated_at;
end;
$$;

create or replace function public.adjust_species_want_quantity(
  p_list_id uuid,
  p_dex_number integer,
  p_quantity_delta integer,
  p_revive_priority text,
  p_operation_id uuid
)
returns table (dex_number smallint, priority text, quantity integer, version bigint, quantity_version bigint, updated_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_actor text := auth.uid()::text;
  v_current public.species_wants%rowtype;
  v_previous private.species_quantity_operations%rowtype;
  v_quantity integer;
  v_priority text;
begin
  if v_actor is null then raise insufficient_privilege using message = 'Sign in to edit a list'; end if;
  if not exists (
    select 1 from public.list_members member
    where member.list_id = p_list_id and member.user_id = auth.uid()
      and member.permission in ('owner', 'editor')
  ) then raise insufficient_privilege using message = 'You cannot edit this list'; end if;
  if p_dex_number < 1 or p_dex_number > 1025 then raise check_violation using message = 'Invalid National Pokédex number'; end if;
  if p_quantity_delta = 0 or abs(p_quantity_delta) > 999 then raise check_violation using message = 'Invalid quantity adjustment'; end if;
  if p_revive_priority is not null and p_revive_priority not in ('red', 'orange') then raise check_violation using message = 'Invalid want priority'; end if;

  select * into v_previous from private.species_quantity_operations where operation_id = p_operation_id;
  if found then
    if v_previous.list_id <> p_list_id or v_previous.dex_number <> p_dex_number or v_previous.created_by <> v_actor
       or v_previous.quantity_delta <> p_quantity_delta or v_previous.revive_priority is distinct from p_revive_priority then
      raise integrity_constraint_violation using message = 'Operation ID was already used for a different request';
    end if;
    return query select v_previous.dex_number, v_previous.resulting_priority, v_previous.resulting_quantity,
      v_previous.resulting_version, v_previous.resulting_quantity_version, v_previous.created_at;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('species-quantity:' || p_list_id::text || ':' || p_dex_number::text, 0));
  select * into v_current from public.species_wants want
   where want.list_id = p_list_id and want.dex_number = p_dex_number for update;

  if not found then
    v_quantity := greatest(0, p_quantity_delta);
    v_priority := case when v_quantity = 0 then null else p_revive_priority end;
    if v_quantity > 0 and v_priority is null then raise check_violation using message = 'A priority is required for a new want'; end if;
    insert into public.species_wants(list_id, dex_number, priority, quantity, version, quantity_version)
    values (p_list_id, p_dex_number, v_priority, v_quantity, 1, 1)
    returning * into v_current;
  else
    v_quantity := least(999, greatest(0, v_current.quantity + p_quantity_delta));
    v_priority := case when v_quantity = 0 then null else coalesce(v_current.priority, p_revive_priority) end;
    if v_quantity > 0 and v_priority is null then raise check_violation using message = 'A priority is required to restore a want'; end if;
    update public.species_wants want
       set quantity = v_quantity,
           priority = v_priority,
           quantity_version = want.quantity_version + 1,
           version = want.version + case when want.priority is distinct from v_priority then 1 else 0 end,
           updated_at = now()
     where want.list_id = p_list_id and want.dex_number = p_dex_number
    returning * into v_current;
  end if;

  insert into private.species_quantity_operations(operation_id, list_id, dex_number, quantity_delta, revive_priority,
    resulting_priority, resulting_quantity, resulting_version, resulting_quantity_version, created_by)
  values (p_operation_id, p_list_id, p_dex_number, p_quantity_delta, p_revive_priority,
    v_current.priority, v_current.quantity, v_current.version, v_current.quantity_version, v_actor);
  return query select v_current.dex_number, v_current.priority, v_current.quantity, v_current.version, v_current.quantity_version, v_current.updated_at;
end;
$$;

create or replace function public.apply_exact_card_want(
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
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_actor text := auth.uid()::text;
  v_current public.exact_card_wants%rowtype;
  v_previous private.exact_card_operations%rowtype;
begin
  if v_actor is null then raise insufficient_privilege using message = 'Sign in to edit a list'; end if;
  if not exists (
    select 1 from public.list_members member
    where member.list_id = p_list_id and member.user_id = auth.uid()
      and member.permission in ('owner', 'editor')
  ) then raise insufficient_privilege using message = 'You cannot edit this list'; end if;
  if p_priority not in ('red', 'orange') then raise check_violation using message = 'Invalid card priority'; end if;
  if p_expected_version is null or p_expected_version < 0 then raise check_violation using message = 'Invalid expected version'; end if;
  if char_length(btrim(p_card_id)) not between 1 and 120 or char_length(btrim(p_set_id)) not between 1 and 80
     or char_length(btrim(p_collector_number)) not between 1 and 40 or char_length(btrim(p_card_name)) not between 1 and 160
     or char_length(btrim(p_language)) not between 2 and 12 or char_length(btrim(p_variant)) not between 1 and 40 then
    raise check_violation using message = 'Invalid exact card identity';
  end if;

  select * into v_previous from private.exact_card_operations where operation_id = p_operation_id;
  if found then
    if v_previous.list_id <> p_list_id or v_previous.card_id <> p_card_id or v_previous.language <> p_language
       or v_previous.variant <> p_variant or v_previous.created_by <> v_actor
       or v_previous.requested_priority <> p_priority or v_previous.expected_version <> p_expected_version then
      raise integrity_constraint_violation using message = 'Operation ID was already used for a different request';
    end if;
    select * into v_current from public.exact_card_wants want where want.list_id = p_list_id
      and want.card_id = p_card_id and want.language = p_language and want.variant = p_variant;
    return query select v_current.card_id, v_current.set_id, v_current.collector_number, v_current.card_name, v_current.language,
      v_current.variant, v_previous.resulting_priority, v_previous.resulting_quantity, v_previous.resulting_version,
      v_previous.resulting_quantity_version, v_previous.created_at;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('exact:' || p_list_id::text || ':' || p_card_id || ':' || p_language || ':' || p_variant, 0));
  select * into v_current from public.exact_card_wants want where want.list_id = p_list_id
    and want.card_id = p_card_id and want.language = p_language and want.variant = p_variant for update;

  if not found then
    if p_expected_version <> 0 then raise serialization_failure using message = 'Exact card version conflict'; end if;
    insert into public.exact_card_wants(list_id, card_id, set_id, collector_number, card_name, language, variant, priority, quantity)
    values (p_list_id, btrim(p_card_id), btrim(p_set_id), btrim(p_collector_number), btrim(p_card_name), lower(btrim(p_language)), lower(btrim(p_variant)), p_priority, 1)
    returning * into v_current;
  else
    if v_current.version <> p_expected_version then raise serialization_failure using message = 'Exact card version conflict'; end if;
    update public.exact_card_wants want
       set set_id = btrim(p_set_id), collector_number = btrim(p_collector_number), card_name = btrim(p_card_name),
           priority = p_priority,
           quantity = case when want.quantity = 0 then 1 else want.quantity end,
           version = want.version + 1,
           quantity_version = want.quantity_version + case when want.quantity = 0 then 1 else 0 end,
           updated_at = now()
     where want.list_id = p_list_id and want.card_id = p_card_id and want.language = p_language and want.variant = p_variant
    returning * into v_current;
  end if;

  insert into private.exact_card_operations(operation_id, list_id, card_id, language, variant, requested_priority, expected_version,
    resulting_priority, resulting_quantity, resulting_version, resulting_quantity_version, created_by)
  values (p_operation_id, p_list_id, p_card_id, p_language, p_variant, p_priority, p_expected_version,
    v_current.priority, v_current.quantity, v_current.version, v_current.quantity_version, v_actor);
  return query select v_current.card_id, v_current.set_id, v_current.collector_number, v_current.card_name, v_current.language,
    v_current.variant, v_current.priority, v_current.quantity, v_current.version, v_current.quantity_version, v_current.updated_at;
end;
$$;

create or replace function public.adjust_exact_card_quantity(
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
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_actor text := auth.uid()::text;
  v_current public.exact_card_wants%rowtype;
  v_previous private.exact_card_quantity_operations%rowtype;
  v_quantity integer;
  v_priority text;
begin
  if v_actor is null then raise insufficient_privilege using message = 'Sign in to edit a list'; end if;
  if not exists (
    select 1 from public.list_members member
    where member.list_id = p_list_id and member.user_id = auth.uid()
      and member.permission in ('owner', 'editor')
  ) then raise insufficient_privilege using message = 'You cannot edit this list'; end if;
  if p_quantity_delta = 0 or abs(p_quantity_delta) > 999 then raise check_violation using message = 'Invalid quantity adjustment'; end if;
  if p_revive_priority is not null and p_revive_priority not in ('red', 'orange') then raise check_violation using message = 'Invalid card priority'; end if;

  select * into v_previous from private.exact_card_quantity_operations where operation_id = p_operation_id;
  if found then
    if v_previous.list_id <> p_list_id or v_previous.card_id <> p_card_id or v_previous.language <> p_language
       or v_previous.variant <> p_variant or v_previous.created_by <> v_actor
       or v_previous.quantity_delta <> p_quantity_delta or v_previous.revive_priority is distinct from p_revive_priority then
      raise integrity_constraint_violation using message = 'Operation ID was already used for a different request';
    end if;
    select * into v_current from public.exact_card_wants want where want.list_id = p_list_id
      and want.card_id = p_card_id and want.language = p_language and want.variant = p_variant;
    return query select v_current.card_id, v_current.set_id, v_current.collector_number, v_current.card_name, v_current.language,
      v_current.variant, v_previous.resulting_priority, v_previous.resulting_quantity, v_previous.resulting_version,
      v_previous.resulting_quantity_version, v_previous.created_at;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('exact-quantity:' || p_list_id::text || ':' || p_card_id || ':' || p_language || ':' || p_variant, 0));
  select * into v_current from public.exact_card_wants want where want.list_id = p_list_id
    and want.card_id = p_card_id and want.language = p_language and want.variant = p_variant for update;

  if not found then
    v_quantity := greatest(0, p_quantity_delta);
    v_priority := case when v_quantity = 0 then null else p_revive_priority end;
    if v_quantity > 0 and v_priority is null then raise check_violation using message = 'A priority is required for a new exact card want'; end if;
    insert into public.exact_card_wants(list_id, card_id, set_id, collector_number, card_name, language, variant, priority, quantity)
    values (p_list_id, btrim(p_card_id), btrim(p_set_id), btrim(p_collector_number), btrim(p_card_name), lower(btrim(p_language)), lower(btrim(p_variant)), v_priority, v_quantity)
    returning * into v_current;
  else
    v_quantity := least(999, greatest(0, v_current.quantity + p_quantity_delta));
    v_priority := case when v_quantity = 0 then null else coalesce(v_current.priority, p_revive_priority) end;
    if v_quantity > 0 and v_priority is null then raise check_violation using message = 'A priority is required to restore an exact card want'; end if;
    update public.exact_card_wants want
       set quantity = v_quantity, priority = v_priority,
           quantity_version = want.quantity_version + 1,
           version = want.version + case when want.priority is distinct from v_priority then 1 else 0 end,
           updated_at = now()
     where want.list_id = p_list_id and want.card_id = p_card_id and want.language = p_language and want.variant = p_variant
    returning * into v_current;
  end if;

  insert into private.exact_card_quantity_operations(operation_id, list_id, card_id, language, variant, quantity_delta, revive_priority,
    resulting_priority, resulting_quantity, resulting_version, resulting_quantity_version, created_by)
  values (p_operation_id, p_list_id, p_card_id, p_language, p_variant, p_quantity_delta, p_revive_priority,
    v_current.priority, v_current.quantity, v_current.version, v_current.quantity_version, v_actor);
  return query select v_current.card_id, v_current.set_id, v_current.collector_number, v_current.card_name, v_current.language,
    v_current.variant, v_current.priority, v_current.quantity, v_current.version, v_current.quantity_version, v_current.updated_at;
end;
$$;

revoke all on function public.apply_species_want(uuid, integer, text, bigint, uuid) from public, anon, authenticated;
revoke all on function public.adjust_species_want_quantity(uuid, integer, integer, text, uuid) from public, anon, authenticated;
revoke all on function public.apply_exact_card_want(uuid, text, text, text, text, text, text, text, bigint, uuid) from public, anon, authenticated;
revoke all on function public.adjust_exact_card_quantity(uuid, text, text, text, text, text, text, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.apply_species_want(uuid, integer, text, bigint, uuid) to authenticated;
grant execute on function public.adjust_species_want_quantity(uuid, integer, integer, text, uuid) to authenticated;
grant execute on function public.apply_exact_card_want(uuid, text, text, text, text, text, text, text, bigint, uuid) to authenticated;
grant execute on function public.adjust_exact_card_quantity(uuid, text, text, text, text, text, text, integer, text, uuid) to authenticated;

commit;
