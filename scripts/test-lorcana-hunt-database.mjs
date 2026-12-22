import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Exercises migration 028 after 026/027: Need against owned copies, "Got it", accepted finds that join the collection, and the per-game inbox.
export async function testLorcanaHunt({admin, actor, check, alice, bob, claire, outsider, applyHunt}) {
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const call = async (user, sql, args = []) => (await actor(user, sql, args))[0].d;
 await applyHunt();

 const card = async external => (await one("select id from catalog.card where provider_id='lorcanajson' and external_id=$1", [external])).id;
 const [w1, w2, w3] = [await card('w1'), await card('w2'), await card('w3')];
 const mickey = (await one("select id from catalog.subject where kind='character' and code='tmickey'")).id, elsa = (await one("select id from catalog.subject where kind='character' and code='telsa'")).id;
 const newCollection = name => call(alice, 'select public.collection_create($1) d', [name]);
 const own = (collection, cardId, finish, delta) => call(alice, 'select public.collection_adjust_item($1,$2,$3,$4,$5) d', [collection, cardId, finish, delta, randomUUID()]);
 const owned = async (collection, cardId) => Number((await one('select coalesce(sum(quantity),0) n from collection.item where collection_id=$1 and card_id=$2', [collection, cardId])).n);
 const newList = async (collection, user = alice, game = 'lorcana') => (await call(user, 'select public.wishlist_create($1,$2,$3,$4) d', ['Hunt', 'HNT', game, collection])).id;
 const want = (list, target, mode, quantity = 1) => call(alice, 'select public.wishlist_set_want($1,$2,$3,0,$4) d', [list, JSON.stringify(target), mode, randomUUID()])
  .then(async created => quantity > 1 ? call(alice, 'select public.wishlist_adjust_want($1,$2,$3,$4,$5) d', [list, JSON.stringify(target), quantity - 1, mode, randomUUID()]) : created);
 const hunt = (user, lists) => call(user, 'select public.wishlist_hunt($1) d', [lists]);
 const left = (result, external) => result.matches.filter(m => result.cards.find(c => c.id === m.cardId).externalId === external).map(m => [m.mode, m.remaining]);

 await check('Need compares its quantity with the copies the collection holds, Upgrade keeps its quantity and Collect shows what is missing', async () => {
  const collection = (await newCollection('Hunt collection')).id, list = await newList(collection);
  await want(list, {kind: 'card', id: w1}, 'need', 3);
  await want(list, {kind: 'card', id: w2}, 'upgrade', 2);
  await want(list, {kind: 'subject', id: elsa}, 'collect');
  let result = await hunt(alice, [list]);
  assert.deepEqual([left(result, 'w1'), left(result, 'w2'), left(result, 'w3')], [[['need', 3]], [['upgrade', 2]], [['collect', 1]]]);
  await own(collection, w1, 'normal', 1); await own(collection, w2, 'normal', 1); await own(collection, w3, 'normal', 1);
  result = await hunt(alice, [list]);
  assert.deepEqual([left(result, 'w1'), left(result, 'w2'), left(result, 'w3')], [[['need', 2]], [['upgrade', 2]], []]);
  await own(collection, w1, 'foil', 2);
  assert.deepEqual(left(await hunt(alice, [list]), 'w1'), []);
  // A want for one finish only counts that finish.
  const foilList = await newList(collection);
  await want(foilList, {kind: 'card', id: w1, finish: 'foil'}, 'need', 3);
  assert.deepEqual(left(await hunt(alice, [foilList]), 'w1'), [['need', 1]]);
  // A character want counts any card of the character.
  const subjectList = await newList(collection);
  await want(subjectList, {kind: 'subject', id: mickey}, 'need', 5);
  const subjectHunt = await hunt(alice, [subjectList]);
  assert.deepEqual([...new Set(subjectHunt.matches.map(m => m.remaining))], [5 - (await owned(collection, w1) + await owned(collection, w2))]);
  // Without a linked collection nothing is owned.
  const bare = await newList(null);
  await want(bare, {kind: 'card', id: w1}, 'need', 2);
  assert.deepEqual(left(await hunt(alice, [bare]), 'w1'), [['need', 2]]);
 });

 await check('"Got it" adds the card to the linked collection once, lowers an Upgrade want, and checks the card, finish and permissions', async () => {
  const collection = (await newCollection('Got it collection')).id, list = await newList(collection);
  const need = await want(list, {kind: 'card', id: w1}, 'need', 2), upgrade = await want(list, {kind: 'card', id: w2}, 'upgrade', 2), collect = await want(list, {kind: 'card', id: w3}, 'upgrade');
  const found = (id, wantRow, finish = null, user = alice, cardId = id) => call(user, 'select public.wishlist_found($1,$2,$3,$4,$5) d', [list, wantRow.id, cardId, finish, randomUUID()]);
  const op = randomUUID(), first = await call(alice, 'select public.wishlist_found($1,$2,$3,$4,$5) d', [list, need.id, w1, null, op]);
  assert.deepEqual([first.addedToCollection, first.finish, first.remaining], [true, 'normal', 1]);
  assert.deepEqual(await call(alice, 'select public.wishlist_found($1,$2,$3,$4,$5) d', [list, need.id, w1, null, op]), first);
  assert.equal(await owned(collection, w1), 1);
  await assert.rejects(call(alice, 'select public.wishlist_found($1,$2,$3,$4,$5) d', [list, need.id, w2, null, op]), {code: '23000'});
  const foil = await found(w1, need, 'foil');
  assert.deepEqual([foil.finish, foil.remaining], ['foil', 0]);
  assert.equal(await owned(collection, w1), 2);
  const lowered = await found(w2, upgrade);
  assert.deepEqual([lowered.addedToCollection, lowered.remaining], [true, 1]);
  assert.equal((await one('select quantity from wishlist.want where id=$1', [upgrade.id])).quantity, 1);
  await found(w3, collect);
  assert.equal((await one('select mode from wishlist.want where id=$1', [collect.id])).mode, null);
  await assert.rejects(found(w2, need), /does not match the want/);
  await assert.rejects(found(w2, upgrade, 'sparkle'), {code: '23514'});
  await assert.rejects(found(w1, need, null, bob), {code: '42501'});
  await assert.rejects(found(w1, need, null, outsider), {code: '42501'});
  // Without a linked collection the want itself is lowered.
  const bare = await newList(null), bareNeed = await want(bare, {kind: 'card', id: w1}, 'need', 2);
  const bareFound = await call(alice, 'select public.wishlist_found($1,$2,$3,$4,$5) d', [bare, bareNeed.id, w1, null, randomUUID()]);
  assert.deepEqual([bareFound.addedToCollection, bareFound.remaining], [false, 1]);
 });

 await check('accepting a find does the same as "Got it", and falls back to lowering the want when the reviewer cannot edit the collection', async () => {
  const collection = (await newCollection('Find collection')).id, list = await newList(collection);
  await call(alice, "select public.wishlist_invite($1,'bob@example.test','viewer') d", [list]);
  await call(alice, "select public.wishlist_invite($1,'claire@example.test','owner') d", [list]);
  const need = await want(list, {kind: 'card', id: w1}, 'need', 3);
  const submit = async () => { const id = randomUUID(); await call(bob, 'select public.wishlist_submit_find($1,$2,$3,$4,$5) d', [id, list, w1, need.id, 'seen']); return id; };
  const findId = await submit();
  const accepted = await call(alice, "select public.wishlist_review_find($1,'accepted','Thanks') d", [findId]);
  assert.deepEqual([accepted.status, accepted.addedToCollection, accepted.remaining], ['accepted', true, 2]);
  assert.equal(await owned(collection, w1), 1);
  assert.equal((await one('select quantity from wishlist.want where id=$1', [need.id])).quantity, 3);
  assert.equal((await call(alice, "select public.wishlist_review_find($1,'accepted','') d", [findId])).alreadyReviewed, true);
  assert.equal(await owned(collection, w1), 1);
  // claire owns the list but only views the collection: she cannot add to it, so the want itself is lowered.
  await call(alice, "select public.collection_invite($1,'claire@example.test','viewer') d", [collection]);
  const second = await submit();
  const lowered = await call(claire, "select public.wishlist_review_find($1,'accepted','') d", [second]);
  assert.deepEqual([lowered.addedToCollection, lowered.remaining], [false, 2]);
  assert.equal(await owned(collection, w1), 1);
  assert.equal((await one('select quantity from wishlist.want where id=$1', [need.id])).quantity, 2);
  const declined = await submit();
  assert.equal((await call(alice, "select public.wishlist_review_find($1,'declined','Not this one') d", [declined])).remaining, null);
  assert.equal(await owned(collection, w1), 1);
 });

 await check('the finds inbox can be limited to a game, and the Pokémon inbox never shows Lorcana finds', async () => {
  const list = await newList(null);
  await call(alice, "select public.wishlist_invite($1,'bob@example.test','viewer') d", [list]);
  const need = await want(list, {kind: 'card', id: w1}, 'need', 1);
  await call(bob, 'select public.wishlist_submit_find($1,$2,$3,$4,$5) d', [randomUUID(), list, w1, need.id, 'seen']);
  const lorcana = await call(alice, "select public.wishlist_find_inbox('lorcana') d"), pokemon = await call(alice, "select public.wishlist_find_inbox('pokemon') d");
  const everything = await call(alice, 'select public.wishlist_find_inbox() d');
  assert.equal(lorcana.items.some(item => item.listId === list), true);
  assert.equal(pokemon.items.some(item => item.listId === list), false);
  assert.equal(everything.items.some(item => item.listId === list), true);
  assert.equal((await call(alice, 'select public.hunt_find_inbox() d')).items.some(item => item.listId === list), false);
  assert.equal(lorcana.items.find(item => item.listId === list).cardExternalId, 'w1');
 });
}
