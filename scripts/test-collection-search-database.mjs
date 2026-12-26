import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Exercises migrations 029 and 032 on the shared fixtures: Pokémon set qa99 (three cards) and Lorcana cards 1 and 2 are already in the catalogue.
export async function testCollectionSearch({admin, actor, check, alice, bob, claire, outsider}) {
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const call = async (user, sql, args = []) => (await actor(user, sql, args))[0].d;
 const create = (user, name) => call(user, 'select public.collection_create($1) d', [name]);
 const get = (user, id) => call(user, 'select public.collection_get($1) d', [id]);
 const set = (user, id, revision, items, o = {}) => call(user, 'select public.collection_set_items($1,$2,$3,$4,$5) d', [id, revision, randomUUID(), JSON.stringify(items), o.replace ?? false]);
 const search = (user, id, o = {}) => call(user, 'select public.collection_search($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) d',
  [id, o.game ?? 'pokemon', 'language' in o ? o.language : 'en', o.ownership ?? 'owned', o.query ?? '', o.setIds ?? null, o.number ?? '', o.traitIds ?? null, o.tiers ?? null, o.limit ?? 24, o.offset ?? 0, o.anyTraitIds ?? null]);
 const pokemon = async external => (await one("select id from catalog.card where provider_id='tcgdex' and language='en' and external_id=$1", [external])).id;
 const lorcana = async external => (await one("select id from catalog.card where provider_id='lorcanajson' and language='en' and external_id=$1", [external])).id;
 const [testmon, potion, energy, mickey] = [await pokemon('qa99-001'), await pokemon('qa99-002'), await pokemon('qa99-003'), await lorcana('1')];
 const external = card => card.externalId;

 await check('an any-of trait filter keeps cards with at least one of the traits, on top of the all-of traits and every other filter (migration 035)', async () => {
  const trait = async (game, type, code) => (await one('select t.id from catalog.trait t join catalog.trait_type tt on tt.id=t.trait_type_id where tt.game_id=$1 and tt.code=$2 and t.code=$3', [game, type, code])).id;
  const [fire, water, kindPokemon, kindTrainer, kindEnergy] = [await trait('pokemon', 'pokemon_type', 'fire'), await trait('pokemon', 'pokemon_type', 'water'),
   await trait('pokemon', 'card_kind', 'pokemon'), await trait('pokemon', 'card_kind', 'trainer'), await trait('pokemon', 'card_kind', 'energy')];
  const {id} = await create(bob, 'Any of traits');
  const qa = [(await one("select id from catalog.card_set where provider_id='tcgdex' and external_id='qa99'")).id];
  const find = async o => (await search(bob, id, {ownership: 'all', setIds: qa, ...o})).cards.map(external);
  // Either of two traits.
  assert.deepEqual(await find({anyTraitIds: [kindTrainer, kindEnergy]}), ['qa99-002', 'qa99-003']);
  assert.deepEqual(await find({anyTraitIds: [fire, kindTrainer]}), ['qa99-001', 'qa99-002']);
  assert.deepEqual(await find({anyTraitIds: [kindEnergy, kindEnergy]}), ['qa99-003']);
  // Together with an all-of trait, a rarity tier, a number and a text query.
  assert.deepEqual(await find({traitIds: [kindPokemon], anyTraitIds: [fire, water]}), ['qa99-001']);
  assert.deepEqual(await find({traitIds: [kindTrainer], anyTraitIds: [fire, water]}), []);
  assert.deepEqual(await find({traitIds: [kindPokemon, kindTrainer], anyTraitIds: [fire, kindTrainer]}), []);
  assert.deepEqual(await find({anyTraitIds: [kindTrainer, kindEnergy], tiers: ['common']}), ['qa99-002', 'qa99-003']);
  assert.deepEqual(await find({anyTraitIds: [kindTrainer, kindEnergy], tiers: ['premium']}), []);
  assert.deepEqual(await find({anyTraitIds: [kindTrainer, kindEnergy], number: '003'}), ['qa99-003']);
  assert.deepEqual(await find({anyTraitIds: [kindTrainer, kindEnergy], query: 'potion'}), ['qa99-002']);
  // Null, an empty array and null entries are ignored; a trait nobody carries matches nothing.
  const everything = ['qa99-001', 'qa99-002', 'qa99-003'];
  assert.deepEqual(await find({}), everything);
  assert.deepEqual(await find({anyTraitIds: []}), everything);
  assert.deepEqual(await find({anyTraitIds: [null]}), everything);
  assert.deepEqual(await find({anyTraitIds: [water]}), []);
  assert.deepEqual(await find({anyTraitIds: [water, water]}), []);
  // The ownership scope and the total still apply.
  await set(bob, id, 0, [{cardId: potion, finish: 'normal', quantity: 1}, {cardId: testmon, finish: 'holo', quantity: 1}]);
  assert.deepEqual(await find({ownership: 'owned', anyTraitIds: [kindTrainer, kindEnergy]}), ['qa99-002']);
  assert.deepEqual(await find({ownership: 'missing', anyTraitIds: [kindTrainer, kindEnergy]}), ['qa99-003']);
  const page = await search(bob, id, {ownership: 'all', setIds: qa, anyTraitIds: [kindTrainer, kindEnergy], limit: 1, offset: 1});
  assert.deepEqual([page.total, page.cards.map(external)], [2, ['qa99-003']]);
  // The other game keeps its own traits, and the old filters are unchanged.
  const amber = await trait('lorcana', 'ink', 'amber'), ruby = await trait('lorcana', 'ink', 'ruby'), character = await trait('lorcana', 'card_kind', 'character');
  const lorcanaFind = async o => (await search(bob, id, {game: 'lorcana', ownership: 'all', ...o})).cards.map(external);
  assert.deepEqual(await lorcanaFind({anyTraitIds: [amber, ruby]}), ['1', '2']);
  assert.deepEqual(await lorcanaFind({anyTraitIds: [amber, ruby], traitIds: [character]}), ['1']);
  assert.deepEqual(await lorcanaFind({traitIds: [amber, ruby]}), []);
  assert.deepEqual(await find({traitIds: [kindEnergy]}), ['qa99-003']);
  assert.deepEqual(await find({traitIds: [kindEnergy, fire]}), []);
 });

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

 await check('a null language browses every language, oldest set first and in card-number order (migration 032)', async () => {
  const jaSet = {externalId: 'qa98', code: 'QA8', name: 'QA Japanese set', releaseDate: '2019-05-01', printedTotal: 3};
  const jaCard = (number, name) => ({externalId: `qa98-${number}`, collectorNumber: number, name, finishes: ['normal'],
   subjects: number === '1' ? [{kind: 'species', code: '1020', name: 'Tesutomon', sortKey: 1020}] : []});
  const jaCards = [jaCard('10', 'Ja Ten'), jaCard('2', 'Ja Two'), jaCard('1', 'Ja One')];
  await actor(alice, "select public.catalog_import_set('pokemon','tcgdex','ja',$1,$2,$3)", [JSON.stringify(jaSet), JSON.stringify(jaCards), jaCards.map(card => card.externalId)]);
  const sets = (await admin.query("select id from catalog.card_set where provider_id='tcgdex' and external_id in ('qa98','qa99')")).rows.map(row => row.id);
  const {id} = await create(bob, 'All languages');
  await set(bob, id, 0, [{cardId: testmon, finish: 'holo', quantity: 1}, {cardId: await one("select id from catalog.card where external_id='qa98-2'").then(row => row.id), finish: 'normal', quantity: 2}]);
  const everything = await search(bob, id, {language: null, ownership: 'all', setIds: sets});
  assert.deepEqual(everything.cards.map(external), ['qa98-1', 'qa98-2', 'qa98-10', 'qa99-001', 'qa99-002', 'qa99-003']);
  assert.deepEqual((await search(bob, id, {language: null, ownership: 'all', setIds: sets, limit: 2, offset: 2})).cards.map(external), ['qa98-10', 'qa99-001']);
  assert.deepEqual((await search(bob, id, {language: '', ownership: 'all', setIds: sets})).cards.map(external), everything.cards.map(external));
  assert.deepEqual((await search(bob, id, {language: 'en', ownership: 'all', setIds: sets})).cards.map(external), ['qa99-001', 'qa99-002', 'qa99-003']);
  assert.deepEqual((await search(bob, id, {language: 'ja', ownership: 'all', setIds: sets})).cards.map(external), ['qa98-1', 'qa98-2', 'qa98-10']);
  assert.deepEqual((await search(bob, id, {language: null})).cards.map(external), ['qa98-2', 'qa99-001']);
  assert.deepEqual((await search(bob, id)).cards.map(external), ['qa99-001']);
  assert.equal((await search(bob, id, {language: null})).summary.cards, 2);
  await assert.rejects(search(bob, id, {language: 'xx'}), /Unknown language/);
 });

 await check('the text query also finds franchises and, without a language, subject names in any language (migration 032)', async () => {
  const {id} = await create(bob, 'Text search');
  const all = {ownership: 'all', language: null};
  // Franchise "Mickey & Friends" is on Lorcana card 1 only; its name never contains "friends".
  assert.deepEqual((await search(bob, id, {...all, game: 'lorcana', query: 'friends'})).cards.map(external), ['1']);
  assert.deepEqual((await search(bob, id, {game: 'lorcana', ownership: 'all', query: 'friends'})).cards.map(external), ['1']);
  assert.equal((await search(bob, id, {...all, game: 'pokemon', query: 'friends'})).total, 0);
  // Labels of other languages only count when no language is chosen or when it is that language.
  const franchise = (await one("select t.id from catalog.trait t join catalog.trait_type tt on tt.id=t.trait_type_id where tt.code='franchise' and tt.game_id='lorcana' and t.code='mickey-friends'")).id;
  await admin.query("insert into catalog.trait_label(trait_id,language,label) values($1,'fr','Mickey et ses amis')", [franchise]);
  assert.deepEqual((await search(bob, id, {...all, game: 'lorcana', query: 'amis'})).cards.map(external), ['1']);
  assert.equal((await search(bob, id, {game: 'lorcana', ownership: 'all', query: 'amis'})).total, 0);
  await admin.query('delete from catalog.trait_label where trait_id=$1 and language=$2', [franchise, 'fr']);
  // Mickey's French subject label is known; the base name is English.
  assert.deepEqual((await search(bob, id, {...all, game: 'lorcana', query: 'souris'})).cards.map(external), ['1']);
  assert.equal((await search(bob, id, {game: 'lorcana', ownership: 'all', query: 'souris'})).total, 0);
  assert.deepEqual((await search(bob, id, {...all, game: 'lorcana', query: 'mickey'})).cards.map(external), ['1']);
  // A Japanese species label finds the species' cards without a language, and only the Japanese ones when Japanese is chosen.
  // The species is shared by both languages' cards, so any language's name finds the cards of every language.
  assert.deepEqual((await search(bob, id, {...all, query: 'tesutomon'})).cards.map(external), ['qa98-1', 'qa99-001']);
  assert.equal((await search(bob, id, {language: 'en', ownership: 'all', query: 'tesutomon'})).total, 0);
  assert.deepEqual((await search(bob, id, {language: 'ja', ownership: 'all', query: 'tesutomon'})).cards.map(external), ['qa98-1']);
  assert.deepEqual((await search(bob, id, {...all, query: '1020'})).cards.map(external).sort(), ['qa98-1', 'qa99-001']);
  assert.deepEqual((await search(bob, id, {...all, query: 'testmon'})).cards.map(external).sort(), ['qa98-1', 'qa99-001']);
  // Remove the Japanese fixture so later suites see the catalogue they expect.
  const cards = "(select id from catalog.card where provider_id='tcgdex' and language='ja' and external_id like 'qa98-%')";
  for (const sql of [`delete from collection.item where card_id in ${cards}`, `delete from catalog.card_subject where card_id in ${cards}`,
   `delete from catalog.card_finish where card_id in ${cards}`, `delete from catalog.card_trait where card_id in ${cards}`,
   `delete from catalog.card_alias where card_id in ${cards}`, `delete from catalog.card_external_ref where card_id in ${cards}`,
   `delete from catalog.card where id in ${cards}`, "delete from catalog.card_set where provider_id='tcgdex' and language='ja' and external_id='qa98'",
   "delete from catalog.subject_label where language='ja' and name='Tesutomon'"]) await admin.query(sql);
 });
}
