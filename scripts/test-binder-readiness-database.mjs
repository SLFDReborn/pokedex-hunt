import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pokemonCatalogRecord, pokemonCatalogSet} from '../catalog-pokemon.js';

// Exercises the two read-only Phase 1 reports of docs/BINDER_CONTRACTS.md on the shared fixtures. Run after every migration is applied.
// Both reports run in one read-only transaction, so they also prove that they change nothing.
export async function testBinderReadiness({admin, actor, check, alice, bob, claire, outsider}) {
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const report = async (file, column) => {
  const sql = await readFile(new URL(`../supabase/scripts/${file}`, import.meta.url), 'utf8');
  await admin.query('begin read only');
  try { return JSON.parse((await admin.query(sql)).rows[0][column]); } finally { await admin.query('rollback'); }
 };
 const card = async external => (await one("select id from catalog.card where provider_id='tcgdex' and language='en' and external_id=$1", [external])).id;
 const lorcana = async external => (await one("select id from catalog.card where provider_id='lorcanajson' and language='en' and external_id=$1", [external])).id;
 const finish = async (game, code) => (await one('select id from catalog.finish where game_id=$1 and code=$2', [game, code])).id;
 const [testmon, potion, mickey] = [await card('qa99-001'), await card('qa99-002'), await lorcana('1')];
 const [holo, normal, lorcanaNormal, lorcanaFoil] = [await finish('pokemon', 'holo'), await finish('pokemon', 'normal'), await finish('lorcana', 'normal'), await finish('lorcana', 'foil')];
 const stamp = '2026-12-28T10:00:00.000Z';
 const deck = (id, game, name, entries) => ({id, game, name, description: '', addedAt: stamp, updatedAt: stamp, owned: true, cover: [], entries});

 const ids = {mixed: randomUUID(), pokemon: randomUUID(), empty: randomUUID(), list1: randomUUID(), list2: randomUUID(), list3: randomUUID(), want1: randomUUID(), want2: randomUUID(), find: randomUUID()};
 await check('dry-run report maps mixed collections per game, reconciles every owned copy and lists what owners must review', async () => {
  for (const [id, name] of [[ids.mixed, 'Dry run mixed'], [ids.pokemon, 'Dry run pokemon'], [ids.empty, 'Dry run empty']])
   await admin.query('insert into collection.collection(id,name,owner_id) values ($1,$2,$3)', [id, name, alice]);
  await admin.query(`insert into collection.member(collection_id,user_id,permission) values ($1,$4,'owner'),($1,$5,'viewer'),($2,$4,'owner'),($2,$6,'viewer'),($2,$7,'viewer'),($3,$4,'owner')`,
   [ids.mixed, ids.pokemon, ids.empty, alice, bob, claire, outsider]);
  await admin.query(`insert into collection.item(collection_id,card_id,finish_id,quantity) values ($1,$2,$3,2),($1,$4,$5,3),($1,$6,$7,4),($1,$6,$8,0),($9,$4,$5,1)`,
   [ids.mixed, testmon, holo, potion, normal, mickey, lorcanaNormal, lorcanaFoil, ids.pokemon]);
  await admin.query('insert into collection.deck_state(collection_id,revision,state) values ($1,1,$2)', [ids.mixed, JSON.stringify({ownedProducts: {}, decks: [
   deck('7a1d3c9e-2b44-4f60-8a15-6d0e9b3c2f71', 'pokemon', 'Potions', [{cardId: potion, finish: 'any', quantity: 4}]),
   deck('3f2b8c1e-5a47-4d0e-9b6a-1c2d3e4f5a6b', 'lorcana', 'Mickey', [{externalId: '1', finish: 'any', quantity: 4}, {externalId: '999999', finish: 'any', quantity: 1}])]})]);
  // Two Pokémon lists on one collection (to merge) and one without a collection; member sets that differ from the collection's.
  for (const [id, name, collection] of [[ids.list1, 'Dry run A', ids.pokemon], [ids.list2, 'Dry run B', ids.pokemon], [ids.list3, 'Dry run loose', null]])
   await admin.query("insert into wishlist.list(id,name,marker,owner_id,collection_id,game_id) values ($1,$2,'DRY',$3,$4,'pokemon')", [id, name, alice, collection]);
  await admin.query(`insert into wishlist.member(list_id,user_id,permission) values ($1,$4,'owner'),($1,$5,'viewer'),($1,$6,'owner'),($2,$4,'owner'),($3,$4,'owner')`,
   [ids.list1, ids.list2, ids.list3, alice, bob, outsider]);
  await admin.query("insert into wishlist.want(id,list_id,mode,target_kind,card_id,quantity) values ($1,$2,'upgrade','card',$3,2),($4,$5,'need','card',$3,1),($6,$7,'need','card',$3,1)",
   [ids.want1, ids.list1, potion, ids.want2, ids.list2, randomUUID(), ids.list3]);
  await admin.query("insert into wishlist.find(id,list_id,sender_id,finder_name,want_id,card_id,status) values ($1,$2,$3,'Bob',$4,$5,'pending')", [ids.find, ids.list1, bob, ids.want1, potion]);

  const r = await report('binder_migration_dry_run.sql', 'binder_migration_dry_run');
  const by = (list, key, value) => list.find(item => item[key] === value);
  assert.equal(r['2_reconciliation (owned copies must be identical before and after the split)'].ok, true);
  const collections = r['3_collections (proposed destinations; names and access need owner review)'];
  const mixed = by(collections, 'id', ids.mixed);
  assert.deepEqual([mixed.plan, mixed.games], ['split', ['lorcana', 'pokemon']]);
  assert.deepEqual(mixed.proposedDestinations.map(d => [d.game, d.name, d.copies, d.decks]), [['lorcana', 'Dry run mixed · Lorcana', 4, 1], ['pokemon', 'Dry run mixed · Pokemon', 5, 1]]);
  assert.deepEqual(by(collections, 'id', ids.pokemon).proposedDestinations.map(d => [d.game, d.name, d.copies]), [['pokemon', 'Dry run pokemon', 1]]);
  assert.equal(by(collections, 'id', ids.pokemon).plan, 'single_game');
  assert.equal(by(collections, 'id', ids.empty).plan, 'empty');
  const destinations = r['2_reconciliation (owned copies must be identical before and after the split)'].destinations;
  assert.deepEqual(destinations.filter(d => d.collection === ids.mixed).map(d => [d.game, d.copies, d.tombstones]), [['lorcana', 4, 1], ['pokemon', 5, 0]]);

  const lists = r['4_wishlists'], first = by(lists, 'id', ids.list1);
  assert.deepEqual([first.onlyOnList, first.onlyOnCollection, first.roleDiffers, first.upgrade, first.pendingFinds], [1, 1, 1, 1, 1]);
  assert.deepEqual(r['5_lists_without_a_collection'].map(l => l.id).filter(id => Object.values(ids).includes(id)), [ids.list3]);
  assert.deepEqual(by(r['6_lists_to_merge (same collection and game)'], 'collection', ids.pokemon).lists.sort(), [ids.list1, ids.list2].sort());
  const same = r['7_same_target_on_several_lists (do not guess sum or maximum)'].find(c => c.collection === ids.pokemon);
  assert.deepEqual([same.targetKind, same.target, same.lists, same.modes.sort(), same.quantities.sort()], ['card', potion, 2, ['need', 'upgrade'], [1, 2]]);
  const upgrade = by(r['8_upgrades (proposed Need target = matching copies now + Upgrade quantity)'], 'want', ids.want1);
  assert.deepEqual([upgrade.upgradeQuantity, upgrade.matchingOwned, upgrade.proposedNeedTarget], [2, 1, 3]);
  const decks = r['9_decks'].list.filter(d => d.collection === ids.mixed);
  assert.deepEqual(decks.map(d => [d.name, d.copies, d.unresolved]), [['Mickey', 5, 1], ['Potions', 4, 0]]);
  assert.equal(r['10_finds'].pending_by_want_mode.upgrade >= 1, true);
  const blockers = r['11_blockers (every count must be reviewed; a zero means nothing to review)'];
  for (const kind of ['split_collections_need_owner_review', 'empty_collections_need_a_game', 'lists_without_a_collection', 'lists_to_merge_into_one_wishlist',
   'same_target_wanted_by_several_lists', 'upgrades_to_archive', 'list_members_without_collection_access', 'deck_entries_that_do_not_resolve', 'pending_finds_on_upgrade_wants'])
   assert.equal(blockers[kind] >= 1, true, kind);
  assert.equal(r['12_cutover_ready'], false);
  await admin.query('delete from wishlist.list where id = any($1)', [[ids.list1, ids.list2, ids.list3]]);
  await admin.query('delete from collection.collection where id = any($1)', [[ids.mixed, ids.pokemon, ids.empty]]);
 });

 await check('dry-run report suggests the collection for an unlinked list and previews its Upgrade targets from the one candidate', async () => {
  const solo = randomUUID(), collection = randomUUID(), list = randomUUID(), want = randomUUID();
  await admin.query("insert into auth.users(id,email,email_confirmed_at) values ($1,'solo@example.test',now())", [solo]);
  await admin.query("insert into collection.collection(id,name,owner_id) values ($1,'Solo',$2)", [collection, solo]);
  await admin.query("insert into collection.member(collection_id,user_id,permission) values ($1,$2,'owner')", [collection, solo]);
  await admin.query('insert into collection.item(collection_id,card_id,finish_id,quantity) values ($1,$2,$3,3)', [collection, potion, normal]);
  await admin.query("insert into wishlist.list(id,name,marker,owner_id,game_id) values ($1,'Solo list','SOL',$2,'pokemon')", [list, solo]);
  await admin.query("insert into wishlist.member(list_id,user_id,permission) values ($1,$2,'owner')", [list, solo]);
  await admin.query("insert into wishlist.want(id,list_id,mode,target_kind,card_id,quantity) values ($1,$2,'upgrade','card',$3,2)", [want, list, potion]);
  const r = await report('binder_migration_dry_run.sql', 'binder_migration_dry_run');
  const entry = r['5_lists_without_a_collection'].find(l => l.id === list);
  assert.deepEqual(entry.candidateCollections.map(c => [c.collection, c.listMembers, c.collectionMembers]), [[collection, 1, 1]]);
  const upgrade = r['8_upgrades (proposed Need target = matching copies now + Upgrade quantity)'].find(u => u.want === want);
  assert.deepEqual([upgrade.proposedNeedTarget, upgrade.hypotheticalCollection, upgrade.hypotheticalMatchingOwned, upgrade.hypotheticalNeedTarget], [null, collection, 3, 5]);
  assert.equal(r['8b_upgrade_summary (hypothetical, when an unlinked list has one candidate collection)'].matchingOwned3to9 >= 1, true);
  await admin.query('delete from wishlist.list where id=$1', [list]);
  await admin.query('delete from collection.collection where id=$1', [collection]);
  await admin.query('delete from auth.users where id=$1', [solo]);
 });

 await check('readiness audit classifies English Pokémon printings with the provisional rules and finds the review candidates', async () => {
  const before = await report('audit_binder_readiness.sql', 'binder_readiness');
  const set = {id: 'zzbinder', name: 'Binder Audit', releaseDate: '2026-02-01', cardCount: {official: 9, total: 9}, serie: {id: 'zz', name: 'ZZ'}};
  const raws = [
   {id: 'zzbinder-1', localId: '1', name: 'Bulbasaur', category: 'Pokemon', rarity: 'Common', dexId: [1], variants: {normal: true, reverse: true}},
   {id: 'zzbinder-2', localId: '2', name: 'Bulbasaur', category: 'Pokemon', rarity: 'Illustration rare', dexId: [1], variants: {holo: true}},
   {id: 'zzbinder-3', localId: '3', name: 'Ivysaur ex', category: 'Pokemon', rarity: 'Rare', suffix: 'ex', dexId: [2], variants: {holo: true}},
   {id: 'zzbinder-4', localId: '4', name: 'Venusaur', category: 'Pokemon', rarity: 'Promo', dexId: [3], variants: {normal: true}},
   {id: 'zzbinder-5', localId: '5', name: 'Pikachu & Zekrom', category: 'Pokemon', rarity: 'Common', dexId: [25, 644], variants: {normal: true}},
   {id: 'zzbinder-6', localId: '6', name: 'Alolan Vulpix', category: 'Pokemon', rarity: 'Common', dexId: [37], variants: {normal: true}},
   {id: 'zzbinder-7', localId: '7', name: 'Charmander ex', category: 'Pokemon', rarity: 'Common', dexId: [4], variants: {normal: true}},
   {id: 'zzbinder-8', localId: '8', name: 'Squirtle', category: 'Pokemon', rarity: 'Brand New Rarity', dexId: [7], variants: {normal: true}},
   {id: 'zzbinder-9', localId: '9', name: 'Caterpie', category: 'Pokemon', rarity: 'Common', dexId: [10], variants: {firstEdition: true}}];
  const cardIds = raws.map(raw => raw.id);
  await actor(alice, 'select public.catalog_import_set($1,$2,$3,$4,$5,$6)', ['pokemon', 'tcgdex', 'en', JSON.stringify(pokemonCatalogSet(set, 'ZZB', cardIds)),
   JSON.stringify(raws.map(raw => pokemonCatalogRecord(raw, {}))), cardIds]);
  const after = await report('audit_binder_readiness.sql', 'binder_readiness');
  const status = r => r['1_overview (english pokemon catalogue)'].cards_by_status;
  const delta = key => (status(after)[key] ?? 0) - (status(before)[key] ?? 0);
  assert.deepEqual(['suitable', 'special', 'review_promo', 'needs_classification', 'no_eligible_finish', 'multi_species'].map(delta), [3, 2, 1, 1, 1, 1]);
  const overview = r => r['1_overview (english pokemon catalogue)']['pokemon_cards_with_several_species (never eligible)'];
  assert.equal(overview(after) - overview(before), 1);
  const candidates = after['7_review_candidates'];
  assert.equal(candidates['regional_form_names (excluded by decision 3 once reviewed)'].examples.some(text => text.includes('Alolan Vulpix')), true);
  assert.equal(candidates['name_looks_like_a_rule_box_but_has_no_rule_box_trait'].examples.some(text => text.includes('Charmander ex')), true);
  assert.equal(candidates['multi_species_examples'].some(text => text.includes('Pikachu & Zekrom')), true);
  assert.equal(candidates.no_eligible_finish_examples.some(text => text.includes('Caterpie')), true);
  assert.equal(after['4_rarities_needing_a_reviewed_tier'].some(rarity => rarity.label === 'Brand New Rarity' && rarity.englishPokemonCards === 1), true);
  const coverage = r => r['2_species_coverage (denominator is always 1025)'];
  const proposed = r => r['9_coverage_if_regional_forms_are_excluded (promos and unclassified cards stay ineligible)'].species_with_a_suitable_printing;
  assert.equal(proposed(after) - proposed(before), 2, 'species 1 and 4 count, the Alolan form of 37 does not');
  assert.equal(after['10_cards_with_rarity_None (needs a reviewed classification), by set'].cards, before['10_cards_with_rarity_None (needs a reviewed classification), by set'].cards);
  assert.equal(after['11_pokemon_cards_without_a_species, by set'].cards, before['11_pokemon_cards_without_a_species, by set'].cards);
  assert.equal(after['13_delta_species_and_sp_cards']['delta_species_names (plain cards, counted as suitable when the rarity allows)'] >= 0, true);
  assert.equal(coverage(after).species_with_a_suitable_printing - coverage(before).species_with_a_suitable_printing, 3, 'species 1, 4 and 37 gained a suitable printing');
  const gen = r => r.by_generation.find(g => g.generation === 'I');
  assert.deepEqual([gen(coverage(after)).species, gen(coverage(after)).species - gen(coverage(after)).withSuitable - gen(coverage(after)).withReviewOnly >= 0], [151, true]);
  assert.equal(coverage(after).species_with_no_catalogue_subject.includes(1), false);
  assert.equal(after['5_rule_box_traits'].some(item => item.ruleBox === 'ex'), true);
 });
}
