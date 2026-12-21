-- Wishlist list and sharing API (phase 3d of docs/DATA_MODEL.md). Apply after 017. Additive: nothing in the app calls these yet.
-- Semantics match the legacy functions (owners are equal co-owners, viewers read only, the last owner is protected).
begin;

create function public.wishlist_list_mine() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read your lists'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'marker', l.marker, 'permission', m.permission, 'ownerId', l.owner_id,
   'collectionId', l.collection_id, 'isSample', exists (select 1 from private.test_sample_lists s where s.list_id = l.id))
  order by case when m.permission = 'owner' then 0 else 1 end, m.created_at, l.name)
  from wishlist.member m join wishlist.list l on l.id = m.list_id where m.user_id = auth.uid()), '[]'::jsonb);
end;
$$;

create function public.wishlist_create(p_name text, p_marker text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_name text := btrim(coalesce(p_name, '')); v_marker text := upper(btrim(coalesce(p_marker, ''))); v_id uuid := gen_random_uuid();
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to create a list'; end if;
 if char_length(v_name) not between 1 and 80 then raise check_violation using message = 'List name must be between 1 and 80 characters'; end if;
 if v_marker !~ '^[A-Z]{1,3}$' then raise check_violation using message = 'Marker must contain one to three letters'; end if;
 if (select count(*) from wishlist.member m where m.user_id = auth.uid() and m.permission = 'owner') >= 20
  then raise program_limit_exceeded using message = 'List limit reached'; end if;
 insert into wishlist.list(id, name, marker, owner_id) values (v_id, v_name, v_marker, auth.uid());
 insert into wishlist.member(list_id, user_id, permission) values (v_id, auth.uid(), 'owner');
 return jsonb_build_object('id', v_id, 'name', v_name, 'marker', v_marker, 'permission', 'owner', 'ownerId', auth.uid(), 'collectionId', null, 'isSample', false);
end;
$$;

create function public.wishlist_rename(p_list_id uuid, p_name text, p_marker text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_name text := btrim(coalesce(p_name, '')); v_marker text := upper(btrim(coalesce(p_marker, '')));
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to change list settings'; end if;
 perform 1 from wishlist.list l where l.id = p_list_id for update;
 if wishlist.permission(p_list_id) is distinct from 'owner' then raise insufficient_privilege using message = 'Only a list owner can change list settings'; end if;
 if char_length(v_name) not between 1 and 80 then raise check_violation using message = 'List name must be between 1 and 80 characters'; end if;
 if v_marker !~ '^[A-Z]{1,3}$' then raise check_violation using message = 'Marker must contain one to three letters'; end if;
 update wishlist.list set name = v_name, marker = v_marker where id = p_list_id;
end;
$$;

-- Choose which collection Hunt compares against (null unlinks). The caller must own the list and be a member of the collection.
create function public.wishlist_set_collection(p_list_id uuid, p_collection_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to change list settings'; end if;
 perform 1 from wishlist.list l where l.id = p_list_id for update;
 if wishlist.permission(p_list_id) is distinct from 'owner' then raise insufficient_privilege using message = 'Only a list owner can change list settings'; end if;
 if p_collection_id is not null and collection.permission(p_collection_id) is null then raise insufficient_privilege using message = 'This collection is unavailable'; end if;
 update wishlist.list set collection_id = p_collection_id where id = p_list_id;
end;
$$;

create function public.wishlist_invite(p_list_id uuid, p_email text, p_permission text default 'owner') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_email text := lower(btrim(coalesce(p_email, ''))); v_permission text := case when p_permission = 'editor' then 'owner' else p_permission end; v_target uuid;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to invite someone'; end if;
 perform 1 from wishlist.list l where l.id = p_list_id for update;
 if wishlist.permission(p_list_id) is distinct from 'owner' then raise insufficient_privilege using message = 'Only a list owner can invite people'; end if;
 if v_permission not in ('owner', 'viewer') then raise check_violation using message = 'Invalid list permission'; end if;
 if char_length(v_email) not between 3 and 254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then raise check_violation using message = 'Enter a valid email address'; end if;
 if exists (select 1 from auth.users a where a.id = auth.uid() and lower(a.email) = v_email) then raise check_violation using message = 'This account already has access'; end if;
 select a.id into v_target from auth.users a where lower(a.email) = v_email and a.email_confirmed_at is not null order by a.created_at limit 1;
 if v_target is not null then
  insert into wishlist.member(list_id, user_id, permission) values (p_list_id, v_target, v_permission)
  on conflict (list_id, user_id) do update set permission = excluded.permission;
  update wishlist.invite set accepted_at = now(), accepted_by = v_target where list_id = p_list_id and email = v_email and accepted_at is null;
  return jsonb_build_object('status', 'member', 'email', v_email);
 end if;
 update wishlist.invite set permission = v_permission, invited_by = auth.uid(), created_at = now(), expires_at = now() + interval '30 days'
 where list_id = p_list_id and email = v_email and accepted_at is null;
 if not found then insert into wishlist.invite(list_id, email, permission, invited_by) values (p_list_id, v_email, v_permission, auth.uid()); end if;
 return jsonb_build_object('status', 'invited', 'email', v_email);
end;
$$;

create function public.wishlist_get_sharing(p_list_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null or wishlist.permission(p_list_id) is distinct from 'owner' then raise insufficient_privilege using message = 'Only a list owner can manage sharing'; end if;
 return coalesce((select jsonb_agg(e.entry order by e.sort, e.created_at) from (
  select 0 as sort, m.created_at, jsonb_build_object('type', 'member', 'id', m.user_id, 'email', lower(a.email),
   'displayName', coalesce(accounts.display_name(m.user_id), a.email), 'permission', m.permission, 'createdAt', m.created_at, 'expiresAt', null) as entry
  from wishlist.member m join auth.users a on a.id = m.user_id where m.list_id = p_list_id
  union all
  select 1, i.created_at, jsonb_build_object('type', 'invite', 'id', i.id, 'email', i.email, 'displayName', i.email, 'permission', i.permission,
   'createdAt', i.created_at, 'expiresAt', i.expires_at)
  from wishlist.invite i where i.list_id = p_list_id and i.accepted_at is null and i.expires_at > now()) e), '[]'::jsonb);
end;
$$;

create function public.wishlist_set_member_permission(p_list_id uuid, p_user_id uuid, p_permission text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_current text;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to change member permissions'; end if;
 -- Serialize owner changes per list so two owners cannot demote each other and leave the list ownerless.
 perform 1 from wishlist.list l where l.id = p_list_id for update;
 if wishlist.permission(p_list_id) is distinct from 'owner' then raise insufficient_privilege using message = 'Only a list owner can change member permissions'; end if;
 if p_permission not in ('owner', 'viewer') then raise check_violation using message = 'Invalid list permission'; end if;
 select m.permission into v_current from wishlist.member m where m.list_id = p_list_id and m.user_id = p_user_id for update;
 if not found then raise no_data_found using message = 'List member not found'; end if;
 if v_current = 'owner' and p_permission = 'viewer'
  and (select count(*) from wishlist.member m where m.list_id = p_list_id and m.permission = 'owner') <= 1
  then raise check_violation using message = 'A list must keep at least one owner'; end if;
 update wishlist.member set permission = p_permission where list_id = p_list_id and user_id = p_user_id;
end;
$$;

create function public.wishlist_remove_member(p_list_id uuid, p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_permission text;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to remove people'; end if;
 perform 1 from wishlist.list l where l.id = p_list_id for update;
 if wishlist.permission(p_list_id) is distinct from 'owner' then raise insufficient_privilege using message = 'Only a list owner can remove people'; end if;
 select m.permission into v_permission from wishlist.member m where m.list_id = p_list_id and m.user_id = p_user_id for update;
 if not found then return; end if;
 if v_permission = 'owner' and (select count(*) from wishlist.member m where m.list_id = p_list_id and m.permission = 'owner') <= 1
  then raise check_violation using message = 'The final owner cannot be removed'; end if;
 delete from wishlist.member where list_id = p_list_id and user_id = p_user_id;
end;
$$;

create function public.wishlist_cancel_invite(p_list_id uuid, p_invite_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to cancel invitations'; end if;
 perform 1 from wishlist.list l where l.id = p_list_id for update;
 if wishlist.permission(p_list_id) is distinct from 'owner' then raise insufficient_privilege using message = 'Only a list owner can cancel invitations'; end if;
 delete from wishlist.invite where id = p_invite_id and list_id = p_list_id and accepted_at is null;
end;
$$;

-- Accept every pending, unexpired invitation for the caller's confirmed email (lists and collections). Returns how many were accepted.
create function public.accounts_claim_invites() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_email text; v_invite record; v_claimed integer := 0;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to accept invitations'; end if;
 select lower(a.email) into v_email from auth.users a where a.id = auth.uid() and a.email_confirmed_at is not null;
 if v_email is null then return 0; end if;
 for v_invite in update wishlist.invite i set accepted_at = now(), accepted_by = auth.uid()
  where i.email = v_email and i.accepted_at is null and i.expires_at > now() returning i.list_id, i.permission loop
  insert into wishlist.member(list_id, user_id, permission) values (v_invite.list_id, auth.uid(), v_invite.permission) on conflict (list_id, user_id) do nothing;
  v_claimed := v_claimed + 1;
 end loop;
 for v_invite in update collection.invite i set accepted_at = now(), accepted_by = auth.uid()
  where i.email = v_email and i.accepted_at is null and i.expires_at > now() returning i.collection_id, i.permission loop
  insert into collection.member(collection_id, user_id, permission) values (v_invite.collection_id, auth.uid(), v_invite.permission) on conflict (collection_id, user_id) do nothing;
  v_claimed := v_claimed + 1;
 end loop;
 return v_claimed;
end;
$$;

revoke all on function public.wishlist_list_mine(), public.wishlist_create(text, text), public.wishlist_rename(uuid, text, text), public.wishlist_set_collection(uuid, uuid),
 public.wishlist_invite(uuid, text, text), public.wishlist_get_sharing(uuid), public.wishlist_set_member_permission(uuid, uuid, text),
 public.wishlist_remove_member(uuid, uuid), public.wishlist_cancel_invite(uuid, uuid), public.accounts_claim_invites() from public, anon, authenticated;
grant execute on function public.wishlist_list_mine(), public.wishlist_create(text, text), public.wishlist_rename(uuid, text, text), public.wishlist_set_collection(uuid, uuid),
 public.wishlist_invite(uuid, text, text), public.wishlist_get_sharing(uuid), public.wishlist_set_member_permission(uuid, uuid, text),
 public.wishlist_remove_member(uuid, uuid), public.wishlist_cancel_invite(uuid, uuid), public.accounts_claim_invites() to authenticated;

notify pgrst, 'reload schema';
commit;
