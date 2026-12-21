import test from 'node:test';
import assert from 'node:assert/strict';
import {createSharingLoader} from '../list-sharing.js';
import {fixture} from './sync-fixture.js';

function observe(f){
 const errors=[],changes=[],pending=[];let calls=0;
 f.adapter.listSharing=async()=>{calls++;return [{email:'owner@example.test'}]};
 const loader=createSharingLoader({
  getContext:()=>({userId:f.engine.snapshot.user?.id,listId:f.engine.snapshot.list?.listId,canManage:f.engine.snapshot.canManageList&&f.engine.canManageList()}),
  fetchRows:()=>f.engine.listSharing(),onChange:value=>changes.push(value),onError:error=>errors.push(error)
 });
 f.engine.onState=()=>pending.push(loader.refresh());
 return {loader,errors,changes,get calls(){return calls},settled:()=>Promise.all(pending)};
}

test('cached phone startup skips member requests and reconnect loads the same list',async()=>{
 const seed=fixture();await seed.engine.start();
 const f=fixture({storage:seed.storage,adapter:seed.adapter});f.offline();const view=observe(f);
 await f.engine.start();await view.settled();
 assert.equal(f.engine.snapshot.mode,'offline');assert.equal(f.engine.snapshot.canManageList,false);
 assert.equal(view.calls,0);assert.deepEqual(view.errors,[]);
 await assert.rejects(f.engine.listSharing(),/Connect as a list owner/);
 f.online();await f.engine.retry();await view.settled();
 assert.equal(f.engine.snapshot.canManageList,true);assert.equal(view.calls,1);
 assert.equal(view.changes.at(-1).rows.length,1);
});

test('backend outage while navigator is online defers members until verified recovery',async()=>{
 const f=fixture(),view=observe(f);await f.engine.start();await view.settled();assert.equal(view.calls,1);
 f.adapter.network=false;await f.engine.retry();await view.settled();
 assert.equal(f.engine.snapshot.online,true);assert.equal(f.engine.cached,true);
 assert.equal(view.calls,1);assert.deepEqual(view.changes.at(-1).rows,[]);
 f.adapter.network=true;await f.engine.retry();await view.settled();
 assert.equal(view.calls,2);assert.deepEqual(view.errors,[]);
});

test('viewer and signed-out states never request owner-only members',async()=>{
 const f=fixture();f.adapter.memberships[0].permission='viewer';const view=observe(f);
 await f.engine.start();await view.settled();assert.equal(view.calls,0);
 await f.engine.useSession(null);await view.settled();assert.equal(view.calls,0);
 assert.equal(f.engine.snapshot.canManageList,false);
});

test('late sharing responses and errors are discarded after account or access changes',async()=>{
 for(const fail of [false,true]){
  let context={userId:'alice',listId:'one',canManage:true},finish;
  const changes=[],errors=[];
  const loader=createSharingLoader({getContext:()=>context,fetchRows:()=>new Promise((resolve,reject)=>{finish=fail?reject:resolve}),onChange:v=>changes.push(v),onError:e=>errors.push(e)});
  const old=loader.refresh();context={userId:'bob',listId:'one',canManage:false};await loader.refresh();
  finish(fail?Error('Old request'):['Private member']);await old;
  assert.deepEqual(errors,[]);assert.deepEqual(changes.at(-1),{rows:[],loading:false});
 }
});

test('real failures remain visible and duplicate refreshes share an in-flight request',async()=>{
 let finish,calls=0;const errors=[];
 const loader=createSharingLoader({getContext:()=>({userId:'alice',listId:'one',canManage:true}),
  fetchRows:()=>{calls++;return new Promise((resolve,reject)=>{finish=reject})},onChange:()=>{},onError:e=>errors.push(e.message)});
 const first=loader.refresh();await loader.refresh(true);assert.equal(calls,1);
 finish(Error('Server unavailable'));await first;assert.deepEqual(errors,['Server unavailable']);
 await loader.refresh();assert.equal(calls,1);
 const retry=loader.refresh(true);assert.equal(calls,2);finish(Error('Retry failed'));await retry;
});
