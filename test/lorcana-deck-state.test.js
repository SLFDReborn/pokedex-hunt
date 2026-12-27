import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyDeckState,validDeckState,validDeckSnapshot,setProductOwned,readDeckSnapshot,saveLocalDeckState,storeDeckSnapshot,decksUnsupported,fetchOwnedProducts,fetchHuntDecks,saveDeckState,validDeck,draftToDeck,upsertDeck,removeDeck,setDeckOwned,mergeDeckState} from '../lorcana-deck-state.js';
import {encodeInventory,decodeInventory,decodeBackupDecks} from '../lorcana-core.js';

const memory=()=>{const values=new Map();return {getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>values.set(key,String(value))};};
const local={key:'local',cloud:false},cloud={key:'a:c1',cloud:true};

test('deck state accepts only owned deck codes with dates and a bounded list of decks',()=>{
  assert.deepEqual(validDeckState({ownedProducts:{'S1-1':'2026-12-27'},decks:[]}),{ownedProducts:{'S1-1':'2026-12-27'},decks:[]});
  assert.throws(()=>validDeckState({ownedProducts:{'bad code':'2026-12-27'},decks:[]}));
  assert.throws(()=>validDeckState({ownedProducts:{'S1-1':'yesterday'},decks:[]}));
  assert.throws(()=>validDeckState({ownedProducts:{},decks:[1]}));
  assert.throws(()=>validDeckState({ownedProducts:{},decks:Array.from({length:101},()=>({}))}));
  assert.throws(()=>validDeckSnapshot({revision:-1,state:emptyDeckState()}));
});

test('marking a published deck owned keeps the first date and removing it forgets the date',()=>{
  const first=setProductOwned(emptyDeckState(),'S1-1',true,'2026-12-27T10:00:00.000Z');
  assert.equal(setProductOwned(first,'S1-1',true,'2027-01-01T00:00:00.000Z').ownedProducts['S1-1'],'2026-12-27T10:00:00.000Z');
  assert.deepEqual(setProductOwned(first,'S1-1',false),emptyDeckState());
  assert.deepEqual(first.decks,[]);
});

test('local deck state starts empty, is revision checked and cloud copies expire',()=>{
  const storage=memory();
  assert.deepEqual(readDeckSnapshot(storage,local),{revision:0,state:emptyDeckState()});
  const saved=saveLocalDeckState(storage,local,0,setProductOwned(emptyDeckState(),'Q1-2',true,'2026-12-27'));
  assert.equal(saved.revision,1);
  assert.throws(()=>saveLocalDeckState(storage,local,0,emptyDeckState()),/another tab/);
  assert.equal(readDeckSnapshot(storage,cloud),null);
  storeDeckSnapshot(storage,cloud,saved);
  assert.equal(readDeckSnapshot(storage,cloud).revision,1);
  assert.equal(readDeckSnapshot(storage,cloud,Date.now()+8*86400000),null);
});

test('databases without the deck functions are recognised, and unreadable collections are skipped when finding owned decks',async()=>{
  assert.equal(decksUnsupported({code:'PGRST202'}),true);
  assert.equal(decksUnsupported({message:'Could not find the function public.collection_decks_get'}),true);
  assert.equal(decksUnsupported(new Error('network')),false);
  const rpc=async(name,args)=>{
    if(args.p_collection_id==='c3')throw Error('denied');
    return {revision:1,state:{ownedProducts:args.p_collection_id==='c1'?{'S1-1':'2026-12-27'}:{'Q1-2':'2026-12-27'},decks:[]}};
  };
  assert.deepEqual([...await fetchOwnedProducts(rpc,['c1','c2','c3',null,'c1'])].sort(),['Q1-2','S1-1']);
});

test('saving sends the loaded revision and a validated document',async()=>{
  const calls=[];
  const rpc=async(name,args)=>{calls.push([name,args]);return {revision:args.p_expected_revision+1,state:args.p_state};};
  const result=await saveDeckState(rpc,'c1',4,setProductOwned(emptyDeckState(),'S1-1',true,'2026-12-27'),'op');
  assert.equal(result.revision,5);
  assert.deepEqual(calls[0],['collection_decks_save',{p_collection_id:'c1',p_expected_revision:4,p_operation_id:'op',p_state:{ownedProducts:{'S1-1':'2026-12-27'},decks:[]}}]);
  await assert.rejects(saveDeckState(rpc,'c1',0,{ownedProducts:{},decks:'x'}));
  assert.equal(calls.length,1);
});
const ID1='3f2b8c1e-5a47-4d0e-9b6a-1c2d3e4f5a6b',ID2='4f2b8c1e-5a47-4d0e-9b6a-1c2d3e4f5a6b',NOW='2026-12-28T10:00:00.000Z';
const draft=(extra={})=>({name:'  Elsa control  ',description:'',owned:true,cover:['1','9'],entries:[{externalId:'1',finish:'any',quantity:2},{externalId:'1',finish:'any',quantity:1},{externalId:'2',finish:'foil',quantity:1},{externalId:'3',finish:'normal',quantity:0}],...extra});

test('a built deck merges repeated entries, trims the name, keeps only covers that are in the deck and is limited to 60 cards',()=>{
  const deck=draftToDeck(draft(),null,NOW,ID1);
  assert.deepEqual(deck,{id:ID1,game:'lorcana',name:'Elsa control',description:'',addedAt:NOW,updatedAt:NOW,owned:true,cover:['1'],entries:[{externalId:'1',finish:'any',quantity:3},{externalId:'2',finish:'foil',quantity:1}]});
  const edited=draftToDeck(draft({name:'Elsa'}),deck,'2026-12-29T10:00:00.000Z',ID2);
  assert.deepEqual([edited.id,edited.addedAt,edited.updatedAt,edited.name],[ID1,NOW,'2026-12-29T10:00:00.000Z','Elsa']);
  assert.equal(draftToDeck({...draft(),entries:[{externalId:'1',finish:'normal',quantity:60}]},null,NOW,ID1).entries[0].quantity,60);
  assert.throws(()=>draftToDeck({...draft(),entries:[{externalId:'1',finish:'normal',quantity:30},{externalId:'2',finish:'normal',quantity:31}]},null,NOW,ID1),/at most 60/);
  assert.throws(()=>draftToDeck(draft({name:'  '}),null,NOW,ID1));
  assert.throws(()=>draftToDeck(draft({name:'n'.repeat(81)}),null,NOW,ID1));
});

test('deck validation mirrors the database rules',()=>{
  const deck=draftToDeck(draft(),null,NOW,ID1);
  assert.deepEqual(validDeck(deck),deck);
  for(const bad of [{extra:1},{id:'x'},{game:'pokemon'},{name:''},{description:'d'.repeat(501)},{addedAt:'2026-12-28'},{owned:'yes'},{cover:['1','1']},{cover:['1','2','3']},
    {entries:[{externalId:'1',finish:'gold',quantity:1}]},{entries:[{externalId:'x',finish:'any',quantity:1}]},{entries:[{externalId:'1',finish:'any',quantity:0}]},
    {entries:[{externalId:'1',finish:'any',quantity:1.5}]},{entries:[{externalId:'1',finish:'any',quantity:1,note:1}]},
    {entries:[{externalId:'1',finish:'any',quantity:1},{externalId:'1',finish:'any',quantity:1}]},{entries:Array.from({length:61},(_,i)=>({externalId:String(i+1),finish:'any',quantity:1}))}])
    assert.throws(()=>validDeck({...deck,...bad}),undefined,JSON.stringify(bad).slice(0,60));
  assert.throws(()=>validDeckState({ownedProducts:{},decks:[deck,deck]}),/Duplicate/);
  assert.deepEqual(validDeckState({ownedProducts:{},decks:[deck]}).decks,[deck]);
});

test('decks are added, changed, owned or not, removed and merged from a backup without losing what is there',()=>{
  const one=draftToDeck(draft(),null,NOW,ID1),two=draftToDeck(draft({name:'Other'}),null,NOW,ID2);
  let state=upsertDeck(emptyDeckState(),one);
  state=upsertDeck(state,{...one,name:'Renamed'});
  assert.deepEqual(state.decks.map(deck=>deck.name),['Renamed']);
  assert.equal(setDeckOwned(state,ID1,false,'2026-12-30T10:00:00.000Z').decks[0].owned,false);
  assert.throws(()=>setDeckOwned(state,ID2,false),/no longer exists/);
  assert.deepEqual(removeDeck(upsertDeck(state,two),ID1).decks.map(deck=>deck.id),[ID2]);
  assert.throws(()=>upsertDeck({ownedProducts:{},decks:Array.from({length:100},(_,i)=>({...one,id:`3f2b8c1e-5a47-4d0e-9b6a-${String(i).padStart(12,'0')}`}))},two),/at most 100/);
  const merged=mergeDeckState({ownedProducts:{'S1-1':'2026-12-01'},decks:[one,two]},{ownedProducts:{'S1-1':'2026-12-20','Q1-2':'2026-12-20'},decks:[{...one,name:'From backup'}]});
  assert.deepEqual(merged.decks.map(deck=>deck.name),['Other','From backup']);
  assert.deepEqual(merged.ownedProducts,{'S1-1':'2026-12-01','Q1-2':'2026-12-20'});
});

test('backups carry decks from version 2 on, older readers of version 1 keep working and bad decks are refused',()=>{
  const entries=[{cardId:'lorcana:lorcanajson:en:1',variant:'normal',quantity:2}],state={ownedProducts:{'S1-1':'2026-12-27'},decks:[draftToDeck(draft(),null,NOW,ID1)]};
  const v1=encodeInventory(entries);
  assert.equal(v1.version,1);assert.equal(v1.decks,undefined);assert.equal(decodeBackupDecks(v1),null);
  const v2=JSON.parse(JSON.stringify(encodeInventory(entries,state)));
  assert.equal(v2.version,2);assert.deepEqual(decodeInventory(v2),entries);assert.deepEqual(decodeBackupDecks(v2),state);
  assert.throws(()=>decodeBackupDecks({...v2,decks:{ownedProducts:{},decks:[{id:'x'}]}}));
  assert.throws(()=>decodeInventory({...v2,version:3}));
});

test('Hunt gets the owned published decks and the built decks of every readable collection once',async()=>{
  const deck=draftToDeck(draft(),null,NOW,ID1);
  const rpc=async(name,args)=>{if(args.p_collection_id==='bad')throw Error('denied');return {revision:1,state:{ownedProducts:{'S1-1':'2026-12-27'},decks:args.p_collection_id==='c1'?[deck]:[]}};};
  const result=await fetchHuntDecks(rpc,['c1','c2','bad',null,'c1']);
  assert.deepEqual([...result.ownedProducts],['S1-1']);
  assert.deepEqual(result.customDecks.map(item=>[item.id,item.kind]),[[ID1,'custom']]);
});
