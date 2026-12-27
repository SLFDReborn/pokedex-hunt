import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parseDeckList,formatDeckList,matchDeckList} from '../deck-list.js';
import {decksFor,externalIndex} from '../product-decks.js';

const catalogue={sets:[{code:'1',releaseDate:'2023-08-18'},{code:'2',releaseDate:'2023-11-17'}],cards:[
  {id:'a',externalId:'1',name:'Elsa - Snow Queen',setCode:'1',number:'1',rarity:'Special',variants:['foil'],sourceListed:true},
  {id:'b',externalId:'41',name:'Elsa - Snow Queen',setCode:'1',number:'41',rarity:'Uncommon',variants:['normal','foil'],sourceListed:true},
  {id:'c',externalId:'207',name:'Elsa - Snow Queen',setCode:'1',number:'207',rarity:'Enchanted',variants:['foil'],sourceListed:true},
  {id:'d',externalId:'60',name:'Let It Go',setCode:'2',number:'60',rarity:'Rare',variants:['normal'],sourceListed:true},
  {id:'e',externalId:'61',name:'Maleficent - Monstrous Dragon',setCode:'1',number:'61',rarity:'Legendary',variants:['normal','foil'],sourceListed:false}]};

test('deck lists parse quantities, finishes, comments and bare names',()=>{
  const rows=parseDeckList('# my deck\n3 Elsa - Snow Queen\n\n2x Let It Go (regular)\n1 × Elsa - Snow Queen (FOIL)\nMaleficent\r\n// note\n101 Dalmatians\n0 Nothing');
  assert.deepEqual(rows.map(row=>[row.quantity,row.name,row.finish]),[[3,'Elsa - Snow Queen',null],[2,'Let It Go','normal'],[1,'Elsa - Snow Queen','foil'],[1,'Maleficent',null],[1,'101 Dalmatians',null]]);
  assert.deepEqual(parseDeckList(''),[]);
});

test('names are matched to the regular printing of the oldest set, finishes only when the card has them, and unknown names are reported',()=>{
  const {entries,notFound}=matchDeckList(parseDeckList('3 Elsa snow queen\n1 Elsa - Snow Queen (foil)\n2 let it go (foil)\n1 Elsa - Snow Queen\n2 Maleficent - Monstrous Dragon\n1 Moana'),catalogue);
  assert.deepEqual(entries,[{externalId:'41',finish:'any',quantity:4},{externalId:'41',finish:'foil',quantity:1},{externalId:'60',finish:'any',quantity:2}]);
  assert.deepEqual(notFound.map(row=>row.name),['Maleficent - Monstrous Dragon','Moana']);
});

test('a deck exports sorted by name with foils marked, and the list reads back to the same cards',async()=>{
  const index=new Map(catalogue.cards.map(card=>[card.externalId,card]));
  const deck={entries:[{externalId:'60',finish:'normal',quantity:2},{externalId:'41',finish:'foil',quantity:1},{externalId:'41',finish:'any',quantity:3},{externalId:'999',finish:'any',quantity:1}]};
  const text=formatDeckList(deck,index);
  assert.equal(text,'3 Elsa - Snow Queen\n1 Elsa - Snow Queen (foil)\n2 Let It Go');
  assert.deepEqual(matchDeckList(parseDeckList(text),catalogue).entries.map(entry=>entry.quantity).sort(),[1,2,3]);
  // A published deck survives the round trip card for card (by name), so every line is found.
  const real=JSON.parse(await readFile(new URL('../data/lorcana-en.json',import.meta.url),'utf8')),starter=decksFor('lorcana').find(item=>item.code==='S1-1');
  const lines=parseDeckList(formatDeckList(starter,externalIndex(real)));
  const back=matchDeckList(lines,real);
  assert.equal(back.notFound.length,0);
  assert.equal(back.entries.reduce((sum,entry)=>sum+entry.quantity,0),60);
});