-- Per-game collection migration: dry-run report. Read-only: run the whole file in the Supabase SQL editor (it is one SELECT) and paste the single result cell.
-- Specified in docs/BINDER_CONTRACTS.md section 9. It changes nothing and decides nothing: it shows how today's collections, wishlists, members, wants,
-- finds and decks WOULD map to "one collection per game, one wishlist per collection", and lists every case an owner must review first.
-- Sample ([TEST]) lists are reported separately and never block the cutover.
-- Browser-side offline queues cannot be seen from the database; export them from each device before the cutover (contracts section 9.4).
with
 samples as (select s.list_id from private.test_sample_lists s),
 lists as (
  select l.id, l.name, l.game_id as game, l.collection_id, l.variants, l.owner_id, (l.id in (select list_id from samples)) as is_sample
  from wishlist.list l),
 -- Ownership: one row per collection and game that holds copies. Tombstones (quantity 0) are counted apart and travel with their card's game.
 item_games as (
  select i.collection_id, c.game_id as game, count(*) filter (where i.quantity > 0)::integer as owned_rows, count(*) filter (where i.quantity = 0)::integer as tombstones,
   coalesce(sum(i.quantity), 0)::bigint as copies
  from collection.item i join catalog.card c on c.id = i.card_id group by 1, 2),
 deck_rows as (
  select s.collection_id, d.value as deck from collection.deck_state s cross join lateral jsonb_array_elements(s.state->'decks') d),
 decks as (
  select r.collection_id, r.deck->>'game' as game, r.deck->>'id' as deck_id, r.deck->>'name' as name, (r.deck->>'owned')::boolean as flagged_owned,
   jsonb_array_length(r.deck->'entries') as entries,
   (select coalesce(sum((e->>'quantity')::integer), 0) from jsonb_array_elements(r.deck->'entries') e)::integer as copies,
   -- A Pokémon deck names catalogue UUIDs; a Lorcana deck names LorcanaJSON ids. Entries that no longer resolve need review.
   (select count(*) from jsonb_array_elements(r.deck->'entries') e
     where not case r.deck->>'game'
      when 'pokemon' then exists (select 1 from catalog.card c where c.game_id = 'pokemon' and c.id = (e->>'cardId')::uuid)
      else exists (select 1 from catalog.card c where c.game_id = 'lorcana' and c.provider_id = 'lorcanajson' and c.language = 'en' and c.external_id = e->>'externalId') end)::integer as unresolved
  from deck_rows r),
 -- Every reason a collection needs a destination in some game. Only owned copies, deck documents and real (non-sample) linked lists count.
 signals as (
  select collection_id, game from item_games where owned_rows > 0
  union select collection_id, game from decks
  union select collection_id, game from lists where collection_id is not null and not is_sample),
 destinations as (
  select collection_id, array_agg(game order by game) as games from signals group by 1),
 coll as (
  select c.id, c.name, c.owner_id, c.revision,
   coalesce(d.games, '{}') as games,
   case coalesce(cardinality(d.games), 0) when 0 then 'empty' when 1 then 'single_game' else 'split' end as plan
  from collection.collection c left join destinations d on d.collection_id = c.id),
 list_members as (
  select l.id as list_id,
   (select count(*) from wishlist.member m where m.list_id = l.id)::integer as members,
   (select count(*) from wishlist.member m where m.list_id = l.id and l.collection_id is not null
     and not exists (select 1 from collection.member cm where cm.collection_id = l.collection_id and cm.user_id = m.user_id))::integer as only_on_list,
   (select count(*) from collection.member cm where l.collection_id is not null and cm.collection_id = l.collection_id
     and not exists (select 1 from wishlist.member m where m.list_id = l.id and m.user_id = cm.user_id))::integer as only_on_collection,
   (select count(*) from wishlist.member m join collection.member cm on cm.collection_id = l.collection_id and cm.user_id = m.user_id
     where m.list_id = l.id and m.permission <> cm.permission)::integer as role_differs,
   (select count(*) from wishlist.invite i where i.list_id = l.id and i.accepted_at is null and i.expires_at > now())::integer as open_invites
  from lists l),
 list_report as (
  select l.id, l.name, l.game, l.collection_id, l.variants, l.is_sample, lm.members, lm.only_on_list, lm.only_on_collection, lm.role_differs, lm.open_invites,
   (select count(*) from wishlist.want w where w.list_id = l.id and w.mode = 'need')::integer as need,
   (select count(*) from wishlist.want w where w.list_id = l.id and w.mode = 'upgrade')::integer as upgrade,
   (select count(*) from wishlist.want w where w.list_id = l.id and w.mode = 'collect')::integer as collect,
   (select count(*) from wishlist.want w where w.list_id = l.id and w.mode is null)::integer as tombstones,
   (select count(*) from wishlist.find f where f.list_id = l.id and f.status = 'pending')::integer as pending_finds,
   (select count(*) from wishlist.find f where f.list_id = l.id)::integer as finds,
   -- A linked collection that holds nothing of the list's game (and has no deck of it) still needs a destination in that game.
   (l.collection_id is not null and not exists (select 1 from item_games g where g.collection_id = l.collection_id and g.game = l.game and g.owned_rows > 0)) as linked_without_game_stock
  from lists l join list_members lm on lm.list_id = l.id),
 -- Several lists for the same destination (collection and game) must merge into one wishlist; two lists asking for the same target are collisions.
 merges as (
  select collection_id, game, array_agg(id order by name, id) as list_ids from lists where collection_id is not null and not is_sample group by 1, 2 having count(*) > 1),
 collisions as (
  select l.collection_id, l.game, w.target_kind, coalesce(w.card_id::text, w.subject_id::text, w.trait_id::text, w.set_id::text) as target, coalesce(w.finish_id, 0) as finish_id,
   count(distinct w.list_id)::integer as lists, array_agg(w.mode order by w.list_id) as modes, array_agg(w.quantity order by w.list_id) as quantities
  from wishlist.want w join lists l on l.id = w.list_id
  where l.collection_id is not null and not l.is_sample and w.mode is not null group by 1, 2, 3, 4, 5 having count(distinct w.list_id) > 1),
 -- A list without a collection must be linked to one. A collection is a candidate when every member of the list is also a member of it and it holds stock of the list's game.
 link_candidates as (
  select l.id as list_id, c.id as collection_id, c.name,
   (select count(*) from wishlist.member m where m.list_id = l.id)::integer as list_members,
   (select count(*) from collection.member cm where cm.collection_id = c.id)::integer as collection_members
  from lists l join collection.collection c on true
  where l.collection_id is null and not l.is_sample
   and exists (select 1 from item_games g where g.collection_id = c.id and g.game = l.game and g.owned_rows > 0)
   and not exists (select 1 from wishlist.member m where m.list_id = l.id and not exists (select 1 from collection.member cm where cm.collection_id = c.id and cm.user_id = m.user_id))),
 sole_candidate as (select list_id, min(collection_id::text)::uuid as collection_id from link_candidates group by 1 having count(*) = 1),
 -- Upgrade means "additional copies"; Need means "a stock target". The converted target is what matching copies are held now plus the outstanding Upgrade quantity.
 -- An unlinked list gets a HYPOTHETICAL target when it has exactly one candidate collection (family grouping is not applied there).
 upgrades as (
  select w.id as want_id, l.id as list_id, l.name as list_name, l.collection_id, w.target_kind, w.finish_id, w.quantity as upgrade_quantity,
   case when l.collection_id is null then null else wishlist.want_owned(w.id) end as matching_owned,
   case when l.collection_id is null then null else wishlist.want_owned(w.id) + w.quantity end as proposed_need_target,
   sc.collection_id as hypothetical_collection,
   case when l.collection_id is null and sc.collection_id is not null then
    (select coalesce(sum(i.quantity), 0) from collection.item i where i.collection_id = sc.collection_id and i.quantity > 0 and (w.finish_id is null or i.finish_id = w.finish_id)
      and ((w.target_kind = 'card' and i.card_id = w.card_id)
        or (w.target_kind = 'subject' and exists (select 1 from catalog.card_subject cs where cs.card_id = i.card_id and cs.subject_id = w.subject_id))))::integer end as hypothetical_owned
  from wishlist.want w join lists l on l.id = w.list_id left join sole_candidate sc on sc.list_id = l.id where w.mode = 'upgrade' and not l.is_sample),
 pending_by_mode as (
  select w.mode, count(*)::integer as finds from wishlist.find f join wishlist.want w on w.id = f.want_id join lists l on l.id = f.list_id
  where f.status = 'pending' and not l.is_sample group by 1),
 collection_invites as (
  select c.id as collection_id, count(*)::integer as open_invites from collection.collection c join collection.invite i on i.collection_id = c.id
  where i.accepted_at is null and i.expires_at > now() group by 1),
 blockers as (
  select * from (values
   ('split_collections_need_owner_review', (select count(*) from coll where plan = 'split')),
   ('empty_collections_need_a_game', (select count(*) from coll where plan = 'empty')),
   ('lists_without_a_collection', (select count(*) from lists where collection_id is null and not is_sample)),
   ('lists_to_merge_into_one_wishlist', (select count(*) from merges)),
   ('same_target_wanted_by_several_lists', (select count(*) from collisions)),
   ('upgrades_to_archive', (select count(*) from upgrades)),
   ('list_members_without_collection_access', (select coalesce(sum(only_on_list), 0) from list_report where not is_sample)),
   ('collection_members_missing_from_list', (select coalesce(sum(only_on_collection), 0) from list_report where not is_sample)),
   ('member_roles_that_differ', (select coalesce(sum(role_differs), 0) from list_report where not is_sample)),
   ('open_invitations', (select coalesce(sum(open_invites), 0) from list_report where not is_sample) + (select coalesce(sum(open_invites), 0) from collection_invites)),
   ('deck_entries_that_do_not_resolve', (select coalesce(sum(unresolved), 0) from decks)),
   ('pending_finds_on_upgrade_wants', (select coalesce(sum(finds), 0) from pending_by_mode where mode = 'upgrade'))
  ) as b(kind, n))
select jsonb_pretty(jsonb_build_object(
 '1_overview', jsonb_build_object(
  'collections', (select count(*) from collection.collection), 'collections_by_plan', (select coalesce(jsonb_object_agg(plan, n), '{}') from (select plan, count(*) n from coll group by 1) p),
  'wishlists', (select count(*) from lists where not is_sample), 'sample_wishlists', (select count(*) from lists where is_sample),
  'wants', (select count(*) from wishlist.want), 'finds', (select count(*) from wishlist.find), 'decks', (select count(*) from decks),
  'collection_members', (select count(*) from collection.member), 'wishlist_members', (select count(*) from wishlist.member)),
 '2_reconciliation (owned copies must be identical before and after the split)', jsonb_build_object(
  'owned_copies_before', (select coalesce(sum(quantity), 0) from collection.item),
  'owned_rows_before', (select count(*) from collection.item where quantity > 0),
  'owned_copies_after_by_destination', (select coalesce(sum(copies), 0) from item_games),
  'owned_rows_after_by_destination', (select coalesce(sum(owned_rows), 0) from item_games),
  'by_game', (select coalesce(jsonb_object_agg(game, copies), '{}') from (select game, sum(copies) copies from item_games group by 1) g),
  'destinations', (select coalesce(jsonb_agg(jsonb_build_object('collection', g.collection_id, 'game', g.game, 'ownedRows', g.owned_rows, 'copies', g.copies,
    'tombstones', g.tombstones) order by g.collection_id, g.game), '[]') from item_games g),
  'ok', (select coalesce(sum(quantity), 0) from collection.item) = (select coalesce(sum(copies), 0) from item_games)
   and (select count(*) from collection.item where quantity > 0) = (select coalesce(sum(owned_rows), 0) from item_games)),
 '3_collections (proposed destinations; names and access need owner review)', (select coalesce(jsonb_agg(jsonb_build_object(
   'id', c.id, 'name', c.name, 'owner', c.owner_id, 'plan', c.plan, 'games', c.games,
   'proposedDestinations', (select coalesce(jsonb_agg(jsonb_build_object('game', g,
      'name', case when c.plan = 'split' then left(c.name, 60) || ' · ' || initcap(g) else c.name end,
      'copies', coalesce((select ig.copies from item_games ig where ig.collection_id = c.id and ig.game = g), 0),
      'decks', (select count(*) from decks d where d.collection_id = c.id and d.game = g),
      'lists', (select coalesce(jsonb_agg(l.id order by l.name), '[]') from lists l where l.collection_id = c.id and l.game = g and not l.is_sample)) order by g), '[]')
     from unnest(c.games) g),
   'members', (select coalesce(jsonb_object_agg(m.permission, m.n), '{}') from (select permission, count(*) n from collection.member where collection_id = c.id group by 1) m),
   'openInvites', coalesce((select open_invites from collection_invites ci where ci.collection_id = c.id), 0)) order by c.name, c.id), '[]') from coll c),
 '4_wishlists', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'game', l.game, 'collection', l.collection_id, 'sample', l.is_sample, 'variants', l.variants,
   'members', l.members, 'onlyOnList', l.only_on_list, 'onlyOnCollection', l.only_on_collection, 'roleDiffers', l.role_differs, 'openInvites', l.open_invites,
   'need', l.need, 'upgrade', l.upgrade, 'collect', l.collect, 'tombstones', l.tombstones, 'pendingFinds', l.pending_finds, 'finds', l.finds,
   'linkedCollectionHoldsNothingOfThisGame', l.linked_without_game_stock) order by l.name, l.id), '[]') from list_report l),
 '5_lists_without_a_collection', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'game', r.game, 'members', r.members, 'wants', r.need + r.upgrade + r.collect,
   'candidateCollections', (select coalesce(jsonb_agg(jsonb_build_object('collection', c.collection_id, 'name', c.name, 'listMembers', c.list_members, 'collectionMembers', c.collection_members)), '[]')
     from link_candidates c where c.list_id = r.id))), '[]')
   from list_report r where r.collection_id is null and not r.is_sample),
 '6_lists_to_merge (same collection and game)', (select coalesce(jsonb_agg(jsonb_build_object('collection', collection_id, 'game', game, 'lists', list_ids)), '[]') from merges),
 '7_same_target_on_several_lists (do not guess sum or maximum)', (select coalesce(jsonb_agg(jsonb_build_object('collection', collection_id, 'game', game, 'targetKind', target_kind,
   'target', target, 'finish', nullif(finish_id, 0), 'lists', lists, 'modes', modes, 'quantities', quantities)), '[]') from collisions),
 '8_upgrades (proposed Need target = matching copies now + Upgrade quantity)', (select coalesce(jsonb_agg(jsonb_build_object('want', want_id, 'list', list_id, 'listName', list_name,
   'collection', collection_id, 'targetKind', target_kind, 'finish', finish_id, 'upgradeQuantity', upgrade_quantity, 'matchingOwned', matching_owned,
   'proposedNeedTarget', proposed_need_target, 'hypotheticalCollection', hypothetical_collection, 'hypotheticalMatchingOwned', hypothetical_owned,
   'hypotheticalNeedTarget', hypothetical_owned + upgrade_quantity) order by list_name, want_id), '[]') from upgrades),
 '8b_upgrade_summary (hypothetical, when an unlinked list has one candidate collection)', jsonb_build_object('upgrades', (select count(*) from upgrades),
  'withHypotheticalTarget', (select count(*) from upgrades where hypothetical_owned is not null),
  'matchingOwnedZero', (select count(*) from upgrades where hypothetical_owned = 0),
  'matchingOwned1to2', (select count(*) from upgrades where hypothetical_owned between 1 and 2),
  'matchingOwned3to9', (select count(*) from upgrades where hypothetical_owned between 3 and 9),
  'matchingOwned10plus', (select count(*) from upgrades where hypothetical_owned >= 10),
  'largestMatchingOwned', (select max(hypothetical_owned) from upgrades),
  'bySubjectKind', (select coalesce(jsonb_object_agg(target_kind, n), '{}') from (select target_kind, count(*) n from upgrades group by 1) k)),
 '9_decks', jsonb_build_object(
  'by_game', (select coalesce(jsonb_object_agg(game, n), '{}') from (select game, count(*) n from decks group by 1) d),
  'flagged_owned', (select count(*) from decks where flagged_owned),
  'entries_that_do_not_resolve', (select coalesce(sum(unresolved), 0) from decks),
  'list', (select coalesce(jsonb_agg(jsonb_build_object('collection', collection_id, 'deck', deck_id, 'game', game, 'name', name, 'flaggedOwned', flagged_owned,
    'entries', entries, 'copies', copies, 'unresolved', unresolved) order by collection_id, name), '[]') from decks)),
 '10_finds', jsonb_build_object(
  'by_status', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from wishlist.find group by 1) f),
  'pending_by_want_mode', (select coalesce(jsonb_object_agg(coalesce(mode, 'deleted'), finds), '{}') from pending_by_mode),
  'without_a_want', (select count(*) from wishlist.find where want_id is null)),
 '11_blockers (every count must be reviewed; a zero means nothing to review)', (select coalesce(jsonb_object_agg(kind, n), '{}') from blockers),
 '12_cutover_ready', not exists (select 1 from blockers where n > 0)
)) as binder_migration_dry_run;
