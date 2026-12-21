-- Reconciliation fix. Apply after 020. Legacy idempotency receipts have no foreign key to their list, so receipts of deleted lists
-- or deleted users (and repeated operation IDs) can never be migrated. They are now reported as explained exceptions instead of
-- making the receipts check fail.
begin;

create or replace function wishlist.reconcile() returns table (check_name text, legacy bigint, migrated bigint, exceptions bigint, ok boolean)
language sql stable security definer set search_path = '' as $$
 with receipts as (
  select o.operation_id, o.list_id, o.created_by from private.species_want_operations o
  union all select o.operation_id, o.list_id, o.created_by from private.species_quantity_operations o
  union all select o.operation_id, o.list_id, o.created_by from private.exact_card_operations o
  union all select o.operation_id, o.list_id, o.created_by from private.exact_card_quantity_operations o),
 replayable as (
  select distinct r.operation_id from receipts r
  where exists (select 1 from public.shopping_lists l where l.id = r.list_id) and exists (select 1 from auth.users u where u.id::text = r.created_by)),
 checks(name, legacy, migrated, exceptions) as (values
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
  -- Exceptions: receipts whose list or user no longer exists, plus operation IDs that appear more than once.
  ('receipts', (select count(*) from receipts), (select count(*) from wishlist.operation where kind like 'legacy:%'),
   (select count(*) from receipts) - (select count(*) from replayable)),
  ('lorcana copies', (select coalesce(sum((e->>'quantity')::bigint), 0) from private.lorcana_inventory i, jsonb_array_elements(i.entries) e
    where not exists (select 1 from private.test_sample_lists s where s.list_id = i.list_id)),
   (select coalesce(sum(i.quantity), 0) from collection.item i join collection.legacy_inventory li on li.collection_id = i.collection_id),
   (select coalesce(sum((payload->>'quantity')::bigint), 0) from wishlist.migration_exception where kind = 'lorcana-entry')))
 select name, legacy, migrated, exceptions, legacy = migrated + exceptions from checks order by name;
$$;

revoke all on function wishlist.reconcile() from public, anon, authenticated;
notify pgrst, 'reload schema';
commit;
