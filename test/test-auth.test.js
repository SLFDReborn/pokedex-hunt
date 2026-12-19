import test from 'node:test';
import assert from 'node:assert/strict';
import {signInRestrictedTest} from '../test-auth.js';
import {fixture as syncFixture} from './sync-fixture.js';

function fixture({registered=true,identity=true,loginError=null,session=null,race=false}={}){
 const calls=[];let reads=0;
 return {calls,email:' test@example.test ',password:'test-only-placeholder',
  client:{auth:{getSession:async()=>({data:{session:++reads>1&&race?{}:session}}),setSession:async value=>{calls.push(['promote',value]);return {}}}},
  probe:{auth:{signInWithPassword:async value=>{calls.push(['login',value]);return {data:{session:{access_token:'access',refresh_token:'refresh'}},error:loginError}},
   signOut:async()=>{calls.push(['revoke'])},stopAutoRefresh:()=>calls.push(['stop'])},
   rpc:async()=>({data:{enabled:registered,isTestIdentity:identity}})}
 };
}
test('only an allowlisted test identity is promoted to the application session',async()=>{
 const f=fixture();await signInRestrictedTest(f);
 assert.deepEqual(f.calls.map(c=>c[0]),['login','promote','stop']);
 assert.equal(f.calls[0][1].email,'test@example.test');
 assert.deepEqual(f.calls[1][1],{access_token:'access',refresh_token:'refresh'});
});
test('failed credentials, unregistered identities and the paired Google user never activate sync',async()=>{
 for(const options of [{registered:false},{identity:false},{loginError:Error('Invalid credentials')}]){
  const f=fixture(options);await assert.rejects(signInRestrictedTest(f));
  assert(!f.calls.some(c=>c[0]==='promote'));assert(f.calls.some(c=>c[0]==='revoke'));
 }
});
test('an existing or concurrently signed-in account is not silently replaced',async()=>{
 for(const options of [{session:{}},{race:true}]){
  const f=fixture(options);await assert.rejects(signInRestrictedTest(f),/Sign out|sign out/);
  assert(!f.calls.some(c=>c[0]==='promote'));
 }
});
test('switching identities keeps offline sample edits with their original account and list',async()=>{
 const f=syncFixture();await f.engine.start();f.offline();
 f.engine.localChanged({}, {25:'red'});
 const originalMemberships=f.adapter.memberships;
 f.adapter.session={user:{id:'test-partner'}};
 f.adapter.memberships=[{listId:'partner-list',name:'Partner',permission:'owner',isSample:true}];
 f.online();await f.engine.useSession(f.adapter.session);await f.engine.flush();
 assert.equal(f.adapter.calls.length,0);assert.deepEqual(f.visible.wants,{});
 assert.equal(f.engine.pendingForCurrent().length,0);
 assert.equal(f.engine.store.read().pending[0].userId,'alice');
 assert.equal(f.engine.store.read().pending[0].listId,'one');
 f.adapter.session={user:{id:'alice'}};f.adapter.memberships=originalMemberships;
 await f.engine.useSession(f.adapter.session);await f.engine.flush();
 assert.equal(f.adapter.calls.length,1);assert.equal(f.adapter.calls[0].userId,'alice');
 assert.equal(f.visible.wants[25],'red');
});
