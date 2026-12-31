-- Exact import coverage preview. Apply after 046. Uses the real stock writer and coverage engine in a rolled-back subtransaction:
-- inventory, revisions, receipts and completion markers are unchanged, including when validation fails.
begin;

create function collection.import_needs(p_collection_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_plan jsonb := '[]'; v_result jsonb;
begin
 if collection.reservations_enabled() then
  select coalesce(jsonb_agg(jsonb_build_object('id', c.want_id, 'covered', c.covered)), '[]') into v_plan
   from collection.coverage_wants(p_collection_id) c;
 end if;
 select coalesce(jsonb_agg(wishlist.want_label(w) || jsonb_build_object(
  'wantId', w.id, 'listId', l.id, 'listName', l.name, 'finish', wishlist.finish_code(w.finish_id), 'quantity', w.quantity,
  'covered', case when collection.reservations_enabled() then coalesce(
   (select (p->>'covered')::integer from jsonb_array_elements(v_plan) p where p->>'id' = w.id::text), 0)
   else wishlist.want_available(w.id) end) order by l.name, w.id), '[]') into v_result
 from wishlist.want w join wishlist.list l on l.id = w.list_id
 where l.collection_id = p_collection_id and l.game_id = 'lorcana' and w.mode = 'need' and w.quantity > 0
  and w.completed_at is null and exists (select 1 from wishlist.member m where m.list_id = l.id and m.user_id = auth.uid());
 return v_result;
end;
$$;

create function public.lorcana_import_preview(p_collection_id uuid, p_expected_revision bigint, p_items jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_before jsonb; v_after jsonb; v_result jsonb;
begin
 perform collection.lock_write(p_collection_id);
 if exists (select 1 from collection.collection c where c.id = p_collection_id and c.game_id is not null and c.game_id <> 'lorcana') then
  raise check_violation using message = 'Choose a Lorcana collection';
 end if;
 if jsonb_typeof(p_items) is distinct from 'array' then raise check_violation using message = 'Items must be an array'; end if;
 if exists (select 1 from jsonb_array_elements(p_items) e join catalog.card c on c.id::text = e->>'cardId' where c.game_id <> 'lorcana') then
  raise check_violation using message = 'Only Lorcana cards can be previewed';
 end if;
 v_before := collection.import_needs(p_collection_id);
 begin
  perform public.collection_set_items(p_collection_id, p_expected_revision, gen_random_uuid(), p_items, false);
  v_after := collection.import_needs(p_collection_id);
  -- PL/pgSQL variables survive exception rollback; only this private sentinel is handled.
  raise exception using errcode = 'PIM01', message = 'Roll back import preview';
 exception when sqlstate 'PIM01' then null;
 end;
 select jsonb_build_object('revision', p_expected_revision, 'needs', coalesce(jsonb_agg(
  a || jsonb_build_object('beforeCovered', (b->>'covered')::integer, 'afterCovered', (a->>'covered')::integer,
   'newlyCovered', (b->>'covered')::integer < (b->>'quantity')::integer and (a->>'covered')::integer >= (a->>'quantity')::integer)
  order by a->>'listName', a->>'wantId'), '[]')) into v_result
 from jsonb_array_elements(v_before) b join jsonb_array_elements(v_after) a on a->>'wantId' = b->>'wantId'
 where (a->>'covered')::integer <> (b->>'covered')::integer;
 return v_result;
end;
$$;

revoke all on function collection.import_needs(uuid), public.lorcana_import_preview(uuid, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.lorcana_import_preview(uuid, bigint, jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
