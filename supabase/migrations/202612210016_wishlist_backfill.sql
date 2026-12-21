-- Legacy mirror (phase 3b of docs/DATA_MODEL.md). Apply after 015. Copies lists, sharing, wants, finds, receipts and Lorcana
-- inventories into wishlist.* / collection.* so the model can be verified against real data before the cut-over.
-- The legacy tables stay authoritative; the mirror is repeatable until a cut-over marker is set. Rows that cannot be
-- represented are recorded in wishlist.migration_exception instead of being dropped.
begin;

create function wishlist.sync_from_legacy() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_inv record; v_cid uuid; v_known bigint; v_unmatched integer; v_exceptions bigint;
begin
 perform pg_advisory_xact_lock(hashtextextended('wishlist-sync', 0));
 if exists (select 1 from wishlist.migration_state where key = 'cutover') then
  raise exception 'The cut-over has happened; legacy data can no longer be copied.';
 end if;
 delete from wishlist.migration_exception;
 drop table if exists pg_temp._want_src, pg_temp._exact_map, pg_temp._find_map;

 -- ------------------------------------------------ lists, sharing
 insert into wishlist.list(id, name, marker, owner_id, created_at)
 select l.id, l.name, l.marker, l.owner_id, l.created_at from public.shopping_lists l
 on conflict (id) do update set name = excluded.name, marker = excluded.marker, owner_id = excluded.owner_id;
 delete from wishlist.list l where not exists (select 1 from public.shopping_lists s where s.id = l.id);
 insert into wishlist.member(list_id, user_id, permission, created_at)
 select m.list_id, m.user_id, m.permission, m.created_at from public.list_members m
 on conflict (list_id, user_id) do update set permission = excluded.permission;
 delete from wishlist.member w where not exists (select 1 from public.list_members m where m.list_id = w.list_id and m.user_id = w.user_id);
 insert into wishlist.invite(id, list_id, email, permission, invited_by, created_at, expires_at, accepted_at, accepted_by)
 select i.id, i.list_id, i.email, i.permission, i.invited_by, i.created_at, i.expires_at, i.accepted_at, i.accepted_by from public.list_invites i
 on conflict (id) do update set email = excluded.email, permission = excluded.permission, expires_at = excluded.expires_at,
  accepted_at = excluded.accepted_at, accepted_by = excluded.accepted_by;
 delete from wishlist.invite w where not exists (select 1 from public.list_invites i where i.id = w.id);

 -- ------------------------------------------------ wants
 insert into catalog.subject(game_id, kind, code, sort_key, name)
 select distinct 'pokemon', 'species', w.dex_number::text, w.dex_number::integer, 'Pokémon #' || w.dex_number from public.species_wants w
 on conflict (game_id, kind, code) do nothing;
 insert into catalog.subject_label(subject_id, language, name)
 select s.id, 'en', s.name from catalog.subject s where s.game_id = 'pokemon' and s.kind = 'species'
 on conflict (subject_id, language) do nothing;

 create temporary table _want_src (list_id uuid, card_id uuid, subject_id uuid, finish_id smallint, mode text,
  quantity integer, version bigint, quantity_version bigint, updated_at timestamptz) on commit drop;
 insert into pg_temp._want_src
 select w.list_id, null, s.id, null, case w.priority when 'red' then 'need' when 'orange' then 'upgrade' end,
  w.quantity, w.version, w.quantity_version, w.updated_at
 from public.species_wants w join catalog.subject s on s.game_id = 'pokemon' and s.kind = 'species' and s.code = w.dex_number::text
 where exists (select 1 from wishlist.list l where l.id = w.list_id);

 create temporary table _exact_map on commit drop as
 select w.list_id, w.card_id as legacy_card, w.language, w.variant, w.priority, w.quantity, w.version, w.quantity_version, w.updated_at, w.card_name,
  c.id as new_card, c.game_id, case when w.variant = 'standard' then null else f.id end as new_finish,
  (w.variant <> 'standard' and f.id is null) as finish_unknown,
  row_number() over (partition by w.list_id, c.id, case when w.variant = 'standard' then 0 else f.id end order by w.updated_at desc, w.variant) as rn
 from public.exact_card_wants w
 left join catalog.card_alias a on a.alias = w.card_id
 left join catalog.card c on c.id = a.card_id and c.language = w.language
 left join catalog.finish f on f.game_id = c.game_id and f.code = catalog.slug(w.variant)
 where exists (select 1 from wishlist.list l where l.id = w.list_id);
 insert into wishlist.migration_exception(kind, list_id, legacy_key, reason, payload)
 select 'card-want', m.list_id, m.legacy_card || '|' || m.language || '|' || m.variant,
  case when m.new_card is null then 'Card is not in the catalogue for this language' when m.finish_unknown then 'Unknown finish ' || m.variant else 'Duplicate target after mapping' end,
  jsonb_build_object('priority', m.priority, 'quantity', m.quantity, 'cardName', m.card_name)
 from pg_temp._exact_map m where m.new_card is null or m.finish_unknown or m.rn > 1;
 -- A wanted finish the catalogue does not list stays representable as an unlisted finish.
 insert into catalog.card_finish(card_id, finish_id, listed)
 select m.new_card, m.new_finish, false from pg_temp._exact_map m
 where m.new_card is not null and m.new_finish is not null and not m.finish_unknown and m.rn = 1
 on conflict (card_id, finish_id) do nothing;
 insert into pg_temp._want_src
 select m.list_id, m.new_card, null, m.new_finish, case m.priority when 'red' then 'need' when 'orange' then 'upgrade' end,
  m.quantity, m.version, m.quantity_version, m.updated_at
 from pg_temp._exact_map m where m.new_card is not null and not m.finish_unknown and m.rn = 1;

 insert into wishlist.want(list_id, mode, target_kind, subject_id, quantity, version, quantity_version, updated_at)
 select s.list_id, s.mode, 'subject', s.subject_id, s.quantity, s.version, s.quantity_version, s.updated_at from pg_temp._want_src s where s.subject_id is not null
 on conflict (list_id, subject_id, (coalesce(finish_id, 0))) where subject_id is not null
 do update set mode = excluded.mode, quantity = excluded.quantity, version = excluded.version, quantity_version = excluded.quantity_version, updated_at = excluded.updated_at;
 insert into wishlist.want(list_id, mode, target_kind, card_id, finish_id, quantity, version, quantity_version, updated_at)
 select s.list_id, s.mode, 'card', s.card_id, s.finish_id, s.quantity, s.version, s.quantity_version, s.updated_at from pg_temp._want_src s where s.card_id is not null
 on conflict (list_id, card_id, (coalesce(finish_id, 0))) where card_id is not null
 do update set mode = excluded.mode, quantity = excluded.quantity, version = excluded.version, quantity_version = excluded.quantity_version, updated_at = excluded.updated_at;
 -- Collect wants and trait/set targets have no legacy equivalent and are left alone.
 delete from wishlist.want w where w.target_kind in ('card', 'subject') and coalesce(w.mode, '') <> 'collect'
  and not exists (select 1 from pg_temp._want_src s where s.list_id = w.list_id and s.card_id is not distinct from w.card_id
   and s.subject_id is not distinct from w.subject_id and coalesce(s.finish_id, 0) = coalesce(w.finish_id, 0));

 -- ------------------------------------------------ finds
 create temporary table _find_map on commit drop as
 select f.*, c.id as new_card, sub.id as new_subject, case when f.variant = 'standard' then null else fin.id end as new_finish,
  (f.variant <> 'standard' and fin.id is null) as finish_unknown, (f.target_kind = 'species' and sub.id is null) as subject_unknown
 from public.hunt_finds f join wishlist.list l on l.id = f.list_id
 left join catalog.card_alias a on a.alias = f.card_id
 left join catalog.card c on c.id = a.card_id and c.language = f.language
 left join catalog.subject sub on f.target_kind = 'species' and sub.game_id = 'pokemon' and sub.kind = 'species' and sub.code = f.dex_number::text
 left join catalog.finish fin on fin.game_id = c.game_id and fin.code = catalog.slug(f.variant);
 insert into wishlist.migration_exception(kind, list_id, legacy_key, reason, payload)
 select 'find', m.list_id, m.id::text, case when m.new_card is null then 'Card is not in the catalogue for this language' when m.finish_unknown then 'Unknown finish ' || m.variant else 'Unknown species' end,
  jsonb_build_object('status', m.status, 'cardName', m.card_name)
 from pg_temp._find_map m where m.new_card is null or m.finish_unknown or m.subject_unknown;
 insert into wishlist.find(id, list_id, sender_id, finder_name, want_id, card_id, subject_id, finish_id, note, status, feedback,
  reviewed_by, reviewer_name, reviewed_at, sender_seen_at, remaining_after, created_at)
 select m.id, m.list_id, m.sender_id, m.finder_name,
  (select w.id from wishlist.want w where w.list_id = m.list_id and ((m.target_kind = 'species' and w.subject_id = m.new_subject and w.finish_id is null)
    or (m.target_kind = 'exact' and w.card_id = m.new_card and coalesce(w.finish_id, 0) = coalesce(m.new_finish, 0))) limit 1),
  m.new_card, m.new_subject, m.new_finish, m.note, m.status, m.feedback, m.reviewed_by, m.reviewer_name, m.reviewed_at, m.sender_seen_at, m.remaining_after, m.created_at
 from pg_temp._find_map m where m.new_card is not null and not m.finish_unknown and not m.subject_unknown
 on conflict (id) do update set want_id = excluded.want_id, status = excluded.status, feedback = excluded.feedback, reviewed_by = excluded.reviewed_by,
  reviewer_name = excluded.reviewer_name, reviewed_at = excluded.reviewed_at, sender_seen_at = excluded.sender_seen_at, remaining_after = excluded.remaining_after;
 delete from wishlist.find f where not exists (select 1 from public.hunt_finds h where h.id = f.id);

 -- ------------------------------------------------ idempotency receipts (insert-only; ids are unique)
 insert into wishlist.operation(operation_id, list_id, user_id, kind, request, result, created_at)
 select o.operation_id, o.list_id, u.id, 'legacy:species-priority', to_jsonb(o) - 'operation_id', '{}', o.created_at
 from private.species_want_operations o join wishlist.list l on l.id = o.list_id join auth.users u on u.id::text = o.created_by
 on conflict (operation_id) do nothing;
 insert into wishlist.operation(operation_id, list_id, user_id, kind, request, result, created_at)
 select o.operation_id, o.list_id, u.id, 'legacy:species-quantity', to_jsonb(o) - 'operation_id', '{}', o.created_at
 from private.species_quantity_operations o join wishlist.list l on l.id = o.list_id join auth.users u on u.id::text = o.created_by
 on conflict (operation_id) do nothing;
 insert into wishlist.operation(operation_id, list_id, user_id, kind, request, result, created_at)
 select o.operation_id, o.list_id, u.id, 'legacy:exact-priority', to_jsonb(o) - 'operation_id', '{}', o.created_at
 from private.exact_card_operations o join wishlist.list l on l.id = o.list_id join auth.users u on u.id::text = o.created_by
 on conflict (operation_id) do nothing;
 insert into wishlist.operation(operation_id, list_id, user_id, kind, request, result, created_at)
 select o.operation_id, o.list_id, u.id, 'legacy:exact-quantity', to_jsonb(o) - 'operation_id', '{}', o.created_at
 from private.exact_card_quantity_operations o join wishlist.list l on l.id = o.list_id join auth.users u on u.id::text = o.created_by
 on conflict (operation_id) do nothing;

 -- ------------------------------------------------ Lorcana inventories become collections
 for v_inv in
  select i.list_id, i.revision, i.entries, l.name, l.owner_id from private.lorcana_inventory i join wishlist.list l on l.id = i.list_id
  where not exists (select 1 from private.test_sample_lists s where s.list_id = i.list_id)
 loop
  select li.collection_id into v_cid from collection.legacy_inventory li where li.list_id = v_inv.list_id;
  if v_cid is null then
   insert into collection.collection(name, owner_id) values (left(v_inv.name, 80), v_inv.owner_id) returning id into v_cid;
   insert into collection.legacy_inventory(list_id, collection_id, legacy_revision) values (v_inv.list_id, v_cid, -1);
   update wishlist.list set collection_id = v_cid where id = v_inv.list_id and collection_id is null;
  end if;
  insert into collection.member(collection_id, user_id, permission, created_at)
  select v_cid, m.user_id, m.permission, m.created_at from wishlist.member m where m.list_id = v_inv.list_id
  on conflict (collection_id, user_id) do update set permission = excluded.permission;
  delete from collection.member c where c.collection_id = v_cid
   and not exists (select 1 from wishlist.member m where m.list_id = v_inv.list_id and m.user_id = c.user_id);

  select li.legacy_revision into v_known from collection.legacy_inventory li where li.collection_id = v_cid;
  if v_known is distinct from v_inv.revision then
   delete from collection.item where collection_id = v_cid;
   create temporary table if not exists _lorcana_map (card_id uuid, finish_id smallint, quantity integer, legacy_key text, game_id text) on commit drop;
   truncate pg_temp._lorcana_map;
   insert into pg_temp._lorcana_map
   select c.id, f.id, (e->>'quantity')::integer, (e->>'cardId') || '|' || (e->>'variant'), c.game_id
   from jsonb_array_elements(v_inv.entries) e
   join catalog.card_alias a on a.alias = e->>'cardId'
   join catalog.card c on c.id = a.card_id
   join catalog.finish f on f.game_id = c.game_id and f.code = e->>'variant'
   where (e->>'quantity')::integer > 0;
   insert into catalog.card_finish(card_id, finish_id, listed) select m.card_id, m.finish_id, false from pg_temp._lorcana_map m on conflict (card_id, finish_id) do nothing;
   insert into collection.item(collection_id, card_id, finish_id, quantity) select v_cid, m.card_id, m.finish_id, m.quantity from pg_temp._lorcana_map m;
   insert into wishlist.migration_exception(kind, list_id, legacy_key, reason, payload)
   select 'lorcana-entry', v_inv.list_id, (e->>'cardId') || '|' || (e->>'variant'), 'Card or finish is not in the catalogue yet; publish the Lorcana catalogue and sync again',
    jsonb_build_object('quantity', (e->>'quantity')::integer)
   from jsonb_array_elements(v_inv.entries) e
   where (e->>'quantity')::integer > 0 and not exists (select 1 from pg_temp._lorcana_map m where m.legacy_key = (e->>'cardId') || '|' || (e->>'variant'));
   get diagnostics v_unmatched = row_count;
   update collection.collection set revision = v_inv.revision where id = v_cid;
   -- Only a complete copy records the legacy revision; otherwise the next sync retries.
   if v_unmatched = 0 then update collection.legacy_inventory set legacy_revision = v_inv.revision where collection_id = v_cid; end if;
  end if;
 end loop;
 insert into collection.operation(operation_id, collection_id, user_id, kind, request, result, created_at)
 select o.operation_id, li.collection_id, o.user_id, 'legacy:lorcana-save',
  jsonb_build_object('expectedRevision', o.expected_revision, 'entries', o.entries), '{}', now()
 from private.lorcana_inventory_operations o join collection.legacy_inventory li on li.list_id = o.list_id join auth.users u on u.id = o.user_id
 on conflict (operation_id) do nothing;

 select count(*) into v_exceptions from wishlist.migration_exception;
 return jsonb_build_object('lists', (select count(*) from wishlist.list), 'wants', (select count(*) from wishlist.want),
  'finds', (select count(*) from wishlist.find), 'collections', (select count(*) from collection.collection),
  'items', (select count(*) from collection.item), 'exceptions', v_exceptions);
end;
$$;

-- Legacy versus migrated counts and totals. A check is ok when every legacy row is either migrated or explained by an exception.
create function wishlist.reconcile() returns table (check_name text, legacy bigint, migrated bigint, exceptions bigint, ok boolean)
language sql stable security definer set search_path = '' as $$
 with checks(name, legacy, migrated, exceptions) as (values
  ('lists', (select count(*) from public.shopping_lists), (select count(*) from wishlist.list), 0::bigint),
  ('members', (select count(*) from public.list_members), (select count(*) from wishlist.member), 0::bigint),
  ('invites', (select count(*) from public.list_invites), (select count(*) from wishlist.invite), 0::bigint),
  ('species wants', (select count(*) from public.species_wants w where exists (select 1 from wishlist.list l where l.id = w.list_id)),
   (select count(*) from wishlist.want w join catalog.subject s on s.id = w.subject_id where s.kind = 'species' and w.finish_id is null and w.mode is distinct from 'collect'), 0::bigint),
  ('species quantity', (select coalesce(sum(w.quantity), 0) from public.species_wants w where exists (select 1 from wishlist.list l where l.id = w.list_id)),
   (select coalesce(sum(w.quantity), 0) from wishlist.want w join catalog.subject s on s.id = w.subject_id where s.kind = 'species' and w.finish_id is null and w.mode is distinct from 'collect'), 0::bigint),
  ('card wants', (select count(*) from public.exact_card_wants),
   (select count(*) from wishlist.want where target_kind = 'card' and mode is distinct from 'collect'),
   (select count(*) from wishlist.migration_exception where kind = 'card-want')),
  ('card want quantity', (select coalesce(sum(quantity), 0) from public.exact_card_wants),
   (select coalesce(sum(quantity), 0) from wishlist.want where target_kind = 'card' and mode is distinct from 'collect'),
   (select coalesce(sum((payload->>'quantity')::bigint), 0) from wishlist.migration_exception where kind = 'card-want')),
  ('finds', (select count(*) from public.hunt_finds), (select count(*) from wishlist.find), (select count(*) from wishlist.migration_exception where kind = 'find')),
  ('receipts', (select (select count(*) from private.species_want_operations) + (select count(*) from private.species_quantity_operations)
   + (select count(*) from private.exact_card_operations) + (select count(*) from private.exact_card_quantity_operations)),
   (select count(*) from wishlist.operation where kind like 'legacy:%'), 0::bigint),
  ('lorcana copies', (select coalesce(sum((e->>'quantity')::bigint), 0) from private.lorcana_inventory i, jsonb_array_elements(i.entries) e
    where not exists (select 1 from private.test_sample_lists s where s.list_id = i.list_id)),
   (select coalesce(sum(i.quantity), 0) from collection.item i join collection.legacy_inventory li on li.collection_id = i.collection_id),
   (select coalesce(sum((payload->>'quantity')::bigint), 0) from wishlist.migration_exception where kind = 'lorcana-entry')))
 select name, legacy, migrated, exceptions, legacy = migrated + exceptions from checks order by name;
$$;

create function public.wishlist_sync_from_legacy() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
 if not catalog.is_admin() then raise insufficient_privilege using message = 'Administrator required.'; end if;
 return wishlist.sync_from_legacy();
end;
$$;
create function public.wishlist_reconciliation() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if not catalog.is_admin() then raise insufficient_privilege using message = 'Administrator required.'; end if;
 return jsonb_build_object(
  'checks', (select jsonb_agg(jsonb_build_object('check', r.check_name, 'legacy', r.legacy, 'migrated', r.migrated, 'exceptions', r.exceptions, 'ok', r.ok) order by r.check_name) from wishlist.reconcile() r),
  'exceptions', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'listId', e.list_id, 'key', e.legacy_key, 'reason', e.reason) order by e.id) from wishlist.migration_exception e), '[]'::jsonb),
  'cutover', exists (select 1 from wishlist.migration_state where key = 'cutover'));
end;
$$;

revoke all on all functions in schema wishlist from public, anon, authenticated;
revoke all on function public.wishlist_sync_from_legacy(), public.wishlist_reconciliation() from public, anon, authenticated;
grant execute on function public.wishlist_sync_from_legacy(), public.wishlist_reconciliation() to authenticated;

select wishlist.sync_from_legacy();

notify pgrst, 'reload schema';
commit;
