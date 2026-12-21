-- Collection sharing and catalogue snapshot (stage 1 of the client switch). Apply after 021. Additive.
-- Collections get their own members: owners are equal co-owners, viewers read only, the last owner is protected (trigger in 015).
begin;

create function public.collection_invite(p_collection_id uuid, p_email text, p_permission text default 'owner') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_email text := lower(btrim(coalesce(p_email, ''))); v_permission text := case when p_permission = 'editor' then 'owner' else p_permission end; v_target uuid;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to invite someone'; end if;
 perform 1 from collection.collection c where c.id = p_collection_id for update;
 if collection.permission(p_collection_id) is distinct from 'owner' then raise insufficient_privilege using message = 'Only a collection owner can invite people'; end if;
 if v_permission not in ('owner', 'viewer') then raise check_violation using message = 'Invalid collection permission'; end if;
 if char_length(v_email) not between 3 and 254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then raise check_violation using message = 'Enter a valid email address'; end if;
 if exists (select 1 from auth.users a where a.id = auth.uid() and lower(a.email) = v_email) then raise check_violation using message = 'This account already has access'; end if;
 select a.id into v_target from auth.users a where lower(a.email) = v_email and a.email_confirmed_at is not null order by a.created_at limit 1;
 if v_target is not null then
  insert into collection.member(collection_id, user_id, permission) values (p_collection_id, v_target, v_permission)
  on conflict (collection_id, user_id) do update set permission = excluded.permission;
  update collection.invite set accepted_at = now(), accepted_by = v_target where collection_id = p_collection_id and email = v_email and accepted_at is null;
  return jsonb_build_object('status', 'member', 'email', v_email);
 end if;
 update collection.invite set permission = v_permission, invited_by = auth.uid(), created_at = now(), expires_at = now() + interval '30 days'
 where collection_id = p_collection_id and email = v_email and accepted_at is null;
 if not found then insert into collection.invite(collection_id, email, permission, invited_by) values (p_collection_id, v_email, v_permission, auth.uid()); end if;
 return jsonb_build_object('status', 'invited', 'email', v_email);
end;
$$;

create function public.collection_get_sharing(p_collection_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null or collection.permission(p_collection_id) is distinct from 'owner' then raise insufficient_privilege using message = 'Only a collection owner can manage sharing'; end if;
 return coalesce((select jsonb_agg(e.entry order by e.sort, e.created_at) from (
  select 0 as sort, m.created_at, jsonb_build_object('type', 'member', 'id', m.user_id, 'email', lower(a.email),
   'displayName', coalesce(accounts.display_name(m.user_id), a.email), 'permission', m.permission, 'createdAt', m.created_at, 'expiresAt', null) as entry
  from collection.member m join auth.users a on a.id = m.user_id where m.collection_id = p_collection_id
  union all
  select 1, i.created_at, jsonb_build_object('type', 'invite', 'id', i.id, 'email', i.email, 'displayName', i.email, 'permission', i.permission,
   'createdAt', i.created_at, 'expiresAt', i.expires_at)
  from collection.invite i where i.collection_id = p_collection_id and i.accepted_at is null and i.expires_at > now()) e), '[]'::jsonb);
end;
$$;

create function public.collection_set_member_permission(p_collection_id uuid, p_user_id uuid, p_permission text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_current text;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to change member permissions'; end if;
 -- Serialize owner changes so two owners cannot demote each other and leave the collection ownerless.
 perform 1 from collection.collection c where c.id = p_collection_id for update;
 if collection.permission(p_collection_id) is distinct from 'owner' then raise insufficient_privilege using message = 'Only a collection owner can change member permissions'; end if;
 if p_permission not in ('owner', 'viewer') then raise check_violation using message = 'Invalid collection permission'; end if;
 select m.permission into v_current from collection.member m where m.collection_id = p_collection_id and m.user_id = p_user_id for update;
 if not found then raise no_data_found using message = 'Collection member not found'; end if;
 if v_current = 'owner' and p_permission = 'viewer'
  and (select count(*) from collection.member m where m.collection_id = p_collection_id and m.permission = 'owner') <= 1
  then raise check_violation using message = 'A collection must keep at least one owner'; end if;
 update collection.member set permission = p_permission where collection_id = p_collection_id and user_id = p_user_id;
end;
$$;

create function public.collection_remove_member(p_collection_id uuid, p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_permission text;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to remove people'; end if;
 perform 1 from collection.collection c where c.id = p_collection_id for update;
 if collection.permission(p_collection_id) is distinct from 'owner' then raise insufficient_privilege using message = 'Only a collection owner can remove people'; end if;
 select m.permission into v_permission from collection.member m where m.collection_id = p_collection_id and m.user_id = p_user_id for update;
 if not found then return; end if;
 if v_permission = 'owner' and (select count(*) from collection.member m where m.collection_id = p_collection_id and m.permission = 'owner') <= 1
  then raise check_violation using message = 'The final owner cannot be removed'; end if;
 delete from collection.member where collection_id = p_collection_id and user_id = p_user_id;
end;
$$;

create function public.collection_cancel_invite(p_collection_id uuid, p_invite_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to cancel invitations'; end if;
 perform 1 from collection.collection c where c.id = p_collection_id for update;
 if collection.permission(p_collection_id) is distinct from 'owner' then raise insufficient_privilege using message = 'Only a collection owner can cancel invitations'; end if;
 delete from collection.invite where id = p_invite_id and collection_id = p_collection_id and accepted_at is null;
end;
$$;

-- Accepts the caller's pending, unexpired collection invitations (confirmed email only). Returns how many were accepted.
create function public.collection_claim_invites() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_email text; v_invite record; v_claimed integer := 0;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to accept invitations'; end if;
 select lower(a.email) into v_email from auth.users a where a.id = auth.uid() and a.email_confirmed_at is not null;
 if v_email is null then return 0; end if;
 for v_invite in update collection.invite i set accepted_at = now(), accepted_by = auth.uid()
  where i.email = v_email and i.accepted_at is null and i.expires_at > now() returning i.collection_id, i.permission loop
  insert into collection.member(collection_id, user_id, permission) values (v_invite.collection_id, auth.uid(), v_invite.permission) on conflict (collection_id, user_id) do nothing;
  v_claimed := v_claimed + 1;
 end loop;
 return v_claimed;
end;
$$;

-- One-shot catalogue for clients that browse everything (for example Lorcana's few thousand printings) and cache it locally by
-- dataset revision. Larger catalogues must be requested by set.
create function public.catalog_snapshot(p_game text, p_language text default 'en', p_set_ids uuid[] default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_count bigint;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read the catalogue'; end if;
 if not exists (select 1 from catalog.game g where g.id = p_game) then raise exception 'Unknown game.'; end if;
 if not exists (select 1 from catalog.language l where l.code = p_language) then raise exception 'Unknown language.'; end if;
 select count(*) into v_count from catalog.card c where c.game_id = p_game and c.language = p_language and (p_set_ids is null or c.set_id = any(p_set_ids));
 if v_count > 20000 then raise exception 'This catalogue is too large for one snapshot; request it by set.'; end if;
 return jsonb_build_object('game', p_game, 'language', p_language,
  'revision', coalesce((select r.revision from catalog.dataset_revision r where r.game_id = p_game and r.language = p_language), 0),
  'generatedOn', (select r.updated_at from catalog.dataset_revision r where r.game_id = p_game and r.language = p_language),
  'cards', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'externalId', c.external_id, 'name', c.name, 'setCode', s.code, 'setName', s.name,
    'setExternalId', s.external_id, 'number', c.collector_number, 'identifier', c.attributes->>'identifier', 'image', c.image_url,
    'rarity', r.label, 'rarityTier', r.tier,
    'ink', coalesce((select jsonb_agg(t.label order by t.code) from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id
      join catalog.trait_type tt on tt.id = t.trait_type_id where ct.card_id = c.id and tt.game_id = c.game_id and tt.code = 'ink'), '[]'::jsonb),
    'finishes', coalesce((select jsonb_agg(f.code order by f.id) from catalog.card_finish cf join catalog.finish f on f.id = cf.finish_id where cf.card_id = c.id), '[]'::jsonb),
    'dreamborn', (select x.ref from catalog.card_external_ref x where x.card_id = c.id and x.system = 'dreamborn' limit 1),
    'sourceListed', c.source_listed) order by s.external_id, c.collector_number, c.id)
   from catalog.card c join catalog.card_set s on s.id = c.set_id left join catalog.rarity r on r.id = c.rarity_id
   where c.game_id = p_game and c.language = p_language and (p_set_ids is null or c.set_id = any(p_set_ids))), '[]'::jsonb));
end;
$$;

revoke all on function public.collection_invite(uuid, text, text), public.collection_get_sharing(uuid), public.collection_set_member_permission(uuid, uuid, text),
 public.collection_remove_member(uuid, uuid), public.collection_cancel_invite(uuid, uuid), public.collection_claim_invites(),
 public.catalog_snapshot(text, text, uuid[]) from public, anon, authenticated;
grant execute on function public.collection_invite(uuid, text, text), public.collection_get_sharing(uuid), public.collection_set_member_permission(uuid, uuid, text),
 public.collection_remove_member(uuid, uuid), public.collection_cancel_invite(uuid, uuid), public.collection_claim_invites(),
 public.catalog_snapshot(text, text, uuid[]) to authenticated;

notify pgrst, 'reload schema';
commit;
