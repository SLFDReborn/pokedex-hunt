import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Exercises migration 039 on the shared fixtures: Pokémon set qa99 (three cards, Testmon is species 1020) and Lorcana cards 1 and 2.
// The first users own many collections by now, so the owner here is outsider; ob and outsider below are two people who are not members.
export async function testPokemonSpeciesDecks({admin, actor, check, outsider: alice, bob: outsider, claire: bob}) {
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const call = async (user, sql, args = []) => (await actor(user, sql, args))[0].d;
 const create = (user, name) => call(user, 'select public.collection_create($1) d', [name]);
 const getDecks = (user, id) => call(user, 'select public.collection_decks_get($1) d', [id]);
 const saveDecks = (user, id, revision, state) => call(user, 'select public.collection_decks_save($1,$2,$3,$4) d', [id, revision, randomUUID(), JSON.stringify(state)]);
 const set = (user, id, revision, items) => call(user, 'select public.collection_set_items($1,$2,$3,$4,$5) d', [id, revision, randomUUID(), JSON.stringify(items), false]);
 const species = (user, id, language = null) => call(user, 'select public.collection_species($1,$2) d', [id, language]);
 const speciesCards = (user, id, subject, o = {}) => call(user, 'select public.collection_species_cards($1,$2,$3,$4,$5,$6) d', [id, subject, o.language ?? null, o.ownership ?? 'all', o.limit ?? 48, o.offset ?? 0]);
 const cards = (user, id, ids) => call(user, 'select public.collection_cards($1,$2) d', [id, ids]);
 const card = async external => (await one("select id from catalog.card where provider_id='tcgdex' and language='en' and external_id=$1", [external])).id;
 const [testmon, potion, energy] = [await card('qa99-001'), await card('qa99-002'), await card('qa99-003')];
 const lorcana = (await one("select id from catalog.card where provider_id='lorcanajson' and language='en' and external_id='1'")).id;
 // Two of the fixture cards (Testmon and Potion) stand for one species.
 const fixture = (await one("select id from catalog.subject where game_id='pokemon' and kind='species' and code='9001'")) ?? await one("insert into catalog.subject(game_id,kind,code,sort_key,name) values('pokemon','species','9001',9001,'Fixture mon') returning id");
 for (const cardId of [testmon, potion]) await admin.query('insert into catalog.card_subject(card_id,subject_id) values ($1,$2) on conflict do nothing', [cardId, fixture.id]);
 const target = await one(`select cs.subject_id id, s.code, array_agg(c.id order by c.external_id) ids, array_agg(c.external_id order by c.external_id) externals
  from catalog.card_subject cs join catalog.subject s on s.id=cs.subject_id and s.kind='species' join catalog.card c on c.id=cs.card_id
  where c.game_id='pokemon' and c.language='en' and c.source_listed and s.code='9001' group by cs.subject_id, s.code limit 1`);
 const testmonSpecies = target.id;
 const finishes = ['holo']; // Testmon, the first card of the species
 const heldFinishes = Object.fromEntries(finishes.map(finish => [finish, 2]));
 const stamp = '2026-12-28T10:00:00.000Z';
 const pokemonDeck = (extra = {}) => ({id: '7a1d3c9e-2b44-4f60-8a15-6d0e9b3c2f71', game: 'pokemon', name: 'Testmon rush', description: '', addedAt: stamp, updatedAt: stamp, owned: true,
  cover: [testmon], entries: [{cardId: testmon, finish: 'any', quantity: 4}, {cardId: potion, finish: 'reverse', quantity: 2}], ...extra});
 const lorcanaDeck = () => ({id: '3f2b8c1e-5a47-4d0e-9b6a-1c2d3e4f5a6b', game: 'lorcana', name: 'Elsa control', description: '', addedAt: stamp, updatedAt: stamp, owned: true,
  cover: ['1'], entries: [{externalId: '1', finish: 'any', quantity: 4}]});

 await check('the deck document holds the decks of both games and checks each against its own rules (migration 039)', async () => {
  const {id} = await create(alice, 'Pokemon decks');
  const state = {ownedProducts: {}, decks: [lorcanaDeck(), pokemonDeck()]};
  assert.deepEqual((await saveDecks(alice, id, 0, state)).state, state);
  assert.deepEqual((await getDecks(bob, id).catch(error => error.code)), '42501');
  const bad = [{game: 'dragons'}, {cardId: 'x'}, {entries: [{externalId: '1', finish: 'any', quantity: 1}]}, {entries: [{cardId: testmon, finish: 'Holo', quantity: 1}]},
   {entries: [{cardId: testmon, finish: 'any', quantity: 0}]}, {entries: [{cardId: testmon, finish: 'any', quantity: 1}, {cardId: testmon, finish: 'any', quantity: 2}]},
   {entries: [{cardId: testmon, finish: 'any', quantity: 31}, {cardId: potion, finish: 'any', quantity: 30}]}, {cover: ['1']}, {cover: [testmon, testmon]}, {cover: [testmon, potion, energy]}];
  let revision = 1;
  for (const extra of bad) await assert.rejects(saveDecks(alice, id, revision, {ownedProducts: {}, decks: [pokemonDeck(extra)]}), {code: '23514'}, JSON.stringify(extra).slice(0, 60));
  await assert.rejects(saveDecks(alice, id, revision, {ownedProducts: {}, decks: [{...lorcanaDeck(), entries: [{cardId: testmon, finish: 'any', quantity: 1}]}]}), {code: '23514'});
  const sixty = {entries: [{cardId: testmon, finish: 'any', quantity: 30}, {cardId: potion, finish: 'normal', quantity: 30}]};
  assert.equal((await saveDecks(alice, id, revision, {ownedProducts: {}, decks: [pokemonDeck(sixty)]})).revision, 2);
  await admin.query('delete from collection.collection where id=$1', [id]);
 });

 await check('collection_species lists the species with their cards and how many the collection holds, for members only', async () => {
  const {id} = await create(alice, 'Species');
  const expected = target.ids.length;
  const find = async (user, language) => (await species(user, id, language)).find(item => item.id === testmonSpecies);
  const before = await find(alice, 'en');
  assert.deepEqual([before.code, before.cardCount, before.ownedCount], [target.code, expected, 0]);
  assert.equal(before.sortKey, Number(target.code));
  assert.equal((await species(alice, id)).every(item => item.cardCount > 0), true);
  await set(alice, id, 0, finishes.map(finish => ({cardId: target.ids[0], finish, quantity: 2})));
  assert.equal((await find(alice, 'en')).ownedCount, 1, 'one count per card, in any finish');
  assert.equal((await find(alice, null)).ownedCount, 1);
  assert.equal((await species(alice, id, 'ja')).find(item => item.id === testmonSpecies)?.ownedCount ?? 0, 0);
  assert.equal((await species(alice, id)).some(item => item.code === '501' && item.cardCount === 0), false);
  await assert.rejects(species(outsider, id), {code: '42501'});
  await assert.rejects(species(alice, id, 'xx'), /Unknown language/);
  await assert.rejects(actor(null, 'select public.collection_species($1,null)', [id], 'anon'), {code: '42501'});
  await admin.query('delete from collection.collection where id=$1', [id]);
 });

 await check('collection_species_cards pages the cards of one species by ownership, oldest set first', async () => {
  const {id} = await create(alice, 'Species cards');
  const everyone = (await speciesCards(alice, id, testmonSpecies, {language: 'en'}));
  assert.deepEqual(everyone.cards.map(item => item.externalId), target.externals);
  assert.equal(everyone.permission, 'owner');
  assert.deepEqual((await speciesCards(alice, id, testmonSpecies, {language: 'en', ownership: 'owned'})).cards, []);
  await set(alice, id, 0, finishes.map(finish => ({cardId: target.ids[0], finish, quantity: 2})));
  const owned = await speciesCards(alice, id, testmonSpecies, {language: 'en', ownership: 'owned'});
  assert.deepEqual([owned.total, owned.cards[0].externalId, owned.cards[0].owned], [1, target.externals[0], heldFinishes]);
  assert.deepEqual((await speciesCards(alice, id, testmonSpecies, {language: 'en', ownership: 'missing'})).cards.map(item => item.externalId), target.externals.slice(1));
  assert.deepEqual((await speciesCards(alice, id, testmonSpecies, {language: 'en', limit: 1, offset: 1})).cards.map(item => item.externalId), target.externals.slice(1, 2));
  assert.equal((await speciesCards(alice, id, testmonSpecies, {language: 'en', limit: 1})).total, target.ids.length);
  assert.deepEqual((await speciesCards(alice, id, randomUUID())).cards, []);
  await assert.rejects(speciesCards(alice, id, testmonSpecies, {ownership: 'some'}), /Unknown ownership/);
  await assert.rejects(speciesCards(outsider, id, testmonSpecies), {code: '42501'});
  await admin.query('delete from collection.collection where id=$1', [id]);
 });

 await check('collection_cards returns the asked cards in order with their copies, at most 120 at a time', async () => {
  const {id} = await create(alice, 'Cards by id');
  await set(alice, id, 0, [{cardId: potion, finish: 'normal', quantity: 3}, {cardId: lorcana, finish: 'normal', quantity: 1}]);
  const result = await cards(alice, id, [potion, testmon, randomUUID(), energy]);
  assert.deepEqual(result.cards.map(item => [item.externalId, item.owned]), [['qa99-002', {normal: 3}], ['qa99-001', {}], ['qa99-003', {}]]);
  assert.deepEqual((await cards(alice, id, [])).cards, []);
  assert.deepEqual((await cards(alice, id, [potion, potion])).cards.length, 1);
  await assert.rejects(cards(alice, id, Array.from({length: 121}, () => randomUUID())), /at most 120/);
  await assert.rejects(cards(outsider, id, [potion]), {code: '42501'});
  await admin.query('delete from collection.collection where id=$1', [id]);
 });
}
