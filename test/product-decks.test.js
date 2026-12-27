import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {bundleGateway} from '../scripts/deck-bundles.mjs';
import {decksFor,deckRelevance,deckContains,deckMatchesWant,wishlistMatches,deckCompletion,missingCopies,deckCover,deckInks,externalIndex,collectionDecks,huntDecks,sortDecks,deckIsOwned,findDeck,deckSlug,allDecks,copyWarnings,wishlistNeeds} from '../product-decks.js';

const card = (id, number, familyId = null) => ({id, setCode:'1', number:String(number), familyId});
const entry = (number, quantity, finish = 'normal') => ({externalId:String(number),setCode:'1',number:String(number),quantity,finish});
const match = (cardId, wantId, remaining = 1, extra = {}) => ({cardId,wantId,listId:'list',mode:'need',remaining,finish:null,...extra});
const hunt = (cards, matches) => ({cards:new Map(cards.map(c=>[c.id,c])),matches,complete:true});

test('deck counts use remaining copies, cap supply and respect finish and list boundaries',()=>{
  const deck={entries:[entry(1,3),entry(2,1,'foil')]};
  const h=hunt([card('a',1),card('b',2)],[match('a','w',2),match('b','x',4,{finish:'normal'}),match('a','other',10,{listId:'other'})]);
  assert.equal(deckRelevance(deck,h,'list').copies,2);
  assert.equal(deckRelevance(deck,h,'other').copies,3);
  assert.equal(deckMatchesWant(deck,card('b',2),{finish:'normal'}),false);
  assert.equal(deckRelevance(deck,hunt([card('a',1)],[]),'list').copies,0);
  assert.equal(deckRelevance(deck,null,'list'),null);
});

test('one broad want cannot spend its remaining quantity on every matching card',()=>{
  const deck={entries:[entry(1,3),entry(2,3)]};
  assert.equal(deckRelevance(deck,hunt([card('a',1),card('b',2)],[match('a','character',2),match('b','character',2)]),'list').copies,2);
});

test('overlapping wants allocate copies without double counting and reroute to fill exact wants',()=>{
  const deck={entries:[entry(1,1),entry(2,1)]};
  const h=hunt([card('a',1),card('b',2)],[match('a','broad'),match('a','exact'),match('b','broad')]);
  assert.equal(deckRelevance(deck,h,'list').copies,2);
  assert.equal(deckRelevance({entries:[entry(1,1)]},h,'list').copies,1);
});

test('collect counts one per art family; separate printings count independently without a family',()=>{
  const deck={entries:[entry(1,3),entry(2,3)]};
  const matches=[match('a','set',1,{mode:'collect'}),match('b','set',1,{mode:'collect'})];
  assert.equal(deckRelevance(deck,hunt([card('a',1,'family'),card('b',2,'family')],matches),'list').copies,1);
  assert.equal(deckRelevance(deck,hunt([card('a',1,'family'),card('b',2,'family')],matches),'list','all').copies,2);
  assert.equal(deckRelevance(deck,hunt([card('a',1),card('b',2)],matches),'list').copies,2);
});

test('deck badges exclude requested finishes not supplied by the product',()=>{
  const deck={entries:[entry(1,3)]}, a=card('a',1);
  assert.equal(wishlistMatches(hunt([a],[match('a','foil',1,{finish:'foil'})]),[a],deck).length,0);
  assert.equal(deckContains(deck,a),true);
  assert.equal(deckContains(deck,{...a,externalId:'999'}),false);
});

test('bundled product contents resolve to catalogue printings and starter decks have 60 cards',async()=>{
  const catalogue=JSON.parse(await readFile(new URL('../data/lorcana-en.json',import.meta.url),'utf8'));
  const cards=new Map(catalogue.cards.map(c=>[c.externalId,c])),decks=decksFor('lorcana');
  assert(decks.length>=20);
  assert.equal(new Set(decks.map(d=>d.id)).size,decks.length);
  for(const deck of decks){
    for(const entry of deck.entries){
      const card=cards.get(entry.externalId);assert(card,`${deck.id}/${entry.externalId}`);
      assert.equal(entry.setCode,card.setCode);assert.equal(entry.number,card.number);
      assert(Number.isInteger(entry.quantity)&&entry.quantity>0);
      assert(card.variants.includes(entry.finish),`${deck.id}/${entry.externalId}/${entry.finish}`);
    }
    if(deck.type==='Starter Deck')assert.equal(deck.entries.reduce((n,e)=>n+e.quantity,0),60,deck.id);
  }
});
test('completion needs the exact finish of published entries, fills any-finish entries from either finish and ignores unknown cards',()=>{
  const cards=[{id:'a',externalId:'1',variants:['normal','foil']},{id:'b',externalId:'2',variants:['normal','foil']},{id:'c',externalId:'3',variants:['normal','foil']}];
  const index=new Map(cards.map(c=>[c.externalId,c]));
  const owned={'a|normal':1,'a|foil':5,'b|normal':1,'c|normal':1,'c|foil':1};
  const deck={entries:[{...entry(1,2),externalId:'1'},{...entry(2,1,'foil'),externalId:'2'},{...entry(3,2,'any'),externalId:'3'},{...entry(9,1),externalId:'9'}]};
  const result=deckCompletion(deck,(card,finish)=>owned[`${card.id}|${finish}`]||0,index);
  assert.deepEqual([result.total,result.covered,result.missing,result.percent,result.complete],[6,3,3,50,false]);
  assert.deepEqual(missingCopies(result).map(item=>[item.card.id,item.finish,item.quantity]),[['a','normal',1],['b','foil',1]]);
  assert.equal(deckCompletion({entries:[]},()=>0,index).percent,0);
  const full=deckCompletion({entries:[{...entry(1,1),externalId:'1'}]},()=>1,index);
  assert.deepEqual([full.percent,full.complete],[100,true]);
});

test('published decks pick their featured cards, scenario decks take their inks from their cards, and a chosen cover wins',async()=>{
  const catalogue=JSON.parse(await readFile(new URL('../data/lorcana-en.json',import.meta.url),'utf8')),index=externalIndex(catalogue);
  const names=code=>deckCover(decksFor('lorcana').find(deck=>deck.code===code),index).map(card=>card.name.split(' - ')[0]);
  assert.deepEqual(names('S1-1').sort(),['Mickey Mouse','Moana']);
  assert.deepEqual(names('Q1-2'),['Mulan','Piglet']);
  assert.deepEqual(names('G1-1').sort(),['Maleficent','Stitch']);
  for(const deck of decksFor('lorcana'))assert.equal(deckCover(deck,index).length,2,deck.code);
  const scenario=decksFor('lorcana').find(deck=>deck.code==='Q1-1');
  assert.deepEqual(deckInks(scenario,index),[]);
  const starter=decksFor('lorcana').find(deck=>deck.code==='S1-1');
  assert.deepEqual(deckInks({...starter,colors:[]},index),['Amber','Amethyst']);
  const chosen={...scenario,cover:[scenario.entries[0].externalId]};
  assert.deepEqual(deckCover(chosen,index).map(card=>card.externalId),[scenario.entries[0].externalId]);
  assert(decksFor('lorcana').every(deck=>/^\d{4}-\d{2}-\d{2}$/.test(deck.releaseDate)),'every bundled deck has a release date');
});

test('Database lists every deck, Collection the owned ones and Hunt the published decks not owned yet',()=>{
  const decks=decksFor('lorcana'),state={ownedProducts:{'S1-1':'2026-12-27'},decks:[{id:'mine',game:'lorcana',name:'Mine',entries:[],addedAt:'2026-12-28T10:00:00Z'}]};
  const everything=allDecks('lorcana',state);
  assert.equal(everything.length,decks.length+1);
  assert.deepEqual(collectionDecks(everything,state).map(deckSlug).sort(),['S1-1','mine']);
  assert.equal(deckIsOwned(everything.at(-1),{ownedProducts:{},decks:[]}),true);
  const hunted=huntDecks(everything,new Set(['S1-1','S1-2']));
  assert(!hunted.some(deck=>['S1-1','S1-2','mine'].includes(deckSlug(deck))));assert.equal(hunted.length,decks.length-2);
  assert.equal(findDeck(everything,'mine').name,'Mine');
  assert.equal(sortDecks(everything)[0].id,'mine');
  assert.equal(sortDecks(everything)[1].code,'S14-1');
});
test('Gateway is two decks: each starter deck plus the reward-pack cards that share its inks',async()=>{
  const deck=(code,name,colors,entries)=>({code,name,type:'Gateway',colors,source:code,entries});
  const row=(id,quantity)=>({externalId:id,finish:'normal',quantity});
  const ink={a:'Amber-Amethyst',b:'Ruby',c:'Amber',d:'Sapphire'};
  const decks=[deck('G1-1','One Starter Deck',['Amber','Amethyst'],[row('a',1)]),deck('G1-2','Two Starter Deck',['Ruby','Sapphire'],[row('b',1)]),
    deck('G1-3','Reward Pack 1',[],[row('a',1),row('b',2),row('c',1)]),deck('G1-4','Reward Pack 2',[],[row('c',1),row('d',3)]),{...deck('S1-1','Other',['Amber'],[row('c',1)]),type:'Starter Deck'}];
  const bundled=bundleGateway(decks,entry=>ink[entry.externalId]);
  assert.deepEqual(bundled.map(d=>d.code),['G1-1','G1-2','S1-1']);
  assert.deepEqual(bundled[0].entries.map(e=>[e.externalId,e.quantity]),[['a',2],['c',2]]);
  assert.deepEqual(bundled[1].entries.map(e=>[e.externalId,e.quantity]),[['b',3],['d',3]]);
  assert.deepEqual(bundled[0].includes.map(part=>part.code),['G1-3','G1-4']);
  assert.equal(decks[0].entries[0].quantity,1,'the input is not changed');
  assert.throws(()=>bundleGateway(decks,()=>'Steel'),/fits no Gateway starter deck/);
  assert.equal(bundleGateway(decks.slice(2,4),()=>'Ruby').length,2,'without a starter deck nothing is merged');

  const gateway=decksFor('lorcana').filter(d=>d.type==='Gateway');
  assert.deepEqual(gateway.map(d=>d.code),['G1-1','G1-2']);
  const catalogue=JSON.parse(await readFile(new URL('../data/lorcana-en.json',import.meta.url),'utf8')),cards=new Map(catalogue.cards.map(c=>[c.externalId,c]));
  for(const d of gateway){
    assert.equal(d.entries.reduce((n,e)=>n+e.quantity,0),66,d.code);
    assert(d.entries.every(e=>cards.get(e.externalId).color.split('-').every(ink=>d.colors.includes(ink))),d.code);
    assert.deepEqual(d.includes.map(part=>part.code),['G1-3','G1-4','G1-5','G1-6']);
  }
});
test('any-finish entries of built decks accept wants for either finish; counts by card name flag more than four copies',()=>{
  const deck={entries:[{...entry(1,2,'any'),externalId:'1'}]},a=card('a',1);
  assert.equal(deckMatchesWant(deck,{...a,externalId:'1'},{finish:'foil'}),true);
  assert.equal(deckRelevance(deck,hunt([a],[match('a','w',2,{finish:'foil'})]),'list').copies,2);
  assert.equal(deckRelevance({entries:[entry(1,2,'normal')]},hunt([a],[match('a','w',2,{finish:'foil'})]),'list').copies,0);
  const cards=new Map([['1',{name:'Elsa - Snow Queen'}],['2',{name:'Elsa - Snow Queen'}],['3',{name:'Elsa - Spirit of Winter'}]]);
  const big={entries:[{externalId:'1',finish:'normal',quantity:3},{externalId:'2',finish:'foil',quantity:2},{externalId:'3',finish:'normal',quantity:4}]};
  assert.deepEqual(copyWarnings(big,cards),[{name:'Elsa - Snow Queen',copies:5}]);
  assert.deepEqual(copyWarnings({entries:[{externalId:'9',finish:'any',quantity:9}]},cards),[]);
});

test('Hunt offers built decks only while one of their cards is still wanted',()=>{
  const published=decksFor('lorcana').slice(0,2),mine={id:'mine',kind:'custom',name:'Mine',entries:[]};
  assert.deepEqual(huntDecks([...published,mine],new Set()).map(deckSlug),published.map(deckSlug));
  assert.deepEqual(huntDecks([...published,mine],new Set([published[0].code]),deck=>deck.id==='mine').map(deckSlug),[published[1].code,'mine']);
});
test('the missing cards of a deck become one Need per card and finish, with what the deck needs and what is missing',()=>{
  const cards=new Map([['1',{id:'a',externalId:'1',variants:['normal','foil']}],['2',{id:'b',externalId:'2',variants:['normal','foil']}]]);
  const deck={entries:[{externalId:'1',finish:'any',quantity:3},{externalId:'1',finish:'foil',quantity:1},{externalId:'2',finish:'normal',quantity:2},{externalId:'9',finish:'any',quantity:1}]};
  const owned={'a|normal':1,'a|foil':1,'b|normal':2};
  const needs=wishlistNeeds(deckCompletion(deck,(card,finish)=>owned[`${card.id}|${finish}`]||0,cards));
  assert.deepEqual(needs.map(item=>[item.card.id,item.finish,item.needed,item.missing]),[['a',null,3,2]]);
});
