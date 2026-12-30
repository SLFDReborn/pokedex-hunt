-- Pokédex binder readiness audit. Read-only: run the whole file in the Supabase SQL editor (it is one SELECT) and paste the single result cell.
-- Specified in docs/BINDER_CONTRACTS.md section 3. It classifies every English Pokémon printing with the PROVISIONAL rules below, then shows how far
-- species 1-1025 are covered and which printings a reviewer must look at. It decides nothing and stores nothing.
-- Provisional status of a printing that depicts exactly one species:
--   special              has a rule_box trait (ex, V, GX, ...), a premium/secret rarity tier, or a special stage (vmax, vstar, break, level-up, mega)
--   multi_species        depicts several species: never eligible for a species slot (decision 2)
--   no_eligible_finish   none of its listed finishes is normal, reverse or holo (first_edition and w_promo alone do not qualify)
--   review_promo         promo tier without a rule box: eligible only if a reviewer marks it (decision 1)
--   needs_classification no rarity, an unknown tier or a rarity an administrator has not reviewed yet
--   suitable             common/uncommon/rare tier with a reviewed rarity, no rule box and an eligible finish
-- A printing that depicts several species is never eligible (decision 2). Regional forms are excluded through reviewed data (decision 3); the
-- name patterns below only FIND candidates for that review, they never decide eligibility. The SQL editor runs as an administrator.
with
 gens(gen, lo, hi) as (values ('I', 1, 151), ('II', 152, 251), ('III', 252, 386), ('IV', 387, 493), ('V', 494, 649), ('VI', 650, 721), ('VII', 722, 809), ('VIII', 810, 905), ('IX', 906, 1025)),
 dex as (select g.gen, n from gens g cross join lateral generate_series(g.lo, g.hi) n),
 cards as (
  select c.id, c.name, c.collector_number, s.code as set_code, s.external_id as set_external_id, r.label as rarity, r.tier, r.reviewed,
   exists (select 1 from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id join catalog.trait_type tt on tt.id = t.trait_type_id
     where ct.card_id = c.id and tt.code = 'card_kind' and t.code = 'pokemon') as is_pokemon,
   (select array_agg(t.code order by t.code) from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id join catalog.trait_type tt on tt.id = t.trait_type_id
     where ct.card_id = c.id and tt.code = 'rule_box') as rule_box,
   (select array_agg(t.code order by t.code) from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id join catalog.trait_type tt on tt.id = t.trait_type_id
     where ct.card_id = c.id and tt.code = 'stage') as stage,
   (select array_agg(sub.sort_key order by sub.sort_key) from catalog.card_subject cs join catalog.subject sub on sub.id = cs.subject_id
     where cs.card_id = c.id and sub.kind = 'species') as species,
   exists (select 1 from catalog.card_finish cf join catalog.finish f on f.id = cf.finish_id
     where cf.card_id = c.id and cf.listed and f.code in ('normal', 'reverse', 'holo')) as has_eligible_finish
  from catalog.card c join catalog.card_set s on s.id = c.set_id left join catalog.rarity r on r.id = c.rarity_id
  where c.game_id = 'pokemon' and c.language = 'en' and c.source_listed),
 classified as (
  select c.*, coalesce(cardinality(c.species), 0) as species_count,
   (c.name ~* '\m(alolan|galarian|hisuian|paldean)\M') as is_regional, (c.name ~ 'δ') as is_delta,
   case
    when c.rule_box is not null or c.tier in ('premium', 'secret') or c.stage && array['vmax', 'vstar', 'break', 'level-up', 'mega'] then 'special'
    when coalesce(cardinality(c.species), 0) > 1 then 'multi_species'
    when not c.has_eligible_finish then 'no_eligible_finish'
    when c.tier = 'promo' then 'review_promo'
    when c.rarity is null or c.tier is null or c.tier = 'unknown' or not c.reviewed then 'needs_classification'
    else 'suitable' end as status
  from cards c where c.is_pokemon),
 -- One row per card and species, only for cards with exactly one species; those are the only cards that can fill a species slot.
 slot_cards as (select c.*, c.species[1] as dex from classified c where c.species_count = 1),
 per_species as (
  select d.gen, d.n,
   count(sc.id)::integer as printings,
   count(sc.id) filter (where sc.status = 'suitable')::integer as suitable,
   count(sc.id) filter (where sc.status = 'suitable' and not sc.is_regional)::integer as proposed,
   count(sc.id) filter (where sc.status in ('review_promo', 'needs_classification'))::integer as to_review,
   (select count(*) from classified m where m.species_count > 1 and d.n = any(m.species))::integer as multi_species_printings
  from dex d left join slot_cards sc on sc.dex = d.n group by d.gen, d.n),
 regional as (select * from classified where is_regional),
 -- Names that look like a rule box although the trait is missing. The delta species mark (δ) is a plain card and is counted apart.
 rule_box_in_name as (
  select * from classified where rule_box is null and not (coalesce(stage, '{}') && array['vmax', 'vstar', 'break', 'level-up', 'mega']) and status in ('suitable', 'review_promo', 'needs_classification')
   and (name ~ '(?:^|[ -])(ex|EX|GX|V|VMAX|VSTAR|V-UNION|BREAK|LV\.X|Prime|LEGEND)$' or name ~* '^(mega|m|radiant|shining) '))
select jsonb_pretty(jsonb_build_object(
 '1_overview (english pokemon catalogue)', jsonb_build_object(
  'english_cards', (select count(*) from cards), 'pokemon_cards', (select count(*) from classified),
  'cards_by_status', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from classified group by 1) s),
  'pokemon_cards_without_species', (select count(*) from classified where species_count = 0),
  'pokemon_cards_with_several_species (never eligible)', (select count(*) from classified where species_count > 1),
  'species_subjects_outside_1_1025', (select coalesce(jsonb_agg(distinct sub.sort_key), '[]') from catalog.subject sub where sub.game_id = 'pokemon' and sub.kind = 'species' and (sub.sort_key is null or sub.sort_key not between 1 and 1025))),
 '2_species_coverage (denominator is always 1025)', jsonb_build_object(
  'species_with_a_suitable_printing', (select count(*) from per_species where suitable > 0),
  'species_with_only_review_candidates', (select count(*) from per_species where suitable = 0 and to_review > 0),
  'species_without_any_candidate', (select count(*) from per_species where suitable = 0 and to_review = 0),
  'species_without_any_single_species_english_printing', (select coalesce(jsonb_agg(n order by n), '[]') from per_species where printings = 0),
  'species_without_candidate_but_with_special_printings', (select coalesce(jsonb_agg(n order by n), '[]') from per_species where suitable = 0 and to_review = 0 and printings > 0),
  'species_whose_only_printings_are_multi_species', (select coalesce(jsonb_agg(n order by n), '[]') from per_species where printings = 0 and multi_species_printings > 0),
  'species_with_no_catalogue_subject', (select coalesce(jsonb_agg(d.n order by d.n), '[]') from dex d where not exists (select 1 from catalog.subject sub where sub.game_id = 'pokemon' and sub.kind = 'species' and sub.sort_key = d.n)),
  'by_generation', (select coalesce(jsonb_agg(jsonb_build_object('generation', gen, 'species', species, 'withSuitable', with_suitable, 'withReviewOnly', review_only,
     'withoutCandidate', species - with_suitable - review_only) order by lo), '[]')
    from (select p.gen, g.lo, count(*)::integer species, count(*) filter (where p.suitable > 0)::integer with_suitable,
      count(*) filter (where p.suitable = 0 and p.to_review > 0)::integer review_only from per_species p join gens g on g.gen = p.gen group by p.gen, g.lo) x)),
 '3_rarities (english pokemon cards; tiers drive the provisional rule)', (select coalesce(jsonb_agg(jsonb_build_object('rarity', coalesce(rarity, '(none)'), 'tier', coalesce(tier, '(none)'),
   'reviewed', coalesce(reviewed, false), 'cards', n, 'withRuleBox', with_rule_box) order by n desc), '[]')
   from (select rarity, tier, reviewed, count(*)::integer n, count(*) filter (where rule_box is not null)::integer with_rule_box from classified group by 1, 2, 3) r),
 '4_rarities_needing_a_reviewed_tier', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'label', r.label, 'tier', r.tier,
   'englishPokemonCards', (select count(*) from classified c where c.rarity = r.label)) order by r.rank), '[]')
   from catalog.rarity r where r.game_id = 'pokemon' and (not r.reviewed or r.tier = 'unknown')),
 '5_rule_box_traits', (select coalesce(jsonb_agg(jsonb_build_object('ruleBox', rb, 'cards', n, 'tiers', tiers) order by n desc), '[]')
   from (select u.rb, count(*)::integer n, array_agg(distinct coalesce(u.tier, '(none)')) tiers from (select unnest(rule_box) rb, tier from classified where rule_box is not null) u group by 1) x),
 '6_stages_among_suitable_and_review_printings (look for BREAK, LEGEND, MEGA, Level-Up ...)', (select coalesce(jsonb_agg(jsonb_build_object('stage', st, 'cards', n) order by n desc), '[]')
   from (select s st, count(*)::integer n from classified c cross join lateral unnest(coalesce(c.stage, array['(none)'])) s
     where c.status in ('suitable', 'review_promo', 'needs_classification') group by 1) x),
 '7_review_candidates', jsonb_build_object(
  'promos_without_rule_box', jsonb_build_object('cards', (select count(*) from classified where status = 'review_promo'),
   'bySet', (select coalesce(jsonb_agg(jsonb_build_object('set', set_code, 'cards', n) order by n desc), '[]')
     from (select set_code, count(*)::integer n from classified where status = 'review_promo' group by 1 order by n desc limit 40) x)),
  'regional_form_names (excluded by decision 3 once reviewed)', jsonb_build_object('cards', (select count(*) from regional),
   'examples', (select coalesce(jsonb_agg(set_code || ' ' || collector_number || ' ' || name order by set_code, collector_number), '[]') from (select * from regional order by set_code, collector_number limit 40) x)),
  'name_looks_like_a_rule_box_but_has_no_rule_box_trait', jsonb_build_object('cards', (select count(*) from rule_box_in_name),
   'examples', (select coalesce(jsonb_agg(set_code || ' ' || collector_number || ' ' || name || ' [' || coalesce(rarity, '-') || ']' order by set_code, collector_number), '[]')
     from (select * from rule_box_in_name order by set_code, collector_number limit 60) x)),
  'multi_species_examples', (select coalesce(jsonb_agg(set_code || ' ' || collector_number || ' ' || name || ' ' || species::text order by set_code, collector_number), '[]')
     from (select * from classified where species_count > 1 order by set_code, collector_number limit 30) x),
  'no_eligible_finish', (select count(*) from classified where status = 'no_eligible_finish'),
  'no_eligible_finish_examples', (select coalesce(jsonb_agg(set_code || ' ' || collector_number || ' ' || name order by set_code, collector_number), '[]')
     from (select * from classified where status = 'no_eligible_finish' order by set_code, collector_number limit 30) x)),
 '8_species_needing_attention (no suitable printing; the first 300)', (select coalesce(jsonb_agg(jsonb_build_object('dex', n, 'printings', printings, 'toReview', to_review,
   'multiSpeciesPrintings', multi_species_printings) order by n), '[]') from (select * from per_species where suitable = 0 order by n limit 300) x),
 '9_coverage_if_regional_forms_are_excluded (promos and unclassified cards stay ineligible)', jsonb_build_object(
  'species_with_a_suitable_printing', (select count(*) from per_species where proposed > 0),
  'species_left_without', (select coalesce(jsonb_agg(jsonb_build_object('dex', n, 'onlyRegionalSuitable', suitable, 'toReview', to_review) order by n), '[]') from per_species where proposed = 0),
  'by_generation', (select coalesce(jsonb_agg(jsonb_build_object('generation', gen, 'species', species, 'withSuitable', with_suitable) order by lo), '[]')
    from (select p.gen, g.lo, count(*)::integer species, count(*) filter (where p.proposed > 0)::integer with_suitable from per_species p join gens g on g.gen = p.gen group by p.gen, g.lo) x),
  'species_with_exactly_one_suitable_printing', (select count(*) from per_species where proposed = 1)),
 '10_cards_with_rarity_None (needs a reviewed classification), by set', jsonb_build_object('cards', (select count(*) from classified where rarity = 'None'),
  'byStatus', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from classified where rarity = 'None' group by 1) s),
  'bySet', (select coalesce(jsonb_agg(jsonb_build_object('set', set_code, 'cards', n) order by n desc), '[]')
    from (select set_code, count(*)::integer n from classified where rarity = 'None' group by 1 order by n desc limit 40) x)),
 '11_pokemon_cards_without_a_species, by set', jsonb_build_object('cards', (select count(*) from classified where species_count = 0),
  'bySet', (select coalesce(jsonb_agg(jsonb_build_object('set', set_code, 'cards', n) order by n desc), '[]')
    from (select set_code, count(*)::integer n from classified where species_count = 0 group by 1 order by n desc limit 40) x),
  'examples', (select coalesce(jsonb_agg(set_code || ' ' || collector_number || ' ' || name order by set_code, collector_number), '[]')
    from (select * from classified where species_count = 0 order by set_code, collector_number limit 30) x)),
 '12_special_only_because_of_the_stage (no rule box, not premium or secret)', jsonb_build_object(
  'cards', (select count(*) from classified where rule_box is null and coalesce(tier, '') not in ('premium', 'secret') and stage && array['vmax', 'vstar', 'break', 'level-up', 'mega']),
  'examples', (select coalesce(jsonb_agg(set_code || ' ' || collector_number || ' ' || name || ' ' || stage::text || ' [' || coalesce(rarity, '-') || ']' order by set_code, collector_number), '[]')
    from (select * from classified where rule_box is null and coalesce(tier, '') not in ('premium', 'secret') and stage && array['vmax', 'vstar', 'break', 'level-up', 'mega'] order by set_code, collector_number limit 40) x)),
 '13_delta_species_and_sp_cards', jsonb_build_object(
  'delta_species_names (plain cards, counted as suitable when the rarity allows)', (select count(*) from classified where is_delta),
  'delta_by_status', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from classified where is_delta group by 1) s),
  'sp_rule_box_cards (currently special)', (select count(*) from classified where rule_box @> array['sp']),
  'sp_examples', (select coalesce(jsonb_agg(set_code || ' ' || collector_number || ' ' || name || ' [' || coalesce(rarity, '-') || ']' order by set_code, collector_number), '[]')
    from (select * from classified where rule_box @> array['sp'] order by set_code, collector_number limit 20) x))
)) as binder_readiness;
