-- Regional forms (Alolan, Galarian, Hisuian, Paldean): reviewed exclusion by name pattern (decision 3 of docs/BINDER_CONTRACTS.md, confirmed 2026-12-28).
-- Needs migration 041. One statement; run it in the Supabase SQL editor and paste the single result cell.
--   PREVIEW (default): changes nothing and lists what would be excluded.
--   APPLY: in the "params" line below change false to true and run it again. It is idempotent and never overwrites a card that
--   somebody already reviewed by hand (catalog.card_suitability keeps its row).
-- The name only FINDS the cards; the stored result is a reviewed row per card. Exception that keeps the binder completable: a species whose
-- suitable printings are ALL regional forms keeps them (Obstagoon, Perrserker, Cursola, Sirfetch'd, Mr. Rime, Runerigus, Basculegion, Sneasler, Overqwil, Clodsire
-- in the 2026-12-28 catalogue), because excluding them would leave nothing for that species. Only cards that could otherwise fill a normal slot are
-- excluded (suitable, promo to review, or unclassified); Pokémon V, GX and the like are already special.
with
 params as (select false as apply),
 -- Kept small on purpose: only the species that have a regional-named card are looked at, and each card's suitability is computed once.
 regional_cards as materialized (
  select c.id from catalog.card c
  where c.game_id = 'pokemon' and c.language = 'en' and c.source_listed and c.name ~* '\m(alolan|galarian|hisuian|paldean)\M'
   and exists (select 1 from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id join catalog.trait_type tt on tt.id = t.trait_type_id
    where ct.card_id = c.id and tt.code = 'card_kind' and t.code = 'pokemon')),
 regional_dex as materialized (
  select distinct sub.sort_key as dex from regional_cards r join catalog.card_subject cs on cs.card_id = r.id
  join catalog.subject sub on sub.id = cs.subject_id and sub.kind = 'species' and sub.game_id = 'pokemon'),
 pokemon as materialized (
  select c.id, c.name, s.code as set_code, c.collector_number,
   (select array_agg(sub.sort_key order by sub.sort_key) from catalog.card_subject cs join catalog.subject sub on sub.id = cs.subject_id where cs.card_id = c.id and sub.kind = 'species') as species,
   (c.name ~* '\m(alolan|galarian|hisuian|paldean)\M') as regional
  from catalog.card c join catalog.card_set s on s.id = c.set_id
  where c.game_id = 'pokemon' and c.language = 'en' and c.source_listed
   and c.id in (select cs.card_id from catalog.card_subject cs join catalog.subject sub on sub.id = cs.subject_id
    where sub.kind = 'species' and sub.game_id = 'pokemon' and sub.sort_key in (select dex from regional_dex))
   and exists (select 1 from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id join catalog.trait_type tt on tt.id = t.trait_type_id
    where ct.card_id = c.id and tt.code = 'card_kind' and t.code = 'pokemon')),
 single as materialized (select p.*, p.species[1] as dex from pokemon p where cardinality(p.species) = 1),
 suit as materialized (select s.id, catalog.card_suitability_of(s.id) as suitability from single s),
 -- Species that keep at least one suitable printing that is not a regional form.
 has_base as (
  select distinct b.dex from single b join suit u on u.id = b.id where not b.regional and u.suitability = 'suitable'),
 candidates as (
  select s.* from single s join suit u on u.id = s.id
  where s.regional and s.dex in (select dex from has_base) and u.suitability in ('suitable', 'review_promo', 'needs_classification')),
 kept as (select s.dex, count(*)::integer as cards from single s where s.regional and s.dex not in (select dex from has_base) group by 1),
 written as (
  insert into catalog.card_suitability(card_id, policy, reason)
  select c.id, 'excluded', 'regional form (name pattern)' from candidates c where (select apply from params)
  on conflict (card_id) do nothing returning card_id)
select jsonb_pretty(jsonb_build_object(
 'mode', case when (select apply from params) then 'APPLIED' else 'PREVIEW (nothing changed)' end,
 'regional_named_cards', (select count(*) from regional_cards),
 'excluded_or_to_exclude', (select count(*) from candidates),
 'rows_written_now', (select count(*) from written),
 'already_reviewed_by_hand_or_before', (select count(*) from candidates c where exists (select 1 from catalog.card_suitability r where r.card_id = c.id and r.reason <> 'regional form (name pattern)')),
 'species_keeping_their_regional_forms (nothing else is suitable)', (select coalesce(jsonb_agg(jsonb_build_object('dex', dex, 'cards', cards) order by dex), '[]') from kept),
 'examples', (select coalesce(jsonb_agg(set_code || ' ' || collector_number || ' ' || name order by set_code, collector_number), '[]')
   from (select * from candidates order by set_code, collector_number limit 40) x)
)) as regional_form_review;
