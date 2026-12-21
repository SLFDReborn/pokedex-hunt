import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
export async function testLorcana({admin,actor,check,alice,bob,claire,outsider,listId}) {
 // The prior final-owner race deliberately demotes one of these owners.
 await admin.query("update public.list_members set permission='owner' where list_id=$1 and user_id in ($2,$3)",[listId,alice,claire]);
 const read=async user=>(await actor(user,'select public.get_lorcana_inventory($1) data',[listId]))[0].data;
 const save=async(user,revision,entries,id=randomUUID())=>(await actor(user,'select public.save_lorcana_inventory($1,$2,$3,$4) data',[listId,revision,id,JSON.stringify(entries)]))[0].data;
 const regular={cardId:'lorcana:lorcanajson:en:2735',variant:'normal',quantity:3};
 const foil={...regular,variant:'foil',quantity:1};
 await check('Lorcana inventory honors owners/viewers and remains private',async()=>{
  assert.deepEqual(await read(alice),{revision:0,entries:[]});
  assert.deepEqual(await read(bob),{revision:0,entries:[]});
  await assert.rejects(read(outsider),{code:'42501'});
  await assert.rejects(save(bob,0,[regular]),{code:'42501'});
  await assert.rejects(actor(null,'select public.get_lorcana_inventory($1)',[listId],'anon'),{code:'42501'});
  await assert.rejects(actor(alice,'select * from private.lorcana_inventory'),{code:'42501'});
  assert.equal((await save(alice,0,[regular,foil])).revision,1);
  assert.deepEqual((await read(bob)).entries,[regular,foil]);
 });
 await check('Lorcana writes are atomic, retry safe and reject stale edits',async()=>{
  const operation=randomUUID(),entries=[{...regular,quantity:4},foil];
  const requests=await Promise.all([save(alice,1,entries,operation),save(alice,1,entries,operation)]);
  assert(requests.every(r=>r.revision===2));
  await assert.rejects(save(alice,1,[regular],operation),/different edit/);
  await assert.rejects(save(alice,1,[regular]),{code:'40001'});
  await save(claire,2,[{...regular,quantity:5},foil]);
  assert.equal((await save(alice,1,entries,operation)).revision,3);
  const concurrent=await Promise.allSettled([save(alice,3,[regular]),save(claire,3,[foil])]);
  assert.equal(concurrent.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(concurrent.filter(r=>r.status==='rejected'&&r.reason.code==='40001').length,1);
  const before=await read(alice);
  for(const rows of [[regular,regular],[{...regular,cardId:'sv01-1'}],[{...regular,variant:'rainbow'}],[{...regular,quantity:-1}],[{...regular,quantity:1.5}],[{...regular,quantity:10000}],[{...regular,quantity:'3'}],[regular,{...foil,quantity:null}]])await assert.rejects(save(alice,before.revision,rows));
  assert.deepEqual(await read(alice),before);
 });
 await check('Lorcana inventory never changes Pokemon wants and revoked membership blocks reads/replays',async()=>{
  const before=(await admin.query('select row_to_json(w) data from public.species_wants w where list_id=$1 order by dex_number',[listId])).rows;
  const snapshot=await read(alice),operation=randomUUID();
  await save(claire,snapshot.revision,[regular,foil],operation);
  await admin.query("update public.list_members set permission='viewer' where list_id=$1 and user_id=$2",[listId,claire]);
  await assert.rejects(save(claire,snapshot.revision,[regular,foil],operation),{code:'42501'});
  await admin.query("update public.list_members set permission='owner' where list_id=$1 and user_id=$2",[listId,claire]);
  await admin.query('delete from public.list_members where list_id=$1 and user_id=$2',[listId,bob]);
  await assert.rejects(read(bob),{code:'42501'});
  await admin.query("insert into public.list_members(list_id,user_id,permission) values($1,$2,'viewer')",[listId,bob]);
  assert.deepEqual((await admin.query('select row_to_json(w) data from public.species_wants w where list_id=$1 order by dex_number',[listId])).rows,before);
 });
}
