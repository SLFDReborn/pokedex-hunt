import test from 'node:test';
import assert from 'node:assert/strict';
import {setupLorcana} from '../lorcana.js';
import {allowedSub} from '../lorcana-views.js';
import {storeInventorySnapshot,inventoryStorageKey} from '../lorcana-storage.js';

const flush=async()=>{for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));};
const ID1='11111111-1111-4111-8111-111111111111',ID2='22222222-2222-4222-8222-222222222222';
const COL_A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',COL_B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',COL_C='cccccccc-cccc-4ccc-8ccc-cccccccccccc',COL_N='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const cards=[
 {id:ID1,externalId:'1',name:'Ariel',setCode:'1',setName:'First',number:'1',identifier:'1/204',image:null,rarity:'Rare',ink:['Amber'],kind:'Character',franchise:['Test Story'],finishes:['normal','foil'],dreamborn:'1/1',sourceListed:true},
 {id:ID2,externalId:'2',name:'Belle',setCode:'1',setName:'First',number:'2',identifier:'2/204',image:null,rarity:'Common',ink:['Amber','Steel'],kind:'Character',franchise:['Test Story'],finishes:['normal'],dreamborn:'1/2',sourceListed:true}];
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
 setGlobal('document',{getElementById:node,querySelectorAll:()=>[],createElement:()=>({children:[],style:{},setAttribute(){},append(...items){this.children.push(...items);},click(){}})});
 setGlobal('window',{addEventListener:(name,fn)=>events.set(name,fn),scrollTo(){}});
 setGlobal('navigator',{onLine:true,locks:{request:(key,fn)=>Promise.resolve().then(fn)}});
 setGlobal('localStorage',storage);
 setGlobal('URL',Object.assign(function(){},{createObjectURL:blob=>{downloads.push(blob);return 'blob:test';},revokeObjectURL(){}}));
 setGlobal('confirm',()=>true);
 const state={account};
 const defaults={
  collection_claim_invites:()=>0,collection_list_mine:()=>collections,catalog_cards_by_ids:()=>[],collection_decks_get:()=>({revision:0,state:{ownedProducts:{},decks:[]}}),
  lorcana_import_preview:args=>({revision:args.p_expected_revision,needs:[]}),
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
 h.controller.open('decks','S1-1');assert.match(h.node('lorcanaDeckDetail').innerHTML,/My wishlist: 1 useful copy/);
 assert.match(h.node('lorcanaDeckDetail').innerHTML,/data-lorcana-card="11111111[^>]*>(?:(?!<\/article>)[^])*★ Still wanted/,'the wanted card tile is marked');
 h.controller.open('decks');
 const tile=id=>h.node('lorcanaDeckGrid').innerHTML.match(new RegExp('<article class="deck-tile[^>]*data-open-deck="'+id+'"[^]*?<\/article>'))[0];
 assert.match(tile('S1-1'),/deck-wanted-badge[^>]*title="My wishlist">★ Still wanted/);assert.doesNotMatch(tile('G1-1'),/Still wanted/);
 h.controller.open('cards');
 h.node('lorcanaDeck').value='lorcana:S1-1';h.node('lorcanaDeck').change();
 assert.match(h.node('lorcanaGrid').innerHTML,/Ariel/);assert(!h.node('lorcanaGrid').innerHTML.includes('Belle'));
 assert.match(h.node('lorcanaGrid').innerHTML,/2 in deck/);
 h.controller.setMode('collection');assert.match(h.node('lorcanaGrid').innerHTML,/Ariel/);
 wanted=false;h.controller.setActive(false);h.controller.setActive(true);await flush();
 assert(!h.node('lorcanaGrid').innerHTML.includes('Still wanted'));
 h.state.account=null;h.controller.contextChanged();await flush();
 h.controller.open('decks');assert.equal(h.node('lorcanaDeckGrid').innerHTML,'');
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

test('import Summary updates for Set/Add and counts only newly owned cards on linked wishlists',async t=>{
 const h=harness(t,{account:{userId:'a'},handlers:{
  collection_get:()=>({id:COL_A,revision:1,items:[{cardId:ID1,finish:'normal',quantity:2}]}),
  accounts_claim_invites:()=>0,
  wishlist_list_mine:()=>[{id:'linked',collectionId:COL_A},{id:'other',collectionId:COL_B}],
  wishlist_hunt:args=>{
   assert.deepEqual(args.p_list_ids,['linked']);
   return {cards:[],matches:[{cardId:ID1,remaining:1},{cardId:ID2,remaining:1,finish:'normal'},{cardId:ID2,remaining:2,finish:null}],next:null};
  }}});
 h.controller.setActive(true);await flush();
 h.node('lorcanaFile').files=[{name:'cards.csv',size:100,text:async()=>'Set Number,Card Number,Variant,Count\n1,1,normal,3\n1,1,foil,1\n1,2,normal,2\n9,9,normal,5'}];
 await h.node('lorcanaFile').onchange();await flush();
 assert.match(h.node('lorcanaImportSetRows').innerHTML,/First \(1\)<\/td><td>4<\/td><td>1<\/td>/);
 assert.match(h.node('lorcanaImportWishlistSummary').textContent,/^1 new unique cards/);
 assert.equal(h.node('lorcanaImportRowsPanel').hidden,false);
 h.node('lorcanaImportStatsTab').onclick();
 assert.equal(h.node('lorcanaImportRowsPanel').hidden,true);
 assert.equal(h.node('lorcanaImportStatsPanel').hidden,false);
 h.node('lorcanaImportMode').value='add';h.node('lorcanaImportMode').onchange();
 assert.match(h.node('lorcanaImportSetRows').innerHTML,/<td>6<\/td><td>1<\/td>/);
 h.node('lorcanaImportCancel').onclick();
 await h.node('lorcanaFile').onchange();await flush();
 assert.equal(h.node('lorcanaImportStatsPanel').hidden,true);
});

test('import wishlist errors and partial results are explicit without blocking import',async t=>{
 let fail=true;
 const h=harness(t,{account:{userId:'a'},handlers:{
  collection_get:()=>({id:COL_A,revision:1,items:[]}),accounts_claim_invites:()=>0,
  wishlist_list_mine:()=>[{id:'linked',collectionId:COL_A}],
  wishlist_hunt:()=>{if(fail)throw Error('Network unavailable');return {cards:[],matches:[{cardId:ID1,remaining:1}],next:'next'};}}});
 h.controller.setActive(true);await flush();
 h.node('lorcanaFile').files=[{name:'cards.csv',size:100,text:async()=>'Set Number,Card Number,Variant,Count\n1,1,normal,1'}];
 await h.node('lorcanaFile').onchange();await flush();
 assert.match(h.node('lorcanaImportWishlistSummary').textContent,/count unavailable: Network unavailable/);
 assert.equal(h.node('lorcanaImportApply').disabled,false);
 fail=false;await h.node('lorcanaFile').onchange();await flush();
 assert.match(h.node('lorcanaImportWishlistSummary').textContent,/^1 new unique cards.*Partial.*minimum/);
});

test('late import wishlist responses do not overwrite a newer preview',async t=>{
 const waits=[];
 const h=harness(t,{account:{userId:'a'},handlers:{
  collection_get:()=>({id:COL_A,revision:1,items:[]}),accounts_claim_invites:()=>0,
  wishlist_list_mine:()=>[{id:'linked',collectionId:COL_A}],
  wishlist_hunt:()=>new Promise(resolve=>waits.push(resolve))}});
 h.controller.setActive(true);await flush();
 h.node('lorcanaFile').files=[{name:'cards.csv',size:100,text:async()=>'Set Number,Card Number,Variant,Count\n1,1,normal,1'}];
 await h.node('lorcanaFile').onchange();await flush();
 await h.node('lorcanaFile').onchange();await flush();
 waits[1]({cards:[],matches:[],next:null});await flush();
 assert.match(h.node('lorcanaImportWishlistSummary').textContent,/^0 new unique cards/);
 waits[0]({cards:[],matches:[{cardId:ID1,remaining:1}],next:null});await flush();
 assert.match(h.node('lorcanaImportWishlistSummary').textContent,/^0 new unique cards/);
});

test('exact coverage preview and CSV report follow the import mode and ignore stale responses',async t=>{
 const waits=[];
 const h=harness(t,{account:{userId:'a'},handlers:{
  collection_get:()=>({id:COL_A,revision:1,items:[{cardId:ID1,finish:'normal',quantity:1}]}),
  accounts_claim_invites:()=>0,wishlist_list_mine:()=>[],
  lorcana_import_preview:args=>new Promise(resolve=>waits.push({args,resolve}))}});
 h.controller.setActive(true);await flush();
 h.node('lorcanaFile').files=[{name:'cards.csv',size:100,text:async()=>'Set Number,Card Number,Variant,Count\n1,1,normal,2'}];
 await h.node('lorcanaFile').onchange();await flush();
 assert.equal(waits[0].args.p_items[0].quantity,2);
 h.node('lorcanaImportMode').value='add';h.node('lorcanaImportMode').onchange();
 assert.equal(waits[1].args.p_items[0].quantity,3);
 assert.match(h.node('lorcanaImportCoverageStatus').textContent,/Loading exact/);
 const need={wantId:'need',listName:'Wish list',label:'Ariel',finish:null,quantity:3,beforeCovered:1,afterCovered:3,newlyCovered:true};
 waits[1].resolve({revision:1,needs:[need]});await flush();
 assert.match(h.node('lorcanaImportCoverageStatus').textContent,/1 Needs would become fully covered/);
 assert.match(h.node('lorcanaImportNeedRows').innerHTML,/Ariel.*<td>3<\/td><td>1<\/td><td>3<\/td><td>Ready to complete/);
 waits[0].resolve({revision:1,needs:[]});await flush();
 assert.match(h.node('lorcanaImportCoverageStatus').textContent,/1 Needs/);
 h.node('lorcanaImportReport').onclick();
 const report=await h.downloads.at(-1).text();
 assert.match(report,/Before covered,After covered/);
 assert.match(report,/"Rows","A","add","1","3"/);
 assert.match(report,/"Sets"/);assert.match(report,/"Ready to complete","Wishlist needs"/);
 assert.match(report,/"Wish list","Ariel","3","1","3"/);
});

test('a missing exact coverage RPC is explicit in the preview and report but does not block import',async t=>{
 const h=harness(t,{account:{userId:'a'},handlers:{
  collection_get:()=>({id:COL_A,revision:1,items:[]}),accounts_claim_invites:()=>0,wishlist_list_mine:()=>[],
  lorcana_import_preview:()=>{throw Error('Function missing');}}});
 h.controller.setActive(true);await flush();
 h.node('lorcanaFile').files=[{name:'cards.csv',size:100,text:async()=>'Set Number,Card Number,Variant,Count\n1,1,normal,2'}];
 await h.node('lorcanaFile').onchange();await flush();
 assert.match(h.node('lorcanaImportCoverageStatus').textContent,/unavailable.*migration 047/);
 assert.equal(h.node('lorcanaImportApply').disabled,false);
 h.node('lorcanaImportReport').onclick();
 assert.match(await h.downloads.at(-1).text(),/Exact wishlist coverage unavailable/);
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

const deckClick=(h,action)=>h.node('lorcanaDeckDetail').click({target:{closest:selector=>selector==='[data-deck-action]'?{dataset:{deckAction:action}}:null}});

test('owning a published deck is saved with the collection, appears under Collection and offers the missing cards',async t=>{
 const saves=[];
 const h=harness(t,{account:{userId:'d'},handlers:{
  collection_get:()=>({id:COL_A,revision:1,items:[{cardId:ID1,finish:'normal',quantity:1}]}),
  collection_decks_save:args=>{saves.push(args);return {revision:args.p_expected_revision+1,state:args.p_state};},
  collection_set_items:()=>({revision:2})}});
 h.controller.setActive(true);await flush();
 h.controller.open('decks');
 assert.match(h.node('lorcanaDeckGrid').innerHTML,/data-open-deck="S1-1"/);assert.match(h.node('lorcanaDeckGrid').innerHTML,/data-open-deck="S1-2"/);
 h.controller.setMode('collection');h.controller.open('decks');
 assert.match(h.node('lorcanaDeckGrid').innerHTML,/No owned decks yet/);
 h.controller.setMode('database');h.controller.open('decks','S1-1');
 assert.match(h.node('lorcanaDeckDetail').innerHTML,/I own this deck/);assert.doesNotMatch(h.node('lorcanaDeckDetail').innerHTML,/not in this collection yet/);
 deckClick(h,'owned');await flush();
 assert.equal(saves.length,1);assert.equal(saves[0].p_expected_revision,0);assert.deepEqual(Object.keys(saves[0].p_state.ownedProducts),['S1-1']);
 assert.match(h.node('lorcanaDeckDetail').innerHTML,/Owned · tap to remove/);
 // The flag does not touch the inventory; the missing copies are offered separately (Ariel: 2 needed, 1 owned).
 assert.equal(h.names('collection_set_items').length,0);assert.match(h.node('lorcanaDeckDetail').innerHTML,/not in this collection yet/);
 deckClick(h,'add-missing');await flush();
 assert.deepEqual(h.names('collection_set_items')[0][1].p_items,[{cardId:ID1,finish:'normal',quantity:2}]);
 h.controller.setMode('collection');h.controller.open('decks');
 assert.match(h.node('lorcanaDeckGrid').innerHTML,/data-open-deck="S1-1"/);assert.doesNotMatch(h.node('lorcanaDeckGrid').innerHTML,/data-open-deck="S1-2"/);
 assert.equal(h.controller.route(),'/decks');
 h.node('lorcanaDeck').value='lorcana:S1-2';assert.match(h.node('lorcanaDeck').innerHTML,/S1-1/);assert.doesNotMatch(h.node('lorcanaDeck').innerHTML,/S1-2/);
});

test('a database without the deck functions, and viewers, can browse decks but not mark them owned',async t=>{
 const old=harness(t,{account:{userId:'o'},handlers:{collection_get:()=>({id:COL_A,revision:1,items:[]}),collection_decks_get:()=>{throw Object.assign(Error('missing'),{code:'PGRST202'});}}});
 old.controller.setActive(true);await flush();
 old.controller.open('decks','S1-1');
 assert.match(old.node('lorcanaDeckDetail').innerHTML,/latest database update/);assert.match(old.node('lorcanaDeckDetail').innerHTML,/data-deck-action="owned" disabled/);
 assert.equal(old.names('collection_decks_save').length,0);
 const viewer=harness(t,{account:{userId:'v'},handlers:{collection_list_mine:()=>[collections[2]],collection_get:()=>({id:COL_C,revision:3,items:[]})}});
 viewer.controller.setActive(true);await flush();viewer.controller.open('decks','S1-1');
 assert.match(viewer.node('lorcanaDeckDetail').innerHTML,/data-deck-action="owned" disabled/);
});
// The builder dialog, driven through the nodes the controller registered.
const addCard=(h,card,finish='any')=>h.node('deckBuilderResults').click({target:{closest:selector=>selector==='[data-add]'?{closest:()=>({dataset:{card},querySelector:()=>({value:finish})})}:null}});
const rowAction=(h,ext,finish,act)=>h.node('deckBuilderCards').click({target:{tagName:'BUTTON',closest:selector=>selector==='[data-act]'?{tagName:'BUTTON',dataset:{act},closest:()=>({dataset:{ext,finish}})}:null}});
const submit=async h=>{await h.node('deckBuilderForm').submit({preventDefault(){}});await flush();};

test('building a deck: search, add cards with their finish, mark the picture, save, edit, switch owned and delete',async t=>{
 let stored={revision:0,state:{ownedProducts:{},decks:[]}};const saves=[];
 const h=harness(t,{account:{userId:'b'},handlers:{
  collection_get:()=>({id:COL_A,revision:1,items:[{cardId:ID1,finish:'normal',quantity:1}]}),
  collection_decks_get:()=>stored,
  collection_decks_save:args=>{saves.push(args);stored={revision:args.p_expected_revision+1,state:args.p_state};return stored;}}});
 h.controller.setActive(true);await flush();
 h.controller.open('decks');
 assert.equal(h.node('lorcanaDeckNew').disabled,false);
 h.node('lorcanaDeckNew').click();
 assert.equal(h.node('deckBuilderDialog').open,true);assert.equal(h.node('deckBuilderTitle').textContent,'New deck');assert.equal(h.node('deckBuilderOwned').checked,true);
 h.node('deckBuilderSearch').value='ariel';h.node('deckBuilderSearch').input();
 assert.match(h.node('deckBuilderResults').innerHTML,/data-card="1"/);assert.doesNotMatch(h.node('deckBuilderResults').innerHTML,/data-card="2"/);
 addCard(h,'1');addCard(h,'1');addCard(h,'2','normal');rowAction(h,'1','any','more');rowAction(h,'2','normal','cover');
 assert.equal(h.node('deckBuilderCount').textContent,'4 / 60 cards');assert.match(h.node('deckBuilderCards').innerHTML,/Not owned: 2 missing/);assert.match(h.node('deckBuilderWarnings').textContent,/^$/);
 // Nothing is saved without a name or without cards.
 await submit(h);assert.match(h.node('deckBuilderStatus').textContent,/name/);assert.equal(saves.length,0);
 h.node('deckBuilderName').value='  Elsa control ';h.node('deckBuilderDescription').value='Tempo';
 await submit(h);
 assert.equal(saves.length,1);assert.equal(h.node('deckBuilderDialog').open,false);
 const deck=saves[0].p_state.decks[0];
 assert.deepEqual([deck.name,deck.description,deck.owned,deck.cover,deck.entries],['Elsa control','Tempo',true,['2'],[{externalId:'1',finish:'any',quantity:3},{externalId:'2',finish:'normal',quantity:1}]]);
 // The new deck opens on its own page: one regular Ariel covers one of the three "any finish" copies.
 assert.equal(h.controller.route(),'/decks/'+deck.id);
 assert.match(h.node('lorcanaDeckDetail').innerHTML,/Elsa control/);assert.match(h.node('lorcanaDeckDetail').innerHTML,/Added /);assert.match(h.node('lorcanaDeckDetail').innerHTML,/<strong>25%<\/strong>/);
 assert.match(h.node('lorcanaDeckDetail').innerHTML,/data-deck-action="edit"/);assert.match(h.node('lorcanaDeckDetail').innerHTML,/data-deck-action="delete"/);
 // It is listed in Database and, owned by default, in Collection.
 h.controller.open('decks');assert.match(h.node('lorcanaDeckGrid').innerHTML,new RegExp(deck.id));
 h.controller.setMode('collection');h.controller.open('decks');assert.match(h.node('lorcanaDeckGrid').innerHTML,new RegExp(deck.id));
 h.controller.setMode('database');
 // Edit keeps the deck's identity and date.
 h.controller.open('decks',deck.id);deckClick(h,'edit');
 assert.equal(h.node('deckBuilderTitle').textContent,'Edit deck');assert.equal(h.node('deckBuilderName').value,'Elsa control');assert.match(h.node('deckBuilderCount').textContent,/4 \/ 60/);
 h.node('deckBuilderName').value='Elsa tempo';rowAction(h,'2','normal','remove');
 await submit(h);
 const edited=saves.at(-1).p_state.decks[0];
 assert.deepEqual([saves.at(-1).p_state.decks.length,edited.id,edited.addedAt,edited.name,edited.cover,edited.entries.length],[1,deck.id,deck.addedAt,'Elsa tempo',[],1]);
 // Owned can be switched off; the deck then leaves Collection but stays in Database.
 deckClick(h,'owned');await flush();
 assert.equal(saves.at(-1).p_state.decks[0].owned,false);
 h.controller.setMode('collection');h.controller.open('decks');assert.doesNotMatch(h.node('lorcanaDeckGrid').innerHTML,new RegExp(deck.id));
 h.controller.setMode('database');h.controller.open('decks',deck.id);
 deckClick(h,'delete');await flush();
 assert.deepEqual(saves.at(-1).p_state.decks,[]);assert.equal(h.controller.route(),'/decks');
});

test('a deck holds at most 60 cards and a failed save keeps the dialog open',async t=>{
 const h=harness(t,{account:{userId:'c'},handlers:{collection_get:()=>({id:COL_A,revision:1,items:[]}),
  collection_decks_save:()=>{throw Object.assign(Error('Decks changed on another device'),{code:'40001'});}}});
 h.controller.setActive(true);await flush();h.controller.open('decks');h.node('lorcanaDeckNew').click();
 h.node('deckBuilderSearch').value='belle';h.node('deckBuilderSearch').input();
 for(let i=0;i<62;i++)addCard(h,'2','normal');
 assert.equal(h.node('deckBuilderCount').textContent,'60 / 60 cards');assert.match(h.node('deckBuilderStatus').textContent,/at most 60/);
 assert.match(h.node('deckBuilderWarnings').textContent,/Belle \(60\)/);
 h.node('deckBuilderName').value='Belles';await submit(h);
 assert.equal(h.node('deckBuilderDialog').open,true);assert.match(h.node('deckBuilderStatus').textContent,/Could not save/);
});

test('a backup with decks restores them next to the ones already there, and the backup file carries them',async t=>{
 const own={id:'3f2b8c1e-5a47-4d0e-9b6a-1c2d3e4f5a6b',game:'lorcana',name:'Mine',description:'',addedAt:'2026-12-27T10:00:00.000Z',updatedAt:'2026-12-27T10:00:00.000Z',owned:true,cover:[],entries:[{externalId:'1',finish:'any',quantity:1}]};
 let stored={revision:3,state:{ownedProducts:{'S1-1':'2026-12-01'},decks:[{...own,id:'4f2b8c1e-5a47-4d0e-9b6a-1c2d3e4f5a6b',name:'Existing'}]}};const saves=[];
 const h=harness(t,{account:{userId:'r'},handlers:{collection_get:()=>({id:COL_A,revision:1,items:[]}),collection_set_items:args=>({revision:args.p_expected_revision+1}),
  collection_decks_get:()=>stored,collection_decks_save:args=>{saves.push(args);stored={revision:args.p_expected_revision+1,state:args.p_state};return stored;}}});
 h.controller.setActive(true);await flush();
 h.node('lorcanaBackup').onclick();
 const backup=JSON.parse(await h.downloads.at(-1).text());
 assert.equal(backup.version,2);assert.equal(backup.decks.decks[0].name,'Existing');
 h.node('lorcanaFile').files=[{name:'backup.json',size:300,text:async()=>JSON.stringify({format:'pokedex-hunt-lorcana',version:2,language:'en',
  entries:[{cardId:'lorcana:lorcanajson:en:1',variant:'normal',quantity:1}],decks:{ownedProducts:{'Q1-2':'2026-12-20'},decks:[own]}})}];
 await h.node('lorcanaFile').onchange();
 assert.match(h.node('lorcanaImportSummary').textContent,/1 of your own decks and 1 owned decks/);
 await h.node('lorcanaImportApply').onclick();await flush();
 assert.equal(saves.length,1);assert.equal(saves[0].p_expected_revision,3);
 assert.deepEqual(saves[0].p_state.decks.map(deck=>deck.name).sort(),['Existing','Mine']);assert.deepEqual(Object.keys(saves[0].p_state.ownedProducts).sort(),['Q1-2','S1-1']);
});
const rpcStubs=h=>{const lists=[{id:'l1',name:'Elsa binder',collectionId:COL_A}];return {lists,targets:async()=>({lists,selectedId:'l1'}),added:[],add:async function(listId,items,collectionId){this.added.push([listId,items.map(item=>[item.card.id,item.finish,item.needed,item.missing]),collectionId]);return {added:items.length,raised:0,unchanged:0,skipped:0,listName:'Elsa binder'};}};};

test('a deck page copies a published deck as a new deck, exports its list and adds the missing cards to a wishlist as Need',async t=>{
 const stub=rpcStubs();let copied='';const notices=[];
 const h=harness(t,{account:{userId:'w'},wishlist:{load:async()=>[],add:async()=>{},deckTargets:stub.targets,addNeeds:(...args)=>stub.add(...args)},handlers:{collection_get:()=>({id:COL_A,revision:1,items:[{cardId:ID1,finish:'normal',quantity:1}]})}});
 h.setGlobal('navigator',{onLine:true,locks:{request:(key,fn)=>Promise.resolve().then(fn)},clipboard:{writeText:async text=>{copied=text;}}});
 h.controller.setActive(true);await flush();h.controller.open('decks','S1-1');
 const detail=h.node('lorcanaDeckDetail').innerHTML;
 assert.match(detail,/data-deck-action="copy"/);assert.match(detail,/data-deck-action="export"/);assert.match(detail,/data-deck-action="wishlist"(?! disabled)/);
 // Copy list puts the deck on the clipboard.
 deckClick(h,'export');await flush();
 assert.match(copied,/^2 Ariel$/m);
 // Add missing to wishlist: pick the list, review, add.
 deckClick(h,'wishlist');await flush();
 assert.equal(h.node('deckWishlistDialog').open,true);assert.match(h.node('deckWishlistSummary').textContent,/The Heart of Magic: 1 card, 1 copy/);
 assert.match(h.node('deckWishlistList').innerHTML,/Elsa binder/);assert.match(h.node('deckWishlistNote').textContent,/deck needs/);
 await h.node('deckWishlistForm').submit({preventDefault(){}});await flush();
 assert.deepEqual(stub.added,[['l1',[[ID1,'normal',2,1]],COL_A]]);assert.match(h.node('deckWishlistStatus').textContent,/Elsa binder: 1 added/);
 // Copy as my deck opens the builder with the deck's cards and picture, as a new deck.
 deckClick(h,'copy');
 assert.equal(h.node('deckBuilderDialog').open,true);assert.equal(h.node('deckBuilderTitle').textContent,'New deck');assert.equal(h.node('deckBuilderName').value,'Copy of The Heart of Magic');
 assert.equal(h.node('deckBuilderCount').textContent,'60 / 60 cards');
});

test('a pasted deck list adds the cards it finds, reports the rest and stops at 60 cards',async t=>{
 const h=harness(t,{account:{userId:'p'},handlers:{collection_get:()=>({id:COL_A,revision:1,items:[]})}});
 h.controller.setActive(true);await flush();h.controller.open('decks');h.node('lorcanaDeckNew').click();
 h.node('deckBuilderImport').value='3 Ariel\n1 Belle (foil)\n2 Nobody Here\n\n# done';
 h.node('deckBuilderImportApply').click();
 assert.equal(h.node('deckBuilderCount').textContent,'4 / 60 cards');assert.match(h.node('deckBuilderImportStatus').textContent,/Added 4 cards\..*Not found: Nobody Here/);
 assert.match(h.node('deckBuilderCards').innerHTML,/data-ext="1" data-finish="any"/);
 h.node('deckBuilderImport').value='70 Ariel';h.node('deckBuilderImportApply').click();
 assert.equal(h.node('deckBuilderCount').textContent,'60 / 60 cards');assert.match(h.node('deckBuilderImportStatus').textContent,/Another 14 did not fit/);
 h.node('deckBuilderImport').value='';h.node('deckBuilderImportApply').click();assert.match(h.node('deckBuilderImportStatus').textContent,/Nothing to add/);
});

test('Franchises, Characters and Sets list their groups with progress, open a group page and follow the Group variants setting',async t=>{
 const h=harness(t,{account:{userId:'g'},handlers:{collection_get:()=>({id:COL_A,revision:1,items:[{cardId:ID1,finish:'foil',quantity:2}]})}});
 h.controller.setActive(true);await flush();
 h.controller.open('franchises');
 assert.equal(h.node('lorcanaGroupsPanel').hidden,false);assert.equal(h.node('lorcanaCardsPanel').hidden,true);
 assert.match(h.node('lorcanaGroupGrid').innerHTML,/data-open-group="test-story"/);assert.match(h.node('lorcanaGroupGrid').innerHTML,/1 \/ 2 · 50%/);assert.match(h.node('lorcanaGroupResults').textContent,/^1 franchise ·/);
 // Characters with a single card are hidden until asked for.
 h.controller.open('characters');
 assert.equal(h.node('lorcanaGroupSinglesLabel').hidden,false);assert.equal(h.node('lorcanaGroupGrid').innerHTML.includes('data-open-group'),false);
 h.node('lorcanaGroupSingles').checked=true;h.node('lorcanaGroupSingles').change();
 assert.match(h.node('lorcanaGroupGrid').innerHTML,/data-open-group="ariel"/);assert.match(h.node('lorcanaGroupGrid').innerHTML,/data-open-group="belle"/);
 h.node('lorcanaGroupSearch').value='bel';h.node('lorcanaGroupSearch').input();
 assert.doesNotMatch(h.node('lorcanaGroupGrid').innerHTML,/data-open-group="ariel"/);
 // A group page lists every card: the ones the collection holds in colour, the others without.
 h.controller.open('sets');
 assert.match(h.node('lorcanaGroupGrid').innerHTML,/data-open-group="1"/);
 h.node('lorcanaGroupGrid').click({target:{closest:selector=>selector==='[data-open-group]'?{dataset:{openGroup:'1'}}:null}});
 assert.equal(h.controller.route(),'/sets/1');
 const page=h.node('lorcanaGroupDetail').innerHTML;
 assert.match(page,/<h2>First<\/h2>/);assert.match(page,/<strong>50%<\/strong> · 1 of 2 in A/);assert.match(page,/browse-card owned[^>]*data-lorcana-card="11111111/);assert.match(page,/browse-card unowned[^>]*data-lorcana-card="22222222/);
 assert.match(page,/2 copies owned/);assert.match(page,/Not owned/);assert.match(page,/Missing \(1\)/);
 // Opening a card from the page uses the shared popup.
 h.node('lorcanaGroupDetail').click({target:{closest:selector=>selector==='[data-lorcana-card]'?{dataset:{lorcanaCard:ID2}}:null}});
 assert.equal(h.detail.view.key,ID2);
 // Back returns to the list; the variants switch is shared with the Cards tab.
 h.node('lorcanaGroupDetail').click({target:{closest:selector=>selector==='[data-group-action="back"]'?{}:null}});
 assert.equal(h.controller.route(),'/sets');
 h.node('lorcanaGroupVariants').checked=false;h.node('lorcanaGroupVariants').change();
 assert.equal(h.node('lorcanaGroup').checked,false);assert.equal(h.storage.getItem('dex-hunt-lorcana-group-v1'),'0');
});

test('a wishlist opens a group with its own collection and printing rule',async t=>{
 const h=harness(t,{account:{userId:'p'},handlers:{collection_get:args=>({id:args.p_collection_id,revision:1,items:args.p_collection_id===COL_B?[{cardId:ID2,finish:'normal',quantity:1}]:[]})}});
 h.controller.setActive(true);await flush();
 h.controller.prepareGroup({kind:'franchise',key:'test-story'},COL_B,'all');await flush();
 assert.equal(h.storage.getItem('dex-hunt-lorcana-selected-v1:p'),COL_B);assert.deepEqual(h.names('collection_get').map(c=>c[1].p_collection_id),[COL_A,COL_B]);
 assert.equal(h.controller.route(),'/franchises/test-story');assert.equal(h.node('lorcanaGroup').checked,false);
 assert.match(h.node('lorcanaGroupDetail').innerHTML,/1 of 2 in B/);
});

test('Collection offers Cards, Decks and Characters only, and its character pages show only the cards you own',async t=>{
 assert.deepEqual(['cards','decks','characters','franchises','sets','inks'].map(sub=>allowedSub('collection',sub)),[true,true,true,false,false,false]);
 assert.equal(['franchises','sets','inks'].every(sub=>allowedSub('database',sub)),true);
 const h=harness(t,{account:{userId:'o'},handlers:{collection_get:()=>({id:COL_A,revision:1,items:[{cardId:ID1,finish:'normal',quantity:1}]})}});
 h.controller.setActive(true);await flush();
 h.controller.setMode('collection');
 h.controller.open('franchises');assert.equal(h.controller.route(),'');assert.equal(h.node('lorcanaGroupsPanel').hidden,true);
 h.controller.open('sets','1');assert.equal(h.controller.route(),'');
 h.controller.open('characters');assert.equal(h.controller.route(),'/characters');
 h.node('lorcanaGroupSingles').checked=true;h.node('lorcanaGroupSingles').change();
 assert.match(h.node('lorcanaGroupGrid').innerHTML,/data-open-group="ariel"/);assert.doesNotMatch(h.node('lorcanaGroupGrid').innerHTML,/data-open-group="belle"/);
 h.controller.open('characters','ariel');
 assert.match(h.node('lorcanaGroupDetail').innerHTML,/Showing the cards you own/);assert.doesNotMatch(h.node('lorcanaGroupDetail').innerHTML,/data-group-filter/);assert.doesNotMatch(h.node('lorcanaGroupDetail').innerHTML,/Not owned/);
 // Database still shows everything, missing cards included.
 h.controller.setMode('database');h.controller.open('characters','ariel');
 assert.match(h.node('lorcanaGroupDetail').innerHTML,/data-group-filter/);
 h.controller.open('franchises');assert.equal(h.controller.route(),'/franchises');
});

test('only the card tiles on a group page are marked as still wanted, not the galleries or the page header',async t=>{
 const h=harness(t,{account:{userId:'sw'},wishlist:{load:async()=>[],add:async()=>{}},handlers:{
  collection_get:()=>({id:COL_A,revision:1,items:[]}),accounts_claim_invites:()=>0,
  wishlist_list_mine:()=>[{id:'list',name:'My wishlist',permission:'owner',gameId:'lorcana',collectionId:COL_A}],
  wishlist_hunt:()=>({cards:[{id:ID1,externalId:'1',name:'Ariel',setCode:'1',collectorNumber:'1'}],matches:[{cardId:ID1,listId:'list',wantId:'want',remaining:1,mode:'need',finish:null}],next:null})}});
 h.controller.setActive(true);await flush();
 for(const sub of ['franchises','sets']){h.controller.open(sub);assert.doesNotMatch(h.node('lorcanaGroupGrid').innerHTML,/Still wanted/);}
 h.controller.open('characters');h.node('lorcanaGroupSingles').checked=true;h.node('lorcanaGroupSingles').change();
 assert.match(h.node('lorcanaGroupGrid').innerHTML,/data-open-group="ariel"/);assert.doesNotMatch(h.node('lorcanaGroupGrid').innerHTML,/Still wanted/);
 h.controller.open('franchises','test-story');
 const page=h.node('lorcanaGroupDetail').innerHTML;
 assert.equal((page.match(/Still wanted/g)||[]).length,1,'only the Ariel card tile');assert.match(page,/wishlist-badge" title="My wishlist"/);
 assert.doesNotMatch(page.split('<div class="cardgrid')[0],/Still wanted/);
});

test('group tiles carry a wishlist icon when the group is on a wishlist in any mode, and a group page can add it',async t=>{
 const added=[];
 const h=harness(t,{account:{userId:'gw'},wishlist:{load:async()=>[],add:async()=>{},
  deckTargets:async()=>({lists:[{id:'list',name:'My wishlist',collectionId:COL_A},{id:'bare',name:'No collection',collectionId:null}],selectedId:'list'}),
  addGroup:async(...args)=>{added.push(args);return {status:'added',mode:args[3],listName:'My wishlist'};}},handlers:{
  collection_get:()=>({id:COL_A,revision:1,items:[]}),accounts_claim_invites:()=>0,
  wishlist_list_mine:()=>[{id:'list',name:'My wishlist',permission:'owner',gameId:'lorcana',collectionId:COL_A}],
  wishlist_hunt:()=>({cards:[],matches:[],next:null}),
  wishlist_get:()=>({id:'list',name:'My wishlist',permission:'owner',gameId:'lorcana',collectionId:COL_A,variants:'grouped',wants:[
   {id:'w1',kind:'subject',mode:'upgrade',subjectId:'sub1',finish:null,quantity:1,version:1,label:'Ariel',detail:'Character'},
   {id:'w2',kind:'trait',mode:null,traitId:7,finish:null,quantity:0,version:1,label:'Test Story',detail:'Franchise'}]})}});
 h.controller.setActive(true);await flush();
 h.controller.open('characters');h.node('lorcanaGroupSingles').checked=true;h.node('lorcanaGroupSingles').change();
 const grid=h.node('lorcanaGroupGrid').innerHTML,at=name=>grid.indexOf(`data-open-group="${name}"`);
 assert.match(grid.slice(at('ariel'),at('belle')),/group-wish/);assert.match(grid,/On your wishlist: My wishlist \(Upgrade\)/);assert.doesNotMatch(grid.slice(at('belle')),/group-wish/);
 // A cleared want (no mode) does not count, and the galleries still show no "Still wanted".
 h.controller.open('franchises');assert.doesNotMatch(h.node('lorcanaGroupGrid').innerHTML,/group-wish|Still wanted/);
 // The page of an unwanted group offers to add it; characters can be Need, Upgrade or Collect, a franchise only Collect.
 h.controller.open('franchises','test-story');
 assert.match(h.node('lorcanaGroupDetail').innerHTML,/data-group-action="wishlist"(?! disabled)/);assert.doesNotMatch(h.node('lorcanaGroupDetail').innerHTML,/On your wishlist/);
 const open=()=>h.node('lorcanaGroupDetail').click({target:{closest:selector=>selector==='[data-group-action="wishlist"]'?{}:null}});
 open();await flush();
 assert.equal(h.node('groupWishlistDialog').open,true);assert.equal(h.node('groupWishlistTitle').textContent,'Add Test Story');
 assert.equal((h.node('groupWishlistMode').innerHTML.match(/<option/g)||[]).length,1);assert.equal(h.node('groupWishlistMode').value,'collect');assert.equal(h.node('groupWishlistQuantityRow').hidden,true);
 await h.node('groupWishlistForm').submit({preventDefault(){}});await flush();
 assert.deepEqual(added,[['list',{kind:'franchise',key:'test-story'},'Test Story','collect',1]]);assert.match(h.node('groupWishlistStatus').textContent,/Test Story added to My wishlist as Collect/);
 h.controller.open('characters','belle');open();await flush();
 assert.equal((h.node('groupWishlistMode').innerHTML.match(/<option/g)||[]).length,3);assert.equal(h.node('groupWishlistMode').value,'collect');
 h.node('groupWishlistList').value='bare';h.node('groupWishlistList').change();
 assert.equal(h.node('groupWishlistMode').value,'need');assert.match(h.node('groupWishlistMode').innerHTML,/value="collect" disabled/);assert.equal(h.node('groupWishlistConfirm').disabled,false);
 h.node('groupWishlistMode').value='need';h.node('groupWishlistQuantity').value='2';await h.node('groupWishlistForm').submit({preventDefault(){}});await flush();
 assert.deepEqual(added.at(-1),['bare',{kind:'character',key:'belle'},'Belle','need',2]);
 // Without a connection the button is disabled.
 const offline=harness(t,{account:{userId:'x'},handlers:{collection_get:()=>({id:COL_A,revision:1,items:[]})}});
 offline.controller.setActive(true);await flush();offline.controller.open('franchises','test-story');
 assert.match(offline.node('lorcanaGroupDetail').innerHTML,/data-group-action="wishlist" disabled/);
});
