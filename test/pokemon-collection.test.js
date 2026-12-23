import test from 'node:test';
import assert from 'node:assert/strict';
import {collectionCard,ownedCopies,finishFromLabel,planOwned,dexCandidates,backupCandidates,backupKey,encodeBackup,decodeBackup,exportCollectionCsv,exportImportReport,cardFinishes,missingSets,missingLanguages,skipReasons} from '../pokemon-collection-core.js';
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
 assert.match(finishFromLabel('holo',both,'strict').reason,/not listed in the holo finish/);
 assert.match(finishFromLabel('Trick or Trade 2023',both,'strict').reason,/not recognised/);
 // The default keeps the copy: a finish the catalogue does not list, or a special edition, counts as the regular finish and says so.
 assert.deepEqual(finishFromLabel('holo',both),{finish:'normal',approx:'This card is not listed in the holo finish; counted as regular.'});
 assert.deepEqual(finishFromLabel('Pokémon TCG Gym',both),{finish:'normal',approx:'Finish “Pokémon TCG Gym” is not recognised; counted as regular.'});
 assert.deepEqual(finishFromLabel('Trick or Trade 2023',both,'ignore'),{finish:'normal'});
 assert.deepEqual(finishFromLabel('1st edition',{finishes:['first_edition']}),{finish:'first_edition'});
});

const card=(uuid,id,finishes)=>({uuid,id,finishes,name:'Card '+id,localId:'1',setId:'sv1'});
const row=(line,variant,quantity,c,extra={})=>({file:'a.csv',line,name:c?.name||'?',number:'1',set:'S',variant,quantity,card:c,reason:'',...extra});

test('the import plan sets or adds counts, keeps the largest of repeated rows and explains every skipped row',()=>{
 const c1=card(U1,'sv1-1',['normal','reverse']),c2=card(U2,'sv1-2',['holo']);
 const rows=[row(1,'standard',2,c1),row(2,'reverse holo',1,c1),row(3,'standard',3,c1,{file:'folder.csv'}),row(4,'standard',1,c2),row(5,'trick or trade 2023',1,c1),row(6,'standard',1,null),row(7,'standard',1,c1,{reason:'Placeholder'})];
 const existing=new Map([[`${U1}|normal`,3],[`${U2}|holo`,1]]);
 const set=planOwned(rows,{existing,mode:'set',finishMode:'strict'});
 assert.deepEqual(set.entries,[{cardId:U1,finish:'reverse',quantity:1}]);
 assert.deepEqual(set.rows.map(r=>r.status),['duplicate','ready','unchanged','unchanged','skipped','skipped','skipped']);
 assert.match(set.rows[0].reason,/larger count is kept/);assert.match(set.rows[4].reason,/not recognised/);assert.match(set.rows[5].reason,/not found in the catalogue/);
 assert.deepEqual(set.counts,{ready:1,unchanged:2,duplicate:1,skipped:3,idle:0,problems:3,approximated:0});
 assert.deepEqual(skipReasons(set.rows).map(r=>r.count),[1,1,1]);
 // By default the special-edition copy is kept as a regular copy (3 owned + 1 more) and flagged.
 const kept=planOwned(rows,{existing,mode:'set'});
 assert.deepEqual([kept.entries,kept.rows[4].status,kept.rows[4].approx],[[{cardId:U1,finish:'normal',quantity:4},{cardId:U1,finish:'reverse',quantity:1}],'ready','Finish “trick or trade 2023” is not recognised; counted as regular.']);
 assert.equal(kept.counts.approximated,1);
 const add=planOwned(rows,{existing,mode:'add',finishMode:'strict'});
 assert.deepEqual(add.entries.map(e=>[e.finish,e.quantity]),[['normal',6],['reverse',1],['holo',2]]);
 assert.deepEqual(add.rows[3],{...add.rows[3],before:1,after:2,status:'ready'});
});

test('ignoring finishes counts every variant as the regular finish and adds different variants together',()=>{
 const c1=card(U1,'sv1-1',['normal','reverse']);
 const plan=planOwned([row(1,'standard',2,c1),row(2,'reverse holo',1,c1),row(3,'trick or trade 2023',1,c1)],{finishMode:'ignore'});
 assert.deepEqual(plan.entries,[{cardId:U1,finish:'normal',quantity:4}]);
});

test('backups round-trip through TCGdex IDs and languages, still restore the old English format, and reject anything malformed',()=>{
 const owned=[collectionCard(payload(U1,'sv1-7','Pikachu',['normal','reverse'],{owned:{reverse:1,normal:2}})),collectionCard({...payload(U2,'SV1a-001','ピカチュウ',['normal'],{owned:{normal:4}}),language:'ja'})];
 const backup=encodeBackup(owned);
 assert.deepEqual(backup,{format:'pokedex-hunt-pokemon-collection',version:2,entries:[{cardId:'sv1-7',language:'en',finish:'normal',quantity:2},{cardId:'sv1-7',language:'en',finish:'reverse',quantity:1},{cardId:'SV1a-001',language:'ja',finish:'normal',quantity:4}]});
 const entries=decodeBackup(JSON.parse(JSON.stringify(backup)));
 const found=new Map([[backupKey('en','sv1-7'),{...card(U1,'sv1-7',['normal','reverse']),name:'Pikachu'}],[backupKey('ja','SV1a-001'),{...card(U2,'SV1a-001',['normal']),name:'ピカチュウ'}]]);
 const plan=planOwned(backupCandidates(entries,found),{});
 assert.deepEqual(plan.entries,[{cardId:U1,finish:'normal',quantity:2},{cardId:U1,finish:'reverse',quantity:1},{cardId:U2,finish:'normal',quantity:4}]);
 const missing=planOwned(backupCandidates(entries,new Map()),{});assert.match(missing.rows[0].reason,/Not in the catalogue yet/);
 // Version 1 backups were English only, with the language at the top.
 const old=decodeBackup({format:'pokedex-hunt-pokemon-collection',version:1,language:'en',entries:[{cardId:'sv1-7',finish:'normal',quantity:2}]});
 assert.deepEqual(old,[{cardId:'sv1-7',language:'en',finish:'normal',quantity:2}]);
 for(const bad of [{},{...backup,version:3},{...backup,entries:'x'},{...backup,entries:[{cardId:'a',language:'en',finish:'Normal',quantity:1}]},{...backup,entries:[{cardId:'a',language:'en',finish:'normal',quantity:0}]},
  {...backup,entries:[{cardId:'a',finish:'normal',quantity:1}]},{...backup,entries:[{cardId:'a',language:'EN!',finish:'normal',quantity:1}]},
  {...backup,entries:[{cardId:'a',language:'en',finish:'normal',quantity:1},{cardId:'a',language:'en',finish:'normal',quantity:2}]},{format:'pokedex-hunt-pokemon-collection',version:1,language:'ja',entries:[]}])assert.throws(()=>decodeBackup(bad));
 // The same TCGdex id in two languages is two different cards, not a duplicate.
 assert.equal(decodeBackup({...backup,entries:[{cardId:'a',language:'en',finish:'normal',quantity:1},{cardId:'a',language:'ja',finish:'normal',quantity:1}]}).length,2);
 assert.match(exportImportReport(plan.rows),/Pikachu/);
});

test('Japanese and Chinese rows match a set by its code and a card by its number, because DexTCG names are English',async()=>{
 const HEAD='Type;Locale;Set;Id;Number;Name;Variant;Quantity;Folder Quantity\r\n';
 const csv=HEAD+['collection;Japanese;Pokémon Card 151;jpn_sv2a-1;1/165;Bulbasaur;Normal;2','collection;Japanese;Pokémon Card 151;jpn_sv2a-2;2/165;Ivysaur;Holo;1','collection;Japanese;Pokémon Card 151;jpn_sv2a-99;99/165;Nope;Normal;1',
  'collection;Japanese;Mystery Set;jpn_zzz-1;1/10;Mystery;Normal;1','collection;Simplified Chinese;30th Celebration;scn_30th-1;1/103;Exeggcute;Holo;1','collection;Korean;Korean Set;kor_x-1;1/10;Foo;Normal;1'].map(row=>row+';').join('\r\n');
 const ja={sets:[{id:'SV2a',code:'SV2a',name:'ポケモンカード151'}]},zh={sets:[{id:'30th',code:'30TH',name:'三十周年'}]};
 const jaCards=[{...card(U1,'SV2a-001',['normal']),name:'フシギダネ',localId:'001',setId:'SV2a'},{...card(U2,'SV2a-002',['holo']),name:'フシギソウ',localId:'002',setId:'SV2a'}];
 const zhCard={...card(U3,'30th-001',['holo']),name:'蛋蛋',localId:'001',setId:'30th'};
 const asked=[];
 const rows=await resolveDexRows([file('mixed.csv',csv)],{owned:true,catalogue:{sets:[]},catalogues:{ja,'zh-cn':zh},
  loadSet:async(id,lang)=>{asked.push(lang+':'+id);return lang==='ja'?jaCards:[zhCard];}});
 assert.deepEqual(rows.map(r=>r.status),['matched','matched','skipped','skipped','matched','skipped']);
 assert.deepEqual(rows.map(r=>r.language),['ja','ja','ja','ja','zh-cn','en'.replace('en','ko')]);
 assert.match(rows[2].reason,/Card number not found in this Japanese set/);assert.match(rows[3].reason,/Japanese set not found/);assert.match(rows[5].reason,/No Korean catalogue yet/);
 assert.deepEqual(asked.sort(),['ja:SV2a','zh-cn:30th']);
 const plan=planOwned(dexCandidates(rows));
 assert.deepEqual(plan.entries,[{cardId:U1,finish:'normal',quantity:2},{cardId:U2,finish:'holo',quantity:1},{cardId:U3,finish:'holo',quantity:1}]);
 assert.deepEqual(missingSets(plan.rows),[{name:'Mystery Set [Japanese jpn_zzz]',rows:1}]);
 assert.deepEqual(missingLanguages(plan.rows),[{locale:'Korean',rows:1}]);
 // Without any Japanese catalogue, those rows are reported per language rather than guessed.
 const none=planOwned(dexCandidates(await resolveDexRows([file('mixed.csv',csv)],{owned:true,catalogue:{sets:[]},loadSet:async()=>[]})));
 assert.deepEqual(missingLanguages(none.rows),[{locale:'Japanese',rows:4},{locale:'Simplified Chinese',rows:1},{locale:'Korean',rows:1}]);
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
 assert.match(rows[4].reason,/Rows of type “deck” are not counted/);assert.match(rows[6].reason,/No Japanese catalogue yet/);assert.match(rows[7].reason,/Quantity is 0/);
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

test('an English card whose name differs between DexTCG and the catalogue still matches when its number is unique in the set, and says so',async()=>{
 const HEAD='Type;Locale;Set;Id;Number;Name;Variant;Quantity;Folder Quantity\r\n';
 const csv=HEAD+['collection;International;Rising Rivals;pl2-16;16/111;Bronzong 四;Normal;1','collection;International;Rising Rivals;pl2-17;17/111;Golem;Normal;1','collection;International;Rising Rivals;pl2-18;18/111;Unknown;Normal;1'].map(row=>row+';').join('\r\n');
 const c=(uuid,number,name)=>({uuid,id:uuid,localId:number,name,setId:'pl2',variants:{normal:true}});
 const rows=await resolveDexRows([file('o.csv',csv)],{owned:true,catalogue:{sets:[{id:'pl2',name:'Rising Rivals'}]},loadSet:async()=>[c('u1','16','Bronzong 4'),c('u2','17','Golem'),c('u3','18','Other'),c('u4','18','Other twin')]});
 assert.deepEqual(rows.map(r=>[r.status,r.catalogueCard?.uuid||'']),[['matched','u1'],['matched','u2'],['matched','u3']].map((x,i)=>i===2?['skipped','']:x));
 assert.match(rows[0].approx,/Matched by number: the catalogue calls this card “Bronzong 4”/);assert.equal(rows[1].approx,undefined);
 const plan=planOwned(dexCandidates(rows));
 assert.match(plan.rows[0].approx,/Matched by number/);assert.equal(plan.counts.approximated,1);
});

test('the spreadsheet export neutralises formulas and keeps one row per finish',()=>{
 const csv=exportCollectionCsv([collectionCard(payload(U1,'sv1-7','=HYPERLINK("x")',['normal','reverse'],{owned:{reverse:1,normal:2}}))]);
 assert.match(csv,/"en","SVI","Scarlet & Violet","7","'=HYPERLINK\(""x""\)","Rare","Regular","2","sv1-7"/);assert.equal(csv.trim().split('\r\n').length,3);
});

const file=(name,text)=>({name,size:text.length,arrayBuffer:async()=>new TextEncoder().encode(text).buffer});
const HEADER='Locale;Set;Id;Number;Name;Quantity;Folder Quantity;Variant\r\n';
test('a DexTCG export is read as copies owned (Quantity), not as missing copies, and resolved against the catalogue set',async()=>{
 const csv=HEADER+['International;Scarlet & Violet;sv1-7;7;Pikachu;3;4;Standard','International;Scarlet & Violet;sv1-7;7;Pikachu;2;4;Reverse Holo','International;Scarlet & Violet;sv1-9;9;Raichu;0;1;Standard','Japanese;Scarlet & Violet;jp-1;1;Pikachu;1;1;Standard','International;Scarlet & Violet;sv1-8;8;Unknown;1;1;Standard'].join('\r\n');
 const pika={...card(U1,'sv1-7',['normal','reverse']),name:'Pikachu',localId:'7',setId:'sv1',variants:{normal:true,reverse:true}};
 const rows=await resolveDexRows([file('owned.csv',csv)],{owned:true,catalogue:{sets:[{id:'sv1',name:'Scarlet & Violet'}]},loadSet:async id=>id==='sv1'?[pika]:[]});
 assert.deepEqual(rows.map(r=>[r.status,r.quantity]),[['matched',3],['matched',2],['skipped',0],['skipped',1],['skipped',1]]);
 assert.match(rows[2].reason,/Quantity is 0/);assert.match(rows[3].reason,/No Japanese catalogue yet/);assert.match(rows[4].reason,/not found together/);
 const plan=planOwned(dexCandidates(rows),{existing:new Map([[`${U1}|normal`,1]]),mode:'add'});
 assert.deepEqual(plan.entries,[{cardId:U1,finish:'normal',quantity:4},{cardId:U1,finish:'reverse',quantity:2}]);
 // The wishlist import still reads the same rows as missing copies.
 const wants=await resolveDexRows([file('owned.csv',csv)],{catalogue:{sets:[{id:'sv1',name:'Scarlet & Violet'}]},loadSet:async()=>[pika]});
 assert.deepEqual(wants.map(r=>r.quantity),[1,2,1,0,0]);
});
