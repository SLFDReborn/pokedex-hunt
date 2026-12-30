-- Promo review sheet (decision 1 of docs/BINDER_CONTRACTS.md: a normal-art promo is eligible only when a reviewer marks it, card by card).
-- Read-only, one statement. Change the first line to pick a set (for example 'SVP'); an empty string lists the first 300 promos of every set.
-- Each row is a plain promo (no rule box, no special stage) that no species slot may use until it is reviewed. The sheet is sorted by species so that
-- you can look for the nicest plain printing of each. "otherSuitable" is how many reviewed-ready printings of that species already exist,
-- so a promo only matters for a species with 0 or 1.
-- To approve cards, send me the list of ids (or the lines you keep); the review is applied with catalog_review_cards, for example:
--   select public.catalog_review_cards('[{"cardId":"<id>","policy":"normal","reason":"normal-art promo"}]');
with
 params as (select ''::text as set_code),
 promos as (
  select c.id, s.code as set_code, c.collector_number, c.name, c.image_url,
   (select array_agg(sub.sort_key order by sub.sort_key) from catalog.card_subject cs join catalog.subject sub on sub.id = cs.subject_id where cs.card_id = c.id and sub.kind = 'species') as species,
   (select string_agg(f.code, ',' order by f.id) from catalog.card_finish cf join catalog.finish f on f.id = cf.finish_id where cf.card_id = c.id and cf.listed) as finishes
  from catalog.card c join catalog.card_set s on s.id = c.set_id
  where c.game_id = 'pokemon' and c.language = 'en' and c.source_listed and catalog.card_suitability_of(c.id) = 'review_promo'
   and ((select set_code from params) = '' or s.code = (select set_code from params)))
select jsonb_pretty(jsonb_build_object(
 'promos_in_this_sheet', (select count(*) from promos),
 'sets', (select coalesce(jsonb_object_agg(set_code, n), '{}') from (select set_code, count(*) n from promos group by 1) x),
 'cards', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'card', set_code || ' ' || collector_number || ' ' || name, 'species', species, 'finishes', finishes,
    'otherSuitable', (select count(*) from catalog.card_subject cs join catalog.card k on k.id = cs.card_id
      where species is not null and cs.subject_id = (select sub.id from catalog.subject sub where sub.game_id = 'pokemon' and sub.kind = 'species' and sub.sort_key = species[1])
       and k.language = 'en' and k.source_listed and k.id <> promos.id and catalog.card_suitability_of(k.id) = 'suitable'),
    'image', image_url) order by species[1] nulls last, set_code, collector_number), '[]')
   from (select * from promos order by species[1] nulls last, set_code, collector_number limit 300) promos)
)) as promo_review_sheet;
