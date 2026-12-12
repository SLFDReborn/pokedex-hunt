begin;

-- Convert the original public shared list into private, authenticated family
-- lists. The existing David & Arwen list and its wants remain untouched; an
-- administrator assigns its first owner after that person signs in once.

alter table public.shopping_lists
  add column if not exists owner_id uuid references auth.users(id) on delete set null;

create table if not exists public.list_members (
  list_id uuid not null references public.shopping_lists(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  permission text not null check (permission in ('owner', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (list_id, user_id)
);

create index if not exists list_members_user_id_idx
  on public.list_members(user_id, list_id);

create table if not exists public.list_invites (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.shopping_lists(id) on delete cascade,
  email text not null check (char_length(email) between 3 and 254 and email = lower(email)),
  permission text not null default 'editor' check (permission in ('editor', 'viewer')),
  invited_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null
);

create unique index if not exists list_invites_one_pending_email_idx
  on public.list_invites(list_id, email)
  where accepted_at is null;

alter table public.list_members enable row level security;
alter table public.list_invites enable row level security;
alter table public.list_members force row level security;
alter table public.list_invites force row level security;

drop policy if exists shopping_lists_shared_read on public.shopping_lists;
drop policy if exists species_wants_shared_read on public.species_wants;

create policy list_members_read_own on public.list_members
for select to authenticated
using (user_id = (select auth.uid()));

create policy shopping_lists_member_read on public.shopping_lists
for select to authenticated
using (
  exists (
    select 1
    from public.list_members member
    where member.list_id = shopping_lists.id
      and member.user_id = (select auth.uid())
  )
);

create policy species_wants_member_read on public.species_wants
for select to authenticated
using (
  exists (
    select 1
    from public.list_members member
    where member.list_id = species_wants.list_id
      and member.user_id = (select auth.uid())
  )
);

revoke all on public.shopping_lists, public.species_wants, public.list_members, public.list_invites from anon, authenticated;
grant select on public.shopping_lists, public.species_wants, public.list_members to authenticated;

create or replace function public.list_my_lists()
returns table (list_id uuid, name text, permission text, owner_id uuid)
language sql
stable
security invoker
set search_path = pg_catalog, public
as $$
  select list.id, list.name, member.permission, list.owner_id
  from public.list_members member
  join public.shopping_lists list on list.id = member.list_id
  where member.user_id = (select auth.uid())
  order by member.created_at, list.name;
$$;

create or replace function public.create_shopping_list(p_name text)
returns table (list_id uuid, name text, permission text, owner_id uuid)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_name text := btrim(p_name);
  v_list_id uuid := gen_random_uuid();
begin
  if v_user_id is null then
    raise insufficient_privilege using message = 'Sign in to create a list';
  end if;
  if v_name is null or char_length(v_name) < 1 or char_length(v_name) > 80 then
    raise check_violation using message = 'List name must be between 1 and 80 characters';
  end if;
  if (
    select count(*)
    from public.shopping_lists owned_list
    where owned_list.owner_id = v_user_id
  ) >= 20 then
    raise program_limit_exceeded using message = 'List limit reached';
  end if;

  insert into public.shopping_lists(id, name, owner_id)
  values (v_list_id, v_name, v_user_id);

  insert into public.list_members(list_id, user_id, permission)
  values (v_list_id, v_user_id, 'owner');

  return query select v_list_id, v_name, 'owner'::text, v_user_id;
end;
$$;

create or replace function public.claim_list_invites()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text;
  v_invite public.list_invites%rowtype;
  v_claimed integer := 0;
begin
  if v_user_id is null then
    raise insufficient_privilege using message = 'Sign in to accept invitations';
  end if;

  select lower(email) into v_email
  from auth.users
  where id = v_user_id and email_confirmed_at is not null;

  if v_email is null then
    return 0;
  end if;

  for v_invite in
    update public.list_invites invite
       set accepted_at = now(), accepted_by = v_user_id
     where invite.email = v_email
       and invite.accepted_at is null
       and invite.expires_at > now()
    returning invite.*
  loop
    insert into public.list_members(list_id, user_id, permission)
    values (v_invite.list_id, v_user_id, v_invite.permission)
    on conflict (list_id, user_id) do nothing;
    v_claimed := v_claimed + 1;
  end loop;

  return v_claimed;
end;
$$;

create or replace function public.invite_list_member(p_list_id uuid, p_email text, p_permission text default 'editor')
returns table (status text, email text)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text := lower(btrim(p_email));
  v_target_id uuid;
begin
  if v_user_id is null then
    raise insufficient_privilege using message = 'Sign in to invite someone';
  end if;
  if not exists (
    select 1 from public.shopping_lists list
    where list.id = p_list_id and list.owner_id = v_user_id
  ) then
    raise insufficient_privilege using message = 'Only the list owner can invite people';
  end if;
  if p_permission not in ('editor', 'viewer') then
    raise check_violation using message = 'Invalid list permission';
  end if;
  if v_email is null or char_length(v_email) < 3 or char_length(v_email) > 254
     or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise check_violation using message = 'Enter a valid email address';
  end if;
  if exists (select 1 from auth.users account where account.id = v_user_id and lower(account.email) = v_email) then
    raise check_violation using message = 'The owner already has access';
  end if;

  select account.id into v_target_id
  from auth.users account
  where lower(account.email) = v_email and account.email_confirmed_at is not null
  order by account.created_at
  limit 1;

  if v_target_id is not null then
    insert into public.list_members(list_id, user_id, permission)
    values (p_list_id, v_target_id, p_permission)
    on conflict (list_id, user_id) do update set permission = excluded.permission;

    update public.list_invites
       set accepted_at = now(), accepted_by = v_target_id
     where list_id = p_list_id and email = v_email and accepted_at is null;

    return query select 'member'::text, v_email;
    return;
  end if;

  update public.list_invites
     set permission = p_permission,
         invited_by = v_user_id,
         created_at = now(),
         expires_at = now() + interval '30 days'
   where list_id = p_list_id and list_invites.email = v_email and accepted_at is null;

  if not found then
    insert into public.list_invites(list_id, email, permission, invited_by)
    values (p_list_id, v_email, p_permission, v_user_id);
  end if;

  return query select 'invited'::text, v_email;
end;
$$;

create or replace function public.get_list_sharing(p_list_id uuid)
returns table (
  entry_type text,
  entry_id uuid,
  email text,
  display_name text,
  permission text,
  created_at timestamptz,
  expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.shopping_lists list
    where list.id = p_list_id and list.owner_id = auth.uid()
  ) then
    raise insufficient_privilege using message = 'Only the list owner can manage sharing';
  end if;

  return query
    select 'member'::text,
           member.user_id,
           lower(account.email),
           coalesce(nullif(account.raw_user_meta_data ->> 'full_name', ''), account.email),
           member.permission,
           member.created_at,
           null::timestamptz
      from public.list_members member
      join auth.users account on account.id = member.user_id
     where member.list_id = p_list_id
    union all
    select 'invite'::text,
           invite.id,
           invite.email,
           invite.email,
           invite.permission,
           invite.created_at,
           invite.expires_at
      from public.list_invites invite
     where invite.list_id = p_list_id
       and invite.accepted_at is null
       and invite.expires_at > now()
    order by 1 desc, 6;
end;
$$;

create or replace function public.remove_list_member(p_list_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.shopping_lists list
    where list.id = p_list_id and list.owner_id = auth.uid()
  ) then
    raise insufficient_privilege using message = 'Only the list owner can remove people';
  end if;
  if p_user_id = auth.uid() then
    raise check_violation using message = 'The owner cannot remove themselves';
  end if;

  delete from public.list_members
  where list_id = p_list_id and user_id = p_user_id and permission <> 'owner';
end;
$$;

create or replace function public.cancel_list_invite(p_list_id uuid, p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.shopping_lists list
    where list.id = p_list_id and list.owner_id = auth.uid()
  ) then
    raise insufficient_privilege using message = 'Only the list owner can cancel invitations';
  end if;

  delete from public.list_invites
  where id = p_invite_id and list_id = p_list_id and accepted_at is null;
end;
$$;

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
  if v_actor is null then
    raise insufficient_privilege using message = 'Sign in to edit a list';
  end if;
  if not exists (
    select 1 from public.list_members member
    where member.list_id = p_list_id
      and member.user_id = auth.uid()
      and member.permission in ('owner', 'editor')
  ) then
    raise insufficient_privilege using message = 'You cannot edit this list';
  end if;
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

-- This helper is intentionally not granted to browser roles. Run it from the
-- SQL Editor after the first owner has signed in with Google once:
-- select private.assign_legacy_list_owner('owner@example.com');
create or replace function private.assign_legacy_list_owner(p_email text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_user_id uuid;
  v_list_id constant uuid := '71b85130-88c7-4a63-a5c6-49160e89d850'::uuid;
  v_existing_owner uuid;
begin
  select id into v_user_id
  from auth.users
  where lower(email) = lower(btrim(p_email)) and email_confirmed_at is not null
  order by created_at
  limit 1;

  if v_user_id is null then
    raise no_data_found using message = 'That confirmed account has not signed in yet';
  end if;

  select owner_id into v_existing_owner
  from public.shopping_lists
  where id = v_list_id
  for update;

  if not found then
    raise no_data_found using message = 'The legacy David & Arwen list does not exist';
  end if;
  if v_existing_owner is not null and v_existing_owner <> v_user_id then
    raise insufficient_privilege using message = 'The legacy list already has a different owner';
  end if;

  update public.shopping_lists set owner_id = v_user_id where id = v_list_id;
  insert into public.list_members(list_id, user_id, permission)
  values (v_list_id, v_user_id, 'owner')
  on conflict (list_id, user_id) do update set permission = 'owner';

  return v_user_id;
end;
$$;

revoke all on function public.list_my_lists() from public, anon, authenticated;
revoke all on function public.create_shopping_list(text) from public, anon, authenticated;
revoke all on function public.claim_list_invites() from public, anon, authenticated;
revoke all on function public.invite_list_member(uuid, text, text) from public, anon, authenticated;
revoke all on function public.get_list_sharing(uuid) from public, anon, authenticated;
revoke all on function public.remove_list_member(uuid, uuid) from public, anon, authenticated;
revoke all on function public.cancel_list_invite(uuid, uuid) from public, anon, authenticated;
revoke all on function public.apply_species_want(uuid, integer, text, bigint, uuid) from public, anon, authenticated;
revoke all on function private.assign_legacy_list_owner(text) from public, anon, authenticated;

grant execute on function public.list_my_lists() to authenticated;
grant execute on function public.create_shopping_list(text) to authenticated;
grant execute on function public.claim_list_invites() to authenticated;
grant execute on function public.invite_list_member(uuid, text, text) to authenticated;
grant execute on function public.get_list_sharing(uuid) to authenticated;
grant execute on function public.remove_list_member(uuid, uuid) to authenticated;
grant execute on function public.cancel_list_invite(uuid, uuid) to authenticated;
grant execute on function public.apply_species_want(uuid, integer, text, bigint, uuid) to authenticated;

commit;
