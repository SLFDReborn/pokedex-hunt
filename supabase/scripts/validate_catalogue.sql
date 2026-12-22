-- Catalogue health check. Read-only: run the whole file in the Supabase SQL editor (it is one SELECT) and paste the single result cell.
-- It reports what the shared catalogue really holds, which sets are incomplete or empty, failed import runs, and quality problems.
-- Note: the SQL editor runs as an administrator, so this shows the database itself, not what one signed-in user's app receives.
with
 pk_sets as (
  select s.*, (select count(*) from catalog.card c where c.set_id = s.id) as cards,
   regexp_replace(regexp_replace(regexp_replace(lower(replace(s.name, '&', 'and')), '[^a-z0-9]', '', 'g'), '^ex(?=[a-z])', ''), 'blackstar(?=promos)', '') as match_key
  from catalog.card_set s where s.game_id = 'pokemon' and s.language = 'en'),
 totals as (
  select g.id as game, c.language, c.provider_id, count(*) as cards, count(distinct c.set_id) as sets_with_cards
  from catalog.card c join catalog.game g on g.id = c.game_id group by 1, 2, 3),
 set_totals as (
  select s.game_id as game, s.language, s.provider_id, count(*) as sets from catalog.card_set s group by 1, 2, 3)
select jsonb_pretty(jsonb_build_object(
 '1_overview', jsonb_build_object(
   'cards_by_game_language_provider', (select coalesce(jsonb_agg(to_jsonb(t) order by t.game, t.language), '[]') from totals t),
   'sets_by_game_language_provider', (select coalesce(jsonb_agg(to_jsonb(t) order by t.game, t.language), '[]') from set_totals t),
   'dataset_revisions', (select coalesce(jsonb_agg(to_jsonb(r)), '[]') from catalog.dataset_revision r),
   'pokemon_en_sets', (select count(*) from pk_sets),
   'pokemon_en_cards', (select count(*) from catalog.card c where c.game_id = 'pokemon' and c.language = 'en'),
   'pokemon_cards_all_languages', (select count(*) from catalog.card c where c.game_id = 'pokemon'),
   'pokemon_sets_all_languages', (select count(*) from catalog.card_set s where s.game_id = 'pokemon')),
 '2_incomplete_sets (cards stored <> cards TCGdex listed)', (select coalesce(jsonb_agg(jsonb_build_object('id', external_id, 'name', name, 'listed_by_tcgdex', source_total, 'stored', cards, 'imported_at', imported_at)
   order by release_date), '[]') from pk_sets where cards <> source_total),
 '3_sets_with_zero_cards', (select coalesce(jsonb_agg(external_id || ' · ' || name), '[]') from pk_sets where cards = 0),
 '4_sets_not_source_listed', (select coalesce(jsonb_agg(external_id || ' · ' || name), '[]') from pk_sets where not source_listed),
 '5_import_runs_by_status', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
   select game_id, provider_id, language, scope, status, count(*) runs, sum(cards_added) added, sum(cards_updated) updated, sum(cards_retired) retired,
    min(started_at) first_run, max(started_at) last_run from catalog.import_run group by 1, 2, 3, 4, 5 order by 1, 5) x),
 '6_latest_failed_or_running_runs', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
   select id, game_id, scope, status, cards_added, started_at, finished_at, left(warnings::text, 300) as warnings
   from catalog.import_run where status <> 'succeeded' order by id desc limit 15) x),
 '7_set_name_collisions (two sets the DexTCG import could not tell apart)', (select coalesce(jsonb_agg(jsonb_build_object('key', match_key, 'sets', names)), '[]') from (
   select match_key, jsonb_agg(external_id || ' · ' || name) names from pk_sets group by match_key having count(*) > 1) d),
 '8_card_quality (pokemon, en)', (select jsonb_build_object(
   'cards', count(*),
   'without_any_finish', count(*) filter (where not exists (select 1 from catalog.card_finish cf where cf.card_id = c.id)),
   'without_rarity', count(*) filter (where c.rarity_id is null),
   'without_image', count(*) filter (where c.image_url is null),
   'without_card_kind_trait', count(*) filter (where not exists (select 1 from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id join catalog.trait_type tt on tt.id = t.trait_type_id where ct.card_id = c.id and tt.code = 'card_kind')),
   'pokemon_cards_without_species', count(*) filter (where exists (select 1 from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id where ct.card_id = c.id and t.code = 'pokemon')
      and not exists (select 1 from catalog.card_subject cs where cs.card_id = c.id)),
   'not_source_listed', count(*) filter (where not c.source_listed),
   'duplicate_set_and_number', (select count(*) from (select set_id, collector_number from catalog.card where game_id = 'pokemon' and language = 'en' group by 1, 2 having count(*) > 1) z))
   from catalog.card c where c.game_id = 'pokemon' and c.language = 'en'),
 '9_sets_still_copied_from_the_old_catalogue (no types/stage yet)', (select count(*) from pk_sets s
   where cards > 0 and not exists (select 1 from catalog.card c join catalog.card_trait ct on ct.card_id = c.id join catalog.trait t on t.id = ct.trait_id join catalog.trait_type tt on tt.id = t.trait_type_id
     where c.set_id = s.id and tt.code <> 'card_kind')),
 '10_admins', (select count(*) from private.catalogue_admins),
 '11_all_pokemon_sets (id | code | name | stored/listed | release | imported)', (select coalesce(jsonb_agg(external_id || ' | ' || code || ' | ' || name || ' | ' || cards || '/' || source_total || ' | ' || coalesce(release_date::text, '?') || ' | ' || to_char(imported_at, 'YYYY-MM-DD HH24:MI')
   order by release_date, external_id), '[]') from pk_sets)
)) as catalogue_health;
