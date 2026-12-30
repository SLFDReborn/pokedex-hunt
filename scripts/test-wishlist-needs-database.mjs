import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Exercises migration 042 (Need semantics, shared-pool coverage, sticky completion, workspace) after 041, on the six "zzavail" printings that the
// availability checks import. Like those checks it uses the fixture's outsider as the owner (named alice below): the first user owns too many collections.
export async function testWishlistNeeds({admin, actor, check, alice: catalogAdmin, bob, claire, outsider: alice, applyNeeds}) {
 await applyNeeds();
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const call = async (user, sql, args = []) => (await actor(user, sql, args))[0].d;
 const op = () => randomUUID();
 const create = async name => (await call(alice, 'select public.collection_create($1) d', [name])).id;
 const adjust = (id, card, finish, delta) => call(alice, 'select public.collection_adjust_item($1,$2,$3,$4,$5) d', [id, card, finish, delta, op()]);
 const stamp = '2026-12-28T10:00:00.000Z';
 const deck = (name, entries) => ({id: randomUUID(), game: 'pokemon', name, description: '', addedAt: stamp, updatedAt: stamp, owned: false, cover: [], entries});
 const saveDecks = async (id, decks) => {
  const current = await call(alice, 'select public.collection_decks_get($1) d', [id]);
  return call(alice, 'select public.collection_decks_save($1,$2,$3,$4,$5) d', [id, current.revision, op(), JSON.stringify({ownedProducts: {}, decks}), false]);
 };
 const containerOf = async (id, deckId) => (await call(alice, 'select public.collection_containers($1) d', [id])).containers.find(c => c.deckId === deckId);
 const requirementOf = async container => (await call(alice, 'select public.collection_container_get($1) d', [container.id])).requirements[0];
 const newList = async (collection, name = 'Needs list') => {
  const id = randomUUID();
  await admin.query("insert into wishlist.list(id,name,marker,owner_id,collection_id,game_id) values ($1,$2,'NDS',$3,$4,'pokemon')", [id, name, alice, collection]);
  await admin.query("insert into wishlist.member(list_id,user_id,permission) values ($1,$2,'owner'),($1,$3,'viewer')", [id, alice, bob]);
  return id;
 };
 const setWant = (list, target, mode = 'need', user = alice) => call(user, 'select public.wishlist_set_want($1,$2,$3,0,$4) d', [list, JSON.stringify(target), mode, op()]);
 const constraints = (user, list, want, version, language, policy, available, operation = op()) =>
  call(user, 'select public.wishlist_set_want_constraints($1,$2,$3,$4,$5,$6,$7) d', [list, want, version, language, policy, available, operation]);
 const complete = (user, source, id, completed, version, operation = op()) => call(user, 'select public.wishlist_set_completed($1,$2,$3,$4,$5) d', [source, id, completed, version, operation]);
 const workspace = (user, list) => call(user, 'select public.wishlist_workspace($1) d', [list]);
 const hunt = async (list, want) => (await call(alice, 'select public.wishlist_hunt($1,$2) d', [[list], 'en'])).matches.filter(m => !want || m.wantId === want);
 const card = async external => (await one("select id from catalog.card where provider_id='tcgdex' and language='en' and external_id=$1", [external])).id;
 const potion = await card('qa99-002');
 const ids = {};
 for (let n = 1; n <= 6; n++) ids[n] = await card(`zzavail-${n}`);
 const species = (await one("select id from catalog.subject where game_id='pokemon' and kind='species' and code='1010'")).id;
 const flag = enabled => admin.query('update collection.feature set enabled=$1 where key=\'reservations\'', [enabled]);
 const cleanup = async (lists, collections) => {
  await admin.query('delete from wishlist.list where id = any($1)', [lists]);
  await admin.query('delete from collection.collection where id = any($1)', [collections]);
 };

 await check('wants persist language, rarity policy and Collect availability with versions, receipts and owner-only edits', async () => {
  const collection = await create('Constraints'), list = await newList(collection);
  const exact = await setWant(list, {kind: 'card', id: potion});
  assert.deepEqual([exact.version, exact.language, exact.rarityPolicy, exact.useAvailable, exact.completedAt], [1, null, 'any', false, null]);
  await assert.rejects(constraints(alice, list, exact.id, 1, 'en', 'any', false), /already has its language/);
  await assert.rejects(constraints(alice, list, exact.id, 1, null, 'any', true), /Only Collect/);
  await assert.rejects(constraints(alice, list, exact.id, 1, 'xx', 'any', false), /Unknown language/);
  await assert.rejects(constraints(alice, list, exact.id, 1, null, 'fancy', false), /rarity policy/);
  const receipt = op(), saved = await constraints(alice, list, exact.id, 1, null, 'normal', false, receipt);
  assert.deepEqual([saved.version, saved.rarityPolicy], [2, 'normal']);
  assert.deepEqual(await constraints(alice, list, exact.id, 1, null, 'normal', false, receipt), saved, 'a retry returns the stored result');
  await assert.rejects(constraints(alice, list, exact.id, 1, null, 'special', false, receipt), {code: '23000'});
  await assert.rejects(constraints(alice, list, exact.id, 1, null, 'special', false), {code: '40001'});
  await assert.rejects(constraints(bob, list, exact.id, 2, null, 'any', false), {code: '42501'});
  const subject = await setWant(list, {kind: 'subject', id: species}, 'collect');
  assert.equal((await constraints(alice, list, subject.id, 1, 'en', 'normal', true)).useAvailable, true);
  const stored = (await call(alice, 'select public.wishlist_get($1) d', [list])).wants.find(w => w.id === subject.id);
  assert.deepEqual([stored.language, stored.rarityPolicy, stored.useAvailable, stored.version], ['en', 'normal', true, 2]);
  await cleanup([list], [collection]);
 });

 await check('Hunt filters candidates by the persisted rarity policy and language, whatever language is being browsed', async () => {
  const list = await newList(null);
  const want = await setWant(list, {kind: 'subject', id: species});
  const found = async () => (await hunt(list, want.id)).map(m => m.cardId).sort();
  const all = [1, 2, 3, 4].map(n => ids[n]).sort();
  assert.deepEqual(await found(), all, 'no constraint keeps every English printing');
  let version = (await constraints(alice, list, want.id, 1, null, 'normal', false)).version;
  assert.deepEqual(await found(), [ids[1], ids[2]].sort(), 'normal: reviewed single-species printings with an eligible finish');
  version = (await constraints(alice, list, want.id, version, null, 'special', false)).version;
  assert.deepEqual(await found(), [ids[3]]);
  version = (await constraints(alice, list, want.id, version, 'ja', 'any', false)).version;
  assert.deepEqual(await found(), [], 'a Japanese-only want does not match English cards');
  await constraints(alice, list, want.id, version, 'en', 'any', false);
  assert.equal((await call(alice, 'select public.wishlist_hunt($1,$2) d', [[list], 'ja'])).matches.filter(m => m.wantId === want.id).length, all.length, 'English-only stays English when browsing Japanese');
  await cleanup([list], []);
 });

 await check('completion is sticky: it leaves Hunt, survives lost coverage, and Reopen brings the Need back', async () => {
  const collection = await create('Completion'), list = await newList(collection);
  await adjust(collection, potion, 'normal', 1);
  const want = await setWant(list, {kind: 'card', id: potion});
  assert.equal((await workspace(alice, list)).standalone[0].state, 'ready_to_complete');
  assert.deepEqual(await hunt(list, want.id), [], 'covered, so nothing to hunt');
  await assert.rejects(complete(bob, 'want', want.id, true, 1), {code: '42501'});
  await assert.rejects(complete(alice, 'want', want.id, true, 7), {code: '40001'});
  const receipt = op(), done = await complete(alice, 'want', want.id, true, 1, receipt);
  assert.deepEqual([done.version, done.completedAt !== null], [2, true]);
  assert.deepEqual(await complete(alice, 'want', want.id, true, 1, receipt), done);
  await adjust(collection, potion, 'normal', -1);
  let space = await workspace(bob, list);
  assert.deepEqual([space.standalone.length, space.completed.length, space.completed[0].state, space.totals.completedWithWarning], [0, 1, 'completed_coverage_lost', 1]);
  assert.deepEqual(await hunt(list, want.id), [], 'a completed Need stays out of Hunt even though the copy is gone');
  await complete(alice, 'want', want.id, false, 2);
  space = await workspace(alice, list);
  assert.deepEqual([space.standalone[0].state, space.standalone[0].missing, space.completed.length], ['open', 1, 0]);
  assert.equal((await hunt(list, want.id)).length, 1);
  assert.equal((await call(alice, 'select public.catalogue_hunt($1) d', [[list]])).some(c => c.id === 'qa99-002'), true, 'the legacy Pokémon Hunt wrapper still sees the reopened Need');
  await assert.rejects(workspace(claire, list), {code: '42501'});
  await cleanup([list], [collection]);
 });

 await check('with reservations on, copies are one shared pool: containers first, standalone Needs after, and overlapping Needs cannot both count one copy', async () => {
  await flag(true);
  const collection = await create('Pool'), list = await newList(collection);
  await adjust(collection, potion, 'normal', 1);
  const want = await setWant(list, {kind: 'card', id: potion});
  assert.deepEqual(await hunt(list, want.id), [], 'a free copy covers a lone Need');
  // An active deck with an empty slot for the same copy: demand two, stock one.
  const d = deck('Potions', [{cardId: potion, finish: 'normal', quantity: 1}]);
  await saveDecks(collection, [d]);
  let container = await containerOf(collection, d.id);
  await call(alice, 'select public.collection_container_set_active($1,$2,$3,$4,$5) d', [container.id, true, container.revision, op(), false]);
  let space = await workspace(alice, list);
  assert.deepEqual([space.linked[0].required, space.linked[0].assigned, space.linked[0].availableToFill, space.linked[0].mustAcquire, space.linked[0].state], [1, 0, 1, 0, 'available_to_fill']);
  assert.deepEqual([space.standalone[0].covered, space.standalone[0].missing, space.standalone[0].state], [0, 1, 'open']);
  assert.deepEqual([space.totals.linkedAvailableToFill, space.totals.standaloneMissing, space.totals.linkedMustAcquire], [1, 1, 0]);
  assert.equal((await hunt(list, want.id))[0].remaining, 1, 'the container takes the free copy, so the Need still hunts one');
  // Assigning is explicit; afterwards the slot is filled and the Need still asks for its own copy.
  const requirement = await requirementOf(container);
  await call(alice, 'select public.collection_assign($1,$2,$3,$4,$5) d', [requirement.id, potion, 'normal', 1, op()]);
  space = await workspace(alice, list);
  assert.deepEqual([space.linked[0].state, space.linked[0].mustAcquire, space.standalone[0].missing], ['filled', 0, 1]);
  // A linked requirement can be acknowledged; it then leaves the linked rows and shows as completed with its slot empty or filled.
  container = await containerOf(collection, d.id);
  await complete(alice, 'requirement', requirement.id, true, container.revision);
  space = await workspace(alice, list);
  assert.deepEqual([space.linked.length, space.completed.map(r => r.state)], [0, ['completed']]);
  await assert.rejects(complete(alice, 'requirement', requirement.id, false, container.revision), {code: '40001'});

  // Two Needs for one copy: only one counts it while the pool is shared; independently counted they would both be satisfied.
  const collection2 = await create('Pool two'), listA = await newList(collection2, 'A'), listB = await newList(collection2, 'B');
  await adjust(collection2, potion, 'normal', 1);
  const [wa, wb] = [await setWant(listA, {kind: 'card', id: potion}), await setWant(listB, {kind: 'card', id: potion})];
  const open = async () => (await call(alice, 'select public.wishlist_hunt($1,$2) d', [[listA, listB], 'en'])).matches.filter(m => [wa.id, wb.id].includes(m.wantId));
  assert.equal((await open()).length, 1, 'one copy covers one Need');
  await flag(false);
  assert.equal((await open()).length, 0, 'with reservations off every want still counts the copies on its own');
  await flag(true);
  await cleanup([list, listA, listB], [collection, collection2]);
  await flag(false);
 });

 await check('Collect with "use available copies" ignores reserved copies, the default still counts every owned copy', async () => {
  await flag(true);
  const collection = await create('Collect'), list = await newList(collection);
  await adjust(collection, ids[1], 'normal', 1);
  const want = await setWant(list, {kind: 'subject', id: species}, 'collect');
  const offered = async () => (await hunt(list, want.id)).map(m => m.cardId);
  assert.equal((await offered()).includes(ids[1]), false, 'an owned printing is not offered');
  assert.equal((await offered()).includes(ids[2]), true);
  const d = deck('Plain', [{cardId: ids[1], finish: 'normal', quantity: 1}]);
  await saveDecks(collection, [d]);
  let container = await containerOf(collection, d.id);
  const requirement = await requirementOf(container);
  await call(alice, 'select public.collection_assign($1,$2,$3,$4,$5) d', [requirement.id, ids[1], 'normal', 1, op()]);
  container = await containerOf(collection, d.id);
  await call(alice, 'select public.collection_container_set_active($1,$2,$3,$4,$5) d', [container.id, true, container.revision, op(), false]);
  assert.equal((await offered()).includes(ids[1]), false, 'default Collect is satisfied by an owned copy even when it sits in a deck');
  await constraints(alice, list, want.id, 1, null, 'any', true);
  assert.equal((await offered()).includes(ids[1]), true, 'every copy is reserved, so the printing is missing again');
  await cleanup([list], [collection]);
  await flag(false);
 });

 await check('a grouped list counts a same-art printing towards an exact-card Need, an all-printings list does not', async () => {
  await actor(catalogAdmin, 'select public.catalog_link_families($1,$2,$3,$4) d', ['pokemon', 'tcgdex', 'en', JSON.stringify([['zzavail-1', 'zzavail-2']])]);
  const collection = await create('Family'), list = await newList(collection);
  await adjust(collection, ids[2], 'holo', 1);
  const want = await setWant(list, {kind: 'card', id: ids[1]});
  assert.deepEqual(await hunt(list, want.id), [], 'the same-art printing satisfies the Need');
  assert.equal((await workspace(alice, list)).standalone[0].covered, 1);
  await admin.query("update wishlist.list set variants='all' where id=$1", [list]);
  assert.equal((await hunt(list, want.id)).length > 0, true);
  assert.equal((await workspace(alice, list)).standalone[0].covered, 0);
  await cleanup([list], [collection]);
 });
}
