import test from 'node:test';
import assert from 'node:assert/strict';
import {loadSyncState,SYNC_STATE_KEY,SyncEngine,diffWants,mergePreview,rowsToRemote} from '../sync-core.js';

class MemoryStorage {
 removeItem(key){this.values.delete(key)}
 get length(){return this.values.size}
 key(index){return [...this.values.keys()][index]??null}

 constructor(seed={}){this.values=new Map(Object.entries(seed))}
 getItem(key){return this.values.has(key)?this.values.get(key):null}
 setItem(key,value){this.values.set(key,String(value))}
}

class FakeAdapter{
 constructor(rows=[]){
  this.session={user:{id:'user-1',email:'david@example.test'}};this.rows=new Map(rows.map(row=>[row.dex_number,{...row}]));this.operations=new Map();this.failAfterApply=false;this.failure=null;
 }
 onAuthStateChange(callback){this.authCallback=callback}
 async getSession(){return this.session}
 async listMemberships(){return [{listId:'list-1',name:'David & Arwen',permission:'owner'}]}
 async fetchWants(){return [...this.rows.values()].map(row=>({...row}))}
 async signIn(){}
 async signOut(){}
 async applyOperation(operation){
  if(this.failure)throw this.failure;
  if(this.operations.has(operation.operationId))return {...this.operations.get(operation.operationId)};
  const current=this.rows.get(operation.dexNumber),version=current?.version||0;
  if(version!==operation.baseVersion){const error=Error('Want version conflict');error.code='40001';error.conflict=true;throw error}
  const result={dex_number:operation.dexNumber,priority:operation.priority,version:version+1,updated_at:new Date().toISOString()};
  this.rows.set(operation.dexNumber,{...result});this.operations.set(operation.operationId,result);
  if(this.failAfterApply){this.failAfterApply=false;throw Error('Connection lost after response')}
  return {...result};
 }
}

const linkedState=()=>JSON.stringify({version:1,pending:[],linked:{'user-1:list-1':{linkedAt:'2026-01-01T00:00:00.000Z'}},selected:{'user-1':'list-1'}});
let fixtureNumber=0;
function engineFixture({adapter=new FakeAdapter(),storage=new MemoryStorage({[SYNC_STATE_KEY]:linkedState()}),online=()=>true,wants={}}={}){
 let local={...wants},sequence=0,state;const prefix=++fixtureNumber;
 const engine=new SyncEngine({adapter,storage,online,getLocalWants:()=>local,writeLocalWants:next=>{local={...next}},onState:next=>{state=next},uuid:()=>`00000000-0000-4000-8000-${String(prefix*1000+(++sequence)).padStart(12,'0')}`});
 return {engine,storage,adapter,get local(){return local},setLocal(next){local={...next}},get state(){return state}};
}

test('diffs are per species and replace emits explicit tombstones',()=>{
 assert.deepEqual(diffWants({25:'red',100:'orange'},{25:'orange',101:'red'}),[
  {dexNumber:25,priority:'orange'},{dexNumber:100,priority:null},{dexNumber:101,priority:'red'}
 ]);
});

test('first-connect merge preview explains red priority collisions',()=>{
 assert.deepEqual(mergePreview({25:'red',100:'orange'},{25:'orange',100:'red',101:'orange'}),{
  localCount:2,sharedCount:3,mergedCount:3,added:0,collisions:2,localRedWins:1,sharedRedWins:1,merged:{25:'red',100:'red',101:'orange'}
 });
});

test('remote rows retain tombstone versions but hide collected wants',()=>{
 assert.deepEqual(rowsToRemote([{dex_number:25,priority:null,quantity:0,version:4,quantity_version:2},{dex_number:100,priority:'red',quantity:3,version:2,quantity_version:4}]),{wants:{100:'red'},versions:{25:4,100:2},quantities:{25:0,100:3},quantityVersions:{25:2,100:4}});
});

test('offline changes survive reload and sync on reconnect',async()=>{
 let connected=true;const adapter=new FakeAdapter([{dex_number:25,priority:'red',version:1}]),storage=new MemoryStorage({[SYNC_STATE_KEY]:linkedState()});
 const first=engineFixture({adapter,storage,online:()=>connected,wants:{25:'red'}});await first.engine.start();connected=false;first.setLocal({25:'red',100:'orange'});first.engine.localChanged({25:'red'},first.local);
 assert.equal(loadSyncState(storage).pending.length,1);
 connected=true;const second=engineFixture({adapter,storage,online:()=>connected,wants:first.local});await second.engine.start();
 assert.equal(adapter.rows.get(100).priority,'orange');assert.equal(loadSyncState(storage).pending.length,0);assert.deepEqual(second.local,{25:'red',100:'orange'});
});

test('independent edits from two devices both survive',async()=>{
 const adapter=new FakeAdapter(),a=engineFixture({adapter}),b=engineFixture({adapter});await a.engine.start();await b.engine.start();
 a.setLocal({25:'red'});a.engine.localChanged({},a.local);await a.engine.flush();
 b.setLocal({100:'orange'});b.engine.localChanged({},b.local);await b.engine.flush();
 assert.equal(adapter.rows.get(25).priority,'red');assert.equal(adapter.rows.get(100).priority,'orange');
});

test('a stale queued edit cannot revive a want collected elsewhere',async()=>{
 let bOnline=true;const adapter=new FakeAdapter([{dex_number:25,priority:'red',version:1}]),a=engineFixture({adapter,wants:{25:'red'}}),b=engineFixture({adapter,wants:{25:'red'},online:()=>bOnline});await a.engine.start();await b.engine.start();
 bOnline=false;b.setLocal({25:'orange'});b.engine.localChanged({25:'red'},b.local);
 a.setLocal({});a.engine.localChanged({25:'red'},{});await a.engine.flush();assert.equal(adapter.rows.get(25).priority,null);
 bOnline=true;await b.engine.refresh();assert.equal(adapter.rows.get(25).priority,null);assert.deepEqual(b.local,{});assert.match(b.state.message,/newer shared priority won/);
});

test('retry after a lost response is idempotent',async()=>{
 const adapter=new FakeAdapter(),fixture=engineFixture({adapter});await fixture.engine.start();adapter.failAfterApply=true;
 fixture.setLocal({25:'red'});fixture.engine.localChanged({},fixture.local);await fixture.engine.flush();
 assert.equal(adapter.rows.get(25).version,1);assert.equal(loadSyncState(fixture.storage).pending.length,1);
 await fixture.engine.flush();assert.equal(adapter.rows.get(25).version,1);assert.equal(loadSyncState(fixture.storage).pending.length,0);
});

test('unavailable backend keeps pending writes durable',async()=>{
 const adapter=new FakeAdapter(),fixture=engineFixture({adapter});await fixture.engine.start();adapter.failure=Error('Backend unavailable');
 fixture.setLocal({25:'red'});fixture.engine.localChanged({},fixture.local);await fixture.engine.flush();
 assert.equal(loadSyncState(fixture.storage).pending.length,1);assert.match(fixture.state.message,/saved changes remain/);
});

test('rejected shared access keeps pending writes bound to the shared list',async()=>{
 const adapter=new FakeAdapter(),fixture=engineFixture({adapter});await fixture.engine.start();const error=Error('JWT expired');error.status=401;error.unauthorized=true;adapter.failure=error;
 fixture.setLocal({25:'red'});fixture.engine.localChanged({},fixture.local);await fixture.engine.flush();
 const [operation]=loadSyncState(fixture.storage).pending;assert.equal(operation.userId,'user-1');assert.equal(operation.listId,'list-1');assert.equal(fixture.state.mode,'error');
});

test('an in-flight response cannot cross a sign-out boundary',async()=>{
 const adapter=new FakeAdapter(),realApply=adapter.applyOperation.bind(adapter);let release,started;
 const gate=new Promise(resolve=>{release=resolve}),began=new Promise(resolve=>{started=resolve});
 adapter.applyOperation=async operation=>{started();await gate;return realApply(operation)};
 const fixture=engineFixture({adapter});await fixture.engine.start();fixture.setLocal({25:'red'});fixture.engine.localChanged({},fixture.local);await began;
 const inFlight=fixture.engine.flushPromise;await fixture.engine.useSession(null);release();await inFlight;
 const state=loadSyncState(fixture.storage);const operation=state.receipts[0].operation;
 assert.equal(state.pending.length,0);assert.equal(operation.userId,'user-1');assert.equal(operation.listId,'list-1');assert.equal(fixture.state.mode,'signed-out');assert.equal(adapter.rows.get(25).priority,'red');
});
