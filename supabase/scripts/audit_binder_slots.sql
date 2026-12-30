-- Audit of unfilled binder slots: why a card you are missing does not show up in the Wishlist view or in Hunt. Read-only; one statement.
-- Run it in the Supabase SQL editor and paste the single result cell. Change 'Starters' to the binder's name (a part of the name is enough),
-- or to '' to audit every binder. Needs migrations 041 to 045.
--
-- For every empty slot it reports the printings of that Pokémon/card that exist in the catalogue, how many of them FIT the slot (language, finish,
-- rarity policy, and the suitability rules), how many free copies you own of those, whether a wishlist of the binder's game is linked to the collection
-- (the Wishlist view only shows the linked slots of a wishlist of the same game), and a verdict.
with
 params as (select 'Starters'::text as binder_name),
 binders as (
  select c.id, c.name, c.collection_id, c.game_id, c.active, col.game_id as collection_game
  from collection.container c join collection.collection col on col.id = c.collection_id
  where c.kind = 'binder' and (coalesce((select binder_name from params), '') = '' or c.name ilike '%' || (select binder_name from params) || '%')),
 slots as (
  select b.id as container_id, b.name as binder, b.collection_id, b.game_id, b.active, e.position, r.id as rid, r.target_kind, r.subject_id, r.card_id, r.language,
   r.rarity_policy, r.quantity, r.completed_at, (select f.code from catalog.finish f where f.id = r.finish_id) as finish,
   (select coalesce(sum(a.quantity), 0)::integer from collection.assignment a where a.requirement_id = r.id) as assigned
  from binders b join collection.layout_entry e on e.container_id = b.id and e.kind = 'requirement' join collection.requirement r on r.id = e.requirement_id),
 unfilled as materialized (select * from slots where assigned < quantity and completed_at is null),
 -- every printing and finish that could ever be meant by the slot, and whether it fits and how many free copies there are
 cand as materialized (
  select u.rid, c.id as card_id, cf.finish_id, catalog.card_suitability_of(c.id) as suitability,
   collection.copy_matches(u.rid, c.id, cf.finish_id) as fits,
   greatest(collection.owned(u.collection_id, c.id, cf.finish_id) - collection.reserved(u.collection_id, c.id, cf.finish_id), 0) as free_copies
  from unfilled u
  join catalog.card c on c.game_id = u.game_id and c.source_listed and (u.language is null or c.language = u.language)
   and ((u.target_kind = 'card' and c.id = u.card_id)
     or (u.target_kind = 'subject' and exists (select 1 from catalog.card_subject cs where cs.card_id = c.id and cs.subject_id = u.subject_id)))
  join catalog.card_finish cf on cf.card_id = c.id),
 summary as (
  select rid, count(distinct card_id)::integer as printings, count(distinct card_id) filter (where fits)::integer as fitting_printings,
   coalesce(sum(free_copies) filter (where fits), 0)::integer as free_fitting_copies
  from cand group by rid),
 reasons as (
  select rid, jsonb_object_agg(suitability, n) as printings_by_suitability
  from (select rid, suitability, count(distinct card_id) as n from cand group by 1, 2) x group by rid),
 linked as (
  select b.id as container_id,
   coalesce((select jsonb_agg(jsonb_build_object('list', l.name, 'game', l.game_id)) from wishlist.list l where l.collection_id = b.collection_id), '[]'::jsonb) as lists,
   exists (select 1 from wishlist.list l where l.collection_id = b.collection_id and l.game_id = b.game_id) as has_wishlist_of_game
  from binders b),
 report as (
  select u.binder, u.position,
   coalesce((select coalesce(sl.name, s.name) from catalog.subject s left join catalog.subject_label sl on sl.subject_id = s.id and sl.language = 'en' where s.id = u.subject_id),
            (select c.name from catalog.card c where c.id = u.card_id)) as slot,
   u.language, u.finish, u.rarity_policy, u.quantity - u.assigned as missing,
   coalesce(s.printings, 0) as printings, coalesce(s.fitting_printings, 0) as fitting_printings, coalesce(s.free_fitting_copies, 0) as free_fitting_copies,
   r.printings_by_suitability,
   case
    when not l.has_wishlist_of_game then 'NOT VISIBLE: no ' || u.game_id || ' wishlist is linked to this collection, so the Wishlist view and linked Hunt cannot list this slot'
    when coalesce(s.printings, 0) = 0 then 'NO PRINTING: the catalogue has no listed card for this slot (language, or the card is not in the catalogue)'
    when coalesce(s.fitting_printings, 0) = 0 then 'NO FITTING PRINTING: cards exist but none passes the slot (rarity policy ' || u.rarity_policy || ', finish, or suitability: see printings_by_suitability)'
    when coalesce(s.free_fitting_copies, 0) >= u.quantity - u.assigned then 'FREE COPY OWNED: use Suggest a fill'
    else 'MUST BE FOUND: it belongs in the Wishlist view and Hunt'
   end as verdict
  from unfilled u join linked l on l.container_id = u.container_id left join summary s on s.rid = u.rid left join reasons r on r.rid = u.rid)
select jsonb_pretty(jsonb_build_object(
 'binders', (select coalesce(jsonb_agg(jsonb_build_object('binder', b.name, 'game', b.game_id, 'collection_game', b.collection_game, 'active', b.active,
    'lists_linked_to_the_collection', l.lists, 'slots', (select count(*) from slots s where s.container_id = b.id),
    'unfilled', (select count(*) from unfilled u where u.container_id = b.id)) order by b.name), '[]') from binders b join linked l on l.container_id = b.id),
 'verdict_counts', (select coalesce(jsonb_object_agg(v, n), '{}') from (select split_part(verdict, ':', 1) as v, count(*) as n from report group by 1) x),
 'unfilled_slots', (select coalesce(jsonb_agg(to_jsonb(x) order by x.binder, x.position), '[]') from (select * from report order by binder, position limit 300) x),
 'note', 'Hunt reads wishlist wants; slots of binders only reach Hunt through the wishlist linked to the collection (Wishlist view, "What to look for").'
)) as unfilled_binder_slots;
