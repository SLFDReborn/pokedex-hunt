import test from 'node:test';
import assert from 'node:assert/strict';
import {setupLorcana} from '../lorcana.js';
import {storeInventorySnapshot,inventoryStorageKey} from '../lorcana-storage.js';

const flush=async()=>{for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));};
const ID1='11111111-1111-4111-8111-111111111111',ID2='22222222-2222-4222-8222-222222222222';
const COL_A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',COL_B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',COL_C='cccccccc-cccc-4ccc-8ccc-cccccccccccc',COL_N='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const cards=[
 {id:ID1,externalId:'1',name:'Ariel',setCode:'1',setName:'First',number:'1',identifier:'1/204',image:null,rarity:'Rare',ink:['Amber'],finishes:['normal','foil'],dreamborn:'1/1',sourceListed:true},
 {id:ID2,externalId:'2',name:'Belle',setCode:'1',setName:'First',number:'2',identifier:'2/204',image:null,rarity:'Common',ink:['Amber','Steel'],finishes:['normal'],dreamborn:'1/2',sourceListed:true}];
const collections=[{id:COL_A,name:'A',permission:'owner',revision:1},{id:COL_B,name:'B',permission:'owner',revision:2},{id:COL_C,name:'C',permission:'viewer',revision:3}];

// A minimal browser: nodes keep what the controller sets, globals are restored after the test.
function harness(t,{account,handlers={},wishlist=null}={}){
 const nodes=new Map(),events=new Map(),values=new Map(),calls=[],pending=[],downloads=[],snapshotCache=new Map();
 const node=id=>{
  if(!nodes.has(id))nodes.set(id,{value:'',textContent:'',innerHTML:'',hidden:false,disabled:false,open:false,files:[],children:[],
   addEventListener(name,fn){this[name]=fn;},replaceChildren(...items){this.innerHTML='';this.children=items;},append(...items){this.children.push(...items);},
   showModal(){this.open=true;},close(){this.open=false;},setAttribute(){}});
  return nodes.get(id);
 };
 const originals=new Map();
 const setGlobal=(key,value)=>{originals.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});};
 t.after(()=>{for(const [key,descriptor] of originals){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}});
 const storage={getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};
 setGlobal('document',{getElementById:node,createElement:()=>({children:[],style:{},setAttribute(){},append(...items){this.children.push(...items);},click(){}})});
 setGlobal('window',{addEventListener:(name,fn)=>events.set(name,fn)});
 setGlobal('navigator',{onLine:true,locks:{request:(key,fn)=>Promise.resolve().then(fn)}});
 setGlobal('localStorage',storage);
 setGlobal('URL',Object.assign(function(){},{createObjectURL:blob=>{downloads.push(blob);return 'blob:test';},revokeObjectURL(){}}));
 setGlobal('confirm',()=>true);
 const state={account};
 const defaults={
  collection_claim_invites:()=>0,collection_list_mine:()=>collections,catalog_cards_by_ids:()=>[],
  catalog_info:()=>({revisions:[{game:'lorcana',language:'en',revision:5}]}),
  catalog_snapshot:()=>({game:'lorcana',language:'en',revision:5,generatedOn:'2026-12-21T10:00:00Z',cards})};
 const rpc=(name,args)=>{
  calls.push([name,args]);
  const handler=handlers[name]||defaults[name];
  if(!handler)return new Promise((resolve,reject)=>pending.push({name,args,resolve,reject}));
  try{return Promise.resolve(handler(args));}catch(error){return Promise.reject(error);}
 };
 const store={read:async key=>snapshotCache.get(key)||null,write:async(key,value)=>{snapshotCache.set(key,value);}};
 const detail={view:null,open(view){this.view=view;},update(view){this.view=view;}};
 const controller=setupLorcana({getAccount:()=>state.account,notify:()=>{},rpc,store,cardDetail:detail,wishlist});
 const names=n=>calls.filter(c=>c[0]===n);
 return {node,events,storage,calls,pending,downloads,state,controller,names,snapshotCache,setGlobal,detail};
}
// Copies change in the card popup: open the card, then use the view the controller handed to the popup.
const openCard=(h,id)=>h.node('lorcanaGrid').click({target:{closest:()=>({dataset:{lorcanaCard:id}})}});
const adjust=async(h,id,variant,delta)=>{openCard(h,id);await h.detail.view.adjust(variant,delta);await flush();};

test('database badges and product filters use Hunt remaining quantities and clear on account change',async t=>{
 let wanted=true;
 const h=harness(t,{account:{userId:'decks'},wishlist:{load:async()=>[],add:async()=>{}},handlers:{
  collection_get:()=>({id:COL_A,revision:1,items:[{cardId:ID1,finish:'normal',quantity:1}]}),
  accounts_claim_invites:()=>0,
  wishlist_list_mine:()=>[{id:'list',name:'My wishlist',permission:'owner',gameId:'lorcana',collectionId:COL_A}],
  wishlist_hunt:()=>({cards:[{id:ID1,externalId:'1',name:'Ariel',setCode:'1',collectorNumber:'1'}],matches:wanted?[{cardId:ID1,listId:'list',wantId:'want',remaining:1,mode:'need',finish:null}]:[],next:null})
 }});
 h.controller.setActive(true);await flush();
 assert.match(h.node('lorcanaGrid').innerHTML,/Still wanted/);
 assert.match(h.node('lorcanaDeckBrowser').innerHTML,/My wishlist: 1 useful copies/);
 h.node('lorcanaDeck').value='lorcana:S1-1';h.node('lorcanaDeck').change();
 assert.match(h.node('lorcanaGrid').innerHTML,/Ariel/);assert(!h.node('lorcanaGrid').innerHTML.includes('Belle'));
 assert.match(h.node('lorcanaGrid').innerHTML,/2 in deck/);
 h.controller.setMode('collection');assert.match(h.node('lorcanaGrid').innerHTML,/Ariel/);
 wanted=false;h.controller.setActive(false);h.controller.setActive(true);await flush();
 assert(!h.node('lorcanaGrid').innerHTML.includes('Still wanted'));
 h.state.account=null;h.controller.contextChanged();await flush();
 assert(!h.node('lorcanaDeckBrowser').innerHTML.includes('My wishlist'));
 assert.equal(h.node('lorcanaWishlist').disabled,true);
});

test('signed-in screen loads the database catalogue and a collection, ignores stale reads and isolates previews',async t=>{
 const h=harness(t,{account:{userId:'a'}});
 h.controller.setActive(true);await flush();
 assert.equal(h.names('catalog_snapshot').length,1);assert.deepEqual(h.names('collection_get').map(c=>c[1].p_collection_id),[COL_A]);
 assert.equal(h.node('lorcanaPicker').hidden,false);assert.match(h.node('lorcanaCollection').innerHTML,/value="aaaa[^"]*" selected/);assert.match(h.node('lorcanaCollection').innerHTML,/C \(view only\)/);
 // Switching collections while the first read is in flight must not let the older answer win.
 h.node('lorcanaCollection').value=COL_B;h.node('lorcanaCollection').onchange();await flush();
 assert.deepEqual(h.names('collection_get').map(c=>c[1].p_collection_id),[COL_A,COL_B]);
 h.pending[0].resolve({id:COL_A,revision:1,items:[{cardId:ID1,finish:'normal',quantity:99}]});await flush();
 assert(!h.node('lorcanaSummary').textContent.includes('99'));assert.equal(h.storage.getItem(inventoryStorageKey({key:'a:'+COL_A})),null);
 h.pending[1].resolve({id:COL_B,revision:2,items:[{cardId:ID1,finish:'foil',quantity:2}]});await flush();
 assert.match(h.node('lorcanaSummary').textContent,/2 copies/);assert.equal(h.node('lorcanaImport').disabled,false);
 assert.equal(h.storage.getItem('dex-hunt-lorcana-selected-v1:a'),COL_B);
 // Another tab saved a newer snapshot: adopt it without another request.
 const before=h.calls.length;
 storeInventorySnapshot(h.storage,{key:'a:'+COL_B,cloud:true},{revision:3,entries:[{cardId:ID1,variant:'foil',quantity:3}]});
 h.events.get('storage')({key:inventoryStorageKey({key:'a:'+COL_B})});await flush();
 assert.equal(h.calls.length,before);assert.match(h.node('lorcanaSummary').textContent,/3 copies/);
 // A pending import preview never survives an account change.
 let resolveFile;h.node('lorcanaFile').files=[{name:'cards.csv',size:50,text:()=>new Promise(resolve=>{resolveFile=resolve;})}];
 const importing=h.node('lorcanaFile').onchange();h.state.account=null;h.controller.contextChanged();
 resolveFile('Set Number,Card Number,Variant,Count\n1,1,normal,1');await importing;await flush();
 assert.equal(h.node('lorcanaImportDialog').open,false);assert.equal(h.node('lorcanaImport').disabled,true);
 assert.equal(h.node('lorcanaSummary').textContent,'');assert(!h.node('lorcanaGrid').innerHTML.includes('Ariel'));
});

test('viewers cannot edit, the remembered collection wins and an empty account is invited to create one',async t=>{
 const viewer=harness(t,{account:{userId:'v'},handlers:{collection_list_mine:()=>[collections[2]],collection_get:()=>({id:COL_C,revision:3,items:[]})}});
 viewer.controller.setActive(true);await flush();
 assert.equal(viewer.node('lorcanaImport').disabled,true);assert.equal(viewer.node('lorcanaShare').disabled,true);assert.match(viewer.node('lorcanaAccess').textContent,/View only/);
 assert.match(viewer.node('lorcanaStatus').textContent,/View only/);
 const empty=harness(t,{account:{userId:'e'},handlers:{collection_list_mine:()=>[]}});
 empty.controller.setActive(true);await flush();
 assert.match(empty.node('lorcanaStatus').textContent,/Create your first collection/);assert.match(empty.node('lorcanaGrid').innerHTML,/Create your first collection/);
 assert.equal(empty.node('lorcanaNewCollection').disabled,false);assert.equal(empty.names('collection_get').length,0);
 const remembered=harness(t,{account:{userId:'r'},handlers:{collection_get:args=>({id:args.p_collection_id,revision:1,items:[]})}});
 remembered.storage.setItem('dex-hunt-lorcana-selected-v1:r',COL_B);
 remembered.controller.setActive(true);await flush();
 assert.deepEqual(remembered.names('collection_get').map(c=>c[1].p_collection_id),[COL_B]);
});

test('edits send only what changed against the loaded revision and backups use provider IDs',async t=>{
 const h=harness(t,{account:{userId:'a'},handlers:{
  collection_get:()=>({id:COL_A,revision:4,items:[{cardId:ID1,finish:'normal',quantity:1}]}),
  collection_set_items:args=>({revision:args.p_expected_revision+1,changed:1})}});
 h.controller.setActive(true);await flush();
 await adjust(h,ID2,'normal',3);
 const [,args]=h.names('collection_set_items')[0];
 assert.deepEqual([args.p_collection_id,args.p_expected_revision,args.p_replace],[COL_A,4,false]);
 assert.deepEqual(args.p_items.map(i=>[i.cardId,i.finish,i.quantity]),[[ID2,'normal',3]]);
 assert.match(h.node('lorcanaSummary').textContent,/4 copies/);assert.equal(h.node('lorcanaStatus').textContent,'Owned quantities saved.');
 assert.equal(h.detail.view.finishes[0].quantity,3);

 h.node('lorcanaBackup').onclick();
 const backup=JSON.parse(await h.downloads.at(-1).text());
 assert.deepEqual(backup.entries.map(e=>e.cardId).sort(),['lorcana:lorcanajson:en:1','lorcana:lorcanajson:en:2']);

 // Restoring a backup maps provider IDs to card IDs and reports cards the database does not have.
 const file={name:'backup.json',size:200,text:async()=>JSON.stringify({format:'pokedex-hunt-lorcana',version:1,language:'en',entries:[
  {cardId:'lorcana:lorcanajson:en:2',variant:'normal',quantity:5},{cardId:'lorcana:lorcanajson:en:999',variant:'normal',quantity:1}]})};
 h.node('lorcanaFile').files=[file];await h.node('lorcanaFile').onchange();
 assert.match(h.node('lorcanaImportSummary').textContent,/1 matched rows, 1 skipped/);assert.match(h.node('lorcanaImportRows').innerHTML,/Not in the catalogue yet/);
 await h.node('lorcanaImportApply').onclick();await flush();
 const last=h.names('collection_set_items').at(-1)[1];
 assert.deepEqual(last.p_items.map(i=>[i.cardId,i.quantity]),[[ID2,5]]);
});

test('importing can add the file’s counts to what is owned instead of setting them',async t=>{
 const h=harness(t,{account:{userId:'a'},handlers:{
  collection_get:()=>({id:COL_A,revision:4,items:[{cardId:ID1,game:'lorcana',finish:'normal',quantity:2},{cardId:'99999999-9999-4999-8999-999999999999',game:'pokemon',finish:'reverse',quantity:7}]}),
  collection_set_items:args=>({revision:args.p_expected_revision+1,changed:args.p_items.length})}});
 h.controller.setActive(true);await flush();
 assert.match(h.node('lorcanaSummary').textContent,/2 copies/);
 h.node('lorcanaFile').files=[{name:'backup.json',size:200,text:async()=>JSON.stringify({format:'pokedex-hunt-lorcana',version:1,language:'en',entries:[{cardId:'lorcana:lorcanajson:en:1',variant:'normal',quantity:3}]})}];
 await h.node('lorcanaFile').onchange();
 h.node('lorcanaImportMode').value='add';h.node('lorcanaImportMode').onchange();
 assert.match(h.node('lorcanaImportSummary').textContent,/added to the copies already owned/);assert.match(h.node('lorcanaImportRows').innerHTML,/<td>2<\/td><td>3<\/td><td>5<\/td>/);
 await h.node('lorcanaImportApply').onclick();await flush();
 const args=h.names('collection_set_items').at(-1)[1];
 assert.deepEqual([args.p_replace,args.p_items.map(i=>[i.cardId,i.finish,i.quantity])],[false,[[ID1,'normal',5]]]);
});

test('a failed save asks for a refresh instead of guessing the outcome',async t=>{
 const h=harness(t,{account:{userId:'a'},handlers:{collection_get:()=>({id:COL_A,revision:4,items:[]}),
  collection_set_items:()=>{throw Object.assign(Error('The collection changed elsewhere. Refresh and review your edit again'),{code:'40001'});}}});
 h.controller.setActive(true);await flush();
 await adjust(h,ID1,'normal',1);
 assert.match(h.node('lorcanaStatus').textContent,/Save could not be confirmed.*changed elsewhere/);assert.equal(h.node('lorcanaSummary').textContent,'');
 assert.equal(h.detail.view.editable,false);assert.match(h.detail.view.note,/Save could not be confirmed/);
});

test('collections are created, renamed and shared from the screen',async t=>{
 const h=harness(t,{account:{userId:'a'},handlers:{
  collection_get:args=>({id:args.p_collection_id,revision:0,items:[]}),
  collection_create:args=>({id:COL_N,name:args.p_name,permission:'owner',ownerId:'a',revision:0}),
  collection_rename:()=>null,
  collection_get_sharing:()=>[{type:'member',id:'a',email:'a@example.test',displayName:'Alice',permission:'owner'},{type:'invite',id:'i1',email:'pending@example.test',displayName:'pending@example.test',permission:'viewer'}],
  collection_invite:args=>({status:args.p_email.startsWith('known')?'member':'invited',email:args.p_email})}});
 h.controller.setActive(true);await flush();
 h.node('lorcanaNewCollection').onclick();assert.equal(h.node('lorcanaCreateDialog').open,true);
 h.node('lorcanaCreateName').value='  Family binder ';await h.node('lorcanaCreateForm').onsubmit({preventDefault(){}});await flush();
 assert.deepEqual(h.names('collection_create')[0][1],{p_name:'Family binder'});
 assert.equal(h.node('lorcanaCreateDialog').open,false);assert.equal(h.names('collection_get').at(-1)[1].p_collection_id,COL_N);
 assert.match(h.node('lorcanaCollection').innerHTML,/Family binder/);assert.equal(h.storage.getItem('dex-hunt-lorcana-selected-v1:a'),COL_N);
 assert(JSON.parse(h.storage.getItem('dex-hunt-lorcana-collections-v1:a')).collections.some(c=>c.id===COL_N));

 h.node('lorcanaShare').onclick();await flush();
 assert.equal(h.node('lorcanaShareDialog').open,true);assert.equal(h.node('lorcanaShareName').value,'Family binder');assert.equal(h.node('lorcanaMembers').children.length,2);
 h.node('lorcanaShareName').value='Binder';await h.node('lorcanaRenameForm').onsubmit({preventDefault(){}});await flush();
 assert.deepEqual(h.names('collection_rename')[0][1],{p_collection_id:COL_N,p_name:'Binder'});assert.match(h.node('lorcanaCollection').innerHTML,/Binder/);
 h.node('lorcanaInviteEmail').value='known@example.test';h.node('lorcanaInvitePermission').value='viewer';
 await h.node('lorcanaInviteForm').onsubmit({preventDefault(){}});await flush();
 assert.deepEqual(h.names('collection_invite')[0][1],{p_collection_id:COL_N,p_email:'known@example.test',p_permission:'viewer'});
 assert.equal(h.node('lorcanaShareStatus').textContent,'known@example.test now has access.');
 h.node('lorcanaInviteEmail').value='new@example.test';await h.node('lorcanaInviteForm').onsubmit({preventDefault(){}});await flush();
 assert.match(h.node('lorcanaShareStatus').textContent,/when they sign in with that email/);
 h.node('lorcanaShareClose').onclick();assert.equal(h.node('lorcanaShareDialog').open,false);
});

test('offline the screen uses the cached catalogue, collection list and inventory snapshot',async t=>{
 const first=harness(t,{account:{userId:'a'},handlers:{collection_get:()=>({id:COL_A,revision:2,items:[{cardId:ID1,finish:'normal',quantity:2}]})}});
 first.controller.setActive(true);await flush();
 assert.match(first.node('lorcanaSummary').textContent,/2 copies/);
 // Same browser, no connection: nothing may call the network.
 const offline=harness(t,{account:{userId:'a'},handlers:{collection_get:()=>{throw Error('network');}}});
 for(const [key,value] of first.snapshotCache)offline.snapshotCache.set(key,value);
 for(const key of ['dex-hunt-lorcana-collections-v1:a','dex-hunt-lorcana-v1:a:'+COL_A])offline.storage.setItem(key,first.storage.getItem(key));
 globalThis.navigator.onLine=false;
 offline.controller.setActive(true);await flush();
 assert.equal(offline.calls.length,0);assert.match(offline.node('lorcanaSummary').textContent,/2 copies/);
 assert.match(offline.node('lorcanaStatus').textContent,/Offline snapshot/);assert.equal(offline.node('lorcanaImport').disabled,true);assert.equal(offline.node('lorcanaNewCollection').disabled,true);
});

test('local-only mode keeps one inventory in the browser with the bundled catalogue and legacy IDs',async t=>{
 const h=harness(t,{account:{local:true}});
 const legacy={id:'lorcana:lorcanajson:en:1',name:'Ariel',setCode:'1',setName:'First',number:'1',variants:['normal','foil'],dreamborn:{setNumber:'1',cardNumber:'1'}};
 h.setGlobal('fetch',async()=>({ok:true,json:async()=>({language:'en',generatedOn:'2026-01-01',cards:[legacy]})}));
 h.controller.setActive(true);await flush();
 assert.equal(h.node('lorcanaPicker').hidden,true);assert.equal(h.calls.length,0);assert.match(h.node('lorcanaStatus').textContent,/Saved on this device/);
 await adjust(h,legacy.id,'foil',2);
 assert.match(h.node('lorcanaSummary').textContent,/2 copies/);assert.equal(h.calls.length,0);
 assert.deepEqual(JSON.parse(h.storage.getItem('dex-hunt-lorcana-v1:local')).entries,[{cardId:legacy.id,variant:'foil',quantity:2}]);
});
