import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Exercises migration 043: the per-game cutover on a fixture that mirrors the production topology (one mixed collection with two owners, a linked Lorcana
// list, an unlinked Pokémon list with Upgrade wants, decks, an active reservation) plus a single-game and an empty collection. It runs LAST: it wipes
// every collection and list first, because the cutover is global, and then applies migration 043 itself.
export async function testPerGameCutover({admin, actor, check, alice, bob, claire, outsider, applyCutover}) {
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const rows = async (sql, args = []) => (await admin.query(sql, args)).rows;
 const call = async (user, sql, args = []) => (await actor(user, sql, args))[0].d;
 const op = () => randomUUID();
 const stamp = '2026-12-28T10:00:00.000Z';
 const card = async external => (await one("select id from catalog.card where provider_id='tcgdex' and language='en' and external_id=$1", [external])).id;
 const potion = await card('qa99-002'), suitable = await card('zzavail-1');
 const lorcana = (await one("select id from catalog.card where provider_id='lorcanajson' and language='en' and external_id='1'")).id;
 const species = (await one("select id from catalog.subject where game_id='pokemon' and kind='species' and code='1010'")).id;
 const adjust = (user, id, cardId, finish, delta) => call(user, 'select public.collection_adjust_item($1,$2,$3,$4,$5) d', [id, cardId, finish, delta, op()]);
 const deck = (game, name, entries) => ({id: randomUUID(), game, name, description: '', addedAt: stamp, updatedAt: stamp, owned: false, cover: [], entries});
 const saveDecks = async (id, decks, products = {}) => {
  const current = await call(alice, 'select public.collection_decks_get($1) d', [id]);
  return call(alice, 'select public.collection_decks_save($1,$2,$3,$4,$5) d', [id, current.revision, op(), JSON.stringify({ownedProducts: products, decks}), false]);
 };
 const newList = async (collection, game, name, members) => {
  const id = randomUUID();
  await admin.query("insert into wishlist.list(id,name,marker,owner_id,collection_id,game_id) values ($1,$2,'CUT',$3,$4,$5)", [id, name, alice, collection, game]);
  for (const [user, permission] of members) await admin.query('insert into wishlist.member(list_id,user_id,permission) values ($1,$2,$3)', [id, user, permission]);
  return id;
 };
 const setWant = (user, list, target, mode = 'need') => call(user, 'select public.wishlist_set_want($1,$2,$3,0,$4) d', [list, JSON.stringify(target), mode, op()]);

 await admin.query('delete from wishlist.list');
 await admin.query('delete from collection.collection');
 await applyCutover();

 const dna = (await call(alice, 'select public.collection_create($1) d', ['DNA'])).id;
 await admin.query("insert into collection.member(collection_id,user_id,permission) values ($1,$2,'owner'),($1,$3,'viewer')", [dna, claire, bob]);
 const solo = (await call(bob, 'select public.collection_create($1) d', ['Solo'])).id;
 const blank = (await call(bob, 'select public.collection_create($1) d', ['Blank'])).id;
 await adjust(alice, dna, potion, 'normal', 3); await adjust(alice, dna, suitable, 'normal', 2);
 await adjust(alice, dna, lorcana, 'normal', 4); await adjust(alice, dna, lorcana, 'foil', 1); await adjust(alice, dna, lorcana, 'foil', -1);
 await adjust(bob, solo, potion, 'normal', 5);
 const potions = deck('pokemon', 'Potions', [{cardId: potion, finish: 'normal', quantity: 2}]), mickey = deck('lorcana', 'Mickey', [{externalId: '1', finish: 'any', quantity: 2}]);
 await saveDecks(dna, [potions, mickey], {'S1-1': '2026-12-27'});
 await admin.query("update collection.feature set enabled=true where key='reservations'");
 const potionsContainer = (await call(alice, 'select public.collection_containers($1) d', [dna])).containers.find(c => c.deckId === potions.id);
 const requirement = (await call(alice, 'select public.collection_container_get($1) d', [potionsContainer.id])).requirements[0];
 await call(alice, 'select public.collection_assign($1,$2,$3,$4,$5) d', [requirement.id, potion, 'normal', 2, op()]);
 await call(alice, 'select public.collection_container_set_active($1,$2,$3,$4,$5) d', [potionsContainer.id, true, (await call(alice, 'select public.collection_containers($1) d', [dna])).containers.find(c => c.deckId === potions.id).revision, op(), false]);

 const lorcanaList = await newList(dna, 'lorcana', 'DNA - Lorcana', [[alice, 'owner'], [claire, 'owner'], [bob, 'viewer']]);
 const pokemonList = await newList(null, 'pokemon', 'David & Arwen', [[alice, 'owner'], [claire, 'owner'], [bob, 'viewer']]);
 const soloList = await newList(solo, 'pokemon', 'Solo list', [[bob, 'owner']]);
 await setWant(alice, lorcanaList, {kind: 'card', id: lorcana});
 const need = await setWant(alice, pokemonList, {kind: 'card', id: potion}), speciesNeed = await setWant(alice, pokemonList, {kind: 'subject', id: species});
 const upgrade = await setWant(alice, pokemonList, {kind: 'card', id: suitable}, 'upgrade');
 const approval = {collections: {[dna]: {lorcana: 'DNA · Lorcana', pokemon: 'DNA · Pokemon'}, [blank]: {pokemon: 'Blank'}}, lists: {[pokemonList]: dna}, archiveUpgrades: true};
 const cutover = (payload, apply = false) => admin.query('select collection.cutover($1,$2) d', [JSON.stringify(payload), apply]).then(result => result.rows[0].d);
 const snapshot = async () => (await one(`select (select count(*)::int from collection.collection) collections, (select count(*)::int from wishlist.list) lists,
  (select count(*)::int from collection.item) items, (select count(*)::int from wishlist.want where mode='upgrade') upgrades, (select count(*)::int from collection.container) containers`));

 await check('the cutover refuses what it cannot map without a guess, and says what to approve', async () => {
  await assert.rejects(cutover({}), error => /David & Arwen/.test(error.message) && /splits into 2 games/.test(error.message) && /Blank/.test(error.message) && /archiveUpgrades/.test(error.message));
  await assert.rejects(cutover({...approval, archiveUpgrades: false}), /archiveUpgrades/);
  await assert.rejects(cutover({...approval, collections: {...approval.collections, [dna]: {lorcana: 'DNA · Lorcana'}}}), /splits into 2 games/);
  await assert.rejects(cutover({...approval, lists: {[pokemonList]: solo}}), /members that are not members of its collection|cannot be mapped/);
  const second = await newList(dna, 'pokemon', 'Second pokemon list', [[alice, 'owner']]);
  await assert.rejects(cutover(approval), /merge them first/);
  await admin.query('delete from wishlist.list where id=$1', [second]);
  await assert.rejects(actor(alice, 'select collection.cutover($1,false)', ['{}']), {code: '42501'});
 });

 let report;
 await check('a dry run reports the plan and changes nothing', async () => {
  const before = await snapshot();
  report = await cutover(approval);
  assert.equal(report.applied, false);
  assert.deepEqual(report.copiesBefore, report.copiesAfter);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual((await one('select collection.cutover_done() d')).d, false);
  assert.equal((await one('select game_id from collection.collection where id=$1', [dna])).game_id, null);
  assert.equal((await one("select count(*)::int n from information_schema.columns where table_schema='collection' and table_name='collection' and column_name='game_id' and is_nullable='NO'")).n, 0);
  const destination = report.collections.find(c => c.collection === dna).destinations;
  assert.deepEqual(destination.map(d => [d.game, d.name, d.keepsTheId, d.copies]), [['lorcana', 'DNA · Lorcana', true, 4], ['pokemon', 'DNA · Pokemon', false, 5]]);
  assert.equal(report.archivedUpgrades, 1);
 });

 await check('applying splits the collection per game with every copy, container, deck and member, and gives each collection one wishlist', async () => {
  const copies = Number((await one('select coalesce(sum(quantity),0)::int n from collection.item')).n);
  const applied = await cutover(approval, true);
  assert.equal(applied.applied, true);
  assert.equal(Number((await one('select coalesce(sum(quantity),0)::int n from collection.item')).n), copies, 'every copy is still owned');
  const [lorcanaDest, pokemonDest] = applied.collections.find(c => c.collection === dna).destinations;
  assert.deepEqual([lorcanaDest.collection, pokemonDest.collection === dna], [dna, false]);
  const game = async id => (await one('select game_id, name from collection.collection where id=$1', [id]));
  assert.deepEqual([await game(dna), await game(pokemonDest.collection)].map(c => [c.game_id, c.name]), [['lorcana', 'DNA · Lorcana'], ['pokemon', 'DNA · Pokemon']]);
  assert.deepEqual((await rows('select c.game_id g, sum(i.quantity)::int n from collection.item i join catalog.card c on c.id=i.card_id where i.collection_id=$1 group by 1', [dna])).map(r => [r.g, r.n]), [['lorcana', 4]]);
  assert.deepEqual((await rows('select count(*)::int n from collection.item where collection_id=$1 and quantity=0', [dna]))[0].n, 1, 'the tombstone travels with its game');
  assert.deepEqual((await rows('select c.game_id g, sum(i.quantity)::int n from collection.item i join catalog.card c on c.id=i.card_id where i.collection_id=$1 group by 1', [pokemonDest.collection])).map(r => [r.g, r.n]), [['pokemon', 5]]);
  // The active Pokémon deck and its reservation moved with the copies.
  const containers = async id => (await call(alice, 'select public.collection_containers($1) d', [id])).containers;
  assert.deepEqual([(await containers(dna)).map(c => c.name), (await containers(pokemonDest.collection)).map(c => [c.name, c.active, c.assigned])], [['Mickey'], [['Potions', true, 2]]]);
  const availability = await call(alice, 'select public.collection_availability($1,$2) d', [pokemonDest.collection, [potion]]);
  assert.deepEqual([availability[0].owned, availability[0].reserved, availability[0].available], [3, 2, 1]);
  // Deck documents and published-deck ownership.
  const decks = async id => (await call(alice, 'select public.collection_decks_get($1) d', [id])).state;
  assert.deepEqual([(await decks(dna)).decks.map(d => d.name), Object.keys((await decks(dna)).ownedProducts)], [['Mickey'], ['S1-1']]);
  assert.deepEqual([(await decks(pokemonDest.collection)).decks.map(d => d.name), (await decks(pokemonDest.collection)).ownedProducts], [['Potions'], {}]);
  // Members and invitations come along; the wishlists mirror them.
  const members = async id => Object.fromEntries((await rows('select user_id, permission from collection.member where collection_id=$1', [id])).map(r => [r.user_id, r.permission]));
  assert.deepEqual(await members(pokemonDest.collection), {[alice]: 'owner', [claire]: 'owner', [bob]: 'viewer'});
  for (const dest of [lorcanaDest, pokemonDest]) {
   const wishlist = Object.fromEntries((await rows('select user_id, permission from wishlist.member where list_id=$1', [dest.wishlist])).map(r => [r.user_id, r.permission]));
   assert.deepEqual(wishlist, {[alice]: 'owner', [claire]: 'owner', [bob]: 'viewer'});
  }
  assert.equal(lorcanaDest.wishlist, lorcanaList, 'the existing Lorcana wishlist stays');
  assert.equal(pokemonDest.wishlist, pokemonList, 'the unlinked Pokémon wishlist is linked');
  assert.equal((await one('select collection_id from wishlist.list where id=$1', [pokemonList])).collection_id, pokemonDest.collection);
  assert.equal((await one('select count(*)::int n from wishlist.list where collection_id=$1', [blank])).n, 1, 'an empty collection gets its wishlist');
  assert.deepEqual((await rows('select game_id from collection.collection c where id=$1', [blank])).map(r => r.game_id), ['pokemon']);
  assert.deepEqual(await rows('select count(*)::int n from wishlist.list l where l.collection_id is null and l.name not like \'[TEST]%\''), [{n: 0}]);
  // Upgrade is archived and cleared, never converted; Need wants are untouched.
  assert.deepEqual((await one('select mode, quantity from wishlist.want where id=$1', [upgrade.id])), {mode: null, quantity: 0});
  assert.equal((await one('select row->>\'mode\' m from wishlist.legacy_upgrade where want_id=$1', [upgrade.id])).m, 'upgrade');
  assert.deepEqual((await rows('select mode, quantity from wishlist.want where id = any($1) order by quantity', [[need.id, speciesNeed.id]])).map(r => r.mode), ['need', 'need']);
  assert.equal((await one("select value->'report'->>'archivedUpgrades' n from wishlist.migration_state where key='per_game_cutover'")).n, '1');
  await assert.rejects(cutover(approval, true), /already run/);
 });

 await check('after the cutover collection roles are the only authority and old writers are refused', async () => {
  const pokemonDest = (await one("select id from collection.collection where name='DNA · Pokemon'")).id;
  await assert.rejects(call(alice, 'select public.collection_create($1) d', ['No game']), /Choose a game/);
  await assert.rejects(call(alice, "select public.wishlist_create('Extra','EXT') d"), /created together/);
  await assert.rejects(call(alice, "select public.wishlist_invite($1,'new@example.test','viewer') d", [pokemonList]), /Share the collection/);
  await assert.rejects(setWant(alice, pokemonList, {kind: 'card', id: await card('qa99-001')}, 'upgrade'), /merged into Need/);
  await assert.rejects(adjust(alice, pokemonDest, lorcana, 'normal', 1), /another game/);
  await assert.rejects(call(alice, 'select public.wishlist_set_collection($1,$2) d', [lorcanaList, pokemonDest]), /different games/);
  // Sharing the collection shares its wishlist, and removing a member removes both.
  const extra = randomUUID();
  await admin.query("insert into auth.users(id,email,email_confirmed_at) values ($1,'extra@example.test',now())", [extra]);
  await admin.query("insert into collection.member(collection_id,user_id,permission) values ($1,$2,'viewer')", [pokemonDest, extra]);
  assert.equal((await one('select permission from wishlist.member where list_id=$1 and user_id=$2', [pokemonList, extra])).permission, 'viewer');
  await call(alice, 'select public.collection_remove_member($1,$2)', [pokemonDest, extra]);
  assert.equal((await one('select count(*)::int n from wishlist.member where list_id=$1 and user_id=$2', [pokemonList, extra])).n, 0);
  await admin.query('delete from auth.users where id=$1', [extra]);
  // A new collection comes with its game and wishlist.
  const created = await call(outsider, "select public.collection_create($1,'pokemon') d", ['Fresh']);
  assert.deepEqual([created.gameId, (await one('select permission from wishlist.member where list_id=$1 and user_id=$2', [created.wishlistId, outsider])).permission], ['pokemon', 'owner']);
  assert.equal((await call(outsider, 'select public.collection_adjust_item($1,$2,$3,$4,$5) d', [created.id, potion, 'normal', 1, op()])).quantity, 1);
  // Reservations still hold: the copy cannot be released from under the active Pokémon deck.
  await assert.rejects(adjust(alice, pokemonDest, potion, 'normal', -2), {code: '23514'});
  await admin.query("update collection.feature set enabled=false where key='reservations'");
 });
}
