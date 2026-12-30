-- Per-game collections and one wishlist per collection (Phase 3b of docs/POKEDEX_HUNT_PLAN.md). Apply after 042.
-- Additive: this migration changes nothing about existing data and no behaviour until an operator runs collection.cutover(). It adds
--  * collection.collection.game_id (NULL until the cutover) with guards: a collection holds the cards of its game only, a container and a linked
--    wishlist belong to the collection's game;
--  * the cutover itself, collection.cutover(approval, apply): one reviewed, reconciled, transactional operation (see the header of that function).
--    It is NOT granted to any client role. Run it as the project owner in the SQL editor: first with apply = false (a dry run that rolls back and
--    returns the plan), then with apply = true. It takes the approvals that the dry-run report asks for and refuses anything it cannot map without a guess;
--  * after the cutover: collection roles are the only authority (collection.member is mirrored into wishlist.member and direct list sharing is
--    refused), a list or collection cannot be created without its game and wishlist, and "Upgrade" can no longer be written (it is merged into Need);
--  * collection_create(name, game) creating the collection with its wishlist.
-- Upgrade wants are archived in wishlist.legacy_upgrade and cleared as tombstones; they are not converted (decision of 2026-12-28).
begin;

alter table collection.collection add column game_id text references catalog.game(id);

create table wishlist.legacy_upgrade (
 want_id uuid primary key, list_id uuid not null, row jsonb not null, archived_at timestamptz not null default now());
alter table wishlist.legacy_upgrade enable row level security;
revoke all on wishlist.legacy_upgrade from public, anon, authenticated;

create function collection.cutover_done() returns boolean
language sql stable security definer set search_path = '' as $$
 select coalesce((select f.enabled from collection.feature f where f.key = 'per_game_cutover'), false);
$$;

-- ---------------------------------------------------------------- guards (always on once a game is set)
create function collection.guard_item_game() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_game text;
begin
 select c.game_id into v_game from collection.collection c where c.id = new.collection_id;
 if v_game is not null and (select k.game_id from catalog.card k where k.id = new.card_id) is distinct from v_game then
  raise check_violation using message = 'This collection holds the cards of another game';
 end if;
 return new;
end;
$$;
create trigger guard_item_game before insert or update of collection_id, card_id on collection.item for each row execute function collection.guard_item_game();

create function collection.guard_container_game() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_game text;
begin
 select c.game_id into v_game from collection.collection c where c.id = new.collection_id;
 if v_game is not null and new.game_id <> v_game then raise check_violation using message = 'This collection holds the decks of another game'; end if;
 return new;
end;
$$;
create trigger guard_container_game before insert or update of collection_id, game_id on collection.container for each row execute function collection.guard_container_game();

create function wishlist.guard_list_game() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_game text;
begin
 if new.collection_id is null then return new; end if;
 select c.game_id into v_game from collection.collection c where c.id = new.collection_id;
 if v_game is not null and new.game_id <> v_game then raise check_violation using message = 'This list and collection are for different games'; end if;
 return new;
end;
$$;
create trigger guard_list_game before insert or update of collection_id, game_id on wishlist.list for each row execute function wishlist.guard_list_game();

-- ---------------------------------------------------------------- guards that apply after the cutover
create function collection.guard_collection_game() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if collection.cutover_done() and new.game_id is null then raise check_violation using message = 'Choose a game for the collection'; end if;
 return new;
end;
$$;
create trigger guard_collection_game before insert on collection.collection for each row execute function collection.guard_collection_game();

-- A wishlist is created with its collection. Registered sample lists ("[TEST] ...") are exempt.
create function wishlist.guard_list_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if collection.cutover_done() and left(new.name, 7) <> '[TEST] ' and current_setting('collection.allow_list_insert', true) is distinct from 'on' then
  raise check_violation using message = 'A wishlist is created together with its collection';
 end if;
 return new;
end;
$$;
create trigger guard_list_insert before insert on wishlist.list for each row execute function wishlist.guard_list_insert();

create function wishlist.guard_want_mode() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if new.mode = 'upgrade' and collection.cutover_done() then raise check_violation using message = 'Upgrade is merged into Need; ask for the number of copies you want to have'; end if;
 return new;
end;
$$;
create trigger guard_want_mode before insert or update of mode on wishlist.want for each row execute function wishlist.guard_want_mode();

-- Collection roles are the only authority: list membership and invitations are read-only for every direct route (a cascade from a deleted
-- list or account runs one trigger level deeper and is allowed; the mirror below does too).
create function wishlist.guard_sharing() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_list uuid := coalesce(new.list_id, old.list_id);
begin
 if pg_trigger_depth() = 1 and collection.cutover_done()
  and exists (select 1 from wishlist.list l where l.id = v_list) and not exists (select 1 from private.test_sample_lists s where s.list_id = v_list) then
  raise check_violation using message = 'Share the collection instead; its members also see its wishlist';
 end if;
 return coalesce(new, old);
end;
$$;
create trigger guard_sharing before insert or update or delete on wishlist.member for each row execute function wishlist.guard_sharing();
create trigger guard_sharing before insert or update or delete on wishlist.invite for each row execute function wishlist.guard_sharing();

create function collection.mirror_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if not collection.cutover_done() then return null; end if;
 if tg_op = 'DELETE' then
  delete from wishlist.member m using wishlist.list l where l.id = m.list_id and l.collection_id = old.collection_id and m.user_id = old.user_id;
 else
  insert into wishlist.member(list_id, user_id, permission) select l.id, new.user_id, new.permission from wishlist.list l where l.collection_id = new.collection_id
  on conflict (list_id, user_id) do update set permission = excluded.permission;
 end if;
 return null;
end;
$$;
create trigger mirror_member after insert or update of permission or delete on collection.member for each row execute function collection.mirror_member();

-- ---------------------------------------------------------------- new API
create function public.collection_create(p_name text, p_game text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_name text := btrim(coalesce(p_name, '')); v_id uuid := gen_random_uuid(); v_list uuid := gen_random_uuid();
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to create a collection'; end if;
 if char_length(v_name) not between 1 and 80 then raise check_violation using message = 'Collection name must be between 1 and 80 characters'; end if;
 if p_game is null or not exists (select 1 from catalog.game g where g.id = p_game) then raise check_violation using message = 'Unknown game'; end if;
 if (select count(*) from collection.member m where m.user_id = auth.uid() and m.permission = 'owner') >= 20
  then raise program_limit_exceeded using message = 'Collection limit reached'; end if;
 insert into collection.collection(id, name, owner_id, game_id) values (v_id, v_name, auth.uid(), p_game);
 perform set_config('collection.allow_list_insert', 'on', true);
 insert into wishlist.list(id, name, marker, owner_id, collection_id, game_id) values (v_list, v_name, 'LST', auth.uid(), v_id, p_game);
 perform set_config('collection.allow_list_insert', 'off', true);
 -- Adding the owner mirrors the membership into the wishlist after the cutover; before it, the list gets its owner directly.
 insert into collection.member(collection_id, user_id, permission) values (v_id, auth.uid(), 'owner');
 insert into wishlist.member(list_id, user_id, permission) select v_list, auth.uid(), 'owner' where not collection.cutover_done();
 return jsonb_build_object('id', v_id, 'name', v_name, 'permission', 'owner', 'ownerId', auth.uid(), 'revision', 0, 'gameId', p_game, 'wishlistId', v_list);
end;
$$;

-- ---------------------------------------------------------------- the cutover
-- approval: {
--   "collections": {"<collection id>": {"<game>": "<name of that game's collection>", ...}},   -- required for every split, for an empty collection
--                                                                                              -- (exactly one game) and optional to rename a single-game one
--   "lists":       {"<list id>": "<collection id>"},        -- required for every list that has no collection yet
--   "archiveUpgrades": true                                 -- required when Upgrade wants exist: they are archived, not converted
-- }
-- What it does, in one transaction (a dry run rolls everything back and returns the same report):
--  1. A collection's games are those of its owned copies, deck documents, containers and wishlists (plus lists you map to it). One game keeps the
--     collection (and its id); each further game gets a new collection with the same owners/viewers and open invitations. The game that keeps the id is the
--     one with a linked wishlist, then the one with most copies. Copies (with their zero-quantity tombstones), containers and the decks of the document
--     move with their game; published-deck ownership moves to the Lorcana collection. Revisions are bumped so stale clients conflict.
--  2. Every non-sample wishlist is linked to the collection of its game; every collection without one gets an empty wishlist. A wishlist whose members
--     are not all members of its collection, two wishlists for one collection, or a pending find on an Upgrade want stop the run (merging is a decision).
--  3. Wishlist membership becomes a mirror of the collection's.
--  4. Upgrade wants are copied to wishlist.legacy_upgrade and cleared as tombstones.
--  5. Owned copies are reconciled per game before and after, every container, copy and list is checked against its collection's game, and the guards
--     above are switched on. Anything unreconciled raises and nothing changes.
create function collection.cutover_run(p_approval jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_errors text[] := '{}'; v_c record; v_d record; v_l record; v_name text; v_dest uuid; v_owner_state jsonb; v_state jsonb; v_products_dest uuid;
 v_before jsonb; v_after jsonb; v_archived integer; v_report jsonb; v_wishlist uuid; v_keys text[];
begin
 if collection.cutover_done() then raise exception 'The per-game cutover has already run.'; end if;
 if jsonb_typeof(coalesce(p_approval, '{}'::jsonb)) is distinct from 'object' then raise exception 'The approval must be an object.'; end if;
 for v_c in select c.id from collection.collection c order by c.id loop perform collection.lock_stock(v_c.id); end loop;

 select jsonb_build_object('copies', coalesce(sum(i.quantity), 0), 'rows', count(*) filter (where i.quantity > 0)) into v_before from collection.item i;
 v_before := jsonb_build_object('total', v_before, 'byGame', coalesce((select jsonb_object_agg(g, jsonb_build_object('copies', s, 'rows', r))
  from (select c.game_id g, sum(i.quantity) s, count(*) filter (where i.quantity > 0) r from collection.item i join catalog.card c on c.id = i.card_id group by 1) x), '{}'));

 -- Signals: why a collection needs a destination in a game.
 drop table if exists pg_temp._cut_signal; drop table if exists pg_temp._cut;
 create temporary table _cut_signal (collection_id uuid, game text, linked boolean not null default false) on commit drop;
 insert into pg_temp._cut_signal select i.collection_id, c.game_id, false from collection.item i join catalog.card c on c.id = i.card_id where i.quantity > 0 group by 1, 2;
 insert into pg_temp._cut_signal select s.collection_id, d->>'game', false from collection.deck_state s cross join lateral jsonb_array_elements(case when jsonb_typeof(s.state->'decks') = 'array' then s.state->'decks' else '[]'::jsonb end) d
  where d->>'game' in (select g.id from catalog.game g) group by 1, 2;
 insert into pg_temp._cut_signal select ct.collection_id, ct.game_id, false from collection.container ct group by 1, 2;
 insert into pg_temp._cut_signal select l.collection_id, l.game_id, true from wishlist.list l where l.collection_id is not null and not exists (select 1 from private.test_sample_lists s where s.list_id = l.id);
 for v_l in select l.id, l.game_id, l.name from wishlist.list l where l.collection_id is null and not exists (select 1 from private.test_sample_lists s where s.list_id = l.id) loop
  if coalesce(p_approval->'lists'->>(v_l.id::text), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   and exists (select 1 from collection.collection c where c.id = (p_approval->'lists'->>(v_l.id::text))::uuid) then
   insert into pg_temp._cut_signal values ((p_approval->'lists'->>(v_l.id::text))::uuid, v_l.game_id, false);
  else
   v_errors := v_errors || ('list "' || v_l.name || '" (' || v_l.id || ') has no collection: approve one under lists');
  end if;
 end loop;
 -- Collections without any signal need exactly one approved game.
 for v_c in select c.id, c.name from collection.collection c where not exists (select 1 from pg_temp._cut_signal s where s.collection_id = c.id) loop
  select array_agg(k) into v_keys from jsonb_object_keys(coalesce(p_approval->'collections'->(v_c.id::text), '{}'::jsonb)) k;
  if coalesce(cardinality(v_keys), 0) <> 1 or not exists (select 1 from catalog.game g where g.id = v_keys[1]) then
   v_errors := v_errors || ('empty collection "' || v_c.name || '" (' || v_c.id || ') needs exactly one game under collections');
  else
   insert into pg_temp._cut_signal values (v_c.id, v_keys[1], false);
  end if;
 end loop;

 create temporary table _cut (collection_id uuid, game text, keeper boolean, dest_id uuid, dest_name text, copies bigint, rows integer, wishlist_id uuid) on commit drop;
 insert into pg_temp._cut (collection_id, game, keeper, dest_id, dest_name, copies, rows)
 select r.collection_id, r.game, r.rn = 1, case when r.rn = 1 then r.collection_id else gen_random_uuid() end,
  nullif(btrim(coalesce(p_approval->'collections'->(r.collection_id::text)->>r.game, '')), ''), r.copies, r.rows
 from (select s.collection_id, s.game, bool_or(s.linked) as linked,
   coalesce((select sum(i.quantity) from collection.item i join catalog.card c on c.id = i.card_id where i.collection_id = s.collection_id and c.game_id = s.game), 0) as copies,
   (select count(*)::integer from collection.item i join catalog.card c on c.id = i.card_id where i.collection_id = s.collection_id and c.game_id = s.game and i.quantity > 0) as rows,
   row_number() over (partition by s.collection_id order by bool_or(s.linked) desc,
    coalesce((select sum(i.quantity) from collection.item i join catalog.card c on c.id = i.card_id where i.collection_id = s.collection_id and c.game_id = s.game), 0) desc, s.game) as rn
  from pg_temp._cut_signal s group by s.collection_id, s.game) r;
 for v_d in select u.collection_id, u.game, c.name as old_name, u.dest_name, (select count(*) from pg_temp._cut x where x.collection_id = u.collection_id) as games
  from pg_temp._cut u join collection.collection c on c.id = u.collection_id loop
  if v_d.dest_name is null then
   if v_d.games = 1 then update pg_temp._cut set dest_name = v_d.old_name where collection_id = v_d.collection_id;
   else v_errors := v_errors || ('collection "' || v_d.old_name || '" (' || v_d.collection_id || ') splits into ' || v_d.games || ' games: name the ' || v_d.game || ' collection under collections'); end if;
  elsif char_length(v_d.dest_name) > 80 then v_errors := v_errors || ('the name for ' || v_d.collection_id || '/' || v_d.game || ' is longer than 80 characters');
  end if;
 end loop;

 -- Wishlists.
 for v_l in select l.id, l.name, l.game_id, coalesce(l.collection_id, (p_approval->'lists'->>(l.id::text))::uuid) as source
  from wishlist.list l where not exists (select 1 from private.test_sample_lists s where s.list_id = l.id) loop
  if v_l.source is null then continue; end if;
  if not exists (select 1 from pg_temp._cut c where c.collection_id = v_l.source and c.game = v_l.game_id) then
   v_errors := v_errors || ('list "' || v_l.name || '" cannot be mapped to a ' || v_l.game_id || ' collection'); continue;
  end if;
  if exists (select 1 from wishlist.member m where m.list_id = v_l.id and not exists (select 1 from collection.member cm where cm.collection_id = v_l.source and cm.user_id = m.user_id)) then
   v_errors := v_errors || ('list "' || v_l.name || '" has members that are not members of its collection: decide who keeps access first');
  end if;
  if exists (select 1 from wishlist.find f join wishlist.want w on w.id = f.want_id where f.list_id = v_l.id and f.status = 'pending' and w.mode = 'upgrade') then
   v_errors := v_errors || ('list "' || v_l.name || '" has pending finds on Upgrade wants: review them first');
  end if;
 end loop;
 for v_d in select c.collection_id, c.game, count(*) n from (select coalesce(l.collection_id, (p_approval->'lists'->>(l.id::text))::uuid) as collection_id, l.game_id as game
   from wishlist.list l where not exists (select 1 from private.test_sample_lists s where s.list_id = l.id)) c where c.collection_id is not null group by 1, 2 having count(*) > 1 loop
  v_errors := v_errors || ('collection ' || v_d.collection_id || ' would have ' || v_d.n || ' ' || v_d.game || ' wishlists: merge them first');
 end loop;
 if exists (select 1 from wishlist.want w join wishlist.list l on l.id = w.list_id where w.mode = 'upgrade' and not exists (select 1 from private.test_sample_lists s where s.list_id = l.id))
  and (p_approval->>'archiveUpgrades') is distinct from 'true' then
  v_errors := v_errors || 'Upgrade wants exist: approve archiveUpgrades (they are archived, not converted)'::text;
 end if;
 if cardinality(v_errors) > 0 then raise exception 'Cutover blocked: %', array_to_string(v_errors, '; '); end if;

 -- 1. Split. New collections first (they carry their game), then the copies, containers and decks move, then the keeper is renamed and typed.
 for v_d in select u.*, c.owner_id, c.created_at, c.revision from pg_temp._cut u join collection.collection c on c.id = u.collection_id order by u.collection_id, u.keeper desc, u.game loop
  if not v_d.keeper then
   insert into collection.collection(id, name, owner_id, game_id, revision, created_at) values (v_d.dest_id, v_d.dest_name, v_d.owner_id, v_d.game, v_d.revision + 1, v_d.created_at);
   insert into collection.member(collection_id, user_id, permission, created_at) select v_d.dest_id, m.user_id, m.permission, m.created_at from collection.member m where m.collection_id = v_d.collection_id;
   insert into collection.invite(collection_id, email, permission, invited_by, created_at, expires_at)
    select v_d.dest_id, i.email, i.permission, i.invited_by, i.created_at, i.expires_at from collection.invite i where i.collection_id = v_d.collection_id and i.accepted_at is null and i.expires_at > now();
   update collection.item i set collection_id = v_d.dest_id from catalog.card c where i.collection_id = v_d.collection_id and c.id = i.card_id and c.game_id = v_d.game;
   update collection.container set collection_id = v_d.dest_id where collection_id = v_d.collection_id and game_id = v_d.game;
  end if;
 end loop;
 for v_c in select distinct u.collection_id from pg_temp._cut u loop
  select s.state into v_state from collection.deck_state s where s.collection_id = v_c.collection_id;
  -- Published-deck ownership goes with the Lorcana collection (the only game with published decks), otherwise stays with the keeper.
  v_products_dest := coalesce((select x.dest_id from pg_temp._cut x where x.collection_id = v_c.collection_id and x.game = 'lorcana'),
   (select x.dest_id from pg_temp._cut x where x.collection_id = v_c.collection_id and x.keeper));
  if v_state is not null then
   for v_d in select u.* from pg_temp._cut u where u.collection_id = v_c.collection_id order by u.keeper desc loop
    v_owner_state := jsonb_build_object(
     'ownedProducts', case when v_d.dest_id = v_products_dest then coalesce(v_state->'ownedProducts', '{}'::jsonb) else '{}'::jsonb end,
     -- A deck of an unknown game (a document saved before validation existed) stays with the keeper rather than being dropped.
     'decks', coalesce((select jsonb_agg(d) from jsonb_array_elements(case when jsonb_typeof(v_state->'decks') = 'array' then v_state->'decks' else '[]'::jsonb end) d
       where d->>'game' = v_d.game or (v_d.keeper and d->>'game' not in (select x.game from pg_temp._cut x where x.collection_id = v_c.collection_id))), '[]'::jsonb));
    if v_d.keeper then
     update collection.deck_state set state = v_owner_state, revision = revision + 1, updated_at = now() where collection_id = v_d.dest_id;
    elsif jsonb_array_length(v_owner_state->'decks') > 0 or v_owner_state->'ownedProducts' <> '{}'::jsonb then
     insert into collection.deck_state(collection_id, revision, state) values (v_d.dest_id, (select s.revision + 1 from collection.deck_state s where s.collection_id = v_c.collection_id), v_owner_state);
    end if;
   end loop;
  end if;
 end loop;
 update collection.collection c set game_id = u.game, name = u.dest_name, revision = c.revision + 1 from pg_temp._cut u where u.keeper and u.collection_id = c.id;

 -- 2. Wishlists: link, create the missing ones, mirror the membership.
 update wishlist.list l set collection_id = x.dest_id
  from (select l2.id, u.dest_id from wishlist.list l2 join pg_temp._cut u on u.collection_id = coalesce(l2.collection_id, (p_approval->'lists'->>(l2.id::text))::uuid) and u.game = l2.game_id
   where not exists (select 1 from private.test_sample_lists s where s.list_id = l2.id)) x where x.id = l.id;
 update pg_temp._cut u set wishlist_id = l.id from wishlist.list l where l.collection_id = u.dest_id;
 for v_d in select u.dest_id, u.game, u.dest_name from pg_temp._cut u where u.wishlist_id is null loop
  v_wishlist := gen_random_uuid();
  insert into wishlist.list(id, name, marker, owner_id, collection_id, game_id)
  select v_wishlist, left(v_d.dest_name, 80), 'LST', c.owner_id, v_d.dest_id, v_d.game from collection.collection c where c.id = v_d.dest_id;
  update pg_temp._cut set wishlist_id = v_wishlist where dest_id = v_d.dest_id;
 end loop;
 insert into wishlist.member(list_id, user_id, permission, created_at)
 select u.wishlist_id, m.user_id, m.permission, m.created_at from pg_temp._cut u join collection.member m on m.collection_id = u.dest_id
 on conflict (list_id, user_id) do update set permission = excluded.permission;

 -- 3. Upgrade wants are archived and cleared; they are not converted.
 insert into wishlist.legacy_upgrade(want_id, list_id, row)
 select w.id, w.list_id, to_jsonb(w) from wishlist.want w join wishlist.list l on l.id = w.list_id
 where w.mode = 'upgrade' and not exists (select 1 from private.test_sample_lists s where s.list_id = l.id) on conflict do nothing;
 update wishlist.want w set mode = null, quantity = 0, quantity_version = w.quantity_version + 1, version = w.version + 1, updated_at = now()
 where w.mode = 'upgrade' and not exists (select 1 from private.test_sample_lists s where s.list_id = w.list_id);
 get diagnostics v_archived = row_count;

 -- 4. Reconcile, then fix the invariants.
 select jsonb_build_object('copies', coalesce(sum(i.quantity), 0), 'rows', count(*) filter (where i.quantity > 0)) into v_after from collection.item i;
 v_after := jsonb_build_object('total', v_after, 'byGame', coalesce((select jsonb_object_agg(g, jsonb_build_object('copies', s, 'rows', r))
  from (select c.game_id g, sum(i.quantity) s, count(*) filter (where i.quantity > 0) r from collection.item i join catalog.card c on c.id = i.card_id group by 1) x), '{}'));
 if v_before <> v_after then raise exception 'Owned copies do not reconcile: before % after %', v_before, v_after; end if;
 if exists (select 1 from collection.item i join collection.collection c on c.id = i.collection_id join catalog.card k on k.id = i.card_id where k.game_id <> c.game_id)
  or exists (select 1 from collection.container ct join collection.collection c on c.id = ct.collection_id where ct.game_id <> c.game_id)
  or exists (select 1 from wishlist.list l join collection.collection c on c.id = l.collection_id where l.game_id <> c.game_id)
  or exists (select 1 from collection.collection c where c.game_id is null)
  or exists (select 1 from wishlist.list l where l.collection_id is null and not exists (select 1 from private.test_sample_lists s where s.list_id = l.id))
  or exists (select 1 from collection.collection c where (select count(*) from wishlist.list l where l.collection_id = c.id) <> 1)
  or exists (select 1 from collection.collection c join collection.member m on m.collection_id = c.id join wishlist.list l on l.collection_id = c.id
   where not exists (select 1 from wishlist.member wm where wm.list_id = l.id and wm.user_id = m.user_id and wm.permission = m.permission))
  or exists (select 1 from collection.assignment a join collection.requirement r on r.id = a.requirement_id join collection.container ct on ct.id = r.container_id
   where ct.active and collection.reserved(ct.collection_id, a.card_id, a.finish_id) > collection.owned(ct.collection_id, a.card_id, a.finish_id))
 then raise exception 'The cutover left an inconsistency; nothing was changed.'; end if;
 alter table collection.collection alter column game_id set not null;
 create unique index list_one_per_collection on wishlist.list (collection_id) where collection_id is not null;
 insert into collection.feature(key, enabled) values ('per_game_cutover', true);

 v_report := jsonb_build_object('copiesBefore', v_before, 'copiesAfter', v_after, 'archivedUpgrades', v_archived,
  'collections', (select coalesce(jsonb_agg(jsonb_build_object('collection', x.collection_id, 'destinations', x.d) order by x.collection_id), '[]')
   from (select u.collection_id, jsonb_agg(jsonb_build_object('game', u.game, 'collection', u.dest_id, 'name', u.dest_name, 'keepsTheId', u.keeper, 'wishlist', u.wishlist_id,
     'ownedRows', u.rows, 'copies', u.copies, 'containers', (select count(*) from collection.container ct where ct.collection_id = u.dest_id)) order by u.keeper desc, u.game) d
    from pg_temp._cut u group by u.collection_id) x));
 insert into wishlist.migration_state(key, value) values ('per_game_cutover', jsonb_build_object('at', now(), 'approval', p_approval, 'report', v_report))
 on conflict (key) do update set value = excluded.value, updated_at = now();
 return v_report;
end;
$$;

-- p_apply = false is a dry run: everything runs and is rolled back, and the report says what would happen.
create function collection.cutover(p_approval jsonb, p_apply boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_report jsonb;
begin
 begin
  v_report := collection.cutover_run(p_approval);
  if not coalesce(p_apply, false) then raise exception 'dry run' using errcode = 'DRYRN'; end if;
 exception when sqlstate 'DRYRN' then
  null;
 end;
 return v_report || jsonb_build_object('applied', coalesce(p_apply, false));
end;
$$;

revoke all on all functions in schema collection from public, anon, authenticated;
revoke all on all functions in schema wishlist from public, anon, authenticated;
revoke all on function public.collection_create(text, text) from public, anon, authenticated;
grant execute on function public.collection_create(text, text) to authenticated;

notify pgrst, 'reload schema';
commit;
