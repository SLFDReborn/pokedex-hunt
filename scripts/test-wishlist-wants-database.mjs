import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Exercises migration 019 with a dedicated Lorcana test set. alice is a catalogue administrator; bob and outsider are ordinary users.
export async function testWishlistWants({admin, actor, check, alice, bob, outsider}) {
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const call = async (user, sql, args = []) => (await actor(user, sql, args))[0].d;
 const tick = {type: 'card_kind', code: 'character', label: 'Character'};
 const card = (id, name, subject, extra = {}) => ({externalId: id, collectorNumber: id, name, rarity: 'Common', finishes: ['normal'], aliases: [], traits: [tick],
  subjects: [{kind: 'character', code: subject, name: subject}], ...extra});
 const cards = [
  card('w1', 'Mickey A', 'tmickey', {finishes: ['normal', 'foil']}),
  card('w2', 'Mickey B', 'tmickey'),
  card('w3', 'Elsa A', 'telsa', {traits: [tick, {type: 'ink', code: 'ruby', label: 'Ruby'}]}),
  card('w4', 'Elsa retired', 'telsa', {sourceListed: false})];
 await actor(alice, 'select public.catalog_import_set($1,$2,$3,$4,$5,$6)', ['lorcana', 'lorcanajson', 'en', JSON.stringify({externalId: '77', code: '77', name: 'Want test set'}), JSON.stringify(cards), cards.map(c => c.externalId)]);
 const id = async external => (await one("select id from catalog.card where provider_id='lorcanajson' and external_id=$1", [external])).id;
 const [w1, w2, w3, w4] = [await id('w1'), await id('w2'), await id('w3'), await id('w4')];
 const subjectId = async code => (await one("select id from catalog.subject where kind='character' and code=$1", [code])).id;
 const [tmickey, telsa] = [await subjectId('tmickey'), await subjectId('telsa')];
 const setId = (await one("select id from catalog.card_set where provider_id='lorcanajson' and external_id='77'")).id;
 const rubyId = (await one("select t.id from catalog.trait t join catalog.trait_type tt on tt.id=t.trait_type_id where tt.game_id='lorcana' and tt.code='ink' and t.code='ruby'")).id;
 const target = (kind, ident, finish = null) => ({kind, id: ident, finish});

 const newList = async (user, name, collection) => {
  const list = await call(user, 'select public.wishlist_create($1,$2) d', [name, 'TST']);
  if (collection) await call(user, 'select public.wishlist_set_collection($1,$2) d', [list.id, collection]);
  return list.id;
 };
 const setWant = (user, list, t, mode, expected, op = randomUUID()) => call(user, 'select public.wishlist_set_want($1,$2,$3,$4,$5) d', [list, JSON.stringify(t), mode, expected, op]);
 const adjust = (user, list, t, delta, revive, op = randomUUID()) => call(user, 'select public.wishlist_adjust_want($1,$2,$3,$4,$5) d', [list, JSON.stringify(t), delta, revive, op]);
 const hunt = (user, lists, extra = []) => call(user, 'select public.wishlist_hunt($1,$2,$3,$4) d', [lists, ...(extra.length ? extra : ['en', null, 200])]);
 const summarize = result => result.matches.map(m => [result.cards.find(c => c.id === m.cardId).externalId, m.mode, m.kind, String(m.finish), m.quantity].join('|')).sort();

 await check('set mode uses expected versions, tombstones and idempotent receipts', async () => {
  const list = await newList(alice, 'Wants', null);
  const t = target('card', w1);
  const created = await setWant(alice, list, t, 'need', 0);
  assert.deepEqual([created.mode, created.quantity, created.version, created.quantityVersion, created.kind, created.cardId, created.finish], ['need', 1, 1, 1, 'card', w1, null]);
  await assert.rejects(setWant(alice, list, t, 'upgrade', 0), {code: '40001'});
  const upgraded = await setWant(alice, list, t, 'upgrade', 1);
  assert.deepEqual([upgraded.mode, upgraded.quantity, upgraded.version, upgraded.quantityVersion], ['upgrade', 1, 2, 1]);
  const cleared = await setWant(alice, list, t, null, 2);
  assert.deepEqual([cleared.mode, cleared.quantity, cleared.version, cleared.quantityVersion], [null, 0, 3, 2]);
  const restored = await setWant(alice, list, t, 'need', 3);
  assert.deepEqual([restored.mode, restored.quantity, restored.version, restored.quantityVersion], ['need', 1, 4, 3]);
  assert.equal(restored.id, created.id);
  // A retried operation returns the stored result and does not bump versions.
  const op = randomUUID();
  const first = await setWant(alice, list, t, 'upgrade', 4, op);
  assert.deepEqual(await setWant(alice, list, t, 'upgrade', 4, op), first);
  assert.equal((await one('select version from wishlist.want where id=$1', [created.id])).version, '5');
  await assert.rejects(setWant(alice, list, t, 'need', 4, op), {code: '23000'});
  await assert.rejects(setWant(alice, list, target('card', w2), 'upgrade', 0, op), {code: '23000'});
  // Finish-specific wants are separate rows; the finish must exist for the card.
  assert.equal((await setWant(alice, list, target('card', w1, 'foil'), 'need', 0)).finish, 'foil');
  await assert.rejects(setWant(alice, list, target('card', w2, 'foil'), 'need', 0), /does not come in that finish/);
  await assert.rejects(setWant(alice, list, target('card', w2, 'sparkle'), 'need', 0), /Unknown finish/);
  // Mode and target rules.
  await assert.rejects(setWant(alice, list, target('card', w2), 'collect', 0), /cannot use that mode/);
  await assert.rejects(setWant(alice, list, target('trait', String(rubyId)), 'need', 0), /cannot use that mode/);
  await assert.rejects(setWant(alice, list, target('set', setId), 'upgrade', 0), /cannot use that mode/);
  await assert.rejects(setWant(alice, list, target('subject', tmickey), 'collect', 0), /Link a collection/);
  await assert.rejects(setWant(alice, list, target('card', randomUUID()), 'need', 0), /Unknown card/);
  await assert.rejects(setWant(alice, list, target('card', 'nope'), 'need', 0), /Invalid want target/);
  await assert.rejects(setWant(alice, list, {kind: 'galaxy', id: w1}, 'need', 0), /Invalid want target/);
  await assert.rejects(setWant(alice, list, target('card', w2), 'wish', 0), /Invalid want mode/);
  await assert.rejects(call(alice, 'select public.wishlist_set_want($1,$2,$3,$4,$5)', [list, JSON.stringify(t), 'need', 0, null]), /Operation ID/);
  // Only owners write; viewers read the snapshot.
  await call(alice, "select public.wishlist_invite($1,'bob@example.test','viewer')", [list]);
  await assert.rejects(setWant(bob, list, target('card', w2), 'need', 0), {code: '42501'});
  await assert.rejects(setWant(outsider, list, target('card', w2), 'need', 0), {code: '42501'});
  const snapshot = await call(bob, 'select public.wishlist_get($1) d', [list]);
  assert.deepEqual([snapshot.permission, snapshot.wants.length], ['viewer', 2]);
  await assert.rejects(call(outsider, 'select public.wishlist_get($1)', [list]), {code: '42501'});
  await assert.rejects(actor(null, 'select public.wishlist_set_want($1,$2,$3,$4,$5)', [list, '{}', 'need', 0, randomUUID()], 'anon'), {code: '42501'});
 });

 await check('quantity adjustments are additive, clamp, restore cleared wants and respect modes', async () => {
  const list = await newList(alice, 'Quantities', null);
  const t = target('subject', tmickey);
  await assert.rejects(adjust(alice, list, t, 2, null), /A mode is required/);
  const created = await adjust(alice, list, t, 2, 'need');
  assert.deepEqual([created.mode, created.quantity, created.version, created.quantityVersion], ['need', 2, 1, 1]);
  assert.deepEqual([(await adjust(alice, list, t, -1, null)).quantity, (await adjust(alice, list, t, 998, null)).quantity], [1, 999]);
  const cleared = await adjust(alice, list, t, -999, null);
  assert.deepEqual([cleared.mode, cleared.quantity, cleared.version, cleared.quantityVersion], [null, 0, 2, 4]);
  await assert.rejects(adjust(alice, list, t, 1, null), /A mode is required to restore/);
  assert.deepEqual([(await adjust(alice, list, t, 3, 'upgrade')).mode, (await one('select version from wishlist.want where id=$1', [created.id])).version], ['upgrade', '3']);
  await assert.rejects(adjust(alice, list, t, 0, 'need'), /Invalid quantity/);
  await assert.rejects(adjust(alice, list, t, 1000, 'need'), /Invalid quantity/);
  await assert.rejects(adjust(alice, list, t, 1, 'collect'), /Invalid want mode/);
  await assert.rejects(adjust(alice, list, target('trait', String(rubyId)), 1, 'need'), /no quantity/);
  const op = randomUUID();
  const [a, b] = await Promise.all([adjust(alice, list, target('card', w2), 2, 'need', op), adjust(alice, list, target('card', w2), 2, 'need', op)]);
  assert.deepEqual([a.quantity, b.quantity], [2, 2]);
  await assert.rejects(adjust(alice, list, target('card', w2), 3, 'need', op), {code: '23000'});
  await assert.rejects(adjust(bob, list, target('card', w2), 1, 'need'), {code: '42501'});
  // Collect wants have no quantity to adjust.
  const collection = await call(alice, "select public.collection_create('Adjust cards') d");
  await call(alice, 'select public.wishlist_set_collection($1,$2) d', [list, collection.id]);
  await setWant(alice, list, target('subject', telsa), 'collect', 0);
  await assert.rejects(adjust(alice, list, target('subject', telsa), 1, 'need'), /Collect wants have no quantity/);
 });

 await check('card want imports merge repeatably and keep existing modes', async () => {
  const list = await newList(alice, 'Import', null);
  const items = [{cardId: w1, finish: null, quantity: 2, mode: 'need'}, {cardId: w1, finish: 'foil', quantity: 1, mode: 'upgrade'}, {cardId: w2, quantity: 3, mode: 'need'}];
  const run = (user, payload) => call(user, 'select public.wishlist_import_card_wants($1,$2) d', [list, JSON.stringify(payload)]);
  assert.deepEqual(await run(alice, items), {added: 3, increased: 0, unchanged: 0});
  assert.deepEqual(await run(alice, items), {added: 0, increased: 0, unchanged: 3});
  assert.deepEqual(await run(alice, [{cardId: w1, quantity: 5, mode: 'upgrade'}, {cardId: w2, quantity: 1, mode: 'need'}]), {added: 0, increased: 1, unchanged: 1});
  const kept = await one('select mode, quantity, version, quantity_version from wishlist.want where list_id=$1 and card_id=$2 and finish_id is null', [list, w1]);
  assert.deepEqual([kept.mode, kept.quantity, kept.version, kept.quantity_version], ['need', 5, '1', '2']);
  await call(alice, 'select public.wishlist_adjust_want($1,$2,$3,null,$4) d', [list, JSON.stringify(target('card', w2)), -3, randomUUID()]);
  assert.deepEqual(await run(alice, [{cardId: w2, quantity: 1, mode: 'upgrade'}]), {added: 1, increased: 0, unchanged: 0});
  assert.equal((await one('select mode from wishlist.want where list_id=$1 and card_id=$2', [list, w2])).mode, 'upgrade');
  await assert.rejects(run(alice, [items[0], items[0]]), /duplicate/i);
  await assert.rejects(run(alice, [{cardId: w1, quantity: 0, mode: 'need'}]), /Invalid quantity or mode/);
  await assert.rejects(run(alice, [{cardId: w1, quantity: 1, mode: 'collect'}]), /Invalid quantity or mode/);
  await assert.rejects(run(alice, [{cardId: w2, finish: 'foil', quantity: 1, mode: 'need'}]), /does not come in that finish/);
  await assert.rejects(run(bob, items), {code: '42501'});
  await assert.rejects(call(alice, "select public.wishlist_import_card_wants($1,'{}')", [list]), /must be an array/);
 });

 await check('Hunt evaluates need, upgrade and collect against the linked collection', async () => {
  const collection = (await call(alice, "select public.collection_create('Hunt cards') d")).id;
  const list = await newList(alice, 'Hunt', collection);
  await setWant(alice, list, target('subject', tmickey), 'need', 0);
  await setWant(alice, list, target('card', w3), 'upgrade', 0);
  await setWant(alice, list, target('subject', telsa), 'collect', 0);
  await setWant(alice, list, target('trait', String(rubyId)), 'collect', 0);
  await setWant(alice, list, target('set', setId), 'collect', 0);
  await setWant(alice, list, target('set', setId, 'foil'), 'collect', 0);
  await setWant(alice, list, target('card', w2), 'need', 0);
  await setWant(alice, list, target('card', w2), null, 1);
  const ruby = (await one("select c.id from catalog.card c join catalog.card_trait ct on ct.card_id=c.id where ct.trait_id=$1 and c.external_id='2' and c.provider_id='lorcanajson'", [rubyId])).id;

  assert.deepEqual(summarize(await hunt(alice, [list])), [
   '2|collect|trait|null|0', 'w1|collect|set|foil|0', 'w1|collect|set|null|0', 'w1|need|subject|null|1',
   'w2|collect|set|null|0', 'w2|need|subject|null|1', 'w3|collect|set|null|0', 'w3|collect|subject|null|0', 'w3|collect|trait|null|0', 'w3|upgrade|card|null|1'].sort());
  // The retired Elsa printing never appears through a subject or set expansion, and cleared wants stay quiet.
  assert(!(await hunt(alice, [list])).cards.some(c => c.id === w4));

  // Owning one Mickey satisfies the need and hides that card from the any-finish collect; upgrade stays.
  await call(alice, 'select public.collection_adjust_item($1,$2,$3,$4,$5) d', [collection, w1, 'normal', 1, randomUUID()]);
  assert.deepEqual(summarize(await hunt(alice, [list])), [
   '2|collect|trait|null|0', 'w1|collect|set|foil|0', 'w2|collect|set|null|0', 'w3|collect|set|null|0', 'w3|collect|subject|null|0', 'w3|collect|trait|null|0', 'w3|upgrade|card|null|1'].sort());
  // A foil-only collect want keeps looking for the foil until it is owned.
  await call(alice, 'select public.collection_adjust_item($1,$2,$3,$4,$5) d', [collection, w1, 'foil', 1, randomUUID()]);
  assert(!summarize(await hunt(alice, [list])).includes('w1|collect|set|foil|0'));
  await call(alice, 'select public.collection_adjust_item($1,$2,$3,$4,$5) d', [collection, w3, 'normal', 2, randomUUID()]);
  await call(alice, 'select public.collection_adjust_item($1,$2,$3,$4,$5) d', [collection, ruby, 'normal', 1, randomUUID()]);
  assert.deepEqual(summarize(await hunt(alice, [list])), ['w2|collect|set|null|0', 'w3|upgrade|card|null|1']);

  // Cards carry their full payload and the match names the want that asked for it.
  const result = await hunt(alice, [list]);
  const upgrade = result.matches.find(m => m.mode === 'upgrade');
  assert.deepEqual([result.cards.find(c => c.id === upgrade.cardId).name, upgrade.listId, typeof upgrade.wantId, result.next], ['Elsa A', list, 'string', null]);

  // Without a linked collection collect wants stay quiet, while need/upgrade still show.
  await call(alice, 'select public.wishlist_set_collection($1,$2) d', [list, null]);
  assert.deepEqual(summarize(await hunt(alice, [list])), ['w1|need|subject|null|1', 'w2|need|subject|null|1', 'w3|upgrade|card|null|1']);
  await call(alice, 'select public.wishlist_set_collection($1,$2) d', [list, collection]);

  // Paging walks every card exactly once.
  const seen = [];
  let after = null, pages = 0;
  do {
   const page = await hunt(alice, [list], ['en', after, 1]);
   seen.push(...page.cards.map(c => c.id)); after = page.next; pages++;
  } while (after && pages < 10);
  assert.deepEqual([...seen].sort(), [w2, w3].sort());
  assert.deepEqual(seen, [...seen].sort());

  // Membership scopes Hunt: viewers see the list, strangers nothing, and list filters narrow the result.
  await call(alice, "select public.wishlist_invite($1,'bob@example.test','viewer')", [list]);
  assert.equal((await hunt(bob, [list])).matches.length, 2);
  assert.equal((await hunt(outsider, [list])).matches.length, 0);
  assert.equal((await hunt(alice, [randomUUID()])).matches.length, 0);
  assert((await hunt(alice, null)).matches.length >= 2);
  await assert.rejects(hunt(alice, [list], ['xx', null, 10]), /Unknown language/);
  await assert.rejects(actor(null, 'select public.wishlist_hunt()', [], 'anon'), {code: '42501'});
 });
}
