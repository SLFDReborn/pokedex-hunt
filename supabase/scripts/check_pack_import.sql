-- Pack import check. Read-only: run in the Supabase SQL editor and paste the single result cell.
-- Shows what the catalogue pack put into the database, by provider, and whether the XY/BW/DP-era sets (the ones with DexTCG aliases) are there.
select jsonb_pretty(jsonb_build_object(
 'sets_and_cards_by_provider', (select coalesce(jsonb_agg(to_jsonb(x) order by x.language, x.provider_id), '[]') from (
   select s.language, s.provider_id, count(*) sets, sum((select count(*) from catalog.card c where c.set_id = s.id)) cards
   from catalog.card_set s where s.game_id = 'pokemon' group by 1, 2) x),
 'pack_import_runs', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
   select language, status, count(*) runs, sum(cards_added) added, min(started_at) first_run, max(started_at) last_run
   from catalog.import_run where provider_id = 'ptcgdb' group by 1, 2) x),
 'pack_import_failures', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
   select scope, status, left(warnings::text, 200) warnings from catalog.import_run where provider_id = 'ptcgdb' and status <> 'succeeded' order by id desc limit 20) x),
 'pack_sets_with_aliases', (select coalesce(jsonb_agg(s.external_id || ' | ' || s.name || ' | ' || coalesce(s.attributes->>'aliases', 'NO ALIASES') order by s.external_id), '[]')
   from catalog.card_set s where s.provider_id = 'ptcgdb' and s.language = 'ja' and (s.external_id ~ '^(XY|BW|DP|L)' )),
 'pack_set_ids_not_xy_bw_dp', (select count(*) from catalog.card_set s where s.provider_id = 'ptcgdb' and s.language = 'ja' and s.external_id !~ '^(XY|BW|DP|L)')
)) as pack_check;
