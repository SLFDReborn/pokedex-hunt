import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Exercises migration 037: deck state per collection (owned published decks and, later, custom decks).
export async function testCollectionDecks({admin, actor, check, alice, bob, claire, outsider}) {
 const call = async (user, sql, args = []) => (await actor(user, sql, args))[0].d;
 const create = name => call(alice, 'select public.collection_create($1) d', [name]);
 const get = (user, id) => call(user, 'select public.collection_decks_get($1) d', [id]);
 const save = (user, id, revision, state, op = randomUUID()) => call(user, 'select public.collection_decks_save($1,$2,$3,$4) d', [id, revision, op, JSON.stringify(state)]);
 const deck = (extra = {}) => ({id: '3f2b8c1e-5a47-4d0e-9b6a-1c2d3e4f5a6b', game: 'lorcana', name: 'Elsa control', description: '', addedAt: '2026-12-27T10:00:00.000Z', updatedAt: '2026-12-27T10:00:00.000Z',
  owned: true, cover: ['1', '2'], entries: [{externalId: '1', finish: 'any', quantity: 4}, {externalId: '2', finish: 'foil', quantity: 1}], ...extra});
 const owned = (...codes) => ({ownedProducts: Object.fromEntries(codes.map(code => [code, '2026-12-27'])), decks: []});

 await check('deck state starts empty, saves with a revision and is readable by every member but writable only by owners', async () => {
  const {id} = await create('Deck state');
  assert.deepEqual(await get(alice, id), {revision: 0, state: {ownedProducts: {}, decks: []}});
  assert.deepEqual(await save(alice, id, 0, owned('S1-1')), {revision: 1, state: owned('S1-1')});
  assert.deepEqual(await get(alice, id), {revision: 1, state: owned('S1-1')});
  await admin.query("insert into collection.member(collection_id,user_id,permission) values($1,$2,'viewer')", [id, bob]);
  assert.deepEqual((await get(bob, id)).state, owned('S1-1'));
  await assert.rejects(save(bob, id, 1, owned()), {code: '42501'});
  await assert.rejects(get(outsider, id), {code: '42501'});
  await assert.rejects(save(outsider, id, 1, owned()), {code: '42501'});
  await assert.rejects(actor(null, 'select public.collection_decks_get($1)', [id], 'anon'), {code: '42501'});
  await assert.rejects(actor(alice, 'select * from collection.deck_state'), {code: '42501'});
  assert.equal((await get(alice, id)).revision, 1);
  await admin.query('delete from collection.collection where id=$1', [id]);
 });

 await check('deck edits compare the loaded revision and retries return the stored result', async () => {
  const {id} = await create('Deck revisions');
  const op = randomUUID();
  const first = await save(alice, id, 0, owned('Q1-2'), op);
  assert.equal(first.revision, 1);
  assert.deepEqual(await save(alice, id, 0, owned('Q1-2'), op), first);
  assert.equal((await get(alice, id)).revision, 1);
  await assert.rejects(save(alice, id, 0, owned('Q1-3'), op), {code: '23000'});
  await assert.rejects(save(alice, id, 0, owned('Q1-3')), {code: '40001'});
  assert.equal((await save(alice, id, 1, owned('Q1-2', 'Q1-3'))).revision, 2);
  await assert.rejects(save(alice, id, null, owned()), /Invalid deck revision/);
  // Only the person's own operations are replayed.
  await assert.rejects(call(alice, 'select public.collection_decks_save($1,$2,$3,$4) d', [id, 2, null, JSON.stringify(owned())]), /Invalid deck revision or operation/);
    await admin.query('delete from collection.collection where id=$1', [id]);
 });

 await check('deck state rejects malformed documents and disappears with its collection', async () => {
  const {id} = await create('Deck validation');
  for (const bad of [null, [], {ownedProducts: {}}, {ownedProducts: {}, decks: [], extra: 1}, {ownedProducts: [], decks: []}, {ownedProducts: {}, decks: {}},
   {ownedProducts: {'bad code': '2026-12-27'}, decks: []}, {ownedProducts: {'S1-1': 'yesterday'}, decks: []}, {ownedProducts: {'S1-1': 5}, decks: []},
   {ownedProducts: {}, decks: [1]}, {ownedProducts: {}, decks: Array.from({length: 101}, () => ({}))},
   {ownedProducts: Object.fromEntries(Array.from({length: 201}, (_, i) => ['D' + i, '2026-12-27'])), decks: []}])
   await assert.rejects(save(alice, id, 0, bad), {code: '23514'});
  assert.equal((await get(alice, id)).revision, 0);
  assert.equal((await save(alice, id, 0, {ownedProducts: {'S1-1': '2026-12-27T10:00:00.000Z'}, decks: [deck()]})).revision, 1);
  await admin.query('delete from collection.collection where id=$1', [id]);
  assert.equal((await admin.query('select count(*)::int n from collection.deck_state where collection_id=$1', [id])).rows[0].n, 0);
  assert.equal((await admin.query('select count(*)::int n from collection.deck_operation where collection_id=$1', [id])).rows[0].n, 0);
 });
 await check('custom decks are validated: shape, name, finishes, counts, cover and the 60-card limit', async () => {
  const {id} = await create('Custom decks');
  const withDecks = (...decks) => ({ownedProducts: {}, decks});
  const saved = await save(alice, id, 0, withDecks(deck(), deck({id: '4f2b8c1e-5a47-4d0e-9b6a-1c2d3e4f5a6b', owned: false, cover: [], description: 'x'.repeat(500)})));
  assert.deepEqual(saved.state.decks.map(d => d.owned), [true, false]);
  const full = Array.from({length: 60}, (_, i) => ({externalId: String(i + 1), finish: 'normal', quantity: 1}));
  assert.equal((await save(alice, id, 1, withDecks(deck({entries: full})))).revision, 2);
  const bad = [
   deck({extra: 1}), deck({id: 'x'}), deck({id: deck().id.toUpperCase()}), deck({game: 'pokemon'}), deck({name: ''}), deck({name: '  '}), deck({name: ' padded '}), deck({name: 'n'.repeat(81)}),
   deck({description: 'd'.repeat(501)}), deck({description: null}), deck({addedAt: '2026-12-27'}), deck({updatedAt: 5}), deck({owned: 'yes'}),
   deck({cover: ['1', '2', '3']}), deck({cover: ['1', '1']}), deck({cover: [1]}), deck({cover: ['abc']}),
   deck({entries: [{externalId: '1', finish: 'gold', quantity: 1}]}), deck({entries: [{externalId: 'x', finish: 'normal', quantity: 1}]}),
   deck({entries: [{externalId: '1', finish: 'normal', quantity: 0}]}), deck({entries: [{externalId: '1', finish: 'normal', quantity: 61}]}),
   deck({entries: [{externalId: '1', finish: 'normal', quantity: 1.5}]}), deck({entries: [{externalId: '1', finish: 'normal', quantity: '2'}]}),
   deck({entries: [{externalId: '1', finish: 'normal', quantity: 1, note: 'x'}]}),
   deck({entries: [{externalId: '1', finish: 'normal', quantity: 1}, {externalId: '1', finish: 'normal', quantity: 2}]}),
   deck({entries: [{externalId: '1', finish: 'normal', quantity: 31}, {externalId: '2', finish: 'normal', quantity: 30}]}),
   deck({entries: [...full, {externalId: '99', finish: 'normal', quantity: 1}]}), deck({entries: 'x'})];
  for (const [index, candidate] of bad.entries()) await assert.rejects(save(alice, id, 2, withDecks(candidate)), {code: '23514'}, 'bad deck ' + index);
  await assert.rejects(save(alice, id, 2, withDecks(deck(), deck())), {code: '23514'});
  await assert.rejects(save(alice, id, 2, withDecks(...Array.from({length: 101}, (_, i) => deck({id: `3f2b8c1e-5a47-4d0e-9b6a-${String(i).padStart(12, '0')}`})))), {code: '23514'});
  assert.equal((await get(alice, id)).revision, 2);
  await admin.query('delete from collection.collection where id=$1', [id]);
 });
}
