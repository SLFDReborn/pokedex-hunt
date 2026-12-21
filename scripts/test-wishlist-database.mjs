import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Exercises migrations 015-016 on the shared audit fixtures: alice is a catalogue administrator and an owner of `listId`.
export async function testWishlistMirror({admin, actor, check, alice, bob, listId}) {
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const many = async (sql, args = []) => (await admin.query(sql, args)).rows;
 const sync = async () => (await actor(alice, 'select public.wishlist_sync_from_legacy() d'))[0].d;
 const report = async () => (await actor(alice, 'select public.wishlist_reconciliation() d'))[0].d;
 const assertReconciled = async () => {
  const {checks} = await report();
  assert.deepEqual(checks.filter(c => !c.ok), [], 'every legacy row is migrated or explained');
  return Object.fromEntries(checks.map(c => [c.check, c]));
 };
 const cardId = async external => (await one('select id from catalog.card where external_id=$1', [external])).id;
 const modeOf = priority => ({red: 'need', orange: 'upgrade'}[priority] ?? null);
 const speciesWant = (list, code) => one(`select w.* from wishlist.want w join catalog.subject s on s.id=w.subject_id where w.list_id=$1 and s.code=$2 and s.kind='species'`, [list, code]);

 await check('legacy lists, sharing, wants, finds and receipts are mirrored with the same IDs and versions', async () => {
  await assert.rejects(actor(bob, 'select public.wishlist_sync_from_legacy()'), {code: '42501'});
  await assert.rejects(actor(bob, 'select public.wishlist_reconciliation()'), {code: '42501'});
  const first = await sync();
  assert(first.lists >= 1 && first.wants >= 1);
  const checks = await assertReconciled();
  assert(checks['species wants'].legacy >= 1 && checks['finds'].legacy >= 1 && checks['receipts'].legacy >= 1);

  const legacyList = await one('select * from public.shopping_lists where id=$1', [listId]);
  const list = await one('select * from wishlist.list where id=$1', [listId]);
  assert.deepEqual([list.name, list.marker, list.owner_id], [legacyList.name, legacyList.marker, legacyList.owner_id]);
  assert.deepEqual(await many('select user_id, permission from wishlist.member where list_id=$1 order by user_id', [listId]),
   await many('select user_id, permission from public.list_members where list_id=$1 order by user_id', [listId]));

  const species = await one('select * from public.species_wants where list_id=$1 and dex_number=25', [listId]);
  const mirrored = await speciesWant(listId, '25');
  assert.deepEqual([mirrored.mode, mirrored.quantity, Number(mirrored.version), Number(mirrored.quantity_version), mirrored.finish_id],
   [modeOf(species.priority), species.quantity, Number(species.version), Number(species.quantity_version), null]);
  const exact = await one("select * from public.exact_card_wants where list_id=$1 and card_id='audit-1'", [listId]);
  const exactMirror = await one('select * from wishlist.want where list_id=$1 and card_id=$2', [listId, await cardId('audit-1')]);
  assert.deepEqual([exactMirror.mode, exactMirror.quantity, Number(exactMirror.version), exactMirror.finish_id, exactMirror.target_kind],
   [modeOf(exact.priority), exact.quantity, Number(exact.version), null, 'card']);

  const find = await one('select * from public.hunt_finds order by created_at limit 1');
  const findMirror = await one('select f.*, s.code from wishlist.find f left join catalog.subject s on s.id=f.subject_id where f.id=$1', [find.id]);
  assert.deepEqual([findMirror.status, findMirror.feedback, findMirror.finder_name, findMirror.list_id, findMirror.code],
   [find.status, find.feedback, find.finder_name, find.list_id, find.target_kind === 'species' ? String(find.dex_number) : null]);
  assert.notEqual(findMirror.want_id, null);
  assert.equal((await one("select count(*)::int n from wishlist.operation where kind like 'legacy:%'")).n, checks['receipts'].legacy);

  const before = await many('select id from wishlist.want order by id');
  await sync();
  assert.deepEqual(await many('select id from wishlist.want order by id'), before);
  await assertReconciled();

  // Receipts of deleted lists or users, and repeated operation IDs, can never be migrated; they are reported as explained.
  const ghostList = randomUUID(), ghostUser = randomUUID(), repeated = randomUUID(), base = (await assertReconciled())['receipts'];
  const receipt = (op, list, user, dex = 1) => admin.query(`insert into private.species_want_operations(operation_id,list_id,dex_number,requested_priority,expected_version,resulting_priority,resulting_version,created_by)
   values($1,$2,$3,'red',0,'red',1,$4)`, [op, list, dex, user]);
  await receipt(randomUUID(), ghostList, alice);
  await receipt(randomUUID(), listId, ghostUser);
  await receipt(repeated, listId, alice, 2);
  await admin.query(`insert into private.species_quantity_operations(operation_id,list_id,dex_number,quantity_delta,resulting_priority,resulting_quantity,resulting_version,resulting_quantity_version,created_by)
   values($1,$2,3,1,'red',1,1,1,$3)`, [repeated, listId, alice]);
  await sync();
  const orphans = (await assertReconciled())['receipts'];
  assert.deepEqual([orphans.legacy - base.legacy, orphans.migrated - base.migrated, orphans.exceptions - base.exceptions], [4, 1, 3]);
  await admin.query('delete from private.species_want_operations where operation_id=$1 or list_id=$2 or created_by=$3', [repeated, ghostList, ghostUser]);
  await admin.query('delete from private.species_quantity_operations where operation_id=$1', [repeated]);
  await admin.query('delete from wishlist.operation where operation_id=$1', [repeated]);
  await sync();
  assert.deepEqual(await assertReconciled().then(c => c['receipts']), base);
 });

 await check('the mirror follows legacy edits, including removals, and keeps collect wants', async () => {
  await admin.query('update public.species_wants set quantity=quantity+3, version=version+2, quantity_version=quantity_version+1 where list_id=$1 and dex_number=25', [listId]);
  await sync();
  const legacy = await one('select * from public.species_wants where list_id=$1 and dex_number=25', [listId]);
  const mirrored = await speciesWant(listId, '25');
  assert.deepEqual([mirrored.quantity, Number(mirrored.version), Number(mirrored.quantity_version)], [legacy.quantity, Number(legacy.version), Number(legacy.quantity_version)]);
  await admin.query("insert into public.species_wants(list_id,dex_number,priority,quantity,version) values($1,501,'orange',2,1)", [listId]);
  await sync();
  assert.equal((await speciesWant(listId, '501')).mode, 'upgrade');
  assert.equal((await one("select name from catalog.subject where code='501' and kind='species'")).name, 'Pokémon #501');
  await admin.query('delete from public.species_wants where list_id=$1 and dex_number=501', [listId]);
  await sync();
  assert.equal(await speciesWant(listId, '501'), undefined);
  // A collect want on a subject the legacy list does not want has no legacy equivalent and survives the mirror.
  const subject = (await one("select id from catalog.subject where code='502' and kind='species'") ?? await one("insert into catalog.subject(game_id,kind,code,sort_key,name) values('pokemon','species','502',502,'Test species') returning id")).id;
  await admin.query("insert into wishlist.want(list_id,mode,target_kind,subject_id,quantity) values($1,'collect','subject',$2,0)", [listId, subject]);
  await sync();
  assert.equal((await speciesWant(listId, '502')).mode, 'collect');
  await admin.query("delete from wishlist.want where list_id=$1 and subject_id=$2", [listId, subject]);
  await assertReconciled();
 });

 await check('rows that cannot be represented are reported with their quantities instead of being dropped', async () => {
  await admin.query(`insert into public.exact_card_wants(list_id,card_id,set_id,collector_number,card_name,language,variant,priority,quantity) values
   ($1,'ghost-1','ghost','1','Ghost','en','standard','red',3),
   ($1,'audit-2','audit','2','Example','en','sparkle','orange',2),
   ($1,'audit-2','audit','2','Example','en','reverse','orange',4)`, [listId]);
  await sync();
  const checks = await assertReconciled();
  assert.equal(checks['card wants'].exceptions, 2); assert.equal(checks['card want quantity'].exceptions, 5);
  const cardWantExceptions = async () => (await report()).exceptions.filter(e => e.kind === 'card-want');
  assert.deepEqual((await cardWantExceptions()).map(e => e.reason).sort(), ['Card is not in the catalogue for this language', 'Unknown finish sparkle']);
  // A wanted finish the catalogue does not list stays representable as an unlisted finish.
  const reverse = await one(`select cf.listed from wishlist.want w join catalog.card_finish cf on cf.card_id=w.card_id and cf.finish_id=w.finish_id
   where w.list_id=$1 and w.card_id=$2`, [listId, await cardId('audit-2')]);
  assert.equal(reverse.listed, false);
  await admin.query("delete from public.exact_card_wants where list_id=$1 and card_id in ('ghost-1','audit-2') and variant<>'standard'", [listId]);
  await admin.query("delete from public.exact_card_wants where list_id=$1 and card_id='ghost-1'", [listId]);
  await sync();
  assert.deepEqual(await cardWantExceptions(), []);
 });

 await check('Lorcana inventories become collections once their cards exist in the catalogue', async () => {
  const legacy = await one('select revision, entries from private.lorcana_inventory where list_id=$1', [listId]);
  assert(legacy.entries.length > 0);
  await sync();
  const before = await assertReconciled();
  assert.equal(before['lorcana copies'].migrated, 0);
  assert.equal(before['lorcana copies'].exceptions, before['lorcana copies'].legacy);
  const link = await one('select li.collection_id from collection.legacy_inventory li where li.list_id=$1', [listId]);
  assert.equal((await one('select collection_id from wishlist.list where id=$1', [listId])).collection_id, link.collection_id);
  assert.deepEqual(await many('select user_id, permission from collection.member where collection_id=$1 order by user_id', [link.collection_id]),
   await many('select user_id, permission from public.list_members where list_id=$1 order by user_id', [listId]));

  const ids = [...new Set(legacy.entries.map(e => e.cardId.split(':').at(-1)))];
  const cards = ids.map(id => ({externalId: id, collectorNumber: id, name: 'Card ' + id, rarity: 'Common', finishes: ['normal', 'foil'], aliases: ['lorcana:lorcanajson:en:' + id]}));
  await actor(alice, 'select public.catalog_import_set($1,$2,$3,$4,$5,$6)', ['lorcana', 'lorcanajson', 'en', JSON.stringify({externalId: '99', code: '99', name: 'Mirror test set'}), JSON.stringify(cards), ids]);
  await sync();
  const after = await assertReconciled();
  assert.deepEqual([after['lorcana copies'].migrated, after['lorcana copies'].exceptions], [after['lorcana copies'].legacy, 0]);
  const items = await many(`select c.external_id, f.code, i.quantity from collection.item i join catalog.card c on c.id=i.card_id join catalog.finish f on f.id=i.finish_id
   where i.collection_id=$1 order by 1, 2`, [link.collection_id]);
  assert.deepEqual(items, legacy.entries.map(e => ({external_id: e.cardId.split(':').at(-1), code: e.variant, quantity: e.quantity}))
   .sort((a, b) => (a.external_id + a.code).localeCompare(b.external_id + b.code)));
  assert.equal(Number((await one('select revision from collection.collection where id=$1', [link.collection_id])).revision), Number(legacy.revision));

  // A newer legacy revision is copied again.
  await admin.query('update private.lorcana_inventory set revision=revision+1, entries=$2 where list_id=$1', [listId, JSON.stringify([{cardId: 'lorcana:lorcanajson:en:' + ids[0], variant: 'foil', quantity: 7}])]);
  await sync();
  assert.deepEqual(await many('select i.quantity, f.code from collection.item i join catalog.finish f on f.id=i.finish_id where i.collection_id=$1', [link.collection_id]), [{quantity: 7, code: 'foil'}]);
  await assertReconciled();
  assert.equal((await one("select count(*)::int n from collection.operation where kind='legacy:lorcana-save'")).n,
   (await one('select count(*)::int n from private.lorcana_inventory_operations where list_id=$1', [listId])).n);
 });

 await check('mirror tables are private and the mirror stops at cut-over', async () => {
  for (const table of ['wishlist.list', 'wishlist.want', 'wishlist.find', 'wishlist.operation', 'collection.collection', 'collection.item', 'collection.member']) {
   await assert.rejects(actor(alice, `select * from ${table}`), {code: '42501'}, table);
  }
  await assert.rejects(actor(null, 'select public.wishlist_reconciliation()', [], 'anon'), {code: '42501'});
  await admin.query("insert into wishlist.migration_state(key, value) values ('cutover', '{}')");
  await assert.rejects(sync(), /cut-over/);
  assert.equal((await report()).cutover, true);
  await admin.query("delete from wishlist.migration_state where key='cutover'");
  await sync();
 });
}
