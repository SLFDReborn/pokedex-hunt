import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {previewDreamborn,exportDreamborn,exportImportReport,mergeInventory,encodeInventory,decodeInventory,parseDreambornCsv,normalizeLorcanaCatalogue,summarizeImport,importedQuantity} from '../lorcana-core.js';
import {readInventorySnapshot,storeInventorySnapshot,inventoryStorageKey} from '../lorcana-storage.js';
const catalogue=JSON.parse(await readFile(new URL('../data/lorcana-en.json',import.meta.url),'utf8'));
const fixture=await readFile(new URL('./fixtures/lorcana-starter-decks.csv',import.meta.url),'utf8');
const head='Set Number,Card Number,Variant,Count\n';
test('import summary counts positive changes per set and newly owned printings once across finishes',()=>{
 const [a,b,c]=catalogue.cards.slice(0,3);
 const data={cards:[{...a,setCode:'10',setName:'Ten'},{...b,setCode:'2',setName:'Two'},{...c,setCode:'2',setName:'Two'}]};
 const existing=[{cardId:a.id,variant:'normal',quantity:5},{cardId:c.id,variant:'foil',quantity:1}];
 const incoming=[{cardId:a.id,variant:'normal',quantity:3},{cardId:a.id,variant:'foil',quantity:2},
  {cardId:b.id,variant:'normal',quantity:2},{cardId:b.id,variant:'foil',quantity:1},{cardId:c.id,variant:'normal',quantity:0}];
 const hunt={matches:[{cardId:b.id,finish:'foil',remaining:1},{cardId:b.id,finish:null,remaining:3},
  {cardId:a.id,finish:null,remaining:1},{cardId:c.id,finish:null,remaining:1}]};
 assert.deepEqual(summarizeImport(existing,incoming,data,hunt),{sets:[
  {code:'2',name:'Two',copies:3,unique:1},{code:'10',name:'Ten',copies:2,unique:0}],wanted:1});
 assert.equal(summarizeImport(existing,incoming,data).wanted,null);
 assert.deepEqual(summarizeImport(mergeInventory(existing,incoming),incoming,data,hunt),{sets:[],wanted:0});
 const add=incoming.map(row=>({...row,quantity:importedQuantity('add',existing.find(old=>old.cardId===row.cardId&&old.variant===row.variant)?.quantity,row.quantity)}));
 assert.equal(summarizeImport(existing,add,data,hunt).sets[1].copies,5);
});
test('import summary respects wishlist finishes, zero counts and the owned quantity cap',()=>{
 const card=catalogue.cards[0],row={cardId:card.id,variant:'normal',quantity:1};
 assert.equal(summarizeImport([], [row], catalogue,{matches:[{cardId:card.id,finish:'foil',remaining:1},{cardId:card.id,finish:null,remaining:0}]}).wanted,0);
 assert.deepEqual(summarizeImport([], [{...row,quantity:0}], catalogue,{matches:[{cardId:card.id,remaining:1}]}),{sets:[],wanted:0});
 const existing=[{...row,quantity:9998}],incoming=[{...row,quantity:importedQuantity('add',9998,5)}];
 assert.equal(summarizeImport(existing,incoming,catalogue).sets[0].copies,1);
});
test('expanded import CSV exports rectangular rows, set totals and wishlist coverage with safe cells',()=>{
 const rows=[{line:2,set:'1',number:'1',variant:'normal',quantity:2,before:1},
  {line:3,set:'9',number:'9',variant:'normal',quantity:1,reason:'Not found'}];
 const details={name:'=Collection',mode:'add',summary:{sets:[{code:'1',name:'First, set',copies:2,unique:0}],wanted:0},
  wishlistStatus:'Partial results',needs:[{listName:'Wish list',label:'+Ariel',quantity:3,finish:null,beforeCovered:1,afterCovered:3,newlyCovered:true},
   {listName:'Wish list',label:'Belle',quantity:1,finish:null,beforeCovered:2,afterCovered:3,newlyCovered:false}]};
 const parsed=parseDreambornCsv(exportImportReport(rows,details));
 assert(parsed.every(row=>!row.error));
 assert.equal(parsed[0].values['owned now'],'1');assert.equal(parsed[0].values['after import'],'3');
 assert.equal(parsed[0].values.collection,"'=Collection");
 assert.equal(parsed[1].values['after import'],'');
 assert.equal(parsed[2].values.result,'First, set');assert.equal(parsed[2].values['new copies'],'2');
 assert.equal(parsed[3].values.result,'Partial results');assert.equal(parsed[3].values['new unique cards'],'0');
 assert.equal(parsed[4].values.need,"'+Ariel");assert.equal(parsed[4].values.result,'Ready to complete');
 assert.deepEqual([parsed[4].values['required'],parsed[4].values['before covered'],parsed[4].values['after covered']],['3','1','3']);
 assert.equal(parsed[5].values.result,'Already fully covered');
});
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
test('snapshots are account/list scoped and expire offline',()=>{
 const values=new Map(),storage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)};
 const a={key:'a:list'},b={key:'b:list'};
 storeInventorySnapshot(storage,a,{revision:1,entries:[]});assert.equal(readInventorySnapshot(storage,b),null);
 assert.equal(readInventorySnapshot(storage,a,Date.now()+8*86400000),null);
 assert.equal(readInventorySnapshot(storage,a).revision,1);
 values.set(inventoryStorageKey(a),'broken');assert.throws(()=>readInventorySnapshot(storage,a));
});
