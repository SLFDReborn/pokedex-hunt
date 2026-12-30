import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogueFromSnapshot,loadLorcanaCatalogue,sortLorcanaCards,matchesLorcanaQuery,lorcanaFilterOptions,lorcanaFacts,groupVariants,versionsOf,splitCardName} from '../lorcana-catalogue.js';
import {storeCollections,readCollections,chooseCollection,fetchCollectionSnapshot,saveCollectionSnapshot,validCollections} from '../lorcana-collections.js';
import {validateEntries,previewDreamborn,exportDreamborn,mergeInventory} from '../lorcana-core.js';

const ID1='11111111-1111-4111-8111-111111111111',ID2='22222222-2222-4222-8222-222222222222',COL='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',COL2='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const raw=[
 {id:ID1,externalId:'1',name:'Ariel - On Human Legs',setCode:'1',setName:'The First Chapter',number:'1',identifier:'1/204 • EN • 1',image:'https://example.test/a.jpg',rarity:'Uncommon',ink:['Amber','Steel'],finishes:['foil','normal','sparkle'],dreamborn:'1/1',sourceListed:true},
 {id:ID2,externalId:'3551',name:'Vine Tendril',setCode:'Q3',setName:'Quest',number:'Vh',identifier:null,image:'http://insecure.test/a.jpg',rarity:'Special',ink:[],finishes:['normal'],dreamborn:null,sourceListed:false}];
const snapshot=(revision=5)=>({game:'lorcana',language:'en',revision,generatedOn:'2026-12-21T10:00:00Z',cards:raw});
const memoryStore=()=>{const map=new Map();return {map,read:async key=>map.has(key)?JSON.parse(JSON.stringify(map.get(key))):null,write:async(key,value)=>{map.set(key,JSON.parse(JSON.stringify(value)));}};};

test('cards browse oldest set first then by card number, and the search also finds franchise, ink and character',()=>{
 const card=(id,setCode,number,extra={})=>({id,name:'Card '+id,setCode,setName:'Set '+setCode,number,identifier:'',color:'',franchise:[],subtypes:[],kind:'',rarity:'Common',rarityTier:'common',...extra});
 const sets=[{code:'2',releaseDate:'2023-11-17'},{code:'1',releaseDate:'2023-08-18'},{code:'D23',releaseDate:'2023-08-01'},{code:'3'}];
 const sorted=sortLorcanaCards([card('a','2','1'),card('b','1','10'),card('c','1','2'),card('d','3','1'),card('e','D23','5')],sets);
 assert.deepEqual(sorted.map(c=>c.id),['e','c','b','a','d']);
 const elsa=card('x','1','3',{name:'Elsa - Snow Queen',color:'Sapphire',franchise:['Frozen'],kind:'Character',subtypes:['Floodborn']});
 for(const query of ['elsa','frozen','sapphire','floodborn','CHARACTER','',' snow '])assert.equal(matchesLorcanaQuery(elsa,query),true,query);
 assert.equal(matchesLorcanaQuery(elsa,'moana'),false);
 const options=lorcanaFilterOptions({sets,cards:[elsa,card('y','2','1',{color:'Amber-Steel',rarity:'Rare',rarityTier:'rare'})]});
 assert.deepEqual([options.sets.map(s=>s.code),options.inks,options.rarities],[['2','1'],['Amber','Sapphire','Steel'],['Common','Rare']]);
});

test('popup facts combine the snapshot with the full card when it is available',()=>{
 const card={setName:'First',setCode:'1',identifier:'1/204',number:'1',rarity:'Rare',color:'Amber-Steel',franchise:['Frozen'],kind:'Character',subtypes:[]};
 assert.deepEqual(lorcanaFacts(card).map(([label])=>label),['Set','Number','Rarity','Ink','Card type','Franchise']);
 const facts=Object.fromEntries(lorcanaFacts(card,{illustrator:'A. Artist',attributes:{cost:4,inkwell:true,text:'Sing'},traits:[{type:'subtype',label:'Hero'}]}));
 assert.deepEqual([facts.Ink,facts.Cost,facts.Inkable,facts.Subtype,facts.Illustrator,facts.Text],['Amber / Steel',4,'Yes','Hero','A. Artist','Sing']);
});

test('database snapshot becomes the shape the collection screen browses',()=>{
 const catalogue=catalogueFromSnapshot(snapshot());
 assert.deepEqual([catalogue.source,catalogue.language,catalogue.revision,catalogue.generatedOn,catalogue.cards.length],['database','en',5,'2026-12-21T10:00:00Z',2]);
 const [ariel,tendril]=catalogue.cards;
 assert.deepEqual(ariel,{id:ID1,externalId:'1',legacyId:'lorcana:lorcanajson:en:1',source:'lorcanajson',language:'en',name:'Ariel - On Human Legs',setCode:'1',setName:'The First Chapter',number:'1',
  identifier:'1/204 • EN • 1',image:'https://example.test/a.jpg',rarity:'Uncommon',rarityTier:'',color:'Amber-Steel',family:null,franchise:[],kind:'',subtypes:[],variants:['normal','foil'],dreamborn:{setNumber:'1',cardNumber:'1'},sourceListed:true});
 assert.deepEqual([tendril.image,tendril.color,tendril.dreamborn,tendril.sourceListed,tendril.identifier,tendril.number],[null,'',null,false,'','Vh']);
 for(const bad of [{...snapshot(),game:'pokemon'},{...snapshot(),language:'fr'},{...snapshot(),cards:'x'},{...snapshot(),revision:'abc'},{...snapshot(),cards:[{...raw[0],id:'nope'}]},{...snapshot(),cards:[{...raw[0],name:''}]}])
  assert.throws(()=>catalogueFromSnapshot(bad),/Lorcana/);
 assert.equal(catalogueFromSnapshot({...snapshot(),cards:[{...raw[0],dreamborn:'1/2/3'}]}).cards[0].dreamborn,null);
});

test('the catalogue is downloaded once per dataset revision and survives a bad connection',async()=>{
 const store=memoryStore(),calls=[];
 const rpc=revision=>async(name)=>{calls.push(name);if(name==='catalog_info')return {revisions:[{game:'lorcana',language:'en',revision}]};return snapshot(revision);};
 assert.equal((await loadLorcanaCatalogue({rpc:rpc(5),store})).revision,5);
 assert.deepEqual(calls,['catalog_info','catalog_snapshot']);assert.equal(store.map.get('lorcana:en:v3').revision,5);
 calls.length=0;await loadLorcanaCatalogue({rpc:rpc(5),store});assert.deepEqual(calls,['catalog_info']);
 calls.length=0;assert.equal((await loadLorcanaCatalogue({rpc:rpc(6),store})).revision,6);assert.deepEqual(calls,['catalog_info','catalog_snapshot']);assert.equal(store.map.get('lorcana:en:v3').revision,6);
 calls.length=0;assert.equal((await loadLorcanaCatalogue({rpc:rpc(6),store,online:false})).revision,6);assert.deepEqual(calls,[]);
 assert.equal((await loadLorcanaCatalogue({rpc:async()=>{throw Error('network');},store})).revision,6);
 await assert.rejects(loadLorcanaCatalogue({rpc:rpc(1),store:memoryStore(),online:false}),/Connect once/);
 await assert.rejects(loadLorcanaCatalogue({rpc:async()=>{throw Error('network');},store:memoryStore()}),/network/);
 const empty=memoryStore();await assert.rejects(loadLorcanaCatalogue({rpc:async name=>name==='catalog_info'?{revisions:[]}:{...snapshot(),game:'pokemon'},store:empty}),/Unexpected Lorcana/);assert.equal(empty.map.size,0);
});

test('collection lists are cached per account for a week and the remembered collection is preferred',()=>{
 const values=new Map(),storage={getItem:k=>values.has(k)?values.get(k):null,setItem:(k,v)=>values.set(k,v)};
 const list=[{id:COL,name:'Mine',permission:'owner',revision:'7'},{id:COL2,name:'Shared',permission:'viewer'}];
 const stored=storeCollections(storage,'u',list,1000);
 assert.deepEqual(stored,[{id:COL,name:'Mine',permission:'owner',revision:7,gameId:null,wishlistId:null},{id:COL2,name:'Shared',permission:'viewer',revision:0,gameId:null,wishlistId:null}]);
 assert.deepEqual(readCollections(storage,'u',1000+6*86400000),stored);
 assert.equal(readCollections(storage,'u',1000+8*86400000),null);assert.equal(readCollections(storage,'u',500),null);assert.equal(readCollections(storage,'other',1000),null);
 assert.equal(chooseCollection(stored,COL2).id,COL2);assert.equal(chooseCollection(stored,'gone').id,COL);assert.equal(chooseCollection([stored[1]],null).id,COL2);assert.equal(chooseCollection([],COL),null);
 for(const bad of ['x',[{id:'nope',name:'a',permission:'owner'}],[{id:COL,name:1,permission:'owner'}],[{id:COL,name:'a',permission:'admin'}]])assert.throws(()=>validCollections(bad));
});

test('collection reads and saves keep the inventory snapshot shape',async()=>{
 const calls=[];
 const rpc=async(name,args)=>{calls.push([name,args]);return name==='collection_get'?{id:COL,revision:'4',items:[{cardId:ID1,finish:'foil',quantity:2,version:1}]}:{revision:5,changed:1};};
 assert.deepEqual(await fetchCollectionSnapshot(rpc,COL),{revision:4,entries:[{cardId:ID1,variant:'foil',quantity:2}]});
 const next=[{cardId:ID1,variant:'foil',quantity:2},{cardId:ID2,variant:'normal',quantity:1}];
 const saved=await saveCollectionSnapshot(rpc,COL,4,next,[next[1]],'op-1');
 assert.deepEqual(saved,{revision:5,entries:next});
 assert.deepEqual(calls[1],['collection_set_items',{p_collection_id:COL,p_expected_revision:4,p_operation_id:'op-1',p_replace:false,
  p_items:[{cardId:ID2,finish:'normal',quantity:1}]}]);
 // Other games' cards in the same collection are not part of the Lorcana inventory and are never sent back.
 const mixed=async()=>({revision:7,items:[{cardId:ID1,game:'lorcana',finish:'foil',quantity:2},{cardId:ID2,game:'pokemon',finish:'reverse',quantity:9}]});
 assert.deepEqual(await fetchCollectionSnapshot(mixed,COL),{revision:7,entries:[{cardId:ID1,variant:'foil',quantity:2}]});
 await assert.rejects(fetchCollectionSnapshot(async()=>({items:'x'}),COL),/Invalid collection/);
 await assert.rejects(fetchCollectionSnapshot(async()=>({revision:-1,items:[]}),COL),/Invalid inventory revision/);
 await assert.rejects(saveCollectionSnapshot(async()=>({revision:'x'}),COL,0,[]),/Invalid inventory revision/);
});

test('Dreamborn import and export work with database card IDs, and entries accept both ID styles',()=>{
 const catalogue=catalogueFromSnapshot(snapshot());
 const preview=previewDreamborn('Set Number,Card Number,Variant,Count\n1,1,normal,2\n1,1,foil,1\n9,9,normal,1\n',catalogue,[]);
 assert.deepEqual(preview.entries,[{cardId:ID1,variant:'normal',quantity:2},{cardId:ID1,variant:'foil',quantity:1}]);
 assert.equal(preview.rows.filter(r=>r.reason).length,1);
 const exported=exportDreamborn(mergeInventory([],preview.entries),catalogue);
 assert.deepEqual(exported.skipped,[]);assert.match(exported.csv,/1,1,normal,2/);
 const byKey=rows=>[...rows].sort((a,b)=>(a.cardId+a.variant).localeCompare(b.cardId+b.variant));
 assert.deepEqual(byKey(previewDreamborn(exported.csv,catalogue,[]).entries),byKey(preview.entries));
 assert.equal(validateEntries([{cardId:ID1,variant:'normal',quantity:1},{cardId:'lorcana:lorcanajson:en:7',variant:'foil',quantity:1}]).length,2);
 for(const bad of ['not-an-id',ID1.slice(1),'lorcana:lorcanajson:fr:1'])assert.throws(()=>validateEntries([{cardId:bad,variant:'normal',quantity:1}]),/Invalid Lorcana inventory entry/);
});

test('printings with the same art are grouped for browsing, with their copies added up',()=>{
 const F='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',card=(id,family,setCode='1')=>({id,family,setCode,name:id,number:id});
 const cards=[card('a',F),card('b',null),card('c',F,'2'),card('d',null)];
 const groups=groupVariants(cards,c=>({a:1,c:2,d:5}[c.id]||0));
 assert.deepEqual(groups.map(g=>[g.key,g.cards.map(c=>c.id),g.owned]),[[F,['a','c'],3],['b',['b'],0],['d',['d'],5]]);
 assert.deepEqual(versionsOf(cards[2],{cards,sets:[{code:'1',releaseDate:'2023-01-01'},{code:'2',releaseDate:'2024-01-01'}]}).map(c=>c.id),['a','c']);
 assert.deepEqual(versionsOf(cards[1],{cards}).map(c=>c.id),['b']);
 assert.equal(catalogueFromSnapshot({...snapshot(),cards:[{...raw[0],family:F}]}).cards[0].family,F);
});
test('a Lorcana name is split into the character and its version title',()=>{
  assert.deepEqual(splitCardName('Ariel - On Human Legs'),{title:'Ariel',subtitle:'On Human Legs'});
  assert.deepEqual(splitCardName('Let It Go'),{title:'Let It Go',subtitle:''});
  assert.deepEqual(splitCardName('Mickey Mouse - Brave Little Tailor - Hero'),{title:'Mickey Mouse',subtitle:'Brave Little Tailor - Hero'});
});
