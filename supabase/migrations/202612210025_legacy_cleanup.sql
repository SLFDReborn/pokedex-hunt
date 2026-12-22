-- Stage 3, step 2 of docs/DATA_MODEL.md: remove the legacy tables and functions. Apply after 024 has been running correctly.
-- IRREVERSIBLE: take a database backup first. Everything the app uses lives in the wishlist, collection and catalog schemas now.
--
-- One transaction. It stops without changing anything unless the cut-over is recorded, every legacy catalogue card exists in the
-- multi-game catalogue, and every legacy Lorcana inventory has its collection. It then drops:
--  * the *_legacy list, member, invite, want and find tables and the old operation-receipt tables;
--  * the legacy Pokémon catalogue tables (the multi-game catalogue replaces them) and the old Lorcana inventory tables;
--  * the legacy functions, the mirror and reconciliation machinery, and the migration exception report.
-- The wrappers that keep the app's function names (create_family_list, apply_species_want, catalogue_hunt, ...) stay.
begin;

do $$
declare v_missing bigint; v_unlinked bigint;
begin
 if not exists (select 1 from wishlist.migration_state where key = 'cutover') then
  raise exception 'Clean-up stopped and nothing was changed: the cut-over (migration 024) has not been applied.';
 end if;
 select count(*) into v_missing from public.catalogue_cards l
 where not exists (select 1 from catalog.card c where c.provider_id = 'tcgdex' and c.language = 'en' and c.external_id = l.id);
 if v_missing > 0 then
  raise exception 'Clean-up stopped and nothing was changed: % legacy catalogue cards are missing from the multi-game catalogue. Run select catalog.sync_pokemon_from_legacy(); and apply this migration again.', v_missing;
 end if;
 select count(*) into v_unlinked from private.lorcana_inventory i
 where jsonb_array_length(i.entries) > 0 and not exists (select 1 from collection.legacy_inventory li where li.list_id = i.list_id);
 if v_unlinked > 0 then
  raise exception 'Clean-up stopped and nothing was changed: % legacy Lorcana inventories have no collection. They were never copied; keep them or export them first.', v_unlinked;
 end if;
end $$;

-- ---------------------------------------------------------------- tables (children first)
-- Listed together so policies and foreign keys between them do not block the drop.
drop table private.lorcana_inventory_operations, private.lorcana_inventory, private.species_want_operations, private.species_quantity_operations,
 private.exact_card_operations, private.exact_card_quantity_operations, public.hunt_finds_legacy, public.species_wants_legacy,
 public.exact_card_wants_legacy, public.list_invites_legacy, public.list_members_legacy, public.shopping_lists_legacy;
drop view catalog.legacy_pokemon_finish;
drop table public.catalogue_card_pokemon, public.catalogue_cards, public.catalogue_sets, public.catalogue_series, public.catalogue_pokemon;
drop table private.catalogue_imports;
drop table wishlist.migration_exception;
drop table collection.legacy_inventory;

-- ---------------------------------------------------------------- functions, by name so every overload goes
do $$
declare r record;
begin
 for r in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where (n.nspname = 'public' and p.proname in ('wishlist_sync_from_legacy', 'catalog_sync_pokemon_set', 'catalogue_fold', 'catalogue_info', 'catalogue_search',
    'catalogue_seed_pokemon', 'catalogue_import_set', 'catalogue_cards_by_ids', 'list_my_lists', 'list_my_lists_v2', 'create_shopping_list',
    'get_lorcana_inventory', 'save_lorcana_inventory'))
   or (n.nspname = 'private' and p.proname in ('assign_legacy_list_owner', 'is_list_owner', 'lock_list_write', 'keep_list_owner', 'guard_test_membership',
    'guard_test_invitation', 'mark_test_list', 'apply_species_want_v008', 'adjust_species_want_quantity_v008', 'apply_exact_card_want_v008',
    'adjust_exact_card_quantity_v008', 'import_exact_card_wants_v008', 'review_hunt_find_v008'))
   or (n.nspname = 'wishlist' and p.proname in ('sync_from_legacy', 'reconcile'))
   or (n.nspname = 'catalog' and p.proname = 'sync_pokemon_from_legacy')
 loop
  execute 'drop function ' || r.signature;
 end loop;
end $$;

-- Species names for the Pokémon index, including species no card references yet (replaces catalogue_seed_pokemon).
create function public.catalog_seed_species(p_game text, p_species jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_row record; v_count integer := 0;
begin
 if not catalog.is_admin() then raise insufficient_privilege using message = 'Catalogue administrator required.'; end if;
 if p_game is null or not exists (select 1 from catalog.game g where g.id = p_game) then raise exception 'Unknown game.'; end if;
 if jsonb_typeof(p_species) is distinct from 'object' then raise check_violation using message = 'Species must be an object of number to name'; end if;
 for v_row in select e.key, e.value from jsonb_each_text(p_species) e loop
  if v_row.key !~ '^[0-9]{1,5}$' or v_row.key::integer not between 1 and 99999 or char_length(btrim(v_row.value)) not between 1 and 120
   then raise check_violation using message = 'Invalid species entry'; end if;
  insert into catalog.subject(game_id, kind, code, sort_key, name) values (p_game, 'species', ltrim(v_row.key, '0'), v_row.key::integer, btrim(v_row.value))
  on conflict (game_id, kind, code) do update set name = excluded.name, sort_key = excluded.sort_key;
  insert into catalog.subject_label(subject_id, language, name)
  select s.id, 'en', btrim(v_row.value) from catalog.subject s where s.game_id = p_game and s.kind = 'species' and s.code = ltrim(v_row.key, '0')
  on conflict (subject_id, language) do update set name = excluded.name;
  v_count := v_count + 1;
 end loop;
 return v_count;
end;
$$;
revoke all on function public.catalog_seed_species(text, jsonb) from public, anon, authenticated;
grant execute on function public.catalog_seed_species(text, jsonb) to authenticated;

-- With the legacy tables gone, the operator report only states the recorded cut-over.
create or replace function public.wishlist_reconciliation() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if not catalog.is_admin() then raise insufficient_privilege using message = 'Administrator required.'; end if;
 return jsonb_build_object('cutover', (select s.value from wishlist.migration_state s where s.key = 'cutover'));
end;
$$;

revoke all on all functions in schema wishlist from public, anon, authenticated;
notify pgrst, 'reload schema';
commit;
