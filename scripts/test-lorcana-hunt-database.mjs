import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function testLorcanaImportPreview({admin, actor, check, alice, bob, outsider, applyPreview}) {
 await applyPreview();
 const one=async(sql,args=[]) => (await admin.query(sql,args)).rows[0];
 const call=async(user,sql,args=[]) => (await actor(user,sql,args))[0].d;
 const card=(await one("select id from catalog.card where provider_id='lorcanajson' and external_id='w1'")).id;
 const made=await call(alice,"select public.collection_create('Import preview','lorcana') d"),collection=made.id;
 const list=(await one('select id from wishlist.list where collection_id=$1',[collection])).id;
 await admin.query("insert into collection.member(collection_id,user_id,permission) values ($1,$2,'viewer')",[collection,bob]);
 const target={kind:'card',id:card};
 const need=await call(alice,'select public.wishlist_set_want($1,$2,$3,0,$4) d',[list,JSON.stringify(target),'need',randomUUID()]);
 await call(alice,'select public.wishlist_adjust_want($1,$2,2,$3,$4) d',[list,JSON.stringify(target),'need',randomUUID()]);
 await call(alice,'select public.collection_adjust_item($1,$2,$3,1,$4) d',[collection,card,'normal',randomUUID()]);
 const revision=(await one('select revision from collection.collection where id=$1',[collection])).revision;
 const preview=(items,user=alice,rev=revision) => call(user,'select public.lorcana_import_preview($1,$2,$3) d',[collection,rev,JSON.stringify(items)]);
 const item=quantity => ({cardId:card,finish:'normal',quantity});
 const stock=async() => (await one("select to_jsonb(i) data from collection.item i where collection_id=$1 and card_id=$2",[collection,card])).data;

 await check('exact import preview identifies full, partial and lost coverage without saving stock or receipts',async()=>{
  for(const enabled of [false,true]){
   await admin.query("update collection.feature set enabled=$1 where key='reservations'",[enabled]);
   const before=await stock(),operations=(await one('select count(*) n from collection.operation where collection_id=$1',[collection])).n;
   const result=await preview([item(3)]);
   assert.equal(result.needs.length,1);
   assert.deepEqual([result.needs[0].wantId,result.needs[0].beforeCovered,result.needs[0].afterCovered,result.needs[0].newlyCovered],[need.id,1,3,true]);
   assert.deepEqual(await stock(),before);
   assert.equal((await one('select revision from collection.collection where id=$1',[collection])).revision,revision);
   assert.equal((await one('select count(*) n from collection.operation where collection_id=$1',[collection])).n,operations);
   assert.equal((await one('select completed_at from wishlist.want where id=$1',[need.id])).completed_at,null);
   assert.equal((await preview([item(2)])).needs[0].newlyCovered,false);
   assert.equal((await preview([item(0)])).needs[0].afterCovered,0);
   assert.deepEqual((await preview([item(1)])).needs,[]);
  }
 });
 await check('exact import preview shares copies with competing Needs and active binder slots',async()=>{
  const subject=(await one("select id from catalog.subject where kind='character' and code='tmickey'")).id;
  await call(alice,'select public.wishlist_set_want($1,$2,$3,0,$4) d',[list,JSON.stringify({kind:'subject',id:subject}),'need',randomUUID()]);
  const binder=await call(alice,"select public.collection_binder_create($1,'Priority', '',9,'lorcana',null,$2) d",[collection,randomUUID()]);
  await call(alice,'select public.collection_binder_save($1,$2,$3,$4) d',[binder.id,binder.revision,randomUUID(),
   JSON.stringify({ops:[{op:'add_slot',target,quantity:1,rarityPolicy:'any'}]})]);
  const result=await preview([item(3)]);
  assert(result.needs.filter(row=>row.newlyCovered).length<=1,'at most one standalone Need can be covered after the slot takes a copy');
  assert.equal(result.needs.find(row=>row.wantId===need.id)?.newlyCovered||false,false,'the three-copy Need cannot be covered with only two copies left');
  assert(result.needs.reduce((sum,row)=>sum+row.afterCovered,0)<=2,'standalone Needs share the copies left after the active slot');
  assert.equal((await stock()).quantity,1);
 });
 await check('exact import preview rejects invalid writes, stale revisions, viewers and unrelated users',async()=>{
  await assert.rejects(preview([item(3)],bob),{code:'42501'});
  await assert.rejects(preview([item(3)],outsider),{code:'42501'});
  await assert.rejects(preview([item(3)],alice,Number(revision)+1),{code:'40001'});
  await assert.rejects(preview([item(3),item(3)]),/Duplicate card finish/);
  await assert.rejects(preview([{...item(3),finish:'bogus'}]),/unknown card or finish/);
  await assert.rejects(preview([item(-1)]),/Invalid collection item/);
  assert.equal((await stock()).quantity,1);
 });
 await check('exact import preview respects requested finishes and excludes Completed Needs',async()=>{
  await admin.query("update collection.feature set enabled=false where key='reservations'");
  const foil=await call(alice,'select public.wishlist_set_want($1,$2,$3,0,$4) d',[list,JSON.stringify({...target,finish:'foil'}),'need',randomUUID()]);
  assert(!(await preview([item(3)])).needs.some(row=>row.wantId===foil.id),'regular copies do not cover a foil Need');
  assert.equal((await preview([{cardId:card,finish:'foil',quantity:1}])).needs.find(row=>row.wantId===foil.id).newlyCovered,true);
  await call(alice,'select public.collection_adjust_item($1,$2,$3,1,$4) d',[collection,card,'foil',randomUUID()]);
  await call(alice,"select public.wishlist_set_completed('want',$1,true,$2,$3) d",[foil.id,foil.version,randomUUID()]);
  const current=(await one('select revision from collection.collection where id=$1',[collection])).revision;
  assert(!(await preview([{cardId:card,finish:'foil',quantity:2}],alice,current)).needs.some(row=>row.wantId===foil.id));
 });
 await admin.query('delete from collection.collection where id=$1',[collection]);
 await admin.query("update collection.feature set enabled=false where key='reservations'");
}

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
