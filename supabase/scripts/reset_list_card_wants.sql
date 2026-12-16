-- MANUAL CLEANUP: clears ALL card wants in ONE list, including every finish.
-- Does not remove the list, members, Pokemon wants, or the shared catalogue.
-- This is a one-off utility, NOT a migration. Run only when you want a reset.
--
-- 1. Let this list's pending edits finish syncing on all devices, then close
--    the app on those devices. Export the collection first if you want a backup.
-- 2. Run the SELECT below to find the intended list ID.
-- 3. Replace NULL in v_list_id below with 'your-list-uuid' and run the DO block.
-- 4. Reopen/refresh the app while online. The Cards tab should be empty.
--    Re-import the CSV with Ignore variants checked.
--
-- Cleared targets remain as zero-quantity sync records (tombstones), so stale
-- priority versions cannot silently overwrite the reset. We retain operation
-- history for retry safety. Old unsent offline edits can still restore wants,
-- which is why pending edits must finish before this script is run.

select l.id, l.name, l.marker, count(w.card_id) filter(where w.quantity>0) as active_card_wants
from public.shopping_lists l
left join public.exact_card_wants w on w.list_id=l.id
group by l.id,l.name,l.marker
order by l.name,l.id;

do $reset$
declare
 v_list_id uuid := null; -- REQUIRED: replace NULL with 'your-list-uuid'
 v_list_name text;
 v_cleared integer;
begin
 if v_list_id is null then
  raise exception 'Set v_list_id to the intended list UUID before running this cleanup.';
 end if;
 select l.name into v_list_name from public.shopping_lists l where l.id=v_list_id;
 if not found then raise exception 'List % does not exist. No cards were cleared.',v_list_id; end if;

 update public.exact_card_wants w
 set priority=null,quantity=0,version=w.version+1,
     quantity_version=w.quantity_version+1,updated_at=now()
 where w.list_id=v_list_id and (w.quantity>0 or w.priority is not null);
 get diagnostics v_cleared=row_count;
 raise notice 'Cleared % card wants from "%" (%). Refresh the app before re-importing.',v_cleared,v_list_name,v_list_id;
end;
$reset$;
