-- Stage 3, step 1 of docs/DATA_MODEL.md: the wishlist cut-over. Apply after 023, when nobody is editing lists.
--
-- Everything below happens in ONE transaction, so it either completes or changes nothing:
--  1. the legacy list, want, find and receipt tables are locked, copied one last time into wishlist.* / collection.* and reconciled;
--  2. the legacy tables are renamed to *_legacy (kept as read-only history; dropped in a later cleanup);
--  3. every function the app already calls (create_family_list, apply_species_want, catalogue_hunt, submit_hunt_find, ...)
--     is replaced by a wrapper over the new tables, with the same name, arguments and result shape;
--  4. public.species_wants and public.exact_card_wants become read-only views over the new tables, so the app's direct reads
--     keep working;
--  5. the test-account functions move to the new tables.
-- The app needs no change, and tabs that are still open keep working. Collect wants may now receive finds as well.
begin;

-- ---------------------------------------------------------------- 1. freeze, copy, verify
lock table public.shopping_lists, public.list_members, public.list_invites, public.species_wants, public.exact_card_wants, public.hunt_finds,
 private.species_want_operations, private.species_quantity_operations, private.exact_card_operations, private.exact_card_quantity_operations
 in access exclusive mode;

select wishlist.sync_from_legacy();

do $$
declare v_differences text; v_unmapped bigint;
begin
 -- Lorcana now lives in collections edited through the app, so its copy is not part of this check.
 select string_agg(r.check_name || ' (' || r.legacy || ' legacy, ' || r.migrated || ' migrated, ' || r.exceptions || ' not representable)', '; ') into v_differences
 from wishlist.reconcile() r where not r.ok and r.check_name <> 'lorcana copies';
 if v_differences is not null then
  raise exception 'Cut-over stopped and nothing was changed. Legacy and migrated data differ: %', v_differences;
 end if;
 select count(*) into v_unmapped from wishlist.migration_exception where kind in ('card-want', 'find');
 if v_unmapped > 0 and not exists (select 1 from wishlist.migration_state where key = 'accept_exceptions') then
  raise exception 'Cut-over stopped and nothing was changed. % legacy want or find rows cannot be represented (see select * from wishlist.migration_exception). Fix them, or accept leaving them behind in the *_legacy tables with: insert into wishlist.migration_state(key) values (''accept_exceptions'');', v_unmapped;
 end if;
end $$;

insert into wishlist.migration_state(key, value) values ('cutover', jsonb_build_object('at', now(), 'lists', (select count(*) from wishlist.list),
 'members', (select count(*) from wishlist.member), 'wants', (select count(*) from wishlist.want), 'finds', (select count(*) from wishlist.find),
 'exceptions', (select count(*) from wishlist.migration_exception)))
on conflict (key) do update set value = excluded.value, updated_at = now();

-- ---------------------------------------------------------------- 2. retire the legacy tables
drop trigger keep_list_owner on public.list_members;
drop trigger guard_test_membership on public.list_members;
drop trigger guard_test_invitation on public.list_invites;
drop trigger mark_test_list on public.shopping_lists;
alter table public.species_wants rename to species_wants_legacy;
alter table public.exact_card_wants rename to exact_card_wants_legacy;
alter table public.hunt_finds rename to hunt_finds_legacy;
alter table public.list_invites rename to list_invites_legacy;
alter table public.list_members rename to list_members_legacy;
alter table public.shopping_lists rename to shopping_lists_legacy;
revoke all on public.species_wants_legacy, public.exact_card_wants_legacy, public.hunt_finds_legacy, public.list_invites_legacy,
 public.list_members_legacy, public.shopping_lists_legacy from public, anon, authenticated;
-- Sample lists keep their IDs, so the registry simply follows them to the new list table.
alter table private.test_sample_lists drop constraint test_sample_lists_list_id_fkey;
alter table private.test_sample_lists add constraint test_sample_lists_list_id_fkey foreign key (list_id) references wishlist.list(id) on delete cascade;

-- ---------------------------------------------------------------- 3. helpers (private to the wrappers)
create function wishlist.legacy_mode(p_priority text) returns text
language sql immutable set search_path = '' as $$
 select case p_priority when 'red' then 'need' when 'orange' then 'upgrade' end;
$$;
create function wishlist.legacy_priority(p_mode text) returns text
language sql immutable set search_path = '' as $$
 select case p_mode when 'need' then 'red' when 'upgrade' then 'orange' end;
$$;

-- A receipt copied from the legacy tables: the request was applied before the cut-over, so a retry returns the current state.
create function wishlist.legacy_receipt(p_operation_id uuid, p_list_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
 select exists (select 1 from wishlist.operation o where o.operation_id = p_operation_id and o.kind like 'legacy:%'
  and o.list_id = p_list_id and o.user_id = auth.uid());
$$;

-- National Pokédex number to its species subject, creating a placeholder name for numbers the catalogue has not named yet.
create function wishlist.legacy_subject(p_dex integer) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
 select s.id into v_id from catalog.subject s where s.game_id = 'pokemon' and s.kind = 'species' and s.code = p_dex::text;
 if v_id is null then
  insert into catalog.subject(game_id, kind, code, sort_key, name) values ('pokemon', 'species', p_dex::text, p_dex, 'Pokémon #' || p_dex)
  on conflict (game_id, kind, code) do nothing;
  select s.id into v_id from catalog.subject s where s.game_id = 'pokemon' and s.kind = 'species' and s.code = p_dex::text;
  insert into catalog.subject_label(subject_id, language, name) values (v_id, 'en', 'Pokémon #' || p_dex) on conflict do nothing;
 end if;
 return v_id;
end;
$$;

create function wishlist.legacy_card(p_external_id text, p_language text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid;
begin
 select c.id into v_id from catalog.card c where c.game_id = 'pokemon' and c.language = lower(btrim(p_language)) and c.external_id = btrim(p_external_id);
 if v_id is null then raise check_violation using message = 'This card is not in the shared catalogue'; end if;
 return v_id;
end;
$$;

-- 'standard' means any finish (null); any other variant must be a finish the catalogue knows.
create function wishlist.legacy_finish_id(p_variant text) returns smallint
language plpgsql stable security definer set search_path = '' as $$
declare v_variant text := lower(btrim(coalesce(p_variant, 'standard'))); v_id smallint;
begin
 if v_variant = 'standard' then return null; end if;
 select f.id into v_id from catalog.finish f where f.game_id = 'pokemon' and f.code = catalog.slug(v_variant);
 if v_id is null then raise check_violation using message = 'Unknown card variant'; end if;
 return v_id;
end;
$$;

create function wishlist.legacy_exact(p_want jsonb, p_variant text) returns table (card_id text, set_id text, collector_number text, card_name text,
 language text, variant text, priority text, quantity integer, version bigint, quantity_version bigint, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
 select c.external_id, s.external_id, c.collector_number, c.name, c.language, p_variant, wishlist.legacy_priority(p_want->>'mode'),
  (p_want->>'quantity')::integer, (p_want->>'version')::bigint, (p_want->>'quantityVersion')::bigint, (p_want->>'updatedAt')::timestamptz
 from catalog.card c join catalog.card_set s on s.id = c.set_id where c.id = (p_want->>'cardId')::uuid;
$$;

-- Card display records in the shape the Pokémon screens store (the same shape catalog-pokemon-read.js produces).
create function wishlist.legacy_card_json(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id', c.external_id, 'name', c.name, 'localId', c.collector_number, 'setId', s.external_id,
  'dexIds', coalesce((select jsonb_agg(sub.code::integer order by sub.sort_key) from catalog.card_subject cs join catalog.subject sub on sub.id = cs.subject_id
    where cs.card_id = c.id and sub.kind = 'species' and sub.sort_key between 1 and 1025), '[]'::jsonb),
  'rarity', coalesce(r.label, 'Unknown'), 'image', c.image_url, 'source', 'tcgdex', 'language', c.language,
  'category', coalesce((select case t.code when 'pokemon' then 'Pokemon' when 'trainer' then 'Trainer' when 'energy' then 'Energy' else t.label end
    from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id join catalog.trait_type tt on tt.id = t.trait_type_id and tt.code = 'card_kind'
    where ct.card_id = c.id limit 1), 'Unknown'),
  'variants', coalesce((select jsonb_object_agg(case f.code when 'first_edition' then 'firstEdition' when 'w_promo' then 'wPromo' else f.code end, true)
    from catalog.card_finish cf join catalog.finish f on f.id = cf.finish_id where cf.card_id = c.id and cf.listed), '{}'::jsonb),
  'illustrator', c.illustrator, 'imageRevision', c.image_revision, 'sourceListed', c.source_listed) order by c.external_id), '[]'::jsonb)
 from catalog.card c join catalog.card_set s on s.id = c.set_id left join catalog.rarity r on r.id = c.rarity_id where c.id = any(p_ids);
$$;

-- ---------------------------------------------------------------- 4. compatibility views for the app's direct reads
-- Owned by the migration role, so every row is filtered by the caller's membership explicitly.
create view public.species_wants as
 select w.list_id, s.sort_key::smallint as dex_number, case w.mode when 'need' then 'red' when 'upgrade' then 'orange' end as priority,
  w.quantity, w.version, w.quantity_version, w.updated_at
 from wishlist.want w join catalog.subject s on s.id = w.subject_id
 where s.game_id = 'pokemon' and s.kind = 'species' and w.finish_id is null and w.mode is distinct from 'collect'
  and exists (select 1 from wishlist.member m where m.list_id = w.list_id and m.user_id = auth.uid());
create view public.exact_card_wants as
 select w.list_id, c.external_id as card_id, s.external_id as set_id, c.collector_number, c.name as card_name, c.language,
  coalesce(f.code, 'standard') as variant, case w.mode when 'need' then 'red' when 'upgrade' then 'orange' end as priority,
  w.quantity, w.version, w.quantity_version, w.updated_at
 from wishlist.want w join catalog.card c on c.id = w.card_id join catalog.card_set s on s.id = c.set_id left join catalog.finish f on f.id = w.finish_id
 where c.game_id = 'pokemon' and w.mode is distinct from 'collect'
  and exists (select 1 from wishlist.member m where m.list_id = w.list_id and m.user_id = auth.uid());
revoke all on public.species_wants, public.exact_card_wants from public, anon, authenticated;
grant select on public.species_wants, public.exact_card_wants to authenticated;
comment on view public.species_wants is 'Read-only compatibility view over wishlist.want (species subjects, any finish). Writes go through the legacy-named functions or wishlist_*.';
comment on view public.exact_card_wants is 'Read-only compatibility view over wishlist.want (Pokémon card wants). Writes go through the legacy-named functions or wishlist_*.';

-- ---------------------------------------------------------------- 5. finds accept Collect wants too
create or replace function public.wishlist_submit_find(p_id uuid, p_list_id uuid, p_card_id uuid, p_want_id uuid, p_note text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_user uuid := auth.uid(); v_note text := btrim(coalesce(p_note, '')); v_want wishlist.want%rowtype; v_existing wishlist.find%rowtype; v_name text;
begin
 if v_user is null then raise insufficient_privilege using message = 'Sign in to report a find'; end if;
 if wishlist.permission(p_list_id, v_user) is distinct from 'viewer' then
  raise insufficient_privilege using message = 'You must currently view this list to notify its owners. Owners can record finds directly.';
 end if;
 if p_id is null or p_card_id is null or p_want_id is null or char_length(v_note) > 1000 then raise check_violation using message = 'Invalid find details'; end if;
 -- Serialize retries of one request ID, including across different targets.
 perform pg_advisory_xact_lock(hashtextextended('hunt-find:' || p_id::text, 0));
 select * into v_existing from wishlist.find f where f.id = p_id;
 if found then
  if v_existing.sender_id is distinct from v_user or v_existing.list_id <> p_list_id or v_existing.card_id <> p_card_id or v_existing.want_id is distinct from p_want_id
   then raise integrity_constraint_violation using message = 'This request ID belongs to another find'; end if;
  return jsonb_build_object('id', v_existing.id, 'status', v_existing.status, 'duplicate', true);
 end if;
 select * into v_want from wishlist.want w where w.id = p_want_id and w.list_id = p_list_id;
 if not found or v_want.mode is null then raise check_violation using message = 'This target is no longer wanted. Refresh Hunt.'; end if;
 if v_want.mode <> 'collect' and v_want.quantity < 1 then raise check_violation using message = 'This target is no longer wanted. Refresh Hunt.'; end if;
 if v_want.target_kind = 'card' and v_want.card_id <> p_card_id then raise check_violation using message = 'This card does not match the want'; end if;
 if v_want.target_kind = 'subject' and not exists (select 1 from catalog.card_subject cs where cs.card_id = p_card_id and cs.subject_id = v_want.subject_id)
  then raise check_violation using message = 'This card does not match the selected subject'; end if;
 if v_want.target_kind = 'trait' and not exists (select 1 from catalog.card_trait ct where ct.card_id = p_card_id and ct.trait_id = v_want.trait_id)
  then raise check_violation using message = 'This card does not match the want'; end if;
 if v_want.target_kind = 'set' and not exists (select 1 from catalog.card c where c.id = p_card_id and c.set_id = v_want.set_id)
  then raise check_violation using message = 'This card does not match the want'; end if;
 v_name := left(coalesce(accounts.display_name(v_user), 'A collector'), 120);
 insert into wishlist.find(id, list_id, sender_id, finder_name, want_id, card_id, subject_id, finish_id, note)
 values (p_id, p_list_id, v_user, v_name, v_want.id, p_card_id, v_want.subject_id, v_want.finish_id, v_note)
 on conflict do nothing returning * into v_existing;
 if not found then
  select * into v_existing from wishlist.find f where f.sender_id = v_user and f.list_id = p_list_id and f.card_id = p_card_id
   and coalesce(f.subject_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(v_want.subject_id, '00000000-0000-0000-0000-000000000000'::uuid)
   and coalesce(f.finish_id, 0) = coalesce(v_want.finish_id, 0) and f.status = 'pending';
  if not found then raise exception 'This find changed while being sent. Please retry.'; end if;
  return jsonb_build_object('id', v_existing.id, 'status', v_existing.status, 'duplicate', true);
 end if;
 return jsonb_build_object('id', v_existing.id, 'status', v_existing.status, 'duplicate', false);
end;
$$;

-- Accepting a find lowers a need or upgrade want once. A Collect want has no quantity: the find is recorded and the want and the
-- collection stay as they are (the card counts once it is added to the collection).
create or replace function public.wishlist_review_find(p_id uuid, p_decision text, p_feedback text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_list uuid; v_find wishlist.find%rowtype; v_mode text; v_remaining integer; v_name text;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to review a find'; end if;
 if p_decision is null or p_decision not in ('accepted', 'declined') or char_length(coalesce(p_feedback, '')) > 1000 then raise check_violation using message = 'Invalid review'; end if;
 select f.list_id into v_list from wishlist.find f where f.id = p_id;
 perform wishlist.lock_write(v_list);
 select * into v_find from wishlist.find f where f.id = p_id for update;
 if not found then raise exception 'This find is no longer available.'; end if;
 if v_find.status <> 'pending' then
  return jsonb_build_object('id', v_find.id, 'status', v_find.status, 'alreadyReviewed', true, 'reviewerName', v_find.reviewer_name, 'remaining', v_find.remaining_after);
 end if;
 if p_decision = 'accepted' then
  select w.mode into v_mode from wishlist.want w where w.id = v_find.want_id;
  if v_mode is distinct from 'collect' then
   update wishlist.want w set quantity = w.quantity - 1, mode = case when w.quantity = 1 then null else w.mode end,
    quantity_version = w.quantity_version + 1, version = w.version + case when w.quantity = 1 then 1 else 0 end, updated_at = now()
   where w.id = v_find.want_id and w.quantity > 0 and w.mode in ('need', 'upgrade') returning w.quantity into v_remaining;
   if not found then raise exception 'This target is already collected or removed. Decline the find instead; no quantity was changed.'; end if;
  end if;
 end if;
 v_name := left(coalesce(accounts.display_name(auth.uid()), 'A list owner'), 120);
 update wishlist.find f set status = p_decision, feedback = btrim(coalesce(p_feedback, '')), reviewed_by = auth.uid(), reviewer_name = v_name,
  reviewed_at = now(), sender_seen_at = null, remaining_after = v_remaining where f.id = p_id;
 return jsonb_build_object('id', p_id, 'status', p_decision, 'alreadyReviewed', false, 'reviewerName', v_name, 'remaining', v_remaining);
end;
$$;

create or replace function public.wishlist_find_inbox() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read find notifications'; end if;
 return (
  with inbox as (
   select f.*, l.name as list_name, l.marker, case when f.status = 'pending' then 'received' else 'feedback' end as entry_kind
   from wishlist.find f join wishlist.member m on m.list_id = f.list_id and m.user_id = auth.uid() join wishlist.list l on l.id = f.list_id
   where (f.status = 'pending' and m.permission = 'owner') or (f.status <> 'pending' and f.sender_id = auth.uid() and f.sender_seen_at is null))
  select jsonb_build_object('pendingCount', count(*) filter (where i.entry_kind = 'received'), 'feedbackCount', count(*) filter (where i.entry_kind = 'feedback'),
   'items', coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.entry_kind, 'listId', i.list_id, 'listName', i.list_name, 'marker', i.marker,
     'cardId', i.card_id, 'cardExternalId', c.external_id, 'setExternalId', s.external_id, 'cardName', c.name, 'setName', s.name, 'number', c.collector_number,
     'image', c.image_url, 'finderName', i.finder_name,
     'targetLabel', case when w.target_kind = 'trait' then 'Collect · ' || coalesce(tl.label, tr.label)
       when w.target_kind = 'set' then 'Collect · ' || ws.name
       when i.subject_id is not null then coalesce(sl.name, sub.name)
       else 'Exact card · ' || coalesce(fin.label, 'Any finish') end,
     'note', i.note, 'createdAt', i.created_at, 'status', i.status, 'feedback', i.feedback, 'reviewerName', i.reviewer_name, 'reviewedAt', i.reviewed_at,
     'remaining', i.remaining_after) order by case when i.entry_kind = 'received' then 0 else 1 end, i.created_at, i.id), '[]'::jsonb))
  from inbox i join catalog.card c on c.id = i.card_id join catalog.card_set s on s.id = c.set_id
  left join wishlist.want w on w.id = i.want_id
  left join catalog.trait tr on tr.id = w.trait_id left join catalog.trait_label tl on tl.trait_id = tr.id and tl.language = c.language
  left join catalog.card_set ws on ws.id = w.set_id
  left join catalog.subject sub on sub.id = i.subject_id left join catalog.subject_label sl on sl.subject_id = sub.id and sl.language = c.language
  left join catalog.finish fin on fin.id = i.finish_id);
end;
$$;

-- ---------------------------------------------------------------- 6. lists, sharing and invitations
create or replace function public.list_my_lists_v3()
returns table (list_id uuid, name text, marker text, permission text, owner_id uuid, is_sample boolean)
language sql stable security definer set search_path = '' as $$
 select l.id, l.name, l.marker, m.permission, l.owner_id, exists (select 1 from private.test_sample_lists s where s.list_id = l.id)
 from wishlist.member m join wishlist.list l on l.id = m.list_id where m.user_id = auth.uid()
 order by case when m.permission = 'owner' then 0 else 1 end, m.created_at, l.name;
$$;

create or replace function public.create_family_list(p_name text, p_marker text)
returns table (list_id uuid, name text, marker text, permission text, owner_id uuid)
language plpgsql security definer set search_path = '' as $$
declare v jsonb := public.wishlist_create(p_name, p_marker);
begin
 return query select (v->>'id')::uuid, v->>'name', v->>'marker', v->>'permission', (v->>'ownerId')::uuid;
end;
$$;

create or replace function public.rename_family_list(p_list_id uuid, p_name text, p_marker text) returns void
language plpgsql security definer set search_path = '' as $$
begin
 perform public.wishlist_rename(p_list_id, p_name, p_marker);
end;
$$;

create or replace function public.invite_list_member(p_list_id uuid, p_email text, p_permission text default 'owner')
returns table (status text, email text)
language plpgsql security definer set search_path = '' as $$
declare v jsonb := public.wishlist_invite(p_list_id, p_email, p_permission);
begin
 return query select v->>'status', v->>'email';
end;
$$;

create or replace function public.get_list_sharing(p_list_id uuid)
returns table (entry_type text, entry_id uuid, email text, display_name text, permission text, created_at timestamptz, expires_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
 return query select e->>'type', (e->>'id')::uuid, e->>'email', e->>'displayName', e->>'permission', (e->>'createdAt')::timestamptz, (e->>'expiresAt')::timestamptz
  from jsonb_array_elements(public.wishlist_get_sharing(p_list_id)) with ordinality t(e, n) order by t.n;
end;
$$;

create or replace function public.set_list_member_permission(p_list_id uuid, p_user_id uuid, p_permission text) returns void
language plpgsql security definer set search_path = '' as $$
begin
 perform public.wishlist_set_member_permission(p_list_id, p_user_id, p_permission);
end;
$$;

create or replace function public.remove_list_member(p_list_id uuid, p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 perform public.wishlist_remove_member(p_list_id, p_user_id);
end;
$$;

create or replace function public.cancel_list_invite(p_list_id uuid, p_invite_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 perform public.wishlist_cancel_invite(p_list_id, p_invite_id);
end;
$$;

create or replace function public.claim_list_invites() returns integer
language plpgsql security definer set search_path = '' as $$
begin
 return public.accounts_claim_invites();
end;
$$;

-- ---------------------------------------------------------------- 7. wants
create or replace function public.apply_species_want(p_list_id uuid, p_dex_number integer, p_priority text, p_expected_version bigint, p_operation_id uuid)
returns table (dex_number smallint, priority text, version bigint, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare v_subject uuid; v_want jsonb; v_row wishlist.want%rowtype;
begin
 if p_operation_id is null then raise check_violation using message = 'Operation ID is required'; end if;
 if p_dex_number is null or p_dex_number not between 1 and 1025 then raise check_violation using message = 'Invalid National Pokédex number'; end if;
 if p_priority is not null and p_priority not in ('red', 'orange') then raise check_violation using message = 'Invalid want priority'; end if;
 if auth.uid() is null or wishlist.permission(p_list_id) is distinct from 'owner' then raise insufficient_privilege using message = 'You cannot edit this list'; end if;
 v_subject := wishlist.legacy_subject(p_dex_number);
 if wishlist.legacy_receipt(p_operation_id, p_list_id) then
  select * into v_row from wishlist.want w where w.list_id = p_list_id and w.subject_id = v_subject and w.finish_id is null;
  if found then return query select p_dex_number::smallint, wishlist.legacy_priority(v_row.mode), v_row.version, v_row.updated_at; return; end if;
 end if;
 v_want := public.wishlist_set_want(p_list_id, jsonb_build_object('kind', 'subject', 'id', v_subject), wishlist.legacy_mode(p_priority), p_expected_version, p_operation_id);
 return query select p_dex_number::smallint, wishlist.legacy_priority(v_want->>'mode'), (v_want->>'version')::bigint, (v_want->>'updatedAt')::timestamptz;
end;
$$;

create or replace function public.adjust_species_want_quantity(p_list_id uuid, p_dex_number integer, p_quantity_delta integer, p_revive_priority text, p_operation_id uuid)
returns table (dex_number smallint, priority text, quantity integer, version bigint, quantity_version bigint, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare v_subject uuid; v_want jsonb; v_row wishlist.want%rowtype;
begin
 if p_operation_id is null then raise check_violation using message = 'Operation ID is required'; end if;
 if p_dex_number is null or p_dex_number not between 1 and 1025 then raise check_violation using message = 'Invalid National Pokédex number'; end if;
 if p_quantity_delta is null or p_quantity_delta not between -999 and 999 or p_quantity_delta = 0 then raise check_violation using message = 'Invalid quantity adjustment'; end if;
 if p_revive_priority is not null and p_revive_priority not in ('red', 'orange') then raise check_violation using message = 'Invalid want priority'; end if;
 if auth.uid() is null or wishlist.permission(p_list_id) is distinct from 'owner' then raise insufficient_privilege using message = 'You cannot edit this list'; end if;
 v_subject := wishlist.legacy_subject(p_dex_number);
 if wishlist.legacy_receipt(p_operation_id, p_list_id) then
  select * into v_row from wishlist.want w where w.list_id = p_list_id and w.subject_id = v_subject and w.finish_id is null;
  if found then return query select p_dex_number::smallint, wishlist.legacy_priority(v_row.mode), v_row.quantity, v_row.version, v_row.quantity_version, v_row.updated_at; return; end if;
 end if;
 v_want := public.wishlist_adjust_want(p_list_id, jsonb_build_object('kind', 'subject', 'id', v_subject), p_quantity_delta, wishlist.legacy_mode(p_revive_priority), p_operation_id);
 return query select p_dex_number::smallint, wishlist.legacy_priority(v_want->>'mode'), (v_want->>'quantity')::integer, (v_want->>'version')::bigint,
  (v_want->>'quantityVersion')::bigint, (v_want->>'updatedAt')::timestamptz;
end;
$$;

create or replace function public.apply_exact_card_want(p_list_id uuid, p_card_id text, p_set_id text, p_collector_number text, p_card_name text,
 p_language text, p_variant text, p_priority text, p_expected_version bigint, p_operation_id uuid)
returns table (card_id text, set_id text, collector_number text, card_name text, language text, variant text, priority text, quantity integer, version bigint, quantity_version bigint, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare v_language text := lower(btrim(p_language)); v_variant text := lower(btrim(p_variant)); v_card uuid; v_finish smallint; v_want jsonb; v_row wishlist.want%rowtype;
begin
 if p_operation_id is null then raise check_violation using message = 'Operation ID is required'; end if;
 if p_card_id is null or p_set_id is null or p_collector_number is null or p_card_name is null or v_language is null or v_variant is null
  then raise check_violation using message = 'Exact card identity is required'; end if;
 if p_priority is null or p_priority not in ('red', 'orange') then raise check_violation using message = 'Invalid card priority'; end if;
 if auth.uid() is null or wishlist.permission(p_list_id) is distinct from 'owner' then raise insufficient_privilege using message = 'You cannot edit this list'; end if;
 v_card := wishlist.legacy_card(p_card_id, v_language); v_finish := wishlist.legacy_finish_id(v_variant);
 if wishlist.legacy_receipt(p_operation_id, p_list_id) then
  select * into v_row from wishlist.want w where w.list_id = p_list_id and w.card_id = v_card and w.finish_id is not distinct from v_finish;
  if found then return query select * from wishlist.legacy_exact(wishlist.want_json(v_row), v_variant); return; end if;
 end if;
 v_want := public.wishlist_set_want(p_list_id, jsonb_build_object('kind', 'card', 'id', v_card, 'finish', wishlist.finish_code(v_finish)), wishlist.legacy_mode(p_priority), p_expected_version, p_operation_id);
 return query select * from wishlist.legacy_exact(v_want, v_variant);
end;
$$;

create or replace function public.adjust_exact_card_quantity(p_list_id uuid, p_card_id text, p_set_id text, p_collector_number text, p_card_name text,
 p_language text, p_variant text, p_quantity_delta integer, p_revive_priority text, p_operation_id uuid)
returns table (card_id text, set_id text, collector_number text, card_name text, language text, variant text, priority text, quantity integer, version bigint, quantity_version bigint, updated_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare v_language text := lower(btrim(p_language)); v_variant text := lower(btrim(p_variant)); v_card uuid; v_finish smallint; v_want jsonb; v_row wishlist.want%rowtype;
begin
 if p_operation_id is null then raise check_violation using message = 'Operation ID is required'; end if;
 if p_quantity_delta is null or p_quantity_delta not between -999 and 999 or p_quantity_delta = 0 then raise check_violation using message = 'Invalid quantity adjustment'; end if;
 if p_card_id is null or p_set_id is null or p_collector_number is null or p_card_name is null or v_language is null or v_variant is null
  then raise check_violation using message = 'Exact card identity is required'; end if;
 if p_revive_priority is not null and p_revive_priority not in ('red', 'orange') then raise check_violation using message = 'Invalid card priority'; end if;
 if auth.uid() is null or wishlist.permission(p_list_id) is distinct from 'owner' then raise insufficient_privilege using message = 'You cannot edit this list'; end if;
 v_card := wishlist.legacy_card(p_card_id, v_language); v_finish := wishlist.legacy_finish_id(v_variant);
 if wishlist.legacy_receipt(p_operation_id, p_list_id) then
  select * into v_row from wishlist.want w where w.list_id = p_list_id and w.card_id = v_card and w.finish_id is not distinct from v_finish;
  if found then return query select * from wishlist.legacy_exact(wishlist.want_json(v_row), v_variant); return; end if;
 end if;
 v_want := public.wishlist_adjust_want(p_list_id, jsonb_build_object('kind', 'card', 'id', v_card, 'finish', wishlist.finish_code(v_finish)), p_quantity_delta, wishlist.legacy_mode(p_revive_priority), p_operation_id);
 return query select * from wishlist.legacy_exact(v_want, v_variant);
end;
$$;

create or replace function public.import_exact_card_wants(p_list_id uuid, p_cards jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_row jsonb; v_items jsonb := '[]'::jsonb; v_card uuid;
begin
 if auth.uid() is null then raise exception 'Sign in to import cards.'; end if;
 if wishlist.permission(p_list_id) is distinct from 'owner' then raise exception 'Only a current owner can import into this list.'; end if;
 if jsonb_typeof(p_cards) is distinct from 'array' then raise exception 'Cards must be an array.'; end if;
 if jsonb_array_length(p_cards) > 5000 then raise exception 'Import at most 5,000 card variants at a time.'; end if;
 if (select count(distinct (c->>'cardId', c->>'language', c->>'variant')) from jsonb_array_elements(p_cards) c) <> jsonb_array_length(p_cards)
  then raise exception 'Combine duplicate card variants before importing.'; end if;
 for v_row in select c from jsonb_array_elements(p_cards) c order by c->>'cardId', c->>'language', c->>'variant' loop
  if coalesce(v_row->>'quantity', '') !~ '^[0-9]{1,3}$' or coalesce(v_row->>'priority', '') not in ('red', 'orange') then raise exception 'Invalid quantity or status.'; end if;
  if (v_row->>'quantity')::integer < 1 or v_row->>'language' is distinct from 'en' or v_row->>'variant' is null or char_length(v_row->>'variant') not between 1 and 40
   or v_row->>'variant' <> lower(btrim(v_row->>'variant')) then raise exception 'Only English wants with a valid variant and quantity can be imported.'; end if;
  select c.id into v_card from catalog.card c where c.game_id = 'pokemon' and c.language = 'en' and c.external_id = v_row->>'cardId';
  if v_card is null then raise exception 'A card is no longer available in the shared catalogue. Preview the import again.'; end if;
  v_items := v_items || jsonb_build_array(jsonb_build_object('cardId', v_card, 'finish', wishlist.finish_code(wishlist.legacy_finish_id(v_row->>'variant')),
   'quantity', (v_row->>'quantity')::integer, 'mode', wishlist.legacy_mode(v_row->>'priority')));
 end loop;
 return public.wishlist_import_card_wants(p_list_id, v_items);
end;
$$;

-- ---------------------------------------------------------------- 8. Hunt
create or replace function public.catalogue_hunt(p_list_ids uuid[] default null, p_set_ids text[] default null, p_after text default '', p_limit integer default 500) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_limit integer := least(greatest(coalesce(p_limit, 500), 1), 500); v_ids uuid[];
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to hunt'; end if;
 select coalesce(array_agg(x.id order by x.external_id), '{}') into v_ids from (
  select c.id, c.external_id from catalog.card c join catalog.card_set s on s.id = c.set_id
  where c.game_id = 'pokemon' and c.language = 'en' and c.external_id > coalesce(p_after, '') and (p_set_ids is null or s.external_id = any(p_set_ids))
   and c.id in (select m.card_id from wishlist.hunt_matches(p_list_ids, 'en') m)
  order by c.external_id limit v_limit) x;
 return wishlist.legacy_card_json(v_ids);
end;
$$;

-- ---------------------------------------------------------------- 9. finds
create or replace function public.submit_hunt_find(p_id uuid, p_list_id uuid, p_card_id text, p_target_kind text, p_dex_number integer default 0,
 p_language text default 'en', p_variant text default 'standard', p_note text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_language text := lower(btrim(coalesce(p_language, 'en'))); v_variant text := lower(btrim(coalesce(p_variant, 'standard'))); v_note text := btrim(coalesce(p_note, ''));
 v_card uuid; v_want uuid; v_finish smallint; v_existing wishlist.find%rowtype;
begin
 if auth.uid() is null then raise exception 'Sign in to report a find.'; end if;
 if wishlist.permission(p_list_id) is distinct from 'viewer' then
  raise exception 'You must currently view this list to notify its owners. Owners can record finds directly.';
 end if;
 if p_id is null or p_card_id is null or p_target_kind is null or p_target_kind not in ('species', 'exact') or char_length(v_note) > 1000
  or char_length(v_language) not between 2 and 12 or char_length(v_variant) not between 1 and 40 or p_dex_number is null
  or (p_target_kind = 'species' and p_dex_number not between 1 and 1025) or (p_target_kind = 'exact' and p_dex_number <> 0)
  then raise exception 'Invalid find details.'; end if;
 select c.id into v_card from catalog.card c where c.game_id = 'pokemon' and c.language = v_language and c.external_id = p_card_id;
 select * into v_existing from wishlist.find f where f.id = p_id;
 if found then
  if v_existing.sender_id is distinct from auth.uid() or v_existing.list_id <> p_list_id or v_existing.card_id is distinct from v_card
   then raise exception 'This request ID belongs to another find.'; end if;
  return jsonb_build_object('id', v_existing.id, 'status', v_existing.status, 'duplicate', true);
 end if;
 if p_target_kind = 'species' then
  if v_card is null or v_language <> 'en' or v_variant <> 'standard' then raise exception 'Choose an English card from the shared catalogue.'; end if;
  select w.id into v_want from wishlist.want w join catalog.subject s on s.id = w.subject_id
  where w.list_id = p_list_id and s.game_id = 'pokemon' and s.kind = 'species' and s.code = p_dex_number::text and w.finish_id is null
   and w.quantity > 0 and w.mode in ('need', 'upgrade');
  if v_want is null then raise exception 'This Pokémon is no longer wanted. Refresh Hunt.'; end if;
  if not exists (select 1 from catalog.card_subject cs join catalog.subject s on s.id = cs.subject_id
   where cs.card_id = v_card and s.kind = 'species' and s.code = p_dex_number::text) then raise exception 'This card does not match the selected Pokémon.'; end if;
 else
  if v_card is null then raise exception 'This exact card is no longer wanted. Refresh Hunt.'; end if;
  v_finish := wishlist.legacy_finish_id(v_variant);
  select w.id into v_want from wishlist.want w where w.list_id = p_list_id and w.card_id = v_card and w.finish_id is not distinct from v_finish
   and w.quantity > 0 and w.mode in ('need', 'upgrade');
  if v_want is null then raise exception 'This exact card is no longer wanted. Refresh Hunt.'; end if;
 end if;
 return public.wishlist_submit_find(p_id, p_list_id, v_card, v_want, v_note);
end;
$$;

create or replace function public.hunt_find_inbox() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb := public.wishlist_find_inbox();
begin
 -- The screens identify cards and sets by their TCGdex IDs.
 return jsonb_set(v, '{items}', coalesce((select jsonb_agg(((i - 'cardExternalId') - 'setExternalId') || jsonb_build_object('cardId', i->'cardExternalId', 'setId', i->'setExternalId') order by t.n)
  from jsonb_array_elements(v->'items') with ordinality t(i, n)), '[]'::jsonb));
end;
$$;

create or replace function public.review_hunt_find(p_id uuid, p_decision text, p_feedback text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
 return public.wishlist_review_find(p_id, p_decision, p_feedback);
end;
$$;

create or replace function public.read_hunt_find_feedback(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 perform public.wishlist_read_find_feedback(p_id);
end;
$$;

-- ---------------------------------------------------------------- 10. test accounts
create or replace function private.provision_test_pair(p_tester uuid, p_test_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('provision-test-pair', 0));
 if p_tester is null or p_test_user is null or p_tester = p_test_user
  or (select count(*) from auth.users where id in (p_tester, p_test_user) and email_confirmed_at is not null) <> 2
  then raise check_violation using message = 'Choose two distinct confirmed Auth users'; end if;
 if exists (select 1 from private.test_pairs where tester_id in (p_tester, p_test_user) or test_user_id in (p_tester, p_test_user))
  then raise check_violation using message = 'An account is already paired'; end if;
 if exists (select 1 from wishlist.member where user_id = p_test_user)
  or exists (select 1 from wishlist.list where owner_id = p_test_user)
  or exists (select 1 from collection.member where user_id = p_test_user)
  or exists (select 1 from private.catalogue_admins where user_id = p_test_user)
  or exists (select 1 from wishlist.invite i join auth.users u on lower(u.email) = i.email where u.id = p_test_user and i.accepted_at is null)
  or exists (select 1 from collection.invite i join auth.users u on lower(u.email) = i.email where u.id = p_test_user and i.accepted_at is null)
  then raise check_violation using message = 'Use a new test identity without lists, invitations or administrator access'; end if;
 insert into private.test_pairs(tester_id, test_user_id) values (p_tester, p_test_user);
end;
$$;

create or replace function public.test_account_status() returns jsonb
language sql stable security definer set search_path = '' as $$
 select coalesce((select jsonb_build_object('enabled', true, 'isTestIdentity', p.test_user_id = auth.uid(), 'runId', p.run_id,
  'lists', coalesce((select jsonb_agg(jsonb_build_object('listId', l.id, 'name', l.name, 'marker', l.marker, 'cardName', w.card_name, 'setId', w.set_id, 'cardId', w.card_id))
   from private.test_sample_lists s join wishlist.list l on l.id = s.list_id
   left join lateral (select c.name as card_name, st.external_id as set_id, c.external_id as card_id from wishlist.want x
    join catalog.card c on c.id = x.card_id join catalog.card_set st on st.id = c.set_id where x.list_id = l.id and x.target_kind = 'card'
    order by c.external_id limit 1) w on true
   where s.tester_id = p.tester_id), '[]'::jsonb))
  from private.test_pairs p where p.active and auth.uid() in (p.tester_id, p.test_user_id)), '{"enabled":false}'::jsonb);
$$;

create or replace function public.reset_test_samples(p_expected_run uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_pair private.test_pairs%rowtype; v_card uuid; v_subject uuid; v_id uuid; v_slot text; v_owner uuid; v_viewer uuid;
begin
 select * into v_pair from private.test_pairs where active and auth.uid() in (tester_id, test_user_id) for update;
 if not found then raise insufficient_privilege using message = 'Only a registered tester can reset sample data'; end if;
 if p_expected_run is distinct from v_pair.run_id then raise serialization_failure using message = 'Sample data changed. Refresh before resetting again'; end if;
 select c.id into v_card from catalog.card c where c.game_id = 'pokemon' and c.language = 'en' and c.source_listed
  and exists (select 1 from catalog.card_subject cs join catalog.subject s on s.id = cs.subject_id where cs.card_id = c.id and s.kind = 'species')
 order by c.external_id limit 1;
 if not found then raise check_violation using message = 'Import an English Pokemon set before creating samples'; end if;
 select cs.subject_id into v_subject from catalog.card_subject cs join catalog.subject s on s.id = cs.subject_id
 where cs.card_id = v_card and s.kind = 'species' order by s.sort_key limit 1;
 -- Delete registered IDs only. Cascades clear sample wants and finds; new IDs keep old queues and receipts away from the new run.
 delete from wishlist.list where id in (select list_id from private.test_sample_lists where tester_id = v_pair.tester_id);
 foreach v_slot in array array['tester', 'partner'] loop
  v_id := gen_random_uuid();
  v_owner := case when v_slot = 'tester' then v_pair.tester_id else v_pair.test_user_id end;
  v_viewer := case when v_slot = 'tester' then v_pair.test_user_id else v_pair.tester_id end;
  insert into wishlist.list(id, name, marker, owner_id) values (v_id, case when v_slot = 'tester' then '[TEST] Your wishlist' else '[TEST] Partner wishlist' end,
   case when v_slot = 'tester' then 'TST' else 'PAL' end, v_owner);
  insert into private.test_sample_lists(list_id, tester_id, slot) values (v_id, v_pair.tester_id, v_slot);
  insert into wishlist.member(list_id, user_id, permission) values (v_id, v_owner, 'owner'), (v_id, v_viewer, 'viewer');
  insert into wishlist.want(list_id, mode, target_kind, subject_id, quantity) values (v_id, 'need', 'subject', v_subject, 2);
  insert into wishlist.want(list_id, mode, target_kind, card_id, quantity) values (v_id, 'upgrade', 'card', v_card, 2);
 end loop;
 update private.test_pairs set run_id = gen_random_uuid() where tester_id = v_pair.tester_id;
 return public.test_account_status();
end;
$$;

-- ---------------------------------------------------------------- 11. operator tools after the cut-over
create or replace function public.wishlist_reconciliation() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if not catalog.is_admin() then raise insufficient_privilege using message = 'Administrator required.'; end if;
 return jsonb_build_object('cutover', (select s.value from wishlist.migration_state s where s.key = 'cutover'),
  'exceptions', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'listId', e.list_id, 'key', e.legacy_key, 'reason', e.reason) order by e.id) from wishlist.migration_exception e), '[]'::jsonb));
end;
$$;

revoke all on all functions in schema wishlist from public, anon, authenticated;
notify pgrst, 'reload schema';
commit;
