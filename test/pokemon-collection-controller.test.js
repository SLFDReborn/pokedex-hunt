import test from 'node:test';
import assert from 'node:assert/strict';
import {setupPokemonCollection} from '../pokemon-collection.js';

const flush=async()=>{for(let i=0;i<10;i++)await new Promise(resolve=>setImmediate(resolve));};
const U1='11111111-1111-4111-8111-111111111111',U2='22222222-2222-4222-8222-222222222222';
const COL_A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',COL_V='cccccccc-cccc-4ccc-8ccc-cccccccccccc',SET_UUID='99999999-9999-4999-8999-999999999999';
const payload=(id,external,name,finishes,owned)=>({id,externalId:external,name,collectorNumber:'7',setId:SET_UUID,setExternalId:'sv1',setCode:'SVI',setName:'Scarlet & Violet',rarity:{label:'Rare',tier:'rare'},imageUrl:null,finishes,owned});
const search={revision:3,permission:'owner',total:2,summary:{copies:6,cards:2},cards:[payload(U1,'sv1-7','Pikachu',['normal','reverse'],{normal:2,reverse:1}),payload(U2,'sv1-8','Raichu',['holo'],{holo:3})]};
const index={sets:[{id:'sv1',uuid:SET_UUID,name:'Scarlet & Violet',code:'SVI',date:'2023-03-31'}],rarityTiers:[{code:'rare',label:'Rare'}],cardKinds:[{id:5,code:'energy',label:'Energy'}],cardTypes:[{id:7,code:'fire',label:'Fire'}]};
const collections=[{id:COL_A,name:'Family',permission:'owner',revision:1},{id:COL_V,name:'Shared',permission:'viewer',revision:1}];

function harness(t,{account={userId:'a'},handlers={},catalogue={}}={}){
 const nodes=new Map(),calls=[],values=new Map(),downloads=[];
 const node=id=>{
  if(!nodes.has(id))nodes.set(id,{value:'',textContent:'',innerHTML:'',hidden:false,disabled:false,open:false,files:[],children:[],
   addEventListener(name,fn){this[name]=fn;},replaceChildren(...items){this.innerHTML='';this.children=items;},append(...items){this.children.push(...items);},
   showModal(){this.open=true;},close(){this.open=false;},setAttribute(){}});
  return nodes.get(id);
 };
 const originals=new Map();
 const setGlobal=(key,value)=>{originals.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});};
 t.after(()=>{for(const [key,descriptor] of originals){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}});
 setGlobal('document',{getElementById:node,querySelectorAll:()=>[],createElement:()=>({click(){}})});
 setGlobal('window',{addEventListener(){},scrollTo(){}});
 setGlobal('navigator',{onLine:true});
 setGlobal('localStorage',{getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)});
 setGlobal('URL',Object.assign(function(){},{createObjectURL:blob=>{downloads.push(blob);return 'blob:test';},revokeObjectURL(){}}));
 const state={account};
 const defaults={collection_claim_invites:()=>0,collection_list_mine:()=>collections,collection_search:()=>search,
  collection_adjust_item:args=>({cardId:args.p_card_id,finish:args.p_finish,quantity:99,version:1}),
  collection_get:()=>({id:COL_A,revision:3,items:[{cardId:U1,game:'pokemon',finish:'normal',quantity:2},{cardId:U2,game:'lorcana',finish:'foil',quantity:5}]}),
  collection_set_items:args=>({revision:args.p_expected_revision+1,changed:args.p_items.length})};
 const rpc=(name,args)=>{calls.push([name,args]);const handler=handlers[name]||defaults[name];if(!handler)return Promise.reject(Error('unexpected '+name));try{return Promise.resolve(handler(args));}catch(error){return Promise.reject(error);}};
 const pika={uuid:U1,id:'sv1-7',name:'Pikachu',localId:'7',setId:'sv1',variants:{normal:true,reverse:true}};
 const cat={index:async()=>index,searchCards:async()=>({total:1,cards:[pika]}),cardsByExternalIds:async ids=>ids.includes('sv1-7')?[pika]:[],...catalogue};
 const detail={view:null,open(view){this.view=view;},update(view){this.view=view;}};
 const controller=setupPokemonCollection({getAccount:()=>state.account,notify:()=>{},rpc,catalogue:cat,cardDetail:detail});
 const names=n=>calls.filter(c=>c[0]===n);
 return {node,calls,names,state,controller,values,downloads,detail};
}
const tile=(card=U1)=>({target:{closest:s=>s==='[data-card]'?{dataset:{card}}:null}});
const csvFile=text=>({name:'owned.csv',size:text.length,arrayBuffer:async()=>new TextEncoder().encode(text).buffer});
const CSV='Locale;Set;Id;Number;Name;Quantity;Folder Quantity;Variant\r\nInternational;Scarlet & Violet;sv1-7;7;Pikachu;3;4;Standard\r\nInternational;Scarlet & Violet;sv1-7;7;Pikachu;1;4;Reverse Holo\r\n';

test('the Database tab lists every card page by page, in every language, with filters; the Collection tab lists only owned cards',async t=>{
 const h=harness(t);h.controller.setActive(true);await flush();
 assert.equal(h.node('pcolPicker').hidden,false);assert.match(h.node('pcolCollection').innerHTML,/value="aaaa[^"]*" selected/);assert.match(h.node('pcolCollection').innerHTML,/Shared \(view only\)/);
 const first=h.names('collection_search')[0][1];
 assert.deepEqual([first.p_collection_id,first.p_game,first.p_language,first.p_ownership,first.p_set_ids,first.p_limit,first.p_offset],[COL_A,'pokemon',null,'all',null,48,0]);
 assert.equal(h.node('pcolName').textContent,'Family');assert.equal(h.node('pcolSummary').textContent,'6 copies · 2 cards');assert.match(h.node('pcolResults').textContent,/2 cards in the catalogue/);
 const grid=h.node('pcolGrid').innerHTML;
 assert.match(grid,/Pikachu/);assert.match(grid,/3 copies owned/);assert.match(grid,/browse-card owned/);assert.doesNotMatch(grid,/data-finish|type="number"/);
 assert.match(h.node('pcolSet').innerHTML,/value="99999999[^"]*">Scarlet &amp; Violet · SVI/);assert.match(h.node('pcolKind').innerHTML,/Energy/);assert.match(h.node('pcolType').innerHTML,/Energy<\/span><span class="multiselect-value">Any/);
 h.node('pcolSet').value=SET_UUID;h.node('pcolKind').value='energy';h.node('pcolFilter').value='missing';
 const pick=(id,msId)=>{h.node(id).click({target:{closest:s=>s==='[data-ms-toggle]'?{}:null}});assert.match(h.node(id).innerHTML,/type="checkbox"/);h.node(id).change({target:{closest:s=>s==='[data-ms-id]'?{checked:true,dataset:{msId}}:null}});};
 pick('pcolType','7');pick('pcolRarity','rare');assert.match(h.node('pcolType').innerHTML,/multiselect-value">Fire</);await flush();h.node('pcolSet').change();await flush();
 const filtered=h.names('collection_search').at(-1)[1];
 assert.deepEqual([filtered.p_set_ids,filtered.p_trait_ids,filtered.p_any_trait_ids,filtered.p_rarity_tiers,filtered.p_ownership],[[SET_UUID],[5],[7],['rare'],'missing']);
 h.node('pcolMore').onclick();await flush();assert.equal(h.names('collection_search').at(-1)[1].p_offset,2);
 // The Collection tab only asks for owned cards, whatever the ownership filter says.
 h.controller.setMode('collection');await flush();
 assert.equal(h.names('collection_search').at(-1)[1].p_ownership,'owned');assert.match(h.node('pcolResults').textContent,/cards owned/);
});

test('copies are changed in the card popup as additive adjustments; viewers cannot edit; the card leaves the Collection tab once its last copy is removed',async t=>{
 const h=harness(t,{handlers:{collection_adjust_item:args=>({cardId:args.p_card_id,finish:args.p_finish,quantity:args.p_finish==='normal'?3:4,version:1})}});
 h.controller.setActive(true);await flush();
 h.node('pcolGrid').click(tile());
 assert.equal(h.detail.view.title,'Pikachu');assert.equal(h.detail.view.editable,true);assert.deepEqual(h.detail.view.finishes.map(f=>[f.code,f.quantity]),[['normal',2],['reverse',1]]);
 await h.detail.view.adjust('normal',1);await flush();
 const [,args]=h.names('collection_adjust_item')[0];
 assert.deepEqual([args.p_collection_id,args.p_card_id,args.p_finish,args.p_quantity_delta],[COL_A,U1,'normal',1]);assert.match(args.p_operation_id,/^[0-9a-f-]{36}$/);
 assert.equal(h.node('pcolSummary').textContent,'7 copies · 2 cards');assert.equal(h.detail.view.finishes[0].quantity,3);assert.match(h.node('pcolGrid').innerHTML,/4 copies owned/);
 // A viewer's popup is read only and nothing is sent.
 const viewer=harness(t,{handlers:{collection_list_mine:()=>[collections[1]],collection_search:()=>({...search,permission:'viewer'})}});
 viewer.controller.setActive(true);await flush();viewer.node('pcolGrid').click(tile());
 assert.equal(viewer.detail.view.editable,false);assert.match(viewer.detail.view.note,/View only/);assert.equal(viewer.node('pcolImport').disabled,true);
 await viewer.detail.view.adjust('normal',1);assert.equal(viewer.names('collection_adjust_item').length,0);
 // A failed save keeps the old count and says so in the popup.
 const failing=harness(t,{handlers:{collection_adjust_item:()=>{throw Error('Boom');}}});
 failing.controller.setActive(true);await flush();failing.node('pcolGrid').click(tile());await failing.detail.view.adjust('normal',1);await flush();
 assert.match(failing.detail.view.note,/Could not save. Boom/);assert.equal(failing.node('pcolSummary').textContent,'6 copies · 2 cards');
 // Removing every copy: both finishes drop to zero and the card disappears from the Collection tab when the popup closes.
 const removing=harness(t,{handlers:{collection_adjust_item:args=>({cardId:args.p_card_id,finish:args.p_finish,quantity:0,version:2})}});
 removing.controller.setMode('collection');removing.controller.setActive(true);await flush();removing.node('pcolGrid').click(tile());
 await removing.detail.view.remove();await flush();
 assert.deepEqual(removing.names('collection_adjust_item').map(c=>[c[1].p_finish,c[1].p_quantity_delta]),[['normal',-2],['reverse',-1]]);
 assert.match(removing.node('pcolGrid').innerHTML,/Pikachu/);removing.detail.view.onClose();
 assert.doesNotMatch(removing.node('pcolGrid').innerHTML,/Pikachu/);assert.match(removing.node('pcolGrid').innerHTML,/Raichu/);assert.match(removing.node('pcolResults').textContent,/1 cards owned/);
});

test('a DexTCG export is previewed with before and after counts and imported against the loaded revision',async t=>{
 const h=harness(t);h.controller.setActive(true);await flush();
 h.node('pcolImport').onclick();assert.equal(h.node('pcolImportDialog').open,true);
 h.node('pcolImportFiles').files=[csvFile(CSV)];await h.node('pcolImportPreview').onclick();await flush();
 assert.match(h.node('pcolImportSummary').textContent,/2 card finishes to update/);assert.match(h.node('pcolImportSummary').textContent,/replace the owned quantity/);
 assert.match(h.node('pcolImportRows').innerHTML,/reverse holo/);assert.equal(h.node('pcolImportApply').disabled,false);
 // Only Pokémon copies count as "owned now": the Lorcana item in the same collection is ignored.
 h.node('pcolImportMode').value='add';h.node('pcolImportMode').onchange();
 assert.match(h.node('pcolImportSummary').textContent,/importing the same file twice adds them twice/);
 await h.node('pcolImportApply').onclick();await flush();
 const [,args]=h.names('collection_set_items')[0];
 assert.deepEqual([args.p_collection_id,args.p_expected_revision,args.p_replace],[COL_A,3,false]);
 assert.deepEqual(args.p_items,[{cardId:U1,finish:'normal',quantity:5},{cardId:U1,finish:'reverse',quantity:1}]);
 assert.match(h.node('pcolImportStatus').textContent,/Imported 2 card finishes into Family/);
 assert.equal(h.names('collection_search').length,2);
 h.node('pcolImportReport').onclick();assert.match(await h.downloads.at(-1).text(),/Pikachu/);
});

test('import conflicts, unknown backups and finish handling are reported instead of guessed',async t=>{
 const conflict=harness(t,{handlers:{collection_set_items:()=>{throw Object.assign(Error('changed'),{code:'40001'});}}});
 conflict.controller.setActive(true);await flush();conflict.node('pcolImport').onclick();
 conflict.node('pcolImportFiles').files=[csvFile(CSV)];await conflict.node('pcolImportPreview').onclick();await flush();
 await conflict.node('pcolImportApply').onclick();await flush();
 assert.match(conflict.node('pcolImportStatus').textContent,/Preview the files again/);
 // Finish handling: a label the catalogue does not know is skipped, unless finishes are ignored.
 const odd=harness(t);odd.controller.setActive(true);await flush();odd.node('pcolImport').onclick();
 odd.node('pcolImportFiles').files=[csvFile(CSV.replace('Reverse Holo','Trick or Trade 2023'))];await odd.node('pcolImportPreview').onclick();await flush();
 assert.match(odd.node('pcolImportSummary').textContent,/1 card finishes to update/);assert.match(odd.node('pcolImportSummary').textContent,/1 rows use an approximated finish/);assert.match(odd.node('pcolImportRows').innerHTML,/Approximated: Finish “trick or trade 2023” is not recognised; counted as regular/);
 odd.node('pcolImportFinish').value='strict';odd.node('pcolImportFinish').onchange();
 assert.match(odd.node('pcolImportSummary').textContent,/1 owned rows could not be imported/);assert.match(odd.node('pcolImportSummary').textContent,/Not imported because: Finish “trick or trade #” is not recognised/);assert.match(odd.node('pcolImportRows').innerHTML,/not recognised/);
 odd.node('pcolImportFinish').value='ignore';odd.node('pcolImportFinish').onchange();
 assert.match(odd.node('pcolImportSummary').textContent,/0 owned rows could not be imported/);
 const backup={name:'backup.json',size:100,text:async()=>JSON.stringify({format:'pokedex-hunt-pokemon-collection',version:1,language:'en',entries:[{cardId:'sv1-7',finish:'normal',quantity:2},{cardId:'zz9-1',finish:'normal',quantity:1}]})};
 odd.node('pcolImportFiles').files=[backup];await odd.node('pcolImportPreview').onclick();await flush();
 assert.match(odd.node('pcolImportRows').innerHTML,/Not in the catalogue yet/);
 assert.equal(odd.names('collection_set_items').length,0);
});

test('a big import is saved in blocks of 5,000, shows a capped table, and reports what was saved when a block fails',async t=>{
 const ids=Array.from({length:12000},(_,i)=>`x${i}`),uuid=i=>`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`;
 const found=new Map(ids.map((id,i)=>[id,{uuid:uuid(i+1),id,name:id,localId:'1',setId:'s',variants:{normal:true}}]));
 const backup={name:'big.json',size:500000,text:async()=>JSON.stringify({format:'pokedex-hunt-pokemon-collection',version:1,language:'en',entries:ids.map(cardId=>({cardId,finish:'normal',quantity:1}))})};
 const run=async failAt=>{
  let saves=0;
  const h=harness(t,{handlers:{collection_get:()=>({id:COL_A,revision:3,items:[]}),collection_set_items:args=>{if(++saves===failAt)throw Error('Timeout');return {revision:args.p_expected_revision+1,changed:args.p_items.length};}},
   catalogue:{cardsByExternalIds:async list=>list.map(id=>found.get(id)).filter(Boolean)}});
  h.controller.setActive(true);await flush();h.node('pcolImport').onclick();
  h.node('pcolImportFiles').files=[backup];await h.node('pcolImportPreview').onclick();await flush();
  assert.match(h.node('pcolImportSummary').textContent,/12000 card finishes to update/);
  assert.equal((h.node('pcolImportRows').innerHTML.match(/<tr>/g)||[]).length,1001);assert.match(h.node('pcolImportRows').innerHTML,/Showing 1,000 of 12,000 rows/);
  await h.node('pcolImportApply').onclick();await flush();return h;
 };
 const ok=await run(0);
 assert.deepEqual(ok.names('collection_set_items').map(c=>[c[1].p_items.length,c[1].p_expected_revision]),[[5000,3],[5000,4],[2000,5]]);
 assert.match(ok.node('pcolImportStatus').textContent,/Imported 12,000 card finishes/);
 const failed=await run(2);
 assert.match(failed.node('pcolImportStatus').textContent,/Timeout.*5,000 of 12,000 card finishes were already saved/);
});

test('with several languages every language is shown by default, one can be chosen, and the filters follow',async t=>{
 const jaIndex={...index,sets:[{id:'SV2a',uuid:'88888888-8888-4888-8888-888888888888',name:'ポケモンカード151',code:'SV2a',date:'2023'}]};
 const h=harness(t,{catalogue:{languages:async()=>['en','ja'],languageName:code=>({en:'English',ja:'Japanese'}[code]||code),index:async lang=>lang==='ja'?jaIndex:index}});
 h.controller.setActive(true);await flush();
 assert.equal(h.node('pcolLanguage').hidden,false);assert.match(h.node('pcolLanguage').innerHTML,/All languages/);assert.match(h.node('pcolLanguage').innerHTML,/value="ja"/);
 assert.equal(h.names('collection_search')[0][1].p_language,null);
 assert.match(h.node('pcolSet').innerHTML,/Scarlet &amp; Violet · SVI \[English\]/);assert.match(h.node('pcolSet').innerHTML,/ポケモンカード151 · SV2a \[Japanese\]/);
 assert.match(h.node('pcolGrid').innerHTML,/lang-badge">EN</);
 h.node('pcolSet').value=SET_UUID;
 h.node('pcolLanguage').value='ja';await h.node('pcolLanguage').change();await flush();
 const last=h.names('collection_search').at(-1)[1];
 assert.deepEqual([last.p_language,last.p_set_ids],['ja',null]);
 assert.match(h.node('pcolSet').innerHTML,/ポケモンカード151/);assert.doesNotMatch(h.node('pcolSet').innerHTML,/Scarlet/);
 assert.equal(h.values.get('dex-hunt-pokemon-collection-language-v2'),'ja');
 // Export covers every language in one pass.
 h.node('pcolBackup').onclick();await flush();
 assert.equal(h.names('collection_search').at(-1)[1].p_language,null);
});

test('exports read every owned card from the database, and signed-out or local visitors are pointed to sign in',async t=>{
 const h=harness(t);h.controller.setActive(true);await flush();
 h.node('pcolBackup').onclick();await flush();
 const backup=JSON.parse(await h.downloads.at(-1).text());
 assert.deepEqual(backup.entries.map(e=>[e.cardId,e.finish,e.quantity]),[['sv1-7','normal',2],['sv1-7','reverse',1],['sv1-8','holo',3]]);
 assert.equal(h.names('collection_search').at(-1)[1].p_limit,500);
 h.node('pcolExport').onclick();await flush();assert.match(await h.downloads.at(-1).text(),/Set code,Set,Number/);
 const out=harness(t,{account:null});out.controller.setActive(true);await flush();
 assert.equal(out.calls.length,0);assert.match(out.node('pcolStatus').textContent,/Sign in/);assert.match(out.node('pcolGrid').innerHTML,/Sign in under Profile/);
 const local=harness(t,{account:{local:true}});local.controller.setActive(true);await flush();
 assert.equal(local.calls.length,0);assert.match(local.node('pcolStatus').textContent,/need an account/);
 // Coming back to the tab keeps what was loaded; Refresh reloads.
 const before=h.calls.length;h.controller.setActive(false);h.controller.setActive(true);await flush();
 assert.equal(h.calls.length,before);h.node('pcolRefresh').onclick();await flush();assert.equal(h.names('collection_list_mine').length,2);
});

// ---- Characters (species) and Decks
const SPECIES_ID='ffffffff-ffff-4fff-8fff-ffffffffffff';
const species=(name,code,cards,owned)=>({id:code==='25'?SPECIES_ID:'f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2',code,sortKey:Number(code),name,cardCount:cards,ownedCount:owned,image:'https://img.test/'+code+'.png'});
const speciesCard=(id,external,name,finishes,owned)=>({...payload(id,external,name,finishes,owned),subjects:[{id:SPECIES_ID,kind:'species',code:'25',name:'Pikachu'}]});
const DECK_ID='dddddddd-dddd-4ddd-8ddd-dddddddddddd',STAMP='2026-12-28T10:00:00.000Z',U3='33333333-3333-4333-8333-333333333333',U4='44444444-4444-4444-8444-444444444444';
const deck=(extra={})=>({id:DECK_ID,game:'pokemon',name:'Pika rush',description:'Fast and cheap',addedAt:STAMP,updatedAt:STAMP,owned:true,cover:[U3],entries:[{cardId:U3,finish:'any',quantity:4},{cardId:U4,finish:'holo',quantity:2}],...extra});
const deckCards={cards:[payload(U3,'sv1-9','Pikachu ex',['normal','reverse'],{normal:2}),payload(U4,'sv1-10','Raichu ex',['holo'],{holo:1})]};
const click=(selector,dataset)=>({target:{closest:s=>s===selector?{dataset}:null}});

test('Characters lists the species with their completion; a species page loads its cards and follows copies added in the popup',async t=>{
 const h=harness(t,{handlers:{collection_species:()=>[species('Pikachu','25',2,1),species('Bulbasaur','1',3,0)],
  collection_species_cards:()=>({permission:'owner',total:2,cards:[speciesCard(U1,'sv1-7','Pikachu',['normal'],{}),speciesCard(U2,'sv1-8','Raichu',['holo'],{holo:1})]}),
  collection_adjust_item:args=>({cardId:args.p_card_id,finish:args.p_finish,quantity:1,version:1})}});
 h.controller.setActive(true);await flush();
 h.controller.open('characters','','database');await flush();
 assert.equal(h.node('pcolGroupsPanel').hidden,false);assert.equal(h.node('pcolCardsPanel').hidden,true);assert.equal(h.controller.route(),'/characters');
 assert.deepEqual(h.names('collection_species')[0][1],{p_collection_id:COL_A,p_language:null});
 let list=h.node('pspeciesGrid').innerHTML;
 assert.match(list,/Pikachu/);assert.match(list,/#0025 · 2 cards/);assert.match(list,/1 \/ 2 · 50%/);assert.match(list,/Bulbasaur/);assert.match(h.node('pspeciesResults').textContent,/2 characters · counting Family/);
 h.node('pspeciesSearch').value='bulba';h.node('pspeciesSearch').input();assert.doesNotMatch(h.node('pspeciesGrid').innerHTML,/Pikachu/);h.node('pspeciesSearch').value='';h.node('pspeciesSearch').input();
 // The Collection tab only lists the species it holds a card of.
 h.controller.setMode('collection');h.controller.open('characters','','collection');await flush();assert.doesNotMatch(h.node('pspeciesGrid').innerHTML,/Bulbasaur/);assert.match(h.node('pspeciesGrid').innerHTML,/Pikachu/);
 h.controller.setMode('database');await flush();assert.match(h.node('pspeciesGrid').innerHTML,/Bulbasaur/);
 h.node('pspeciesGrid').click(click('[data-open-species]',{openSpecies:'25'}));await flush();
 assert.equal(h.controller.route(),'/characters/25');assert.equal(h.node('pspeciesDetail').hidden,false);
 const asked=h.names('collection_species_cards')[0][1];
 assert.deepEqual([asked.p_collection_id,asked.p_subject_id,asked.p_ownership,asked.p_offset],[COL_A,SPECIES_ID,'all',0]);
 const page=h.node('pspeciesDetail').innerHTML;
 assert.match(page,/<h2>Pikachu<\/h2>/);assert.match(page,/<strong>50%<\/strong> · 1 of 2 in Family/);assert.match(page,/data-card="1111/);assert.match(page,/data-card="2222/);assert.match(page,/data-species-filter/);
 // Adding the first copy of Pikachu completes the species: the page and its counts follow without asking again.
 h.node('pspeciesDetail').click(tile(U1));assert.equal(h.detail.view.title,'Pikachu');
 await h.detail.view.adjust('normal',1);await flush();
 assert.match(h.node('pspeciesDetail').innerHTML,/<strong>100%<\/strong> · 2 of 2 in Family · complete/);assert.equal(h.names('collection_species').length,1);
 h.node('pspeciesDetail').click(click('[data-species-action="back"]',{}));await flush();
 assert.equal(h.controller.route(),'/characters');assert.match(h.node('pspeciesGrid').innerHTML,/2 \/ 2 · 100%/);
 // A species filter reloads the page with the ownership asked for.
 h.node('pspeciesGrid').click(click('[data-open-species]',{openSpecies:'25'}));await flush();
 h.node('pspeciesDetail').change({target:{closest:s=>s==='[data-species-filter]'?{value:'missing'}:null}});await flush();
 assert.equal(h.names('collection_species_cards').at(-1)[1].p_ownership,'missing');
});

test('Decks lists the decks built in the collection with their completion; owners mark them owned, viewers only look',async t=>{
 const saves=[];
 const handlers={collection_decks_get:()=>({revision:2,state:{ownedProducts:{},decks:[deck(),{...deck({id:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',name:'Lorcana one',game:'lorcana',cover:['1'],entries:[{externalId:'1',finish:'any',quantity:4}]})}]}}),
  collection_cards:()=>deckCards,collection_decks_save:args=>{saves.push(args);return {revision:args.p_expected_revision+1,state:args.p_state};}};
 const h=harness(t,{handlers});h.controller.setActive(true);await flush();
 h.controller.open('decks','','database');await flush();
 assert.equal(h.node('pcolDecksPanel').hidden,false);assert.deepEqual(h.names('collection_cards')[0][1].p_card_ids.sort(),[U3,U4].sort());
 const gallery=h.node('pdeckGrid').innerHTML;
 assert.match(gallery,/Pika rush/);assert.doesNotMatch(gallery,/Lorcana one/);assert.match(gallery,/6 cards/);assert.match(gallery,/50% in collection/);assert.match(gallery,/Owned/);
 h.node('pdeckGrid').click(click('[data-open-deck]',{openDeck:DECK_ID}));await flush();
 assert.equal(h.controller.route(),'/decks/'+DECK_ID);
 const page=h.node('pdeckDetail').innerHTML;
 assert.match(page,/<h2>Pika rush<\/h2>/);assert.match(page,/Fast and cheap/);assert.match(page,/<strong>50%<\/strong> in this collection · 3 of 6 cards/);assert.match(page,/2 of 4 owned/);assert.match(page,/1 of 2 owned · Holo/);assert.match(page,/Owned · tap to remove/);
 h.node('pdeckDetail').click(click('[data-deck-action]',{deckAction:'owned'}));await flush();
 assert.deepEqual([saves.length,saves[0].p_expected_revision,saves[0].p_state.decks.map(item=>[item.name,item.owned])],[1,2,[['Pika rush',false],['Lorcana one',true]]],'the other game\'s deck is saved along unchanged');
 assert.match(h.node('pdeckDetail').innerHTML,/I own this deck/);
 // The Collection tab shows owned decks only.
 h.controller.setMode('collection');h.controller.open('decks','','collection');await flush();
 assert.match(h.node('pdeckResults').textContent,/0 decks/,'the deck was just marked as not owned');
 // A viewer cannot change anything.
 const viewer=harness(t,{handlers:{...handlers,collection_list_mine:()=>[collections[1]],collection_search:()=>({...search,permission:'viewer'})}});
 viewer.controller.setActive(true);await flush();viewer.controller.open('decks',DECK_ID,'database');await flush();
 assert.equal(viewer.node('pdeckNew').disabled,true);assert.match(viewer.node('pdeckDetail').innerHTML,/data-deck-action="owned" disabled/);assert.match(viewer.node('pdeckDetail').innerHTML,/View only/);
});

test('a new deck is built from the database search, keeps at most 60 cards and is saved as a Pokémon deck in the collection\'s document',async t=>{
 const saves=[];
 const h=harness(t,{handlers:{collection_decks_get:()=>({revision:0,state:{ownedProducts:{},decks:[]}}),collection_cards:()=>({cards:[]}),
  collection_decks_save:args=>{saves.push(args);return {revision:1,state:args.p_state};}}});
 h.controller.setActive(true);await flush();h.controller.open('decks','','database');await flush();
 assert.match(h.node('pdeckGrid').innerHTML,/No decks yet/);assert.equal(h.node('pdeckNew').disabled,false);
 h.node('pdeckNew').click();assert.equal(h.node('pdeckBuilderDialog').open,true);assert.equal(h.node('pdeckBuilderTitle').textContent,'New deck');
 h.node('pdeckBuilderSearch').value='pika';h.node('pdeckBuilderSearch').input();await new Promise(resolve=>setTimeout(resolve,380));await flush();
 const searched=h.names('collection_search').at(-1)[1];assert.deepEqual([searched.p_query,searched.p_ownership,searched.p_language,searched.p_limit],['pika','all',null,24]);
 assert.match(h.node('pdeckBuilderResults').innerHTML,/Pikachu/);assert.match(h.node('pdeckBuilderResults').innerHTML,/Reverse holo/);
 const add=(id,finish)=>h.node('pdeckBuilderResults').click({target:{closest:s=>s==='[data-add]'?{closest:()=>({dataset:{cardId:id},querySelector:()=>({value:finish})})}:null}});
 add(U1,'any');add(U1,'any');add(U2,'holo');
 assert.equal(h.node('pdeckBuilderCount').textContent,'3 / 60 cards');assert.match(h.node('pdeckBuilderCards').innerHTML,/Pikachu/);
 for(let i=0;i<60;i++)add(U1,'any');assert.equal(h.node('pdeckBuilderCount').textContent,'60 / 60 cards');assert.match(h.node('pdeckBuilderStatus').textContent,/at most 60/);assert.match(h.node('pdeckBuilderWarnings').textContent,/Pikachu \(\d+\)/);
 h.node('pdeckBuilderCards').click({target:{closest:s=>s==='[data-act]'?{tagName:'BUTTON',dataset:{act:'remove'},closest:()=>({dataset:{cardId:U1,finish:'any'}})}:null}});
 assert.equal(h.node('pdeckBuilderCount').textContent,'1 / 60 cards');
 h.node('pdeckBuilderName').value='  Raichu pile  ';h.node('pdeckBuilderDescription').value='';h.node('pdeckBuilderOwned').checked=true;
 h.node('pdeckBuilderForm').submit({preventDefault(){}});await flush();
 assert.equal(saves.length,1);const saved=saves[0].p_state.decks[0];
 assert.deepEqual([saves[0].p_expected_revision,saved.game,saved.name,saved.owned,saved.entries],[0,'pokemon','Raichu pile',true,[{cardId:U2,finish:'holo',quantity:1}]]);
 assert.equal(h.node('pdeckBuilderDialog').open,false);assert.equal(h.controller.route(),'/decks/'+saved.id);
 // Decks need the database update: without it the view says so instead of failing.
 const old=harness(t,{handlers:{collection_decks_get:()=>{throw Object.assign(Error('function not found'),{code:'PGRST202'});}}});
 old.controller.setActive(true);await flush();old.controller.open('decks','','database');await flush();
 assert.match(old.node('pdeckStatus').textContent,/latest database update/);assert.equal(old.node('pdeckNew').disabled,true);
});