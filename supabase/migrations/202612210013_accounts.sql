-- Accounts schema (phase 2 of docs/DATA_MODEL.md): display profiles and application roles.
-- Apply after 012. Existing behaviour is preserved: private.catalogue_admins keeps working as a compatibility view.
begin;

create schema accounts;
revoke all on schema accounts from public, anon, authenticated;

create table accounts.profile (
 user_id uuid primary key references auth.users(id) on delete cascade,
 display_name text not null check (char_length(btrim(display_name)) between 1 and 60),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table accounts.app_role (
 user_id uuid not null references auth.users(id) on delete cascade,
 role text not null check (role in ('catalog_admin')),
 granted_by uuid references auth.users(id) on delete set null,
 granted_at timestamptz not null default now(),
 primary key (user_id, role)
);
alter table accounts.profile enable row level security;
alter table accounts.app_role enable row level security;
revoke all on accounts.profile, accounts.app_role from public, anon, authenticated;

-- Name shown to other people: Google/Auth full name, then the email's local part, then a neutral fallback.
create function accounts.default_display_name(p_email text, p_meta jsonb) returns text
language sql immutable set search_path = '' as $$
 select left(btrim(coalesce(nullif(btrim(p_meta->>'full_name'), ''), nullif(btrim(p_meta->>'name'), ''),
  nullif(btrim(split_part(coalesce(p_email, ''), '@', 1)), ''), 'Player')), 60);
$$;

create function accounts.has_role(p_role text) returns boolean
language sql stable security definer set search_path = '' as $$
 select exists(select 1 from accounts.app_role r where r.user_id = auth.uid() and r.role = p_role);
$$;

create function accounts.display_name(p_user_id uuid) returns text
language sql stable security definer set search_path = '' as $$
 select p.display_name from accounts.profile p where p.user_id = p_user_id;
$$;

-- Never block sign-up: a missing profile is created lazily by accounts_my_profile.
create function accounts.on_user_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 insert into accounts.profile(user_id, display_name) values (new.id, accounts.default_display_name(new.email, new.raw_user_meta_data))
 on conflict (user_id) do nothing;
 return new;
exception when others then
 return new;
end;
$$;
create trigger accounts_profile_on_signup after insert on auth.users for each row execute function accounts.on_user_created();

insert into accounts.profile(user_id, display_name, created_at)
select u.id, accounts.default_display_name(u.email, u.raw_user_meta_data), coalesce(u.created_at, now()) from auth.users u
on conflict (user_id) do nothing;

-- ---------------------------------------------------------------- catalogue administrators move to app_role
insert into accounts.app_role(user_id, role) select a.user_id, 'catalog_admin' from private.catalogue_admins a on conflict do nothing;
drop table private.catalogue_admins;
-- Legacy functions and operator instructions still read and write private.catalogue_admins.
create view private.catalogue_admins as select r.user_id from accounts.app_role r where r.role = 'catalog_admin';
create function private.catalogue_admins_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if tg_op = 'INSERT' then
  insert into accounts.app_role(user_id, role, granted_by) values (new.user_id, 'catalog_admin', auth.uid()) on conflict do nothing;
  return new;
 end if;
 delete from accounts.app_role where user_id = old.user_id and role = 'catalog_admin';
 return old;
end;
$$;
create trigger catalogue_admins_write instead of insert or delete on private.catalogue_admins
 for each row execute function private.catalogue_admins_write();
revoke all on private.catalogue_admins from public, anon, authenticated;
revoke all on function private.catalogue_admins_write() from public, anon, authenticated;

create or replace function catalog.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
 select accounts.has_role('catalog_admin');
$$;

-- ---------------------------------------------------------------- RPCs
create function public.accounts_my_profile() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_row accounts.profile%rowtype;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read your profile.'; end if;
 insert into accounts.profile(user_id, display_name)
 select u.id, accounts.default_display_name(u.email, u.raw_user_meta_data) from auth.users u where u.id = auth.uid()
 on conflict (user_id) do nothing;
 select * into v_row from accounts.profile where user_id = auth.uid();
 if not found then raise insufficient_privilege using message = 'This account is unavailable.'; end if;
 return jsonb_build_object('userId', v_row.user_id, 'displayName', v_row.display_name,
  'roles', coalesce((select jsonb_agg(r.role order by r.role) from accounts.app_role r where r.user_id = v_row.user_id), '[]'::jsonb));
end;
$$;

create function public.accounts_set_display_name(p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_name text := btrim(coalesce(p_name, ''));
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to change your name.'; end if;
 if char_length(v_name) not between 1 and 60 or v_name ~ '[[:cntrl:]]' then raise exception 'Invalid display name: use 1 to 60 characters without control characters.'; end if;
 perform public.accounts_my_profile();
 update accounts.profile set display_name = v_name, updated_at = now() where user_id = auth.uid();
 return public.accounts_my_profile();
end;
$$;

revoke all on all functions in schema accounts from public, anon, authenticated;
revoke all on function public.accounts_my_profile(), public.accounts_set_display_name(text) from public, anon, authenticated;
grant execute on function public.accounts_my_profile(), public.accounts_set_display_name(text) to authenticated;

notify pgrst, 'reload schema';
commit;
