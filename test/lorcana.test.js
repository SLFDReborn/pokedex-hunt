import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {previewDreamborn,exportDreamborn,mergeInventory,encodeInventory,decodeInventory,parseDreambornCsv,normalizeLorcanaCatalogue} from '../lorcana-core.js';
import {readInventorySnapshot,storeInventorySnapshot,saveLocalInventory,inventoryStorageKey} from '../lorcana-storage.js';
const catalogue=JSON.parse(await readFile(new URL('../data/lorcana-en.json',import.meta.url),'utf8'));
const fixture=await readFile(new URL('./fixtures/lorcana-starter-decks.csv',import.meta.url),'utf8');
const head='Set Number,Card Number,Variant,Count\n';
test('supplied starter decks resolve all 55 finishes and preserve 120 copies through Dreamborn round trip',()=>{
 const preview=previewDreamborn(fixture,catalogue);
 assert.equal(preview.rows.length,55);assert.equal(preview.entries.length,55);assert.equal(preview.entries.reduce((n,r)=>n+r.quantity,0),120);
 assert(preview.entries.some(r=>r.variant==='foil'));
 const saved=mergeInventory([],preview.entries),twice=mergeInventory(saved,preview.entries);
 assert.deepEqual(twice,saved);
 const exported=exportDreamborn(saved,catalogue);assert.deepEqual(exported.skipped,[]);
 assert.deepEqual(mergeInventory([],previewDreamborn(exported.csv,catalogue).entries),saved);
 assert.deepEqual(decodeInventory(encodeInventory(saved)),saved);
});
test('BOM, reordered columns, quoted fields and CRLF work; malformed CSV fails explicitly',()=>{
 const preview=previewDreamborn('\uFEFFCount,Variant,Card Number,Set Number,Notes\r\n2,normal,"041",9,"a,b\nline ""two"""\r\n',catalogue);
 assert.equal(preview.entries.length,1);assert.equal(preview.entries[0].quantity,2);
 for(const value of [head+'9,41,normal,"2', 'Set Number,Card Number,Variant,Variant\n', 'Set Number,Card Number,Count\n'])assert.throws(()=>parseDreambornCsv(value));
 assert(previewDreamborn(head+'9,41,normal,2,extra',catalogue).rows[0].reason);
});
test('zero-padded set numbers as written by Dreamborn exports resolve; set 0 stays unverified',()=>{
 const padded=previewDreamborn('Set Number,Card Number,Variant,Count,Name\n009,041,normal,2,"Any"\n',catalogue);
 assert.equal(padded.entries.length,1);assert.equal(padded.rows[0].set,'9');
 assert.deepEqual(padded.entries,previewDreamborn(head+'9,41,normal,2',catalogue).entries);
 assert.equal(previewDreamborn(head+'000,41,normal,2',catalogue).entries.length,0);
});
test('unknown, promo, ambiguous, unsupported finish and invalid quantity rows never mutate inventory',()=>{
 for(const row of ['P3,57,foil,1','12,57/P3,foil,1','999,1,normal,1','9,41,rainbow,1','9,41,normal,-1','9,41,normal,1.5','9,41,normal,10000','9,41,normal,','9,41,normal,Infinity']){
  const result=previewDreamborn(head+row,catalogue);assert.equal(result.entries.length,0,row);assert(result.rows[0].reason);
 }
 const card=catalogue.cards.find(c=>c.dreamborn?.setNumber==='9'&&c.number==='41');
 assert.equal(previewDreamborn(head+'9,41,normal,1',{cards:[card,{...card,id:'lorcana:lorcanajson:en:999999'}]}).entries.length,0);
 assert.equal(previewDreamborn(head+'9,41,normal,1\n9,041,normal,2',catalogue).entries.length,0);
 assert.equal(previewDreamborn(head.trim()+',Language\n9,41,normal,1,fr',catalogue).entries.length,0);
});
test('counts replace represented finishes, zero clears only its finish, other cards are retained',()=>{
 const entries=previewDreamborn(head+'9,41,normal,5\n9,41,foil,2\n9,103,normal,3',catalogue).entries;
 assert.equal(entries.length,3);
 const changes=previewDreamborn(head+'9,41,normal,0',catalogue,entries);
 assert.equal(changes.rows[0].before,5);
 const next=mergeInventory(entries,changes.entries);assert.equal(next.length,2);assert.equal(next.find(r=>r.variant==='foil').quantity,2);
 assert.deepEqual(mergeInventory(next,changes.entries),next);
});
test('unmapped inventory stays in full backups and is reported on CSV export',()=>{
 const entries=[{cardId:'lorcana:lorcanajson:en:999999',variant:'foil',quantity:1}];
 assert.deepEqual(decodeInventory(encodeInventory(entries)),entries);assert.equal(exportDreamborn(entries,catalogue).skipped.length,1);
 assert.throws(()=>decodeInventory({format:'pokedex-hunt-wants',version:2}));
 assert.throws(()=>encodeInventory([{...entries[0],quantity:-1}]));
 assert.throws(()=>encodeInventory([...entries,...entries]));
});
test('provider normalization keeps promos distinct and preserves retired identities',()=>{
 const raw={metadata:{language:'en',generatedOn:'2026-01-01'},sets:{1:{name:'First'}},cards:[{id:1,fullName:'Card',number:1,setCode:'1',fullIdentifier:'1/204 • EN • 1',foilTypes:['None','Silver'],images:{thumbnail:'javascript:bad'}}]};
 const data=normalizeLorcanaCatalogue(raw);assert.equal(data.cards[0].image,null);assert.deepEqual(data.cards[0].dreamborn,{setNumber:'1',cardNumber:'1'});
 const promo=normalizeLorcanaCatalogue({...raw,cards:[{...raw.cards[0],id:2,promoGrouping:'P1',fullIdentifier:'1 TFC • EN • 1/P1'}]},data);
 assert.equal(promo.cards.length,2);assert.equal(promo.cards[0].dreamborn,null);assert.equal(promo.cards[1].sourceListed,false);
 assert.throws(()=>normalizeLorcanaCatalogue({...raw,metadata:{language:'fr'}}));
});
test('snapshots are account/list scoped, expire offline, and reject stale local writes',()=>{
 const values=new Map(),storage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)};
 const a={key:'a:list',cloud:true},b={key:'b:list',cloud:true};
 storeInventorySnapshot(storage,a,{revision:1,entries:[]});assert.equal(readInventorySnapshot(storage,b),null);
 assert.equal(readInventorySnapshot(storage,a,Date.now()+8*86400000),null);
 const local={key:'local',cloud:false};saveLocalInventory(storage,local,0,[]);
 assert.throws(()=>saveLocalInventory(storage,local,0,[]),/another tab/);
 assert.equal(readInventorySnapshot(storage,local).revision,1);
 values.set(inventoryStorageKey(a),'broken');assert.throws(()=>readInventorySnapshot(storage,a));
});
