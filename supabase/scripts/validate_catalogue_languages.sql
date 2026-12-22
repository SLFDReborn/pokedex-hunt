-- Non-English catalogue check. Read-only: run in the Supabase SQL editor and paste the single result cell.
-- Lists, per language, every set the catalogue holds (id | code | name | stored/listed cards | release) so the codes can be compared with a DexTCG export.
with sets as (
 select s.*, (select count(*) from catalog.card c where c.set_id = s.id) as cards
 from catalog.card_set s where s.game_id = 'pokemon' and s.language <> 'en')
select jsonb_pretty(jsonb_build_object(
 'languages', (select coalesce(jsonb_agg(jsonb_build_object('language', language, 'sets', n, 'cards', c) order by language), '[]')
   from (select language, count(*) n, sum(cards) c from sets group by language) x),
 'import_runs', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
   select language, status, count(*) runs, sum(cards_added) added, max(started_at) last_run
   from catalog.import_run where game_id = 'pokemon' and language <> 'en' group by 1, 2 order by 1, 2) x),
 'incomplete_sets', (select coalesce(jsonb_agg(language || ' | ' || external_id || ' | ' || name || ' | ' || cards || '/' || source_total), '[]') from sets where cards <> source_total),
 'sets', (select coalesce(jsonb_agg(language || ' | ' || external_id || ' | ' || code || ' | ' || name || ' | ' || cards || '/' || source_total || ' | ' || coalesce(release_date::text, '?')
   order by language, release_date, external_id), '[]') from sets)
)) as catalogue_languages;
