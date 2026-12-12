begin;

alter table public.shopping_lists
  add column if not exists marker text;

update public.shopping_lists
set marker = case
  when id = '71b85130-88c7-4a63-a5c6-49160e89d850'::uuid then 'DNA'
  else coalesce(nullif(left(regexp_replace(upper(name), '[^A-Z]', '', 'g'), 3), ''), 'LST')
end
where marker is null;

alter table public.shopping_lists
  alter column marker set default 'LST',
  alter column marker set not null,
  drop constraint if exists shopping_lists_marker_check;
alter table public.shopping_lists
  add constraint shopping_lists_marker_check check (marker ~ '^[A-Z]{1,3}$');

-- Editors from the earlier permission model become equal co-owners.
update public.list_members set permission = 'owner' where permission = 'editor';
update public.list_invites set permission = 'owner' where permission = 'editor';

alter table public.list_members drop constraint if exists list_members_permission_check;
alter table public.list_members
  add constraint list_members_permission_check check (permission in ('owner', 'viewer'));

alter table public.list_invites drop constraint if exists list_invites_permission_check;
alter table public.list_invites alter column permission set default 'owner';
alter table public.list_invites
  add constraint list_invites_permission_check check (permission in ('owner', 'viewer'));

create or replace function private.is_list_owner(p_list_id uuid, p_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, private
as $$
  select exists (
    select 1 from public.list_members member
    where member.list_id = p_list_id
      and member.user_id = p_user_id
      and member.permission = 'owner'
  );
$$;

revoke all on function private.is_list_owner(uuid, uuid) from public, anon, authenticated;

create or replace function public.list_my_lists_v2()
returns table (list_id uuid, name text, marker text, permission text, owner_id uuid)
language sql
stable
security invoker
set search_path = pg_catalog, public
as $$
  select list.id, list.name, list.marker, member.permission, list.owner_id
  from public.list_members member
  join public.shopping_lists list on list.id = member.list_id
  where member.user_id = (select auth.uid())
  order by case when member.permission = 'owner' then 0 else 1 end, member.created_at, list.name;
$$;

create or replace function public.create_family_list(p_name text, p_marker text)
returns table (list_id uuid, name text, marker text, permission text, owner_id uuid)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_name text := btrim(p_name);
  v_marker text := upper(btrim(p_marker));
  v_list_id uuid := gen_random_uuid();
begin
  if v_user_id is null then raise insufficient_privilege using message = 'Sign in to create a list'; end if;
  if v_name is null or char_length(v_name) < 1 or char_length(v_name) > 80 then
    raise check_violation using message = 'List name must be between 1 and 80 characters';
  end if;
  if v_marker is null or v_marker !~ '^[A-Z]{1,3}$' then
    raise check_violation using message = 'Marker must contain one to three letters';
  end if;
  if (
    select count(*) from public.list_members member
    where member.user_id = v_user_id and member.permission = 'owner'
  ) >= 20 then raise program_limit_exceeded using message = 'List limit reached'; end if;

  insert into public.shopping_lists(id, name, marker, owner_id)
  values (v_list_id, v_name, v_marker, v_user_id);
  insert into public.list_members(list_id, user_id, permission)
  values (v_list_id, v_user_id, 'owner');
  return query select v_list_id, v_name, v_marker, 'owner'::text, v_user_id;
end;
$$;

create or replace function public.rename_family_list(p_list_id uuid, p_name text, p_marker text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_name text := btrim(p_name);
  v_marker text := upper(btrim(p_marker));
begin
  if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to change list settings'; end if;
  perform 1 from public.shopping_lists where id = p_list_id for update;
  if not private.is_list_owner(p_list_id, auth.uid()) then
    raise insufficient_privilege using message = 'Only a list owner can change list settings';
  end if;
  if v_name is null or char_length(v_name) < 1 or char_length(v_name) > 80 then
    raise check_violation using message = 'List name must be between 1 and 80 characters';
  end if;
  if v_marker is null or v_marker !~ '^[A-Z]{1,3}$' then
    raise check_violation using message = 'Marker must contain one to three letters';
  end if;
  update public.shopping_lists set name = v_name, marker = v_marker where id = p_list_id;
end;
$$;

create or replace function public.invite_list_member(p_list_id uuid, p_email text, p_permission text default 'owner')
returns table (status text, email text)
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text := lower(btrim(p_email));
  v_permission text := case when p_permission = 'editor' then 'owner' else p_permission end;
  v_target_id uuid;
begin
  if v_user_id is null then raise insufficient_privilege using message = 'Sign in to invite someone'; end if;
  perform 1 from public.shopping_lists where id = p_list_id for update;
  if not private.is_list_owner(p_list_id, v_user_id) then
    raise insufficient_privilege using message = 'Only a list owner can invite people';
  end if;
  if v_permission not in ('owner', 'viewer') then raise check_violation using message = 'Invalid list permission'; end if;
  if v_email is null or char_length(v_email) < 3 or char_length(v_email) > 254
     or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise check_violation using message = 'Enter a valid email address';
  end if;
  if exists (select 1 from auth.users account where account.id = v_user_id and lower(account.email) = v_email) then
    raise check_violation using message = 'This account already has access';
  end if;

  select account.id into v_target_id from auth.users account
  where lower(account.email) = v_email and account.email_confirmed_at is not null
  order by account.created_at limit 1;

  if v_target_id is not null then
    insert into public.list_members(list_id, user_id, permission)
    values (p_list_id, v_target_id, v_permission)
    on conflict (list_id, user_id) do update set permission = excluded.permission;
    update public.list_invites set accepted_at = now(), accepted_by = v_target_id
    where list_id = p_list_id and list_invites.email = v_email and accepted_at is null;
    return query select 'member'::text, v_email;
    return;
  end if;

  update public.list_invites set permission = v_permission, invited_by = v_user_id,
    created_at = now(), expires_at = now() + interval '30 days'
  where list_id = p_list_id and list_invites.email = v_email and accepted_at is null;
  if not found then
    insert into public.list_invites(list_id, email, permission, invited_by)
    values (p_list_id, v_email, v_permission, v_user_id);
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
set search_path = pg_catalog, public, private
as $$
begin
  if auth.uid() is null or not private.is_list_owner(p_list_id, auth.uid()) then
    raise insufficient_privilege using message = 'Only a list owner can manage sharing';
  end if;
  return query
    select 'member'::text, member.user_id, lower(account.email),
           coalesce(nullif(account.raw_user_meta_data ->> 'full_name', ''), account.email),
           member.permission, member.created_at, null::timestamptz
    from public.list_members member join auth.users account on account.id = member.user_id
    where member.list_id = p_list_id
    union all
    select 'invite'::text, invite.id, invite.email, invite.email,
           invite.permission, invite.created_at, invite.expires_at
    from public.list_invites invite
    where invite.list_id = p_list_id and invite.accepted_at is null and invite.expires_at > now()
    order by 1 desc, 6;
end;
$$;

create or replace function public.set_list_member_permission(p_list_id uuid, p_user_id uuid, p_permission text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_current text;
  v_owner_count integer;
begin
  if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to change member permissions'; end if;
  -- Serialize owner changes per list so two owners cannot simultaneously
  -- demote each other and leave the list ownerless.
  perform 1 from public.shopping_lists where id = p_list_id for update;
  if not private.is_list_owner(p_list_id, auth.uid()) then
    raise insufficient_privilege using message = 'Only a list owner can change member permissions';
  end if;
  if p_permission not in ('owner', 'viewer') then raise check_violation using message = 'Invalid list permission'; end if;
  select permission into v_current from public.list_members
  where list_id = p_list_id and user_id = p_user_id for update;
  if not found then raise no_data_found using message = 'List member not found'; end if;
  if v_current = 'owner' and p_permission = 'viewer' then
    select count(*) into v_owner_count from public.list_members
    where list_id = p_list_id and permission = 'owner';
    if v_owner_count <= 1 then raise check_violation using message = 'A list must keep at least one owner'; end if;
  end if;
  update public.list_members set permission = p_permission
  where list_id = p_list_id and user_id = p_user_id;
end;
$$;

create or replace function public.remove_list_member(p_list_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_permission text;
  v_owner_count integer;
begin
  if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to remove people'; end if;
  perform 1 from public.shopping_lists where id = p_list_id for update;
  if not private.is_list_owner(p_list_id, auth.uid()) then
    raise insufficient_privilege using message = 'Only a list owner can remove people';
  end if;
  select permission into v_permission from public.list_members
  where list_id = p_list_id and user_id = p_user_id for update;
  if not found then return; end if;
  if v_permission = 'owner' then
    select count(*) into v_owner_count from public.list_members
    where list_id = p_list_id and permission = 'owner';
    if v_owner_count <= 1 then raise check_violation using message = 'The final owner cannot be removed'; end if;
  end if;
  delete from public.list_members where list_id = p_list_id and user_id = p_user_id;
end;
$$;

create or replace function public.cancel_list_invite(p_list_id uuid, p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to cancel invitations'; end if;
  perform 1 from public.shopping_lists where id = p_list_id for update;
  if not private.is_list_owner(p_list_id, auth.uid()) then
    raise insufficient_privilege using message = 'Only a list owner can cancel invitations';
  end if;
  delete from public.list_invites where id = p_invite_id and list_id = p_list_id and accepted_at is null;
end;
$$;

revoke all on function public.list_my_lists_v2() from public, anon, authenticated;
revoke all on function public.create_family_list(text, text) from public, anon, authenticated;
revoke all on function public.rename_family_list(uuid, text, text) from public, anon, authenticated;
revoke all on function public.invite_list_member(uuid, text, text) from public, anon, authenticated;
revoke all on function public.get_list_sharing(uuid) from public, anon, authenticated;
revoke all on function public.set_list_member_permission(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.remove_list_member(uuid, uuid) from public, anon, authenticated;
revoke all on function public.cancel_list_invite(uuid, uuid) from public, anon, authenticated;

grant execute on function public.list_my_lists_v2() to authenticated;
grant execute on function public.create_family_list(text, text) to authenticated;
grant execute on function public.rename_family_list(uuid, text, text) to authenticated;
grant execute on function public.invite_list_member(uuid, text, text) to authenticated;
grant execute on function public.get_list_sharing(uuid) to authenticated;
grant execute on function public.set_list_member_permission(uuid, uuid, text) to authenticated;
grant execute on function public.remove_list_member(uuid, uuid) to authenticated;
grant execute on function public.cancel_list_invite(uuid, uuid) to authenticated;

commit;
