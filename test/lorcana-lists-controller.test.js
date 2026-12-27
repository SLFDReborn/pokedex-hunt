import test from 'node:test';
import assert from 'node:assert/strict';
import {setupLorcanaLists} from '../lorcana-lists.js';

const flush=async()=>{for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));};
const L1='11111111-1111-4111-8111-111111111111',L2='22222222-2222-4222-8222-222222222222',C1='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CARD='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',SET='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const catalogue={cards:[{id:CARD,name:'Elsa - Snow Queen',setName:'First',setCode:'1',number:'42',identifier:'42/204',color:'Sapphire',variants:['normal'],image:'https://img.test/elsa-card.jpg',sourceListed:true}],sets:[{id:SET,code:'1',name:'The First Chapter'}]};
const wantRow=(extra={})=>({id:'w1',kind:'card',mode:'need',cardId:CARD,finish:null,quantity:2,version:3,label:'Elsa - Snow Queen',detail:'1 · 42',image:'https://img.test/elsa.jpg',...extra});
const listRow=(id,extra={})=>({id,name:id===L1?'Elsa binder':'Shared',marker:'EB',permission:'owner',ownerId:'a',collectionId:C1,gameId:'lorcana',...extra});

function harness(t,{account={userId:'a'},handlers={},catalogue:shown=catalogue,openGroup=()=>{}}={}){
 const nodes=new Map(),calls=[],values=new Map(),events=new Map();
 const node=id=>{
  if(!nodes.has(id))nodes.set(id,{value:'',textContent:'',innerHTML:'',hidden:false,disabled:false,open:false,children:[],
   addEventListener(name,fn){this[name]=fn;},replaceChildren(...items){this.children=items;},append(...items){this.children.push(...items);},showModal(){this.open=true;},close(){this.open=false;},setAttribute(){}});
  return nodes.get(id);
 };
 const originals=new Map();
 const setGlobal=(key,value)=>{originals.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});};
 t.after(()=>{for(const [key,descriptor] of originals){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}});
 setGlobal('document',{getElementById:node,createElement:()=>({children:[],style:{},setAttribute(){},append(...items){this.children.push(...items);}})});
 setGlobal('window',{addEventListener:(name,fn)=>events.set(name,fn)});
 setGlobal('navigator',{onLine:true});
 setGlobal('localStorage',{getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)});
 setGlobal('confirm',()=>true);
 const state={account};
 const defaults={
  accounts_claim_invites:()=>0,
  wishlist_list_mine:()=>[listRow(L1),listRow(L2,{permission:'viewer',collectionId:null})],
  collection_list_mine:()=>[{id:C1,name:'Family binder',permission:'owner',revision:1}],
  wishlist_get:args=>({...listRow(args.p_list_id,args.p_list_id===L2?{permission:'viewer',collectionId:null}:{}),wants:[wantRow()]}),
  wishlist_set_want:args=>wantRow({mode:args.p_mode,version:args.p_expected_version+1,quantity:1}),
  wishlist_adjust_want:args=>wantRow({quantity:2+args.p_quantity_delta}),
  catalog_subjects:()=>({subjects:[{id:'ssssssss-ssss-4sss-8sss-ssssssssssss',name:'Elsa',cardCount:12}]}),
  wishlist_set_collection:()=>null,
  catalog_traits:()=>[{type:'ink',label:'Ink',traits:[{id:5,label:'Sapphire'}]}]
 };
 const rpc=(name,args)=>{calls.push([name,args]);const handler=handlers[name]||defaults[name];if(!handler)return Promise.reject(Error('unexpected '+name));try{return Promise.resolve(handler(args));}catch(error){return Promise.reject(error);}};
 const controller=setupLorcanaLists({getAccount:()=>state.account,notify:()=>{},rpc,loadCatalogue:async()=>shown,openGroup});
 const names=n=>calls.filter(c=>c[0]===n);
 const click=(button,row)=>({target:{closest:selector=>selector==='[data-action]'?button:null}});
 return {node,calls,names,state,controller,values,events,click};
}
const openEdit=h=>h.node('lorcanaWants').click({target:{closest:selector=>selector==='[data-action="edit"]'?{closest:()=>({dataset:{want:'w1'}})}:null}});

test('an owner opens a wishlist, sees its wants and controls, and a viewer sees them read-only',async t=>{
 const h=harness(t);
 h.controller.setActive(true);await flush();await flush();
 assert.deepEqual(h.calls.map(c=>c[0]).slice(0,3).sort(),['accounts_claim_invites','collection_list_mine','wishlist_list_mine']);
 assert.deepEqual(h.names('wishlist_get').map(c=>c[1].p_list_id),[L1]);
 assert.equal(h.node('lorcanaListPicker').hidden,false);assert.equal(h.node('lorcanaListAdd').disabled,false);
 assert.match(h.node('lorcanaListSelect').innerHTML,/Elsa binder/);assert.match(h.node('lorcanaListSelect').innerHTML,/Shared \(view only\)/);
 assert.match(h.node('lorcanaWants').innerHTML,/<h3>Need · 1<\/h3>/);assert.match(h.node('lorcanaWants').innerHTML,/Elsa - Snow Queen/);assert.match(h.node('lorcanaWants').innerHTML,/data-action="edit"/);assert.match(h.node('lorcanaWants').innerHTML,/Need ×2/);
 assert.match(h.node('lorcanaWants').innerHTML,/https:\/\/img\.test\/elsa\.jpg/);
 assert.match(h.node('lorcanaWants').innerHTML,/<h3>Elsa<\/h3><p class="card-subtitle">Snow Queen<\/p>.*First \(Set 1\)<\/p><p class="meta card-number">42\/204</,'a card want is a card tile: name, subtitle, set and number');
 assert.match(h.node('lorcanaListAccess').textContent,/Family binder/);
 h.node('lorcanaListSelect').value=L2;h.node('lorcanaListSelect').onchange();await flush();
 assert.equal(h.node('lorcanaListAdd').disabled,true);assert.doesNotMatch(h.node('lorcanaWants').innerHTML,/data-action/);assert.match(h.node('lorcanaWants').innerHTML,/×2/);
 assert.equal(h.values.get('dex-hunt-lorcana-list-v1:a'),L2);
});

test('signed-out and local-only people are told to sign in, and nothing is requested',async t=>{
 const h=harness(t,{account:null});
 h.controller.setActive(true);await flush();
 assert.equal(h.calls.length,0);assert.match(h.node('lorcanaListStatus').textContent,/Sign in/);assert.equal(h.node('lorcanaListPicker').hidden,true);
 h.state.account={local:true};h.controller.contextChanged();await flush();
 assert.equal(h.calls.length,0);assert.match(h.node('lorcanaListStatus').textContent,/need an account/);
});

test('the edit icon opens the edit screen; quantity, mode and removal there send the expected-version operations and refresh the list',async t=>{
 const h=harness(t);h.controller.setActive(true);await flush();
 assert.equal(h.node('lorcanaWantDialog').open,false);
 openEdit(h);
 assert.equal(h.node('lorcanaWantDialog').open,true);assert.equal(h.node('lorcanaWantTitle').textContent,'Elsa - Snow Queen');assert.equal(h.node('lorcanaWantQuantity').textContent,'2');
 assert.match(h.node('lorcanaWantMode').innerHTML,/value="need" selected/);assert.match(h.node('lorcanaWantMode').innerHTML,/value="upgrade"/);assert.equal(h.node('lorcanaWantQuantityRow').hidden,false);
 await h.node('lorcanaWantMore').onclick();await flush();
 assert.deepEqual([h.names('wishlist_adjust_want')[0][1].p_quantity_delta,h.names('wishlist_adjust_want')[0][1].p_revive_mode,h.names('wishlist_adjust_want')[0][1].p_target],[1,'need',{kind:'card',id:CARD,finish:null}]);
 await h.node('lorcanaWantLess').onclick();await flush();assert.equal(h.names('wishlist_adjust_want')[1][1].p_quantity_delta,-1);
 h.node('lorcanaWantMode').value='upgrade';await h.node('lorcanaWantMode').onchange();await flush();
 assert.deepEqual([h.names('wishlist_set_want')[0][1].p_mode,h.names('wishlist_set_want')[0][1].p_expected_version],['upgrade',3]);
 await h.node('lorcanaWantRemove').onclick();await flush();
 assert.deepEqual([h.names('wishlist_set_want')[1][1].p_mode,h.names('wishlist_set_want')[1][1].p_expected_version],[null,3]);
 assert.equal(h.names('wishlist_get').length,5);assert.equal(h.node('lorcanaListStatus').textContent,'Saved.');
});

test('a viewer has no edit icon, and a Collect want cannot be created without a collection',async t=>{
 const h=harness(t);h.controller.setActive(true);await flush();
 h.node('lorcanaListSelect').value=L2;h.node('lorcanaListSelect').onchange();await flush();
 assert.doesNotMatch(h.node('lorcanaWants').innerHTML,/data-action=""edit""/);
 openEdit(h);assert.equal(h.node('lorcanaWantDialog').open,false);
 h.node('lorcanaListSelect').value=L1;h.node('lorcanaListSelect').onchange();await flush();
 openEdit(h);assert.match(h.node('lorcanaWantMode').innerHTML,/value="need"/);
});

test('a version conflict refreshes the list instead of failing silently',async t=>{
 const h=harness(t,{handlers:{wishlist_set_want:()=>{throw Object.assign(Error('Want version conflict'),{code:'40001'});}}});
 h.controller.setActive(true);await flush();
 openEdit(h);await h.node('lorcanaWantRemove').onclick();await flush();
 assert.match(h.node('lorcanaListStatus').textContent,/changed this wishlist at the same time/);assert.equal(h.names('wishlist_get').length,2);
});
test('adding a card searches the catalogue, then saves it as a need with the chosen quantity and finish',async t=>{
 const h=harness(t);h.controller.setActive(true);await flush();
 await h.node('lorcanaListAdd').onclick();await flush();
 assert.equal(h.node('lorcanaAddDialog').open,true);assert.match(h.node('lorcanaAddMode').innerHTML,/value="need"/);assert.match(h.node('lorcanaAddMode').innerHTML,/value="upgrade"/);assert.doesNotMatch(h.node('lorcanaAddMode').innerHTML,/value="collect"/);
 assert.equal(h.node('lorcanaAddMode').value,'need','a single card defaults to Need');
 assert.equal(h.node('lorcanaAddSubmit').disabled,true);
 h.node('lorcanaAddSearch').value='elsa sapphire';h.node('lorcanaAddSearch').input();await new Promise(resolve=>setTimeout(resolve,260));
 assert.match(h.node('lorcanaAddResults').innerHTML,/Elsa - Snow Queen/);
 h.node('lorcanaAddResults').click({target:{closest:()=>({dataset:{pick:'0'}})}});
 assert.match(h.node('lorcanaAddChosen').innerHTML,/Elsa - Snow Queen/);assert.equal(h.node('lorcanaAddSubmit').disabled,false);
 assert.match(h.node('lorcanaAddFinish').innerHTML,/Regular only/);assert.doesNotMatch(h.node('lorcanaAddFinish').innerHTML,/Foil only/);
 h.node('lorcanaAddMode').value='upgrade';h.node('lorcanaAddFinish').value='normal';h.node('lorcanaAddQuantity').value='3';
 await h.node('lorcanaAddForm').onsubmit({preventDefault(){}});await flush();
 const set=h.names('wishlist_set_want')[0][1];
 assert.deepEqual([set.p_target,set.p_mode,set.p_expected_version],[{kind:'card',id:CARD,finish:'normal'},'upgrade',0]);
 assert.equal(h.names('wishlist_adjust_want')[0][1].p_quantity_delta,2);
 assert.match(h.node('lorcanaAddStatus').textContent,/Added Elsa - Snow Queen as Upgrade/);assert.equal(h.node('lorcanaAddSubmit').disabled,true);
});

test('sets, characters and inks can be collected, and Collect needs a linked collection',async t=>{
 const h=harness(t,{handlers:{wishlist_get:args=>({...listRow(args.p_list_id,{collectionId:null}),wants:[]})}});
 h.controller.setActive(true);await flush();
 await h.node('lorcanaListAdd').onclick();await flush();
 h.node('lorcanaAddType').value='set';await h.node('lorcanaAddType').onchange();await flush();
 assert.match(h.node('lorcanaAddMode').innerHTML,/value="collect" disabled>Collect \(link a collection first\)/);assert.equal(h.node('lorcanaAddPickRow').hidden,false);assert.equal(h.node('lorcanaAddSearchRow').hidden,true);
 assert.match(h.node('lorcanaAddPick').innerHTML,/The First Chapter · Set 1/);
 h.node('lorcanaAddType').value='subject';await h.node('lorcanaAddType').onchange();await flush();
 assert.equal(h.node('lorcanaAddMode').value,'need','without a linked collection a character cannot be collected yet');
 h.node('lorcanaListCollection').value=C1;await h.node('lorcanaListCollection').onchange();await flush();
 assert.deepEqual(h.names('wishlist_set_collection')[0][1],{p_list_id:L1,p_collection_id:C1});
 h.node('lorcanaAddType').value='subject';await h.node('lorcanaAddType').onchange();await flush();
 assert.equal(h.node('lorcanaAddMode').value,'collect','a character defaults to Collect once a collection is linked');
 h.node('lorcanaAddType').value='trait';await h.node('lorcanaAddType').onchange();await flush();
 assert.match(h.node('lorcanaAddPick').innerHTML,/Ink: Sapphire/);assert.equal(h.node('lorcanaAddMode').value,'collect');
 h.node('lorcanaAddPick').value='0';h.node('lorcanaAddPick').onchange();
 assert.equal(h.node('lorcanaAddMode').value,'collect');
 await h.node('lorcanaAddForm').onsubmit({preventDefault(){}});await flush();
 assert.deepEqual(h.names('wishlist_set_want')[0][1].p_target,{kind:'trait',id:'5',finish:null});
 h.node('lorcanaAddType').value='subject';await h.node('lorcanaAddType').onchange();await flush();
 h.node('lorcanaAddSearch').value='els';h.node('lorcanaAddSearch').input();await new Promise(resolve=>setTimeout(resolve,260));
 assert.deepEqual(h.names('catalog_subjects')[0][1],{p_game:'lorcana',p_language:'en',p_kind:'character',p_query:'els',p_limit:20,p_offset:0});
 assert.match(h.node('lorcanaAddResults').innerHTML,/Elsa/);
});

test('results and the selected target show artwork: a card image for cards and a representative card for characters and inks',async t=>{
 const h=harness(t,{handlers:{catalog_subjects:()=>({subjects:[{id:'ssssssss-ssss-4sss-8sss-ssssssssssss',name:'Elsa',cardCount:12,image:'https://img.test/elsa-subject.jpg'}]}),
  catalog_traits:()=>[{type:'ink',label:'Ink',traits:[{id:5,label:'Sapphire',image:'https://img.test/ink.jpg'}]}]}});
 h.controller.setActive(true);await flush();await h.node('lorcanaListAdd').onclick();await flush();
 h.node('lorcanaAddSearch').value='elsa';h.node('lorcanaAddSearch').input();await new Promise(resolve=>setTimeout(resolve,260));
 assert.match(h.node('lorcanaAddResults').innerHTML,/<img src="https:\/\/img\.test\/elsa-card\.jpg"/);
 h.node('lorcanaAddResults').click({target:{closest:()=>({dataset:{pick:'0'}})}});
 assert.match(h.node('lorcanaAddChosen').innerHTML,/elsa-card\.jpg/);
 h.node('lorcanaAddType').value='subject';await h.node('lorcanaAddType').onchange();await flush();
 h.node('lorcanaAddSearch').value='els';h.node('lorcanaAddSearch').input();await new Promise(resolve=>setTimeout(resolve,260));
 assert.match(h.node('lorcanaAddResults').innerHTML,/elsa-subject\.jpg/);
 h.node('lorcanaAddType').value='trait';await h.node('lorcanaAddType').onchange();await flush();
 h.node('lorcanaAddPick').value='0';h.node('lorcanaAddPick').onchange();
 assert.match(h.node('lorcanaAddChosen').innerHTML,/ink\.jpg/);
 h.node('lorcanaAddType').value='set';await h.node('lorcanaAddType').onchange();await flush();
 h.node('lorcanaAddPick').value='0';h.node('lorcanaAddPick').onchange();
 assert.match(h.node('lorcanaAddChosen').innerHTML,/elsa-card\.jpg/);
 assert.doesNotMatch(h.node('lorcanaWants').innerHTML,/class="lorcana-thumb"/);
});

test('leaving and returning keeps what is loaded; only Refresh or a different account fetches again',async t=>{
 const h=harness(t);h.controller.setActive(true);await flush();
 assert.equal(h.names('wishlist_list_mine').length,1);assert.match(h.node('lorcanaListLoaded').textContent,/Last loaded/);
 h.controller.setActive(false);h.controller.setActive(true);h.controller.contextChanged();await flush();
 assert.equal(h.names('wishlist_list_mine').length,1);assert.equal(h.names('wishlist_get').length,1);
 h.node('lorcanaListRefresh').onclick();await flush();
 assert.equal(h.names('wishlist_list_mine').length,2);assert.equal(h.names('wishlist_get').length,2);
 h.state.account={userId:'someone-else'};h.controller.contextChanged();await flush();
 assert.equal(h.names('wishlist_list_mine').length,3);
 h.state.account=null;h.controller.contextChanged();await flush();
 assert.equal(h.node('lorcanaListLoaded').textContent,'');
});

test('creating a wishlist sends the game, a short code and the chosen collection, then selects it',async t=>{
 const created=listRow('33333333-3333-4333-8333-333333333333',{name:'Ruby deck',marker:'RD'});
 const h=harness(t,{handlers:{wishlist_create:args=>({...created,name:args.p_name,marker:args.p_marker,collectionId:args.p_collection_id,gameId:args.p_game})}});
 h.controller.setActive(true);await flush();
 h.node('lorcanaListNew').onclick();assert.equal(h.node('lorcanaListCreateDialog').open,true);
 h.node('lorcanaListCreateName').value='Ruby deck';h.node('lorcanaListCreateCollection').value=C1;
 await h.node('lorcanaListCreateForm').onsubmit({preventDefault(){}});await flush();
 assert.deepEqual(h.names('wishlist_create')[0][1],{p_name:'Ruby deck',p_marker:'RD',p_game:'lorcana',p_collection_id:C1});
 assert.equal(h.node('lorcanaListCreateDialog').open,false);assert.equal(h.names('wishlist_get').at(-1)[1].p_list_id,created.id);
});

test('settings rename, share and delete go through the wishlist functions',async t=>{
 const h=harness(t,{handlers:{wishlist_get_sharing:()=>[{type:'member',id:'a',email:'a@x.test',displayName:'Ann',permission:'owner'}],wishlist_invite:args=>({status:'invited',email:args.p_email}),wishlist_rename:()=>null,wishlist_delete:()=>null}});
 h.controller.setActive(true);await flush();
 h.node('lorcanaListSettings').onclick();await flush();
 assert.equal(h.node('lorcanaListShareDialog').open,true);assert.equal(h.node('lorcanaListShareName').value,'Elsa binder');assert.equal(h.node('lorcanaListMembers').children.length,1);
 h.node('lorcanaListShareName').value='Elsa & Anna';await h.node('lorcanaListRenameForm').onsubmit({preventDefault(){}});await flush();
 assert.deepEqual(h.names('wishlist_rename')[0][1],{p_list_id:L1,p_name:'Elsa & Anna',p_marker:'EA'});
 h.node('lorcanaListInviteEmail').value='kid@x.test';h.node('lorcanaListInvitePermission').value='viewer';await h.node('lorcanaListInviteForm').onsubmit({preventDefault(){}});await flush();
 assert.deepEqual(h.names('wishlist_invite')[0][1],{p_list_id:L1,p_email:'kid@x.test',p_permission:'viewer'});assert.match(h.node('lorcanaListShareStatus').textContent,/kid@x\.test will get access/);
 await h.node('lorcanaListDelete').onclick();await flush();
 assert.deepEqual(h.names('wishlist_delete')[0][1],{p_list_id:L1});assert.equal(h.node('lorcanaListShareDialog').open,false);
});
test('the missing cards of a deck are added as Need wants: the deck quantity when the list compares with the same collection, otherwise what is missing',async t=>{
 const OTHER='dddddddd-dddd-4ddd-8ddd-dddddddddddd',THIRD='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
 const wants=[wantRow({mode:'need',quantity:2,version:3}),wantRow({id:'w2',cardId:OTHER,mode:'upgrade',quantity:1,version:1})];
 const h=harness(t,{handlers:{wishlist_get:args=>({...listRow(args.p_list_id,args.p_list_id===L2?{permission:'viewer',collectionId:null}:{}),wants})}});
 h.controller.setActive(true);await flush();
 const items=[{card:{id:CARD},finish:null,needed:3,missing:2},{card:{id:OTHER},finish:null,needed:2,missing:1},{card:{id:THIRD},finish:'foil',needed:1,missing:1}];
 const targets=await h.controller.deckTargets();
 assert.deepEqual(targets.lists.map(l=>[l.id,l.collectionId]),[[L1,C1]]);
 const result=await h.controller.addNeeds(L1,items,C1);
 assert.deepEqual([result.added,result.raised,result.unchanged,result.skipped,result.listName],[1,1,0,1,'Elsa binder']);
 const sets=h.names('wishlist_set_want').map(c=>[c[1].p_target,c[1].p_mode,c[1].p_expected_version]);
 assert.deepEqual(sets,[[{kind:'card',id:CARD,finish:null},'need',3],[{kind:'card',id:THIRD,finish:'foil'},'need',0]]);
 // Against another collection the copies still missing are asked for; a Need that is already large enough is left as it is.
 const before=h.names('wishlist_set_want').length;
 const other=await h.controller.addNeeds(L1,[items[0]],null);
 assert.deepEqual([other.added,other.raised,other.unchanged],[0,0,1]);assert.equal(h.names('wishlist_set_want').length,before);
 await assert.rejects(h.controller.addNeeds(L2,items,C1),/Only the owners/);
});

test('Collect wants show how much of their group the linked collection holds, and group wants open the group',async t=>{
 const E1='e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1',E2='e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2',E3='e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e3';
 const card=(id,name,extra={})=>({id,name,setCode:'1',setName:'First',number:id.slice(0,2),identifier:'x',color:'Sapphire',kind:'Character',franchise:['Frozen'],subtypes:[],family:null,variants:['normal','foil'],sourceListed:true,...extra});
 const cat={sets:[{id:SET,code:'1',name:'The First Chapter',releaseDate:'2023-08-18'}],cards:[card(E1,'Elsa - Snow Queen',{family:'ffffffff-ffff-4fff-8fff-ffffffffffff'}),card(E2,'Elsa - Spirit of Winter'),card(E3,'Elsa - Gloves Off',{family:'ffffffff-ffff-4fff-8fff-ffffffffffff'})]};
 const opened=[];
 const wants=[wantRow({id:'w1',kind:'subject',mode:'collect',cardId:undefined,label:'Elsa',detail:'Character',targetId:'sub1',quantity:0}),
  wantRow({id:'w2',kind:'set',mode:'collect',label:'The First Chapter',detail:'Set 1',targetId:SET,quantity:0}),
  wantRow({id:'w3',kind:'subject',mode:'need',label:'Nobody',detail:'Character',targetId:'sub2',quantity:2}),wantRow({id:'w4'})];
 const h=harness(t,{catalogue:cat,openGroup:(...args)=>opened.push(args),handlers:{
  wishlist_get:args=>({...listRow(args.p_list_id,{variants:'grouped'}),wants}),
  collection_get:()=>({id:C1,revision:1,items:[{cardId:E3,game:'lorcana',finish:'foil',quantity:1}]})}});
 h.controller.setActive(true);await flush();await flush();
 const html=h.node('lorcanaWants').innerHTML;
 // E1 and E3 are the same art: owning one counts once, so 1 of 2 (a character), 1 of 2 (the set).
 assert.equal((html.match(/1 \/ 2 · 50%/g)||[]).length,2);
 assert.equal((html.match(/data-open-group/g)||[]).length,4,'only wants that are groups of the catalogue can be opened (cover and title)');
 assert.equal((html.match(/data-action="edit"/g)||[]).length,4,'every want can be edited');assert.match(html,/deck-cover/);
 assert.deepEqual(h.names('collection_get').map(c=>c[1].p_collection_id),[C1]);
 h.node('lorcanaWants').click({target:{closest:selector=>selector==='[data-open-group]'?{closest:()=>({dataset:{want:'w1'}})}:null}});
 h.node('lorcanaWants').click({target:{closest:selector=>selector==='[data-open-group]'?{closest:()=>({dataset:{want:'w2'}})}:null}});
 assert.deepEqual(opened,[[{kind:'character',key:'elsa'},C1,'grouped'],[{kind:'set',key:'1'},C1,'grouped']]);
});

test('a want without a readable collection still links to its group but shows no percentage',async t=>{
 const cat={sets:[],cards:[{id:CARD,name:'Elsa - Snow Queen',setCode:'1',setName:'First',number:'1',color:'Sapphire',kind:'Character',franchise:[],subtypes:[],variants:['normal'],sourceListed:true}]};
 const h=harness(t,{catalogue:cat,handlers:{wishlist_get:args=>({...listRow(args.p_list_id,{collectionId:null}),wants:[wantRow({id:'w1',kind:'subject',mode:'need',label:'Elsa',detail:'Character',targetId:'sub1'})]})}});
 h.controller.setActive(true);await flush();await flush();
 assert.match(h.node('lorcanaWants').innerHTML,/data-open-group/);assert.doesNotMatch(h.node('lorcanaWants').innerHTML,/deck-progress/);assert.equal(h.names('collection_get').length,0);
});

test('a whole group is added to a wishlist: character, ink and set targets are found in the database, wanted groups are left alone and Collect needs a collection',async t=>{
 const SUBJECT='ssssssss-ssss-4sss-8sss-ssssssssssss';
 const cat={sets:[{id:SET,code:'1',name:'The First Chapter'}],cards:[]};
 const h=harness(t,{catalogue:cat,handlers:{wishlist_get:args=>({...listRow(args.p_list_id,args.p_list_id===L2?{permission:'viewer',collectionId:null}:{}),wants:[wantRow({id:'wx',kind:'subject',cardId:undefined,subjectId:'99999999-9999-4999-8999-999999999999',mode:'need',label:'Other',detail:'Character'})]})}});
 h.controller.setActive(true);await flush();
 const sets=()=>h.names('wishlist_set_want').map(c=>[c[1].p_target,c[1].p_mode,c[1].p_expected_version]);
 assert.deepEqual(await h.controller.addGroup(L1,{kind:'character',key:'elsa'},'Elsa','collect'),{status:'added',mode:'collect',listName:'Elsa binder'});
 assert.deepEqual(h.names('catalog_subjects')[0][1].p_query,'Elsa');
 assert.deepEqual((await h.controller.addGroup(L1,{kind:'ink',key:'sapphire'},'Sapphire','collect')).status,'added');
 assert.deepEqual((await h.controller.addGroup(L1,{kind:'set',key:'1'},'The First Chapter','collect')).status,'added');
 assert.deepEqual(sets(),[[{kind:'subject',id:SUBJECT,finish:null},'collect',0],[{kind:'trait',id:'5',finish:null},'collect',0],[{kind:'set',id:SET,finish:null},'collect',0]]);
 // A character as a Need keeps its quantity.
 await h.controller.addGroup(L1,{kind:'character',key:'elsa'},'Elsa','need',3);
 assert.equal(h.names('wishlist_adjust_want').at(-1)[1].p_quantity_delta,2);
 // Already wanted (here as a Need of another subject): leave it. Unknown groups and bad modes fail with a message.
 const wanted=harness(t,{handlers:{catalog_subjects:()=>({subjects:[{id:'99999999-9999-4999-8999-999999999999',name:'Other',cardCount:3}]}),wishlist_get:args=>({...listRow(args.p_list_id),wants:[wantRow({id:'wx',kind:'subject',cardId:undefined,subjectId:'99999999-9999-4999-8999-999999999999',mode:'upgrade'})]})}});
 wanted.controller.setActive(true);await flush();
 assert.deepEqual(await wanted.controller.addGroup(L1,{kind:'character',key:'other'},'Other','collect'),{status:'exists',mode:'upgrade',listName:'Elsa binder'});assert.equal(wanted.names('wishlist_set_want').length,0);
 await assert.rejects(h.controller.addGroup(L1,{kind:'character',key:'nobody'},'Nobody','collect'),/not in the database/);
 await assert.rejects(h.controller.addGroup(L1,{kind:'ink',key:'sapphire'},'Sapphire','need'),/cannot be added that way/);
 await assert.rejects(h.controller.addGroup(L2,{kind:'ink',key:'sapphire'},'Sapphire','collect'),/Only the owners/);
 const bare=harness(t,{handlers:{wishlist_get:args=>({...listRow(args.p_list_id,{collectionId:null}),wants:[]})}});
 bare.controller.setActive(true);await flush();
 await assert.rejects(bare.controller.addGroup(L1,{kind:'ink',key:'sapphire'},'Sapphire','collect'),/Link a collection/);
});
