import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function testAccounts({admin,actor,check,alice,bob,outsider,listId}){
 const partner=randomUUID(),otherTester=randomUUID(),otherPartner=randomUUID();
 for(const [id,name] of [[partner,'test-partner'],[otherTester,'other-tester'],[otherPartner,'other-partner']])
  await admin.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[id,`${name}@example.test`]);
 const status=async user=>(await actor(user,'select public.test_account_status() data'))[0].data;
 const reset=async(user,run)=>(await actor(user,'select public.reset_test_samples($1) data',[run]))[0].data;
 let current,initial;
 const realBefore=(await admin.query('select row_to_json(w) data from public.species_wants w where list_id=$1 order by dex_number',[listId])).rows;
 await check('test pairing requires operator privileges and a dedicated confirmed identity',async()=>{
  await assert.rejects(actor(alice,'select private.provision_test_pair($1,$2)',[alice,partner]),{code:'42501'});
  await assert.rejects(admin.query('select private.provision_test_pair($1,$2)',[alice,bob]),/new test identity/);
  await admin.query('select private.provision_test_pair($1,$2)',[alice,partner]);
  await assert.rejects(admin.query('select private.provision_test_pair($1,$2)',[partner,outsider]),/already paired/);
  assert.equal((await status(partner)).isTestIdentity,true);assert.equal((await status(alice)).isTestIdentity,false);
  assert.equal((await status(outsider)).enabled,false);
 });
 await check('samples use ordinary reversed memberships and existing catalogue targets',async()=>{
  initial=await status(alice);current=await reset(alice,initial.runId);assert.equal(current.lists.length,2);
  const own=await actor(partner,'select * from public.list_my_lists_v3()');
  assert.equal(own.length,2);assert(own.every(l=>l.is_sample));
  assert.deepEqual(own.map(l=>l.permission).sort(),['owner','viewer']);
  for(const list of current.lists){
   const [want]=await actor(partner,'select * from public.species_wants where list_id=$1',[list.listId]);assert.equal(want.quantity,2);
   const [exact]=await actor(partner,'select * from public.exact_card_wants where list_id=$1',[list.listId]);assert.equal(exact.quantity,2);assert.equal(exact.priority,'orange');
  }
 });
 await check('sample isolation covers reads, resets, creation, sharing and final owners',async()=>{
  const owned=current.lists.find(l=>l.marker==='TST').listId;
  assert.equal((await actor(outsider,'select * from public.species_wants where list_id=$1',[owned])).length,0);
  await assert.rejects(actor(null,'select public.test_account_status()',[],'anon'),{code:'42501'});
  await assert.rejects(actor(outsider,'select public.reset_test_samples($1)',[current.runId]),{code:'42501'});
  await assert.rejects(actor(partner,"select * from public.create_family_list('Real list','BAD')"),{code:'42501'});
  await assert.rejects(actor(alice,"select * from public.invite_list_member($1,'test-partner@example.test','viewer')",[listId]),{code:'42501'});
  await assert.rejects(actor(alice,"select * from public.invite_list_member($1,'outsider@example.test','viewer')",[owned]),{code:'42501'});
  await assert.rejects(actor(alice,"select * from public.invite_list_member($1,'unknown@example.test','viewer')",[owned]),{code:'42501'});
  await assert.rejects(actor(partner,"select * from public.adjust_species_want_quantity($1,25,1,'red',$2)",[owned,randomUUID()]),{code:'42501'});
  await assert.rejects(actor(alice,'select public.remove_list_member($1,$2)',[owned,alice]));
  await actor(alice,"select public.rename_family_list($1,'Renamed sample','TST')",[owned]);
  assert.equal((await actor(alice,'select name from public.shopping_lists where id=$1',[owned]))[0].name,'[TEST] Renamed sample');
 });
 await check('both sample identities submit, review, decline and receive feedback through normal RPCs',async()=>{
  for(const list of current.lists){
   const owner=list.marker==='TST'?alice:partner,viewer=owner===alice?partner:alice;
   const [want]=await actor(viewer,'select * from public.species_wants where list_id=$1',[list.listId]);
   for(const kind of ['species','exact']){
    const id=randomUUID(),decision=kind==='species'?'accepted':'declined';
    await actor(viewer,'select public.submit_hunt_find($1,$2,$3,$4,$5)',[id,list.listId,list.cardId,kind,kind==='species'?want.dex_number:0]);
    const inbox=(await actor(owner,'select public.hunt_find_inbox() data'))[0].data;assert(inbox.items.some(i=>i.id===id));
    await actor(owner,'select public.review_hunt_find($1,$2,$3)',[id,decision,'Sample feedback']);
    const feedback=(await actor(viewer,'select public.hunt_find_inbox() data'))[0].data;assert(feedback.items.some(i=>i.id===id&&i.feedback==='Sample feedback'));
    await actor(viewer,'select public.read_hunt_find_feedback($1)',[id]);
   }
   assert.equal((await actor(owner,'select quantity from public.species_wants where list_id=$1',[list.listId]))[0].quantity,1);
   assert.equal((await actor(owner,'select quantity from public.exact_card_wants where list_id=$1',[list.listId]))[0].quantity,2);
  }
 });
 await check('concurrent reset is atomic, changes IDs and rejects old writes without touching real data',async()=>{
  const oldIds=current.lists.map(l=>l.listId),run=current.runId;
  const results=await Promise.allSettled([reset(alice,run),reset(partner,run)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.code,'40001');
  current=await status(alice);assert(current.lists.every(l=>!oldIds.includes(l.listId)));
  assert.equal((await admin.query('select * from public.hunt_finds where list_id=any($1::uuid[])',[oldIds])).rows.length,0);
  await assert.rejects(actor(alice,"select * from public.adjust_species_want_quantity($1,25,1,'red',$2)",[oldIds[0],randomUUID()]),{code:'42501'});
  assert.deepEqual((await admin.query('select row_to_json(w) data from public.species_wants w where list_id=$1 order by dex_number',[listId])).rows,realBefore);
  assert.equal((await actor(partner,'select quantity from public.species_wants')).every(w=>w.quantity===2),true);
 });
 await check('each tester pair resets only its own samples',async()=>{
  await admin.query('select private.provision_test_pair($1,$2)',[otherTester,otherPartner]);
  const other=await reset(otherTester,(await status(otherTester)).runId);
  await assert.rejects(reset(otherTester,current.runId),{code:'40001'});
  current=await reset(alice,current.runId);
  assert.deepEqual((await status(otherTester)).lists,other.lists);
  assert.equal((await actor(otherPartner,'select * from public.species_wants where list_id=$1',[current.lists[0].listId])).length,0);
 });
 await check('missing catalogue and revoked pair fail without destroying existing samples',async()=>{
  await admin.query("update public.catalogue_cards set data=jsonb_set(data,'{sourceListed}','false')");
  await assert.rejects(reset(partner,current.runId),/Import an English/);
  assert.deepEqual(await status(alice),current);
  await admin.query('update private.test_pairs set active=false where tester_id=$1',[alice]);
  await assert.rejects(reset(partner,current.runId),{code:'42501'});assert.equal((await status(partner)).enabled,false);
  await assert.rejects(actor(alice,"select * from public.invite_list_member($1,'test-partner@example.test','viewer')",[listId]),{code:'42501'});
 });
}
