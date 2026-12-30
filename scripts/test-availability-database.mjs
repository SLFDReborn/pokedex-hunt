import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pokemonCatalogRecord, pokemonCatalogSet} from '../catalog-pokemon.js';

// Exercises migration 041 (availability and active deck accounting) on the shared fixtures. The usual first user owns too many collections by now
// (the limit is 20), so the owner is the fixture's outsider (named alice below, like the species test), claire is a second owner and bob a viewer.
// The catalogue administrator doubles as the person who is not a member.
export async function testAvailability({admin, actor, check, alice: catalogAdmin, bob, claire, outsider: alice, waitForAdvisory}) {
 const outsider = catalogAdmin;
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const call = async (user, sql, args = []) => (await actor(user, sql, args))[0].d;
 const op = () => randomUUID();
 const create = async name => (await call(alice, 'select public.collection_create($1) d', [name])).id;
 const adjust = (user, id, card, finish, delta) => call(user, 'select public.collection_adjust_item($1,$2,$3,$4,$5) d', [id, card, finish, delta, op()]);
 const decksGet = (user, id) => call(user, 'select public.collection_decks_get($1) d', [id]);
 const stamp = '2026-12-28T10:00:00.000Z';
 const deck = (name, entries, id = randomUUID()) => ({id, game: 'pokemon', name, description: '', addedAt: stamp, updatedAt: stamp, owned: false, cover: [], entries});
 const saveDecks = async (user, id, decks, confirm = false) => {
  const current = await decksGet(user, id);
  return call(user, 'select public.collection_decks_save($1,$2,$3,$4,$5) d', [id, current.revision, op(), JSON.stringify({ownedProducts: {}, decks}), confirm]);
 };
 const containers = async (user, id) => (await call(user, 'select public.collection_containers($1) d', [id])).containers;
 const containerOf = async (id, deckId) => (await containers(alice, id)).find(c => c.deckId === deckId);
 const requirements = async (containerId, user = alice) => (await call(user, 'select public.collection_container_get($1) d', [containerId])).requirements;
 const availability = async (id, card, finish = 'normal') => (await call(alice, 'select public.collection_availability($1,$2) d', [id, [card]])).find(row => row.finish === finish) ?? {owned: 0, reserved: 0, available: 0};
 const counts = async (id, cardId, finish = 'normal') => { const a = await availability(id, cardId, finish); return [a.owned, a.reserved, a.available]; };
 const assign = (user, requirement, card, finish, quantity = 1, operation = op()) => call(user, 'select public.collection_assign($1,$2,$3,$4,$5) d', [requirement, card, finish, quantity, operation]);
 const setActive = (user, container, active, confirm = false) => call(user, 'select public.collection_container_set_active($1,$2,$3,$4,$5) d', [container.id, active, container.revision, op(), confirm]);
 const fresh = async (id, deckId) => containerOf(id, deckId);
 const card = async external => (await one("select id from catalog.card where provider_id='tcgdex' and language='en' and external_id=$1", [external])).id;
 const potion = await card('qa99-002'), energy = await card('qa99-003');
 const lorcana = (await one("select id from catalog.card where provider_id='lorcanajson' and language='en' and external_id='1'")).id;
 const withMembers = async id => admin.query("insert into collection.member(collection_id,user_id,permission) values ($1,$2,'owner'),($1,$3,'viewer')", [id, claire, bob]);

 // Six printings of three fictional species, one of each classification.
 const set = {id: 'zzavail', name: 'Availability', releaseDate: '2026-03-01', cardCount: {official: 6, total: 6}, serie: {id: 'zz', name: 'ZZ'}};
 const raws = [
  {id: 'zzavail-1', localId: '1', name: 'Plain Mon', category: 'Pokemon', rarity: 'Common', dexId: [1010], variants: {normal: true, reverse: true, holo: true}},
  {id: 'zzavail-2', localId: '2', name: 'Plain Mon', category: 'Pokemon', rarity: 'Uncommon', dexId: [1010], variants: {holo: true}},
  {id: 'zzavail-3', localId: '3', name: 'Plain Mon ex', category: 'Pokemon', rarity: 'Rare', suffix: 'ex', dexId: [1010], variants: {holo: true}},
  {id: 'zzavail-4', localId: '4', name: 'Duo', category: 'Pokemon', rarity: 'Common', dexId: [1010, 1011], variants: {normal: true}},
  {id: 'zzavail-5', localId: '5', name: 'Promo Mon', category: 'Pokemon', rarity: 'Promo', dexId: [1011], variants: {normal: true}},
  {id: 'zzavail-6', localId: '6', name: 'First Mon', category: 'Pokemon', rarity: 'Common', dexId: [1012], variants: {firstEdition: true}}];
 const external = raws.map(raw => raw.id);
 await actor(catalogAdmin, 'select public.catalog_import_set($1,$2,$3,$4,$5,$6)', ['pokemon', 'tcgdex', 'en', JSON.stringify(pokemonCatalogSet(set, 'ZZA', external)),
  JSON.stringify(raws.map(raw => pokemonCatalogRecord(raw, {}))), external]);
 const ids = {};
 for (const raw of raws) ids[raw.id.slice(-1)] = await card(raw.id);
 const suitability = async cardId => (await one('select catalog.card_suitability_of($1) s', [cardId])).s;

 await check('suitability follows the audit rules and reviewed exceptions, and only catalogue administrators can review', async () => {
  assert.deepEqual(await Promise.all([1, 2, 3, 4, 5, 6].map(n => suitability(ids[n]))), ['suitable', 'suitable', 'special', 'multi_species', 'review_promo', 'no_eligible_finish']);
  await assert.rejects(actor(bob, "select public.catalog_review_card($1,'normal','x')", [ids[5]]), {code: '42501'});
  await assert.rejects(actor(catalogAdmin, "select public.catalog_review_card($1,'normal','')", [ids[5]]), /reason/);
  const review = async (cardId, policy, reason = 'reviewed') => (await call(catalogAdmin, 'select public.catalog_review_card($1,$2,$3) d', [cardId, policy, reason]));
  assert.equal((await review(ids[5], 'normal', 'normal-art promo')).suitability, 'suitable');
  assert.equal((await review(ids[4], 'normal')).suitability, 'multi_species', 'a review never lifts the species-count rule');
  assert.equal((await review(ids[1], 'excluded', 'regional form')).suitability, 'excluded');
  assert.equal((await review(ids[1], null)).suitability, 'suitable');
  await review(ids[5], null);
  assert.equal(await suitability(ids[5]), 'review_promo');
 });

 await check('one matcher decides game, target, language, finish and rarity policy', async () => {
  const collection = await create('Matcher');
  const {id: container} = await one("insert into collection.container(collection_id,game_id,kind,name) values ($1,'pokemon','binder','Matcher') returning id", [collection]);
  const subject = (await one("select id from catalog.subject where game_id='pokemon' and kind='species' and code='1010'")).id;
  const {id: requirement} = await one("insert into collection.requirement(container_id,target_kind,subject_id,language,rarity_policy,quantity) values ($1,'subject',$2,'en','normal',1) returning id", [container, subject]);
  const finish = async (cardId, code) => (await one('select cf.finish_id id from catalog.card_finish cf join catalog.finish f on f.id=cf.finish_id where cf.card_id=$1 and f.code=$2', [cardId, code]))?.id ?? 999;
  const match = async (n, code) => (await one('select collection.copy_matches($1,$2,$3) m', [requirement, ids[n], await finish(ids[n], code)])).m;
  assert.deepEqual([await match(1, 'normal'), await match(1, 'holo'), await match(2, 'holo'), await match(3, 'holo'), await match(4, 'normal'), await match(5, 'normal'), await match(6, 'first_edition')],
   [true, true, true, false, false, false, false]);
  assert.equal((await one('select collection.copy_matches($1,$2,$3) m', [requirement, potion, await finish(potion, 'normal')])).m, false, 'another species');
  await admin.query("update collection.requirement set finish_id=$2 where id=$1", [requirement, await finish(ids[1], 'holo')]);
  assert.deepEqual([await match(1, 'normal'), await match(1, 'holo')], [false, true]);
  await admin.query("update collection.requirement set finish_id=null, rarity_policy='any' where id=$1", [requirement]);
  assert.deepEqual([await match(4, 'normal'), await match(3, 'holo')], [true, true], 'a general want keeps matching every card of the subject');
  await admin.query("update collection.requirement set rarity_policy='special' where id=$1", [requirement]);
  assert.deepEqual([await match(3, 'holo'), await match(1, 'normal')], [true, false]);
  await admin.query("update collection.requirement set rarity_policy='normal', language='ja' where id=$1", [requirement]);
  assert.equal(await match(1, 'normal'), false, 'English-only stays English-only');
  await admin.query("update collection.requirement set language='en' where id=$1", [requirement]);
  assert.equal((await one('select collection.copy_matches($1,$2,$3) m', [requirement, lorcana, await finish(lorcana, 'normal')])).m, false, 'another game');
  await admin.query('delete from collection.collection where id=$1', [collection]);
 });

 await check('decks are mirrored into inactive containers with one requirement per resolved entry, revisions move only on change, and reads are member-only', async () => {
  const id = await create('Mirror'); await withMembers(id);
  const lorcanaDeck = {id: randomUUID(), game: 'lorcana', name: 'Mickey', description: '', addedAt: stamp, updatedAt: stamp, owned: true, cover: [],
   entries: [{externalId: '1', finish: 'any', quantity: 4}, {externalId: '999999', finish: 'any', quantity: 1}]};
  const a = deck('Potions', [{cardId: potion, finish: 'any', quantity: 4}, {cardId: potion, finish: 'reverse', quantity: 2}]);
  await saveDecks(alice, id, [a, lorcanaDeck]);
  const mirrored = await containerOf(id, a.id), mickey = await containerOf(id, lorcanaDeck.id);
  assert.deepEqual([mirrored.active, mirrored.kind, mirrored.game, mirrored.requirements, mirrored.required, mirrored.assigned, mirrored.missing], [false, 'deck', 'pokemon', 2, 6, 0, 6]);
  assert.deepEqual([mickey.game, mickey.requirements, mickey.metadata.owned], ['lorcana', 1, true], 'the unresolved entry stays in the document only');
  assert.deepEqual((await requirements(mirrored.id)).map(r => [r.cardId, r.finish, r.quantity, r.rarityPolicy]), [[potion, null, 4, 'any'], [potion, 'reverse', 2, 'any']]);
  await saveDecks(alice, id, [a, lorcanaDeck]);
  assert.equal((await containerOf(id, a.id)).revision, mirrored.revision, 'an unchanged deck keeps its revision');
  await saveDecks(alice, id, [{...a, name: 'Renamed', updatedAt: '2026-12-28T11:00:00.000Z'}, lorcanaDeck]);
  const renamed = await containerOf(id, a.id);
  assert.deepEqual([renamed.id, renamed.name, renamed.revision], [mirrored.id, 'Renamed', mirrored.revision + 1]);
  assert.equal((await requirements(renamed.id))[0].id, (await requirements(mirrored.id))[0].id, 'requirement ids are stable across saves');
  assert.equal((await containers(bob, id)).length, 2);
  await assert.rejects(containers(outsider, id), {code: '42501'});
  await assert.rejects(call(outsider, 'select public.collection_container_get($1) d', [mirrored.id]), {code: '42501'});
  await assert.rejects(actor(alice, 'select * from collection.container'), {code: '42501'});
  await saveDecks(alice, id, [lorcanaDeck]);
  assert.deepEqual((await containers(alice, id)).map(c => c.deckId), [lorcanaDeck.id], 'a removed deck removes its container');
  await admin.query('delete from collection.collection where id=$1', [id]);
  assert.equal((await one('select count(*)::int n from collection.container where collection_id=$1', [id])).n, 0);
 });

 await check('reservations stay off until enabled, then reserve only active assignments and keep owned = reserved + available', async () => {
  const id = await create('Accounting'); await withMembers(id);
  await adjust(alice, id, potion, 'normal', 3);
  const a = deck('Deck A', [{cardId: potion, finish: 'any', quantity: 4}]), b = deck('Deck B', [{cardId: potion, finish: 'normal', quantity: 2}]);
  await saveDecks(alice, id, [a, b]);
  let [ca, cb] = [await containerOf(id, a.id), await containerOf(id, b.id)];
  const [ra, rb] = [(await requirements(ca.id))[0], (await requirements(cb.id))[0]];
  // Placements in inactive decks are proposals and reserve nothing.
  await assign(alice, ra.id, potion, 'normal', 2); await assign(alice, rb.id, potion, 'normal', 2);
  assert.deepEqual(await availability(id, potion), {cardId: potion, finish: 'normal', owned: 3, reserved: 0, available: 3, reservations: []});
  await assert.rejects(setActive(alice, await fresh(id, a.id), true), {code: '0A000'});
  await admin.query("update collection.feature set enabled=true where key='reservations'");
  assert.equal((await call(alice, 'select public.collection_containers($1) d', [id])).reservationsEnabled, true);

  assert.equal((await call(alice, 'select public.collection_container_activation_preview($1) d', [ca.id])).conflicts, 0);
  ca = await fresh(id, a.id); await setActive(alice, ca, true);
  assert.deepEqual(await counts(id, potion), [3, 2, 1]);
  const preview = await call(alice, 'select public.collection_container_activation_preview($1) d', [cb.id]);
  assert.deepEqual([preview.conflicts, preview.placements[0].grantable, preview.placements[0].conflict, preview.placements[0].reservedElsewhere[0].name], [1, 1, true, 'Deck A']);
  cb = await fresh(id, b.id);
  await assert.rejects(setActive(alice, cb, true), error => error.code === '23514' && JSON.parse(error.detail).conflicts === 1);
  assert.equal((await fresh(id, b.id)).active, false, 'a refused activation changes nothing');
  const activated = await setActive(alice, cb, true, true);
  assert.deepEqual([activated.active, activated.unfilled.length], [true, 1]);
  const filled = (await requirements(cb.id))[0];
  assert.deepEqual([filled.assigned, filled.suggestion], [1, {cardId: potion, finish: 'normal', quantity: 1}]);
  assert.deepEqual(await counts(id, potion), [3, 3, 0]);

  // Ownership cannot fall below the reservations; the refusal lists the containers and changes nothing.
  await assert.rejects(adjust(alice, id, potion, 'normal', -1), error => error.code === '23514' && JSON.parse(error.detail).containers.map(c => c.name).sort().join() === 'Deck A,Deck B');
  const revision = (await call(alice, 'select public.collection_get($1) d', [id])).revision;
  await assert.rejects(call(alice, 'select public.collection_set_items($1,$2,$3,$4,$5) d', [id, revision, op(), '[]', true]), {code: '23514'});
  assert.equal((await availability(id, potion)).owned, 3);
  assert.equal((await call(alice, 'select public.collection_get($1) d', [id])).revision, revision, 'the refused import was atomic');
  await assert.rejects(assign(alice, ra.id, potion, 'normal', 1), /No available copy/);

  // Release one, then ownership may drop to what is still reserved.
  const held = (await requirements(cb.id))[0].assignments[0];
  assert.equal((await call(alice, 'select public.collection_release($1,$2) d', [[held.id], op()])).released, 1);
  assert.equal((await adjust(alice, id, potion, 'normal', -1)).quantity, 2);
  await adjust(alice, id, potion, 'normal', 1);
  // Moving a copy between active decks is one step and never reserves it twice.
  const source = (await requirements(ca.id))[0].assignments[0];
  const moved = await call(alice, 'select public.collection_transfer($1,$2,$3,$4) d', [source.id, rb.id, 1, op()]);
  assert.equal(moved.quantity, 1);
  assert.deepEqual([(await requirements(ca.id))[0].assigned, (await requirements(cb.id))[0].assigned], [1, 1]);
  assert.deepEqual(await counts(id, potion), [3, 2, 1]);

  // Editing a deck never changes ownership; removing or lowering a reserved entry needs confirmation.
  const emptied = {...b, entries: []};
  await assert.rejects(saveDecks(alice, id, [a, emptied]), error => error.code === '23514' && /release/.test(error.message));
  assert.equal((await availability(id, potion)).reserved, 2);
  await saveDecks(alice, id, [a, emptied], true);
  assert.deepEqual(await counts(id, potion), [3, 1, 2]);
  await assign(alice, ra.id, potion, 'normal', 1);
  const lowered = {...a, entries: [{cardId: potion, finish: 'any', quantity: 1}]};
  await assert.rejects(saveDecks(alice, id, [lowered, emptied]), {code: '23514'});
  await saveDecks(alice, id, [lowered, emptied], true);
  assert.deepEqual([(await requirements(ca.id))[0].assigned, (await availability(id, potion)).reserved], [1, 1]);
  // Deactivating releases the reservation but keeps the placement as a proposal.
  await setActive(alice, await fresh(id, a.id), false);
  assert.deepEqual([(await availability(id, potion)).reserved, (await requirements(ca.id))[0].assigned], [0, 1]);
  assert.equal((await availability(id, potion)).owned, 3, 'no deck edit changed ownership');
  await saveDecks(alice, id, [emptied]);
  assert.equal(await containerOf(id, a.id), undefined);
  await admin.query('delete from collection.collection where id=$1', [id]);
 });

 await check('placements are checked against the requirement: copy, finish, quantity and game', async () => {
  const id = await create('Placement validation'); await withMembers(id);
  await adjust(alice, id, potion, 'normal', 2); await adjust(alice, id, potion, 'reverse', 1); await adjust(alice, id, energy, 'normal', 1);
  const d = deck('Strict', [{cardId: potion, finish: 'normal', quantity: 1}]);
  await saveDecks(alice, id, [d]);
  const [requirement] = await requirements((await containerOf(id, d.id)).id);
  await assert.rejects(assign(alice, requirement.id, energy, 'normal'), /does not match/);
  await assert.rejects(assign(alice, requirement.id, potion, 'reverse'), /does not match/, 'the requirement asks for the normal finish');
  await assert.rejects(assign(alice, requirement.id, potion, 'holo'), /does not come in that finish/);
  await assert.rejects(assign(alice, requirement.id, lorcana, 'normal'), /does not match/);
  await assert.rejects(assign(alice, requirement.id, potion, 'normal', 2), /already filled/);
  await assert.rejects(assign(bob, requirement.id, potion, 'normal'), {code: '42501'});
  await assert.rejects(assign(outsider, requirement.id, potion, 'normal'), {code: '42501'});
  await assert.rejects(actor(null, 'select public.collection_assign($1,$2,$3,$4,$5)', [requirement.id, potion, 'normal', 1, op()], 'anon'), {code: '42501'});
  const first = op(), placed = await assign(alice, requirement.id, potion, 'normal', 1, first);
  assert.deepEqual(await assign(alice, requirement.id, potion, 'normal', 1, first), placed, 'a retry returns the stored result and places nothing twice');
  await assert.rejects(assign(alice, requirement.id, potion, 'normal', 2, first), {code: '23000'});
  assert.equal((await requirements((await containerOf(id, d.id)).id))[0].assigned, 1);
  await admin.query('delete from collection.collection where id=$1', [id]);
 });

 await check('suggested fill previews the available pool, flags ambiguity, and confirming is atomic and never steals from another deck', async () => {
  const id = await create('Suggest'); await withMembers(id);
  await adjust(alice, id, potion, 'normal', 1); await adjust(alice, id, potion, 'reverse', 1);
  const wide = deck('Wide', [{cardId: potion, finish: 'any', quantity: 2}]);
  await saveDecks(alice, id, [wide]);
  const container = await containerOf(id, wide.id);
  const suggestion = await call(alice, 'select public.collection_container_suggest($1) d', [container.id]);
  assert.deepEqual([suggestion.suggestions.map(s => s.quantity), suggestion.suggestions.every(s => s.ambiguous), suggestion.unfilled], [[1, 1], true, []]);
  assert.deepEqual((await requirements(container.id))[0].assigned, 0, 'a suggestion reserves and places nothing');
  assert.equal((await call(bob, 'select public.collection_container_suggest($1) d', [container.id])).suggestions.length, 2);
  await assert.rejects(call(bob, 'select public.collection_assign_confirm($1,$2,$3) d', [container.id, op(), JSON.stringify(suggestion.suggestions)]), {code: '42501'});
  const confirmOp = op();
  const confirmed = await call(alice, 'select public.collection_assign_confirm($1,$2,$3) d', [container.id, confirmOp, JSON.stringify(suggestion.suggestions)]);
  assert.equal(confirmed.placed, 2);
  assert.deepEqual(await call(alice, 'select public.collection_assign_confirm($1,$2,$3) d', [container.id, confirmOp, JSON.stringify(suggestion.suggestions)]), confirmed);
  assert.deepEqual((await call(alice, 'select public.collection_container_suggest($1) d', [container.id])).suggestions, []);
  assert.equal((await requirements(container.id))[0].assigned, 2);

  // Two active decks and one copy: a stale suggestion fails as a whole when the copy was taken meanwhile.
  const id2 = await create('Suggest stale');
  await adjust(alice, id2, potion, 'normal', 1); await adjust(alice, id2, potion, 'reverse', 1);
  const c = deck('C', [{cardId: potion, finish: 'reverse', quantity: 1}, {cardId: potion, finish: 'normal', quantity: 1}]), e = deck('E', [{cardId: potion, finish: 'normal', quantity: 1}]);
  await saveDecks(alice, id2, [c, e]);
  for (const target of [c, e]) await setActive(alice, await containerOf(id2, target.id), true);
  const cContainer = await containerOf(id2, c.id), eContainer = await containerOf(id2, e.id);
  const plan = await call(alice, 'select public.collection_container_suggest($1) d', [cContainer.id]);
  assert.equal(plan.suggestions.length, 2);
  await assign(alice, (await requirements(eContainer.id))[0].id, potion, 'normal');
  await assert.rejects(call(alice, 'select public.collection_assign_confirm($1,$2,$3) d', [cContainer.id, op(), JSON.stringify(plan.suggestions)]), {code: '40001'});
  assert.deepEqual((await requirements(cContainer.id)).map(r => r.assigned), [0, 0], 'nothing was applied, not even the placement that was still possible');
  const again = await call(alice, 'select public.collection_container_suggest($1) d', [cContainer.id]);
  assert.deepEqual([again.suggestions.length, again.unfilled.length], [1, 1], 'a new preview shows what is really left');
  await admin.query('delete from collection.collection where id = any($1)', [[id, id2]]);
 });

 await check('concurrent owners cannot reserve the same copy twice, and a quantity edit races a placement without ever breaking available >= 0', async () => {
  const lock = async id => { await admin.query('begin'); await admin.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`collection-writes:${id}`]); };
  const id = await create('Race one'); await withMembers(id);
  await adjust(alice, id, potion, 'normal', 1);
  const r1 = deck('R1', [{cardId: potion, finish: 'normal', quantity: 1}]), r2 = deck('R2', [{cardId: potion, finish: 'normal', quantity: 1}]);
  await saveDecks(alice, id, [r1, r2]);
  for (const target of [r1, r2]) await setActive(alice, await containerOf(id, target.id), true);
  const [q1, q2] = [(await requirements((await containerOf(id, r1.id)).id))[0].id, (await requirements((await containerOf(id, r2.id)).id))[0].id];
  await lock(id);
  const pair = Promise.allSettled([assign(alice, q1, potion, 'normal'), assign(claire, q2, potion, 'normal')]);
  await waitForAdvisory(2); await admin.query('commit');
  const results = await pair;
  assert.deepEqual(results.map(r => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(results.find(r => r.status === 'rejected').reason.code, '23514');
  assert.deepEqual(await counts(id, potion), [1, 1, 0]);

  const id2 = await create('Race two'); await admin.query("insert into collection.member(collection_id,user_id,permission) values ($1,$2,'owner')", [id2, claire]);
  await adjust(alice, id2, potion, 'normal', 2);
  const only = deck('Only', [{cardId: potion, finish: 'normal', quantity: 2}]);
  await saveDecks(alice, id2, [only]);
  await setActive(alice, await containerOf(id2, only.id), true);
  const requirement = (await requirements((await containerOf(id2, only.id)).id))[0].id;
  await lock(id2);
  const race = Promise.allSettled([assign(alice, requirement, potion, 'normal', 2), adjust(claire, id2, potion, 'normal', -1)]);
  await waitForAdvisory(2); await admin.query('commit');
  const outcome = await race;
  assert.equal(outcome.filter(r => r.status === 'rejected').length, 1);
  const end = await availability(id2, potion);
  assert.equal(end.available >= 0 && end.reserved <= end.owned, true);
  await admin.query('delete from collection.collection where id = any($1)', [[id, id2]]);
 });

 await check('collections never share stock or reservations, and releases or transfers cannot cross them', async () => {
  const [one1, two] = [await create('Iso one'), await create('Iso two')];
  for (const id of [one1, two]) await adjust(alice, id, potion, 'normal', 1);
  const x = deck('X', [{cardId: potion, finish: 'normal', quantity: 1}]), y = deck('Y', [{cardId: potion, finish: 'normal', quantity: 1}]);
  await saveDecks(alice, one1, [x]); await saveDecks(alice, two, [y]);
  const [cx, cy] = [await containerOf(one1, x.id), await containerOf(two, y.id)];
  for (const container of [cx, cy]) await setActive(alice, container, true);
  const [rx, ry] = [(await requirements(cx.id))[0], (await requirements(cy.id))[0]];
  await assign(alice, rx.id, potion, 'normal'); await assign(alice, ry.id, potion, 'normal');
  assert.deepEqual([(await availability(one1, potion)).reserved, (await availability(two, potion)).reserved], [1, 1], 'each collection reserves from its own stock');
  const mine = (await requirements(cx.id))[0].assignments[0], theirs = (await requirements(cy.id))[0].assignments[0];
  await assert.rejects(call(alice, 'select public.collection_release($1,$2) d', [[mine.id, theirs.id], op()]), /another collection/);
  await assert.rejects(call(alice, 'select public.collection_transfer($1,$2,$3,$4) d', [mine.id, ry.id, 1, op()]), /another collection/);
  assert.deepEqual([(await requirements(cx.id))[0].assigned, (await requirements(cy.id))[0].assigned], [1, 1]);
  await admin.query('delete from collection.collection where id = any($1)', [[one1, two]]);
 });

 await check('regional forms are excluded by name pattern as reviewed rows, a species with only regional forms keeps them, and the promo sheet feeds a bulk review', async () => {
  const readScript = async file => readFile(new URL(`../supabase/scripts/${file}`, import.meta.url), 'utf8');
  const run = async sql => { const {rows: [row]} = await admin.query(sql); return JSON.parse(Object.values(row)[0]); };
  const regionSet = {id: 'zzregion', name: 'Regional', releaseDate: '2026-04-01', cardCount: {official: 4, total: 4}, serie: {id: 'zz', name: 'ZZ'}};
  const regionRaws = [
   {id: 'zzregion-1', localId: '1', name: 'Alolan Rattata', category: 'Pokemon', rarity: 'Common', dexId: [19], variants: {normal: true}},
   {id: 'zzregion-2', localId: '2', name: 'Rattata', category: 'Pokemon', rarity: 'Common', dexId: [19], variants: {normal: true}},
   {id: 'zzregion-3', localId: '3', name: 'Galarian Perrserker', category: 'Pokemon', rarity: 'Common', dexId: [863], variants: {normal: true}},
   {id: 'zzregion-4', localId: '4', name: 'Promo Mon', category: 'Pokemon', rarity: 'Promo', dexId: [19], variants: {normal: true}}];
  const regionIds = regionRaws.map(raw => raw.id);
  await actor(catalogAdmin, 'select public.catalog_import_set($1,$2,$3,$4,$5,$6)', ['pokemon', 'tcgdex', 'en', JSON.stringify(pokemonCatalogSet(regionSet, 'ZZR', regionIds)),
   JSON.stringify(regionRaws.map(raw => pokemonCatalogRecord(raw, {}))), regionIds]);
  const [alolan, plain, only, promo] = await Promise.all(regionIds.map(card));
  const exclusions = await readScript('apply_regional_form_exclusions.sql');
  assert.match(exclusions, /select false as apply/);
  const preview = await run(exclusions);
  assert.deepEqual([preview.mode.startsWith('PREVIEW'), preview.rows_written_now, (await one('select count(*)::int n from catalog.card_suitability where card_id=$1', [alolan])).n], [true, 0, 0]);
  assert.equal(preview.excluded_or_to_exclude >= 1, true);
  assert.equal(preview['species_keeping_their_regional_forms (nothing else is suitable)'].some(item => item.dex === 863), true);
  const applied = await run(exclusions.replace('select false as apply', 'select true as apply'));
  assert.deepEqual([applied.mode, applied.rows_written_now >= 1], ['APPLIED', true]);
  assert.deepEqual(await Promise.all([alolan, plain, only].map(suitability)), ['excluded', 'suitable', 'suitable']);
  assert.equal((await run(exclusions.replace('select false as apply', 'select true as apply'))).rows_written_now, 0, 'idempotent, and nobody is overwritten');

  const sheet = await run((await readScript('promo_review_sheet.sql')).replace("select ''::text as set_code", "select 'ZZR'::text as set_code"));
  assert.deepEqual([sheet.promos_in_this_sheet, sheet.cards[0].id === promo, sheet.cards[0].otherSuitable >= 1], [1, true, true]);
  const bulk = (user, items) => call(user, 'select public.catalog_review_cards($1) d', [JSON.stringify(items)]);
  await assert.rejects(bulk(bob, [{cardId: promo, policy: 'normal', reason: 'x'}]), {code: '42501'});
  await assert.rejects(bulk(catalogAdmin, []), /between 1 and 500/);
  await assert.rejects(bulk(catalogAdmin, [{cardId: promo, policy: 'normal', reason: ''}]), /reason/);
  await assert.rejects(bulk(catalogAdmin, [{cardId: promo, policy: 'fancy', reason: 'x'}]), /Unknown suitability/);
  assert.equal(await suitability(promo), 'review_promo', 'a refused batch changes nothing');
  assert.equal((await bulk(catalogAdmin, [{cardId: promo, policy: 'normal', reason: 'normal-art promo'}, {cardId: alolan, policy: null}])).applied, 2);
  assert.deepEqual(await Promise.all([promo, alolan].map(suitability)), ['suitable', 'suitable'], 'a bulk review can also clear a reviewed row');
 });

 await check('collection_cards returns reserved and available beside owned', async () => {
  const id = await create('Cards availability'); await adjust(alice, id, potion, 'normal', 2);
  const d = deck('Shown', [{cardId: potion, finish: 'normal', quantity: 1}]);
  await saveDecks(alice, id, [d]);
  const container = await containerOf(id, d.id);
  await assign(alice, (await requirements(container.id))[0].id, potion, 'normal');
  await setActive(alice, await fresh(id, d.id), true);
  const [shown] = (await call(alice, 'select public.collection_cards($1,$2) d', [id, [potion]])).cards;
  assert.deepEqual([shown.owned, shown.reserved, shown.available], [{normal: 2}, {normal: 1}, {normal: 1}]);
  await admin.query("update collection.feature set enabled=false where key='reservations'");
  await admin.query('delete from collection.collection where id=$1', [id]);
 });
}
