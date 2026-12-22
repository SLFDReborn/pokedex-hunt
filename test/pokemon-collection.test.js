import test from 'node:test';
import assert from 'node:assert/strict';
import {collectionCard,ownedCopies,finishFromLabel,planOwned,dexCandidates,backupCandidates,encodeBackup,decodeBackup,exportCollectionCsv,exportImportReport,cardFinishes,missingSets} from '../pokemon-collection-core.js';
import {resolveDexRows} from '../dextcg-core.js';

const U1='11111111-1111-4111-8111-111111111111',U2='22222222-2222-4222-8222-222222222222',U3='33333333-3333-4333-8333-333333333333';
const payload=(id,external,name,finishes,extra={})=>({id,externalId:external,name,collectorNumber:'7',setId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',setExternalId:'sv1',setCode:'SVI',setName:'Scarlet & Violet',rarity:{label:'Rare',tier:'rare'},imageUrl:'https://assets.tcgdex.net/en/sv/sv1/7',finishes,...extra});

test('cards from collection_search keep the owned copies per finish and order finishes consistently',()=>{
 const card=collectionCard(payload(U1,'sv1-7','Pikachu',['holo','normal','reverse'],{owned:{reverse:2,holo:0,normal:1,weird:'x'}}));
 assert.deepEqual([card.id,card.uuid,card.number,card.setName,card.rarity,card.finishes,card.owned],['sv1-7',U1,'7','Scarlet & Violet','Rare',['normal','reverse','holo'],{reverse:2,normal:1}]);
 assert.equal(card.image,'https://assets.tcgdex.net/en/sv/sv1/7/low.webp');assert.equal(ownedCopies(card),3);
 assert.throws(()=>collectionCard({id:'nope',externalId:'x',name:'x'}),/Invalid Pokémon card/);
 assert.deepEqual(cardFinishes({variants:{reverse:true,firstEdition:true,normal:true}}),['normal','reverse','first_edition']);
});

test('DexTCG finish labels map to catalogue finishes, with standard meaning the regular printing',()=>{
 const both={finishes:['normal','reverse']},holoOnly={finishes:['holo']};
 assert.deepEqual(finishFromLabel('standard',both),{finish:'normal'});
 assert.deepEqual(finishFromLabel('standard',holoOnly),{finish:'holo'});
 assert.deepEqual(finishFromLabel('Reverse Holo',both),{finish:'reverse'});
 assert.match(finishFromLabel('holo',both).reason,/not listed in the holo finish/);
 assert.match(finishFromLabel('Trick or Trade 2023',both).reason,/not recognised/);
 assert.deepEqual(finishFromLabel('Trick or Trade 2023',both,'ignore'),{finish:'normal'});
 assert.deepEqual(finishFromLabel('1st edition',{finishes:['first_edition']}),{finish:'first_edition'});
});

const card=(uuid,id,finishes)=>({uuid,id,finishes,name:'Card '+id,localId:'1',setId:'sv1'});
const row=(line,variant,quantity,c,extra={})=>({file:'a.csv',line,name:c?.name||'?',number:'1',set:'S',variant,quantity,card:c,reason:'',...extra});

test('the import plan sets or adds counts, keeps the largest of repeated rows and explains every skipped row',()=>{
 const c1=card(U1,'sv1-1',['normal','reverse']),c2=card(U2,'sv1-2',['holo']);
 const rows=[row(1,'standard',2,c1),row(2,'reverse holo',1,c1),row(3,'standard',3,c1,{file:'folder.csv'}),row(4,'standard',1,c2),row(5,'trick or trade 2023',1,c1),row(6,'standard',1,null),row(7,'standard',1,c1,{reason:'Placeholder'})];
 const existing=new Map([[`${U1}|normal`,3],[`${U2}|holo`,1]]);
 const set=planOwned(rows,{existing,mode:'set'});
 assert.deepEqual(set.entries,[{cardId:U1,finish:'reverse',quantity:1}]);
 assert.deepEqual(set.rows.map(r=>r.status),['duplicate','ready','unchanged','unchanged','skipped','skipped','skipped']);
 assert.match(set.rows[0].reason,/larger count is kept/);assert.match(set.rows[4].reason,/not recognised/);assert.match(set.rows[5].reason,/not found in the catalogue/);
 assert.deepEqual(set.counts,{ready:1,unchanged:2,duplicate:1,skipped:3});
 const add=planOwned(rows,{existing,mode:'add'});
 assert.deepEqual(add.entries.map(e=>[e.finish,e.quantity]),[['normal',6],['reverse',1],['holo',2]]);
 assert.deepEqual(add.rows[3],{...add.rows[3],before:1,after:2,status:'ready'});
});

test('ignoring finishes counts every variant as the regular finish and adds different variants together',()=>{
 const c1=card(U1,'sv1-1',['normal','reverse']);
 const plan=planOwned([row(1,'standard',2,c1),row(2,'reverse holo',1,c1),row(3,'trick or trade 2023',1,c1)],{finishMode:'ignore'});
 assert.deepEqual(plan.entries,[{cardId:U1,finish:'normal',quantity:4}]);
});

test('backups round-trip through TCGdex IDs and reject anything malformed',()=>{
 const owned=[collectionCard(payload(U1,'sv1-7','Pikachu',['normal','reverse'],{owned:{reverse:1,normal:2}}))];
 const backup=encodeBackup(owned);
 assert.deepEqual(backup,{format:'pokedex-hunt-pokemon-collection',version:1,language:'en',entries:[{cardId:'sv1-7',finish:'normal',quantity:2},{cardId:'sv1-7',finish:'reverse',quantity:1}]});
 const entries=decodeBackup(JSON.parse(JSON.stringify(backup)));
 const plan=planOwned(backupCandidates(entries,new Map([['sv1-7',{...card(U1,'sv1-7',['normal','reverse']),name:'Pikachu'}]])),{});
 assert.deepEqual(plan.entries,[{cardId:U1,finish:'normal',quantity:2},{cardId:U1,finish:'reverse',quantity:1}]);
 const missing=planOwned(backupCandidates(entries,new Map()),{});assert.match(missing.rows[0].reason,/Not in the catalogue yet/);
 for(const bad of [{},{...backup,version:2},{...backup,entries:'x'},{...backup,entries:[{cardId:'a',finish:'Normal',quantity:1}]},{...backup,entries:[{cardId:'a',finish:'normal',quantity:0}]},
  {...backup,entries:[{cardId:'a',finish:'normal',quantity:1},{cardId:'a',finish:'normal',quantity:2}]}])assert.throws(()=>decodeBackup(bad));
 assert.match(exportImportReport(plan.rows),/Pikachu/);
});

test('collection imports read files far beyond the wishlist import’s 10,000 rows, and matching stays fast',async()=>{
 const rows=[];for(let i=1;i<=25000;i++)rows.push(`International;Scarlet & Violet;sv1-${i};${i};Card ${i};1;1;Standard`);
 const csv=HEADER+rows.join('\r\n');
 const cards=Array.from({length:25000},(_,i)=>({...card(`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,`sv1-${i+1}`,['normal']),name:'Card '+(i+1),localId:String(i+1),setId:'sv1'}));
 const started=Date.now();
 const resolved=await resolveDexRows([file('big.csv',csv)],{owned:true,catalogue:{sets:[{id:'sv1',name:'Scarlet & Violet'}]},loadSet:async()=>cards});
 assert.equal(resolved.length,25000);assert.equal(resolved.filter(r=>r.status==='matched').length,25000);assert(Date.now()-started<5000);
 assert.equal(planOwned(dexCandidates(resolved)).entries.length,25000);
 // The wishlist import keeps its smaller limits.
 const wish=await resolveDexRows([file('big.csv',csv)],{catalogue:{sets:[]},loadSet:async()=>[]});
 assert.match(wish[0].reason,/at most 10,000/);
});

test('a real DexTCG export: collection rows are your copies, folder rows repeat them, deck rows are ignored, special finishes map sensibly',async()=>{
 const HEAD='Type;Category;Locale;Series;Set;Id;Number;Name;Variant;Quantity;Folder Quantity;Placeholder\r\n';
 const line=(type,locale,variant,q,id='sv1-7',name='Pikachu')=>`${type};Cat;${locale};S;Scarlet & Violet;${id};7/100;${name};${variant};${q};;`;
 const csv=HEAD+[line('collection','International','Normal',2),line('standard','International','Normal',2),line('collection','International','Poké Ball Holo',1),line('collection','International','Unlimited (1999–2000)',1),
  line('deck','International','Normal',1),line('smart','International','Normal',1),line('collection','Japanese','Normal',5),line('collection','International','Reverse Holo',0)].join('\r\n');
 const pika={...card(U1,'sv1-7',['normal','reverse']),name:'Pikachu',localId:'7',setId:'sv1',variants:{normal:true,reverse:true}};
 const rows=await resolveDexRows([file('real.csv',csv)],{owned:true,catalogue:{sets:[{id:'sv1',name:'Scarlet & Violet'}]},loadSet:async()=>[pika]});
 assert.deepEqual(rows.map(r=>r.status),['matched','matched','matched','matched','skipped','skipped','skipped','skipped']);
 assert.match(rows[4].reason,/Rows of type “deck” are not counted/);assert.match(rows[6].reason,/Unsupported locale/);assert.match(rows[7].reason,/Quantity is 0/);
 const plan=planOwned(dexCandidates(rows));
 // Normal 2 (collection) + 2 (folder, same copies: largest kept) + Unlimited 1 (a regular print) = 3 regular; the Poké Ball pattern is a reverse holo here.
 assert.deepEqual(plan.entries,[{cardId:U1,finish:'normal',quantity:3},{cardId:U1,finish:'reverse',quantity:1}]);
 assert.deepEqual(finishFromLabel('Cosmos Holo',{finishes:['holo']}),{finish:'holo'});
 assert.deepEqual(finishFromLabel('Master Ball Holo',{finishes:['normal']}),{finish:'normal'});
 assert.deepEqual(finishFromLabel('Reverse Holo (No e-Reader Logo)',{finishes:['reverse']}),{finish:'reverse'});
 assert.deepEqual(finishFromLabel('1st Edition (Shadowless)',{finishes:['first_edition']}),{finish:'first_edition'});
 assert.deepEqual(finishFromLabel('Shadowless',{finishes:['normal']}),{finish:'normal'});
});

test('sets missing from the catalogue are named with their row counts, and placeholder rows say they are not owned',async()=>{
 const HEAD='Locale;Set;Id;Number;Name;Quantity;Folder Quantity;Variant;Placeholder\r\n';
 const csv=HEAD+['International;Delta Reign;ex-dr-13;13;Floragato;0;1;Reverse Holo;true','International;Delta Reign;ex-dr-26;26;Kyogre;1;1;Holo;false','International;Crystal Guardians;ex-cg-1;1;Absol;2;2;Standard;false','International;Scarlet & Violet;sv1-7;7;Pikachu;1;1;Standard;false'].join('\r\n');
 const pika={...card(U1,'sv1-7',['normal']),name:'Pikachu',localId:'7',setId:'sv1'};
 const rows=await resolveDexRows([file('o.csv',csv)],{owned:true,catalogue:{sets:[{id:'sv1',name:'Scarlet & Violet'}]},loadSet:async()=>[pika]});
 assert.match(rows[0].reason,/Placeholder row: a card in the folder that you do not own/);
 assert.deepEqual(missingSets(planOwned(dexCandidates(rows)).rows),[{name:'Crystal Guardians',rows:1},{name:'Delta Reign',rows:1}]);
});

test('the spreadsheet export neutralises formulas and keeps one row per finish',()=>{
 const csv=exportCollectionCsv([collectionCard(payload(U1,'sv1-7','=HYPERLINK("x")',['normal','reverse'],{owned:{reverse:1,normal:2}}))]);
 assert.match(csv,/"'=HYPERLINK\(""x""\)","Rare","Regular","2","sv1-7"/);assert.equal(csv.trim().split('\r\n').length,3);
});

const file=(name,text)=>({name,size:text.length,arrayBuffer:async()=>new TextEncoder().encode(text).buffer});
const HEADER='Locale;Set;Id;Number;Name;Quantity;Folder Quantity;Variant\r\n';
test('a DexTCG export is read as copies owned (Quantity), not as missing copies, and resolved against the catalogue set',async()=>{
 const csv=HEADER+['International;Scarlet & Violet;sv1-7;7;Pikachu;3;4;Standard','International;Scarlet & Violet;sv1-7;7;Pikachu;2;4;Reverse Holo','International;Scarlet & Violet;sv1-9;9;Raichu;0;1;Standard','Japanese;Scarlet & Violet;jp-1;1;Pikachu;1;1;Standard','International;Scarlet & Violet;sv1-8;8;Unknown;1;1;Standard'].join('\r\n');
 const pika={...card(U1,'sv1-7',['normal','reverse']),name:'Pikachu',localId:'7',setId:'sv1',variants:{normal:true,reverse:true}};
 const rows=await resolveDexRows([file('owned.csv',csv)],{owned:true,catalogue:{sets:[{id:'sv1',name:'Scarlet & Violet'}]},loadSet:async id=>id==='sv1'?[pika]:[]});
 assert.deepEqual(rows.map(r=>[r.status,r.quantity]),[['matched',3],['matched',2],['skipped',0],['skipped',0],['skipped',1]]);
 assert.match(rows[2].reason,/Quantity is 0/);assert.match(rows[3].reason,/Unsupported locale/);assert.match(rows[4].reason,/not found together/);
 const plan=planOwned(dexCandidates(rows),{existing:new Map([[`${U1}|normal`,1]]),mode:'add'});
 assert.deepEqual(plan.entries,[{cardId:U1,finish:'normal',quantity:4},{cardId:U1,finish:'reverse',quantity:2}]);
 // The wishlist import still reads the same rows as missing copies.
 const wants=await resolveDexRows([file('owned.csv',csv)],{catalogue:{sets:[{id:'sv1',name:'Scarlet & Violet'}]},loadSet:async()=>[pika]});
 assert.deepEqual(wants.map(r=>r.quantity),[1,2,1,0,0]);
});
