-- Wishlists per game (stage 3, step 3 of docs/DATA_MODEL.md). Apply after 025.
-- A list belongs to one game, and every want in it must target that game. Existing lists stay Pokémon lists. The app's legacy-named
-- Pokémon functions only ever see Pokémon lists; the wishlist_* functions take an optional game filter.
begin;

alter table wishlist.list add column game_id text not null default 'pokemon' references catalog.game(id);
create index list_by_game on wishlist.list (game_id);

-- A want must target the game of its list, whichever function creates it.
create function wishlist.guard_want_game() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_list text; v_target text;
begin
 select l.game_id into v_list from wishlist.list l where l.id = new.list_id;
 v_target := case new.target_kind
  when 'card' then (select c.game_id from catalog.card c where c.id = new.card_id)
  when 'subject' then (select s.game_id from catalog.subject s where s.id = new.subject_id)
  when 'trait' then (select tt.game_id from catalog.trait t join catalog.trait_type tt on tt.id = t.trait_type_id where t.id = new.trait_id)
  when 'set' then (select s.game_id from catalog.card_set s where s.id = new.set_id) end;
 if v_target is distinct from v_list then raise check_violation using message = 'This list is for another game'; end if;
 return new;
end;
$$;
create trigger guard_want_game before insert on wishlist.want for each row execute function wishlist.guard_want_game();

-- ---------------------------------------------------------------- list functions
drop function public.wishlist_list_mine();
create function public.wishlist_list_mine(p_game text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read your lists'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'marker', l.marker, 'permission', m.permission, 'ownerId', l.owner_id,
   'collectionId', l.collection_id, 'gameId', l.game_id, 'isSample', exists (select 1 from private.test_sample_lists s where s.list_id = l.id))
  order by case when m.permission = 'owner' then 0 else 1 end, m.created_at, l.name)
  from wishlist.member m join wishlist.list l on l.id = m.list_id where m.user_id = auth.uid() and (p_game is null or l.game_id = p_game)), '[]'::jsonb);
end;
$$;

drop function public.wishlist_create(text, text);
create function public.wishlist_create(p_name text, p_marker text, p_game text default 'pokemon', p_collection_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_name text := btrim(coalesce(p_name, '')); v_marker text := upper(btrim(coalesce(p_marker, ''))); v_id uuid := gen_random_uuid();
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to create a list'; end if;
 if char_length(v_name) not between 1 and 80 then raise check_violation using message = 'List name must be between 1 and 80 characters'; end if;
 if v_marker !~ '^[A-Z]{1,3}$' then raise check_violation using message = 'Marker must contain one to three letters'; end if;
 if p_game is null or not exists (select 1 from catalog.game g where g.id = p_game) then raise check_violation using message = 'Unknown game'; end if;
 if p_collection_id is not null and collection.permission(p_collection_id) is null then raise insufficient_privilege using message = 'This collection is unavailable'; end if;
 if (select count(*) from wishlist.member m where m.user_id = auth.uid() and m.permission = 'owner') >= 20
  then raise program_limit_exceeded using message = 'List limit reached'; end if;
 insert into wishlist.list(id, name, marker, owner_id, collection_id, game_id) values (v_id, v_name, v_marker, auth.uid(), p_collection_id, p_game);
 insert into wishlist.member(list_id, user_id, permission) values (v_id, auth.uid(), 'owner');
 return jsonb_build_object('id', v_id, 'name', v_name, 'marker', v_marker, 'permission', 'owner', 'ownerId', auth.uid(), 'collectionId', p_collection_id,
  'gameId', p_game, 'isSample', false);
end;
$$;

-- Owners may delete a list (its wants, finds, members and invitations go with it). Registered sample lists are reset, not deleted.
create function public.wishlist_delete(p_list_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to delete a list'; end if;
 perform 1 from wishlist.list l where l.id = p_list_id for update;
 if wishlist.permission(p_list_id) is distinct from 'owner' then raise insufficient_privilege using message = 'Only a list owner can delete the list'; end if;
 if exists (select 1 from private.test_sample_lists s where s.list_id = p_list_id) then raise check_violation using message = 'Sample lists are reset, not deleted'; end if;
 delete from wishlist.list where id = p_list_id;
end;
$$;

-- Display text for a want (name, detail line, card image) so a screen does not need the whole catalogue to describe its list.
create function wishlist.want_label(p_want wishlist.want) returns jsonb
language sql stable security definer set search_path = '' as $$
 select coalesce(case p_want.target_kind
  when 'card' then (select jsonb_build_object('label', c.name, 'detail', s.code || ' · ' || c.collector_number, 'image', c.image_url)
   from catalog.card c join catalog.card_set s on s.id = c.set_id where c.id = p_want.card_id)
  when 'subject' then (select jsonb_build_object('label', coalesce(sl.name, sub.name), 'detail', case sub.kind when 'species' then 'Species' else 'Character' end)
   from catalog.subject sub left join catalog.subject_label sl on sl.subject_id = sub.id and sl.language = 'en' where sub.id = p_want.subject_id)
  when 'trait' then (select jsonb_build_object('label', coalesce(tl.label, t.label), 'detail', tt.label)
   from catalog.trait t join catalog.trait_type tt on tt.id = t.trait_type_id left join catalog.trait_label tl on tl.trait_id = t.id and tl.language = 'en' where t.id = p_want.trait_id)
  when 'set' then (select jsonb_build_object('label', s.name, 'detail', 'Set ' || s.code) from catalog.card_set s where s.id = p_want.set_id) end, '{}'::jsonb);
$$;

create or replace function public.wishlist_get(p_list_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_permission text;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a list'; end if;
 v_permission := wishlist.permission(p_list_id);
 if v_permission is null then raise insufficient_privilege using message = 'This list is unavailable'; end if;
 return (select jsonb_build_object('id', l.id, 'name', l.name, 'marker', l.marker, 'permission', v_permission, 'collectionId', l.collection_id, 'gameId', l.game_id,
  'wants', coalesce((select jsonb_agg(wishlist.want_json(w) || wishlist.want_label(w) order by w.target_kind, w.updated_at, w.id) from wishlist.want w where w.list_id = l.id), '[]'::jsonb))
  from wishlist.list l where l.id = p_list_id);
end;
$$;

-- The Pokémon screens keep seeing only Pokémon lists.
create or replace function public.list_my_lists_v3()
returns table (list_id uuid, name text, marker text, permission text, owner_id uuid, is_sample boolean)
language sql stable security definer set search_path = '' as $$
 select l.id, l.name, l.marker, m.permission, l.owner_id, exists (select 1 from private.test_sample_lists s where s.list_id = l.id)
 from wishlist.member m join wishlist.list l on l.id = m.list_id where m.user_id = auth.uid() and l.game_id = 'pokemon'
 order by case when m.permission = 'owner' then 0 else 1 end, m.created_at, l.name;
$$;

revoke all on function public.wishlist_list_mine(text), public.wishlist_create(text, text, text, uuid), public.wishlist_delete(uuid) from public, anon, authenticated;
grant execute on function public.wishlist_list_mine(text), public.wishlist_create(text, text, text, uuid), public.wishlist_delete(uuid) to authenticated;
revoke all on all functions in schema wishlist from public, anon, authenticated;
notify pgrst, 'reload schema';
commit;
