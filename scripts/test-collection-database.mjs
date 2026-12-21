import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Exercises migration 017. alice is a catalogue administrator; the catalogue already holds Lorcana cards '1' and '2'.
export async function testCollectionApi({admin, actor, check, alice, bob, claire}) {
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const call = async (user, sql, args = []) => (await actor(user, sql, args))[0].d;
 const create = async (user, name) => call(user, 'select public.collection_create($1) d', [name]);
 const get = (user, id) => call(user, 'select public.collection_get($1) d', [id]);
 const adjust = (user, id, card, finish, delta, op = randomUUID()) => call(user, 'select public.collection_adjust_item($1,$2,$3,$4,$5) d', [id, card, finish, delta, op]);
 const setItems = (user, id, revision, items, o = {}) => call(user, 'select public.collection_set_items($1,$2,$3,$4,$5) d', [id, revision, o.op ?? randomUUID(), JSON.stringify(items), o.replace ?? false]);
 const idOf = async external => (await one("select id from catalog.card where provider_id='lorcanajson' and external_id=$1", [external])).id;
 const [mickey, song] = [await idOf('1'), await idOf('2')];

 await check('collections have owners and viewers, private tables and bounded creation', async () => {
  const mine = await create(alice, '  Binder cards  ');
  assert.deepEqual([mine.name, mine.permission, mine.revision], ['Binder cards', 'owner', 0]);
  const listed = await call(alice, 'select public.collection_list_mine() d');
  assert(listed.some(c => c.id === mine.id && c.permission === 'owner'));
  assert(!(await call(bob, 'select public.collection_list_mine() d')).some(c => c.id === mine.id));
  await assert.rejects(get(bob, mine.id), {code: '42501'});
  await admin.query("insert into collection.member(collection_id,user_id,permission) values($1,$2,'viewer')", [mine.id, bob]);
  assert.deepEqual([(await get(bob, mine.id)).permission, (await get(bob, mine.id)).items], ['viewer', []]);
  await assert.rejects(call(bob, "select public.collection_rename($1,'Nope')", [mine.id]), {code: '42501'});
  await assert.rejects(call(alice, "select public.collection_rename($1,'')", [mine.id]), /between 1 and 80/);
  await call(alice, "select public.collection_rename($1,'Renamed')", [mine.id]);
  assert.equal((await get(bob, mine.id)).name, 'Renamed');
  await assert.rejects(create(alice, ' '), /between 1 and 80/);
  await assert.rejects(actor(null, 'select public.collection_create($1)', ['x'], 'anon'), {code: '42501'});
  await assert.rejects(actor(alice, 'select * from collection.item'), {code: '42501'});
  // Owners are capped at 20 collections.
  const own = (await one("select count(*)::int n from collection.member where user_id=$1 and permission='owner'", [alice])).n;
  for (let i = own; i < 20; i++) await create(alice, 'Filler ' + i);
  await assert.rejects(create(alice, 'One too many'), {code: '54000'});
  await admin.query("delete from collection.collection where name like 'Filler %'");
 });

 await check('per-item adjustments are additive, clamped, validated and idempotent', async () => {
  const {id} = await create(claire, 'Adjustments');
  assert.deepEqual(await adjust(claire, id, mickey, 'normal', 3), {cardId: mickey, finish: 'normal', quantity: 3, version: 1});
  assert.deepEqual(await adjust(claire, id, mickey, 'normal', -1), {cardId: mickey, finish: 'normal', quantity: 2, version: 2});
  assert.equal((await adjust(claire, id, mickey, 'normal', -50)).quantity, 0);
  assert.equal((await adjust(claire, id, mickey, 'foil', 9999)).quantity, 9999);
  assert.equal((await adjust(claire, id, mickey, 'foil', 5)).quantity, 9999);
  await assert.rejects(adjust(claire, id, mickey, 'sparkle', 1), /does not come in that finish/);
  await assert.rejects(adjust(claire, id, randomUUID(), 'normal', 1), /does not come in that finish/);
  await assert.rejects(adjust(claire, id, mickey, 'normal', 0), /Invalid quantity/);
  await assert.rejects(adjust(claire, id, mickey, 'normal', 10000), /Invalid quantity/);
  await assert.rejects(call(claire, 'select public.collection_adjust_item($1,$2,$3,$4,$5)', [id, mickey, 'normal', 1, null]), /Operation ID/);
  // The same operation applies once, also when two copies race.
  const op = randomUUID();
  const [first, second] = await Promise.all([adjust(claire, id, song, 'foil', 4, op), adjust(claire, id, song, 'foil', 4, op)]);
  assert.deepEqual([first.quantity, second.quantity, first.version], [4, 4, 1]);
  assert.equal((await adjust(claire, id, song, 'foil', 4, op)).quantity, 4);
  await assert.rejects(adjust(claire, id, song, 'foil', 5, op), {code: '23000'});
  await assert.rejects(adjust(claire, id, mickey, 'foil', 5, op), {code: '23000'});
  // Retired/unlisted finishes remain ownable; viewers and strangers cannot write.
  await admin.query("insert into collection.member(collection_id,user_id,permission) values($1,$2,'viewer')", [id, bob]);
  await assert.rejects(adjust(bob, id, mickey, 'normal', 1), {code: '42501'});
  await assert.rejects(adjust(alice, id, mickey, 'normal', 1), {code: '42501'});
  const read = await get(bob, id);
  assert.deepEqual(read.items.map(i => [i.cardId, i.finish, i.quantity]).sort(), [[mickey, 'foil', 9999], [song, 'foil', 4]].sort());
  assert.equal(read.revision, 0);
 });

 await check('bulk set and replace compare the loaded revision and are atomic and retry safe', async () => {
  const {id} = await create(alice, 'Bulk');
  const items = [{cardId: mickey, finish: 'normal', quantity: 3}, {cardId: mickey, finish: 'foil', quantity: 1}, {cardId: song, finish: 'foil', quantity: 2}];
  const op = randomUUID();
  const applied = await setItems(alice, id, 0, items, {op});
  assert.deepEqual(applied, {revision: 1, changed: 3});
  assert.deepEqual(await setItems(alice, id, 0, items, {op}), applied);
  await assert.rejects(setItems(alice, id, 0, [{...items[0], quantity: 9}], {op}), {code: '23000'});
  await assert.rejects(setItems(alice, id, 0, items), {code: '40001'});
  // Unchanged rows are not rewritten; zero removes a copy count but keeps the row; missing items are untouched without replace.
  const second = await setItems(alice, id, 1, [{cardId: mickey, finish: 'normal', quantity: 3}, {cardId: mickey, finish: 'foil', quantity: 0}]);
  assert.deepEqual(second, {revision: 2, changed: 1});
  assert.deepEqual((await get(alice, id)).items.map(i => [i.finish, i.quantity]).sort(), [['foil', 2], ['normal', 3]]);
  const version = (await one('select version from collection.item where collection_id=$1 and card_id=$2 and finish_id=(select id from catalog.finish where game_id=$3 and code=$4)', [id, mickey, 'lorcana', 'normal'])).version;
  assert.equal(Number(version), 1);
  // Replace zeroes everything not listed.
  assert.deepEqual(await setItems(alice, id, 2, [{cardId: mickey, finish: 'normal', quantity: 5}], {replace: true}), {revision: 3, changed: 2});
  assert.deepEqual((await get(alice, id)).items.map(i => [i.finish, i.quantity]), [['normal', 5]]);
  // Atomic validation: nothing changes when one entry is bad.
  const before = (await get(alice, id)).revision;
  for (const [items2, pattern] of [
   [[{cardId: mickey, finish: 'normal', quantity: 1}, {cardId: mickey, finish: 'normal', quantity: 2}], /Duplicate card finish/],
   [[{cardId: mickey, finish: 'normal', quantity: 1}, {cardId: randomUUID(), finish: 'normal', quantity: 1}], /unknown card or finish/],
   [[{cardId: mickey, finish: 'sparkle', quantity: 1}], /unknown card or finish/],
   [[{cardId: mickey, finish: 'normal', quantity: -1}], /Invalid collection item/],
   [[{cardId: mickey, finish: 'normal', quantity: 10000}], /Invalid collection item/],
   [[{cardId: 'nope', finish: 'normal', quantity: 1}], /Invalid collection item/]]) {
   await assert.rejects(setItems(alice, id, before, items2), pattern);
  }
  assert.deepEqual([(await get(alice, id)).revision, (await get(alice, id)).items.length], [before, 1]);
  await assert.rejects(call(alice, 'select public.collection_set_items($1,$2,$3,$4)', [id, before, randomUUID(), '{}']), /must be an array/);
  await assert.rejects(setItems(bob, id, before, items), {code: '42501'});
 });

 await check('concurrent bulk edits from the same revision allow only one winner', async () => {
  const {id} = await create(alice, 'Race');
  await admin.query("insert into collection.member(collection_id,user_id,permission) values($1,$2,'owner')", [id, claire]);
  const results = await Promise.allSettled([
   setItems(alice, id, 0, [{cardId: mickey, finish: 'normal', quantity: 1}]),
   setItems(claire, id, 0, [{cardId: song, finish: 'foil', quantity: 1}])]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1, JSON.stringify(results.map(r => r.reason?.message)));
  assert.equal(results.filter(r => r.status === 'rejected' && r.reason.code === '40001').length, 1);
  assert.equal((await get(alice, id)).revision, 1);
  // The final-owner rule applies to collection membership too.
  await assert.rejects(admin.query('delete from collection.member where collection_id=$1 and user_id=any($2)', [id, [alice, claire]]), {code: '23514'});
 });
}
