import test from 'node:test';
import assert from 'node:assert/strict';
import {setupLorcanaHunt} from '../lorcana-hunt.js';
import {loadHunt, huntRows, normalizeHuntCard} from '../lorcana-wishlists.js';

const flush=async()=>{for(let i=0;i<8;i++)await new Promise(resolve=>setImmediate(resolve));};
const L1='11111111-1111-4111-8111-111111111111',L2='22222222-2222-4222-8222-222222222222';
const C1='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',C2='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const payload=(id,name,setCode,number,extra={})=>({id,name,setCode,setName:'Set '+setCode,collectorNumber:number,imageUrl:'https://img.test/'+number+'.jpg',rarity:{label:'Rare',tier:'rare'},finishes:['normal','foil'],traits:[{type:'ink',label:'Ruby'}],...extra});
const match=(cardId,listId,wantId,mode='need',remaining=2,extra={})=>({cardId,listId,wantId,mode,kind:'card',finish:null,quantity:3,remaining,...extra});
const hunt1={cards:[payload(C1,'Elsa - Snow Queen','1','42'),payload(C2,'Anna - Heir to Arendelle','1','7',{finishes:['normal']})],next:null,
 matches:[match(C1,L1,'w1','need',2),match(C1,L2,'w2','upgrade',1,{finish:'foil'}),match(C2,L1,'w3','collect',1)]};

function harness(t,{account={userId:'a'},handlers={}}={}){
 const nodes=new Map(),calls=[],values=new Map();
 const node=id=>{
  if(!nodes.has(id))nodes.set(id,{value:'',textContent:'',innerHTML:'',hidden:false,disabled:false,open:false,
   addEventListener(name,fn){this[name]=fn;},showModal(){this.open=true;},close(){this.open=false;}});
  return nodes.get(id);
 };
 const originals=new Map();
 const setGlobal=(key,value)=>{originals.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});};
 t.after(()=>{for(const [key,descriptor] of originals){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}});
 setGlobal('document',{getElementById:node});
 setGlobal('window',{addEventListener(){}});
 setGlobal('navigator',{onLine:true});
 setGlobal('localStorage',{getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)});
 const state={account};
 const defaults={
  accounts_claim_invites:()=>0,
  wishlist_list_mine:()=>[{id:L1,name:'Elsa binder',marker:'EB',permission:'owner',collectionId:'c',gameId:'lorcana'},{id:L2,name:'Shared',marker:'SH',permission:'viewer',collectionId:null,gameId:'lorcana'}],
  wishlist_hunt:()=>hunt1,
  wishlist_find_inbox:()=>({pendingCount:0,feedbackCount:0,items:[]}),
  wishlist_found:()=>({addedToCollection:true,finish:'normal',remaining:1}),
  wishlist_submit_find:()=>({status:'pending',duplicate:false}),
  wishlist_review_find:()=>({status:'accepted'}),wishlist_read_find_feedback:()=>null};
 const rpc=(name,args)=>{calls.push([name,args]);const handler=handlers[name]||defaults[name];if(!handler)return Promise.reject(Error('unexpected '+name));try{return Promise.resolve(handler(args));}catch(error){return Promise.reject(error);}};
 const controller=setupLorcanaHunt({getAccount:()=>state.account,notify:()=>{},rpc});
 const names=n=>calls.filter(c=>c[0]===n);
 return {node,calls,names,state,controller,values};
}
// A click on the one button of a card tile (the tile is found by the key of its group: the art family, else the card).
const gridClick=(action,group=C1)=>({target:{closest:selector=>selector==='[data-action]'?{dataset:{action},closest:inner=>inner==='[data-group]'?{dataset:{group}}:null}:null}});
const inboxClick=(action,id='f1')=>({target:{closest:selector=>selector==='[data-action]'?{dataset:{action},closest:()=>({dataset:{find:id}})}:null}});

test('hunt pages through the server, merges cards and matches, and filters by set, kind and text in set order',async()=>{
 const pages=[{cards:[payload(C2,'Anna','2','9')],matches:[match(C2,L1,'w3','collect',1)],next:C2},{cards:[payload(C1,'Elsa','1','42')],matches:[match(C1,L1,'w1')],next:null}];
 const seen=[],rpc=async(name,args)=>{seen.push(args.p_after);return pages.shift();};
 const hunt=await loadHunt(rpc,[L1]);
 assert.deepEqual([seen,hunt.cards.size,hunt.matches.length,hunt.complete],[[null,C2],2,2,true]);
 assert.deepEqual(huntRows(hunt).map(row=>row.card.name),['Elsa','Anna']);
 assert.deepEqual(huntRows(hunt,{mode:'collect'}).map(row=>row.card.name),['Anna']);
 assert.deepEqual(huntRows(hunt,{set:'1'}).map(row=>row.card.name),['Elsa']);
 assert.deepEqual(huntRows(hunt,{query:'ruby elsa'}).map(row=>row.card.name),['Elsa']);
 assert.equal(normalizeHuntCard(payload(C1,'Elsa','1','42')).ink[0],'Ruby');
 const endless=await loadHunt(async()=>({cards:[],matches:[],next:C1}),[L1],{pages:2});
 assert.equal(endless.complete,false);
});

test('Hunt shows the cards the wishlists look for, each with one Got it button, and the wants that ask for it',async t=>{
 const h=harness(t);h.controller.setActive(true);await flush();
 assert.deepEqual(h.names('wishlist_hunt')[0][1],{p_list_ids:[L1,L2],p_language:'en',p_after:null,p_limit:200});
 assert.deepEqual(h.names('wishlist_find_inbox')[0][1],{p_game:'lorcana'});
 const grid=h.node('lorcanaHuntGrid').innerHTML;
 assert.match(grid,/Elsa - Snow Queen/);assert.match(grid,/Need ×2/);assert.match(grid,/Upgrade ×1/);assert.match(grid,/>Collect</);assert.match(grid,/· Foil/);
 assert.equal((grid.match(/data-action="found"/g)||[]).length,2,'one button per card');assert.doesNotMatch(grid,/data-finish|<select/);
 assert.match(h.node('lorcanaHuntResults').textContent,/2 cards to look for/);
 assert.match(h.node('lorcanaHuntLists').innerHTML,/All 2 wishlists/);
 assert.match(h.node('lorcanaHuntSet').innerHTML,/Set 1/);
 h.node('lorcanaHuntMode').value='collect';h.node('lorcanaHuntMode').change();
 assert.match(h.node('lorcanaHuntResults').textContent,/1 cards to look for/);
 h.node('lorcanaHuntMode').value='';h.node('lorcanaHuntSearch').value='anna';h.node('lorcanaHuntSearch').input();
 assert.match(h.node('lorcanaHuntGrid').innerHTML,/Anna - Heir/);assert.doesNotMatch(h.node('lorcanaHuntGrid').innerHTML,/Elsa - Snow/);
});

test('a clear card is recorded at once; with several wants or finishes Got it opens a popup first; viewers say I found one',async t=>{
 const h=harness(t);h.controller.setActive(true);await flush();
 // Anna: one printing, one want, one finish: no popup.
 h.node('lorcanaHuntGrid').click(gridClick('found',C2));await flush();
 assert.equal(h.node('lorcanaHuntFoundDialog').open,false);
 const anna=h.names('wishlist_found')[0][1];assert.deepEqual([anna.p_list_id,anna.p_want_id,anna.p_card_id,anna.p_finish],[L1,'w3',C2,null]);
 assert.equal(h.names('wishlist_hunt').length,2);assert.match(h.node('lorcanaHuntStatus').textContent,/Added Anna - Heir to Arendelle to your collection/);
 // Elsa: two wants (an owner's Need and a viewer's foil Upgrade) and two finishes: the popup asks.
 h.node('lorcanaHuntGrid').click(gridClick('found',C1));
 assert.equal(h.node('lorcanaHuntFoundDialog').open,true);assert.equal(h.node('lorcanaHuntFoundTitle').textContent,'Elsa - Snow Queen');
 assert.equal(h.node('lorcanaHuntFoundVersionsRow').hidden,true);assert.equal(h.node('lorcanaHuntFoundWantRow').hidden,false);assert.equal(h.node('lorcanaHuntFoundFinishRow').hidden,false);
 assert.match(h.node('lorcanaHuntFoundWant').innerHTML,new RegExp(`value="w1\\|${L1}" selected`));assert.match(h.node('lorcanaHuntFoundWant').innerHTML,/Shared · Upgrade ×1 · Foil/);
 assert.equal(h.node('lorcanaHuntFoundConfirm').textContent,'Got it');assert.match(h.node('lorcanaHuntFoundFinish').innerHTML,/value="normal"[^>]*>Regular[^]*value="foil"/);
 h.node('lorcanaHuntFoundFinish').value='foil';h.node('lorcanaHuntFoundFinish').change();
 h.node('lorcanaHuntFoundForm').submit({preventDefault(){}});await flush();
 assert.equal(h.node('lorcanaHuntFoundDialog').open,false);
 const found=h.names('wishlist_found')[1][1];assert.deepEqual([found.p_list_id,found.p_want_id,found.p_card_id,found.p_finish],[L1,'w1',C1,'foil']);
 // Choosing the viewer's want turns the button into I found one and fixes the finish the want asks for.
 h.node('lorcanaHuntGrid').click(gridClick('found',C1));
 h.node('lorcanaHuntFoundWant').value=`w2|${L2}`;h.node('lorcanaHuntFoundWant').change();
 assert.equal(h.node('lorcanaHuntFoundConfirm').textContent,'I found one');assert.equal(h.node('lorcanaHuntFoundFinishRow').hidden,true);
 h.node('lorcanaHuntFoundForm').submit({preventDefault(){}});await flush();
 const report=h.names('wishlist_submit_find')[0][1];
 assert.deepEqual([report.p_list_id,report.p_card_id,report.p_want_id,report.p_note],[L2,C1,'w2','']);assert.match(h.node('lorcanaHuntStatus').textContent,/owners were told/);
 const failing=harness(t,{handlers:{wishlist_found:()=>{throw Object.assign(Error('Want version conflict'),{code:'40001'});}}});
 failing.controller.setActive(true);await flush();failing.node('lorcanaHuntGrid').click(gridClick('found',C2));await flush();
 assert.match(failing.node('lorcanaHuntStatus').textContent,/changed this wishlist at the same time/);
});

test('a card with several versions has one button; the popup lists the versions and records the one you got',async t=>{
 const family='ffffffff-ffff-4fff-8fff-ffffffffffff';
 const h=harness(t,{handlers:{wishlist_hunt:()=>({cards:[payload(C1,'Elsa - Snow Queen','1','42',{familyId:family}),payload(C2,'Elsa - Snow Queen','2','7',{familyId:family,rarity:{label:'Special',tier:'special'}})],
  matches:[match(C1,L1,'w1','need',1),match(C2,L1,'w1','need',1)],next:null})}});
 h.controller.setActive(true);await flush();
 const grid=h.node('lorcanaHuntGrid').innerHTML;
 assert.equal((grid.match(/<article/g)||[]).length,1);assert.equal((grid.match(/data-action=/g)||[]).length,1);assert.match(grid,/2 versions/);assert.doesNotMatch(grid,/variant-block/);assert.equal((grid.match(/Need ×1/g)||[]).length,1,'the want is listed once, not per version');assert.match(grid,/Set 1 \(Set 1\)/);assert.match(grid,/class="meta card-number">42</);assert.doesNotMatch(grid,/EN|Rare/);
 h.node('lorcanaHuntGrid').click(gridClick('found',family));
 assert.equal(h.node('lorcanaHuntFoundDialog').open,true);assert.equal(h.node('lorcanaHuntFoundVersionsRow').hidden,false);
 const versions=h.node('lorcanaHuntFoundVersions').innerHTML;
 assert.equal((versions.match(/type="radio"/g)||[]).length,2);assert.match(versions,new RegExp(`value="${C1}" checked`));assert.match(versions,/Set 2 \(Set 2\)/);
 h.node('lorcanaHuntFoundVersions').change({target:{value:C2}});
 assert.match(h.node('lorcanaHuntFoundVersions').innerHTML,new RegExp(`value="${C2}" checked`));
 h.node('lorcanaHuntFoundFinish').value='foil';h.node('lorcanaHuntFoundFinish').change();
 h.node('lorcanaHuntFoundForm').submit({preventDefault(){}});await flush();
 const found=h.names('wishlist_found')[0][1];assert.deepEqual([found.p_want_id,found.p_card_id,found.p_finish],['w1',C2,'foil']);
});
test('filtering Hunt on a set shows the version from that set only',async t=>{
 const family='ffffffff-ffff-4fff-8fff-ffffffffffff';
 const h=harness(t,{handlers:{wishlist_hunt:()=>({cards:[payload(C1,'Elsa - Snow Queen','1','42',{familyId:family}),payload(C2,'Elsa - Snow Queen','2','7',{familyId:family})],
  matches:[match(C1,L1,'w1','need',1),match(C2,L1,'w1','need',1)],next:null})}});
 h.controller.setActive(true);await flush();
 h.node('lorcanaHuntSet').value='2';h.node('lorcanaHuntSet').change();
 const grid=h.node('lorcanaHuntGrid').innerHTML;
 assert.match(grid,/Set 2 \(Set 2\)/);assert.doesNotMatch(grid,/Set 1/);assert.doesNotMatch(grid,/versions/);
});

test('owners accept or decline found cards and senders acknowledge feedback; unchecking a wishlist searches again',async t=>{
 const items=[{id:'f1',kind:'received',cardName:'Elsa',setName:'First',number:'42',image:null,finderName:'Sam',listName:'Elsa binder',targetLabel:'Exact card · Any finish',note:'In the shop'},{id:'f2',kind:'feedback',cardName:'Anna',status:'declined',reviewerName:'Ann',feedback:'Have it'}];
 const h=harness(t,{handlers:{wishlist_find_inbox:()=>({pendingCount:1,feedbackCount:1,items})}});
 h.controller.setActive(true);await flush();
 assert.equal(h.node('lorcanaHuntInbox').hidden,false);assert.match(h.node('lorcanaHuntInbox').innerHTML,/Sam found this for Elsa binder/);assert.match(h.node('lorcanaHuntInbox').innerHTML,/Declined by Ann/);
 h.node('lorcanaHuntInbox').click(inboxClick('accept'));await flush();
 assert.deepEqual(h.names('wishlist_review_find')[0][1],{p_id:'f1',p_decision:'accepted',p_feedback:''});
 h.node('lorcanaHuntInbox').click(inboxClick('decline'));await flush();assert.equal(h.names('wishlist_review_find')[1][1].p_decision,'declined');
 h.node('lorcanaHuntInbox').click(inboxClick('seen','f2'));await flush();assert.deepEqual(h.names('wishlist_read_find_feedback')[0][1],{p_id:'f2'});
 const before=h.names('wishlist_hunt').length;
 h.node('lorcanaHuntLists').click({target:{closest:s=>s==='[data-ms-toggle]'?{}:null}});
 assert.match(h.node('lorcanaHuntLists').innerHTML,/data-ms-id="1111[^"]*" checked/);
 h.node('lorcanaHuntLists').change({target:{closest:s=>s==='[data-ms-id]'?{checked:false,dataset:{msId:L2}}:null}});await flush();
 assert.equal(h.names('wishlist_hunt').length,before+1);assert.deepEqual(h.names('wishlist_hunt').at(-1)[1].p_list_ids,[L1]);
 assert.deepEqual(JSON.parse(h.values.get('dex-hunt-lorcana-hunt-lists-v1:a')),[L1]);
});

test('Hunt refreshes ownership when you return, and asks signed-out people to sign in',async t=>{
 const h=harness(t);h.controller.setActive(true);await flush();
 h.controller.setActive(false);h.controller.setActive(true);await flush();
 assert.equal(h.names('wishlist_hunt').length,2);
 h.node('lorcanaHuntRefresh').onclick();await flush();assert.equal(h.names('wishlist_hunt').length,3);
 const out=harness(t,{account:null});out.controller.setActive(true);await flush();
 assert.equal(out.calls.length,0);assert.match(out.node('lorcanaHuntStatus').textContent,/Sign in/);assert.match(out.node('lorcanaHuntGrid').innerHTML,/Sign in to hunt/);
});

test('Hunt product filter shows only cards and finishes included in the selected deck',async t=>{
 const h=harness(t,{handlers:{wishlist_hunt:()=>({cards:[payload(C1,'Ariel','1','1',{externalId:'1'}),payload(C2,'Belle','1','2',{externalId:'2'})],
  matches:[match(C1,L1,'normal'),match(C1,L2,'foil','upgrade',1,{finish:'foil'}),match(C2,L1,'outside')],next:null})}});
 h.controller.setActive(true);await flush();
 h.node('lorcanaHuntDeck').value='lorcana:S1-1';h.node('lorcanaHuntDeck').change();
 assert.match(h.node('lorcanaHuntGrid').innerHTML,/Ariel/);
 assert(!h.node('lorcanaHuntGrid').innerHTML.includes('Belle'));
 assert(!h.node('lorcanaHuntGrid').innerHTML.includes('data-want="foil"'));
 assert.match(h.node('lorcanaHuntDeckBrowser').innerHTML,/useful copies/);
});
test('the Hunt deck filter lists published decks, minus those owned in a collection the wishlists compare with',async t=>{
 const plain=harness(t);plain.controller.setActive(true);await flush();
 assert.match(plain.node('lorcanaHuntDeck').innerHTML,/S1-1/);assert.match(plain.node('lorcanaHuntDeck').innerHTML,/S1-2/);
 const h=harness(t,{handlers:{collection_decks_get:args=>({revision:1,state:{ownedProducts:args.p_collection_id==='c'?{'S1-1':'2026-12-27'}:{},decks:[]}})}});
 h.controller.setActive(true);await flush();
 assert.deepEqual(h.names('collection_decks_get').map(call=>call[1].p_collection_id),['c']);
 assert.doesNotMatch(h.node('lorcanaHuntDeck').innerHTML,/S1-1/);assert.match(h.node('lorcanaHuntDeck').innerHTML,/S1-2/);
 assert.doesNotMatch(h.node('lorcanaHuntDeckBrowser').innerHTML,/The Heart of Magic/);
});
test('the Hunt deck filter offers built decks that still have a wanted card, and narrows the cards to them',async t=>{
 const deck=(id,name,externalId)=>({id,game:'lorcana',name,description:'',addedAt:'2026-12-27T10:00:00.000Z',updatedAt:'2026-12-27T10:00:00.000Z',owned:true,cover:[],entries:[{externalId,finish:'any',quantity:2}]});
 const wanted=deck('3f2b8c1e-5a47-4d0e-9b6a-1c2d3e4f5a6b','Elsa control','42'),other=deck('4f2b8c1e-5a47-4d0e-9b6a-1c2d3e4f5a6b','Nothing wanted','7777');
 const h=harness(t,{handlers:{
  wishlist_hunt:()=>({...hunt1,cards:[payload(C1,'Elsa - Snow Queen','1','42',{externalId:'42'}),payload(C2,'Anna - Heir to Arendelle','1','7',{externalId:'7',finishes:['normal']})]}),
  collection_decks_get:()=>({revision:1,state:{ownedProducts:{},decks:[wanted,other]}})}});
 h.controller.setActive(true);await flush();
 assert.match(h.node('lorcanaHuntDeck').innerHTML,/Elsa control/);assert.doesNotMatch(h.node('lorcanaHuntDeck').innerHTML,/Nothing wanted/);
 assert.match(h.node('lorcanaHuntDeckBrowser').innerHTML,/Elsa control/);
 h.node('lorcanaHuntDeck').value=wanted.id;h.node('lorcanaHuntDeck').change();
 assert.match(h.node('lorcanaHuntGrid').innerHTML,/Elsa - Snow Queen/);assert.doesNotMatch(h.node('lorcanaHuntGrid').innerHTML,/Anna - Heir/);
});
