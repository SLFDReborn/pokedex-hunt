import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {decksFor,deckRelevance,deckContains,deckMatchesWant,wishlistMatches} from '../product-decks.js';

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
