import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Exercises migration 029 on the shared fixtures: Pokémon set qa99 (three cards) and Lorcana cards 1 and 2 are already in the catalogue.
export async function testCollectionSearch({admin, actor, check, alice, bob, claire, outsider}) {
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const call = async (user, sql, args = []) => (await actor(user, sql, args))[0].d;
 const create = (user, name) => call(user, 'select public.collection_create($1) d', [name]);
 const get = (user, id) => call(user, 'select public.collection_get($1) d', [id]);
 const set = (user, id, revision, items, o = {}) => call(user, 'select public.collection_set_items($1,$2,$3,$4,$5) d', [id, revision, randomUUID(), JSON.stringify(items), o.replace ?? false]);
 const search = (user, id, o = {}) => call(user, 'select public.collection_search($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) d',
  [id, o.game ?? 'pokemon', o.language ?? 'en', o.ownership ?? 'owned', o.query ?? '', o.setIds ?? null, o.number ?? '', o.traitIds ?? null, o.tiers ?? null, o.limit ?? 24, o.offset ?? 0]);
 const pokemon = async external => (await one("select id from catalog.card where provider_id='tcgdex' and language='en' and external_id=$1", [external])).id;
 const lorcana = async external => (await one("select id from catalog.card where provider_id='lorcanajson' and language='en' and external_id=$1", [external])).id;
 const [testmon, potion, energy, mickey] = [await pokemon('qa99-001'), await pokemon('qa99-002'), await pokemon('qa99-003'), await lorcana('1')];
 const external = card => card.externalId;

 await check('collection_get names the game of every item so one game never touches another game\'s cards', async () => {
  const {id} = await create(alice, 'Both games');
  await set(alice, id, 0, [{cardId: mickey, finish: 'normal', quantity: 2}, {cardId: potion, finish: 'reverse', quantity: 3}, {cardId: testmon, finish: 'holo', quantity: 1}]);
  const items = (await get(alice, id)).items;
  assert.deepEqual(items.map(i => [i.game, i.finish, i.quantity]).sort(), [['lorcana', 'normal', 2], ['pokemon', 'holo', 1], ['pokemon', 'reverse', 3]]);
  // Saving only what changed (no replace) leaves the other game's cards alone.
  const revision = (await get(alice, id)).revision;
  await set(alice, id, revision, [{cardId: mickey, finish: 'normal', quantity: 5}]);
  assert.deepEqual((await get(alice, id)).items.map(i => [i.game, i.finish, i.quantity]).sort(), [['lorcana', 'normal', 5], ['pokemon', 'holo', 1], ['pokemon', 'reverse', 3]]);
 });

 await check('owned, missing and all cards come with quantities per finish, in catalogue order, with a summary of the game', async () => {
  const {id} = await create(alice, 'Browse');
  await set(alice, id, 0, [{cardId: potion, finish: 'normal', quantity: 1}, {cardId: potion, finish: 'reverse', quantity: 3}, {cardId: testmon, finish: 'holo', quantity: 2}, {cardId: mickey, finish: 'foil', quantity: 4}]);
  const owned = await search(alice, id);
  assert.deepEqual(owned.cards.map(external), ['qa99-001', 'qa99-002']);
  assert.deepEqual(owned.cards.map(c => c.owned), [{holo: 2}, {normal: 1, reverse: 3}]);
  assert.deepEqual([owned.total, owned.summary, owned.permission], [2, {copies: 6, cards: 2}, 'owner']);
  assert.deepEqual(owned.cards[1].finishes.sort(), ['normal', 'reverse']);
  assert.equal(owned.revision, (await get(alice, id)).revision);
  const qa = [(await one("select id from catalog.card_set where provider_id='tcgdex' and external_id='qa99'")).id];
  const missing = await search(alice, id, {ownership: 'missing', setIds: qa});
  assert.deepEqual([missing.cards.map(external), missing.cards[0]?.owned], [['qa99-003'], {}]);
  const all = await search(alice, id, {ownership: 'all', setIds: qa});
  assert.deepEqual(all.cards.map(external), ['qa99-001', 'qa99-002', 'qa99-003']);
  assert.deepEqual(all.cards.map(c => Object.keys(c.owned).length), [1, 2, 0]);
  // The other game has its own summary and results.
  const other = await search(alice, id, {game: 'lorcana'});
  assert.deepEqual([other.cards.map(external), other.summary], [['1'], {copies: 4, cards: 1}]);
  assert.equal((await search(alice, id, {language: 'fr'})).total, 0);
 });

 await check('filters, paging and retired printings behave like the catalogue search', async () => {
  const {id} = await create(alice, 'Filters');
  await set(alice, id, 0, [{cardId: testmon, finish: 'holo', quantity: 1}, {cardId: potion, finish: 'normal', quantity: 1}, {cardId: energy, finish: 'normal', quantity: 1}]);
  assert.deepEqual((await search(alice, id, {query: 'potion'})).cards.map(external), ['qa99-002']);
  assert.deepEqual((await search(alice, id, {query: 'testmon'})).cards.map(external), ['qa99-001']);
  assert.deepEqual((await search(alice, id, {query: '1020'})).cards.map(external), ['qa99-001']);
  assert.deepEqual((await search(alice, id, {number: '003'})).cards.map(external), ['qa99-003']);
  assert.deepEqual((await search(alice, id, {tiers: ['premium']})).cards.map(external), ['qa99-001']);
  const kind = (await one("select t.id from catalog.trait t join catalog.trait_type tt on tt.id=t.trait_type_id where tt.code='card_kind' and t.code='energy' and tt.game_id='pokemon'")).id;
  assert.deepEqual((await search(alice, id, {traitIds: [kind]})).cards.map(external), ['qa99-003']);
  const page = await search(alice, id, {limit: 2, offset: 1});
  assert.deepEqual([page.total, page.cards.map(external)], [3, ['qa99-002', 'qa99-003']]);
  assert.equal((await search(alice, id, {limit: 100000})).cards.length, 3);
  // A retired printing that is owned stays visible; it never shows as missing.
  await admin.query("update catalog.card set source_listed=false where id=$1", [energy]);
  assert.deepEqual((await search(alice, id)).cards.map(external), ['qa99-001', 'qa99-002', 'qa99-003']);
  assert.equal((await search(alice, id, {ownership: 'all'})).cards.some(c => c.externalId === 'qa99-003'), false);
  await admin.query("update catalog.card set source_listed=true where id=$1", [energy]);
 });

 await check('only members can read, anonymous users and strangers are refused, and bad arguments are rejected', async () => {
  const {id} = await create(alice, 'Private');
  await assert.rejects(search(outsider, id), {code: '42501'});
  await assert.rejects(actor(null, 'select public.collection_search($1,$2)', [id, 'pokemon'], 'anon'), {code: '42501'});
  await assert.rejects(search(alice, randomUUID()), {code: '42501'});
  await admin.query("insert into collection.member(collection_id,user_id,permission) values($1,$2,'viewer')", [id, bob]);
  assert.equal((await search(bob, id)).permission, 'viewer');
  await assert.rejects(search(alice, id, {ownership: 'everything'}), /Unknown ownership/);
  await assert.rejects(search(alice, id, {game: 'nope'}), /Unknown game/);
  await assert.rejects(search(alice, id, {language: 'xx'}), /Unknown language/);
  assert.equal((await search(claire, (await create(claire, 'Mine')).id, {ownership: 'all', game: 'lorcana'})).total >= 2, true);
 });
}
