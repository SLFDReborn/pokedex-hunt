import test from 'node:test';
import assert from 'node:assert/strict';
import {rarityLabel,kindOf,dexAliases,convertCard,buildPack,buildDexPack,tcgcsvCards,groupHits,pickGroup,assignGroups,candidateGroups,enrichDexSet,validatePack,planPackImport,packCardRecord,packSetRecord,PACK_FORMAT} from '../catalog-pack.js';
import {resolveDexRows} from '../dextcg-core.js';

const raw=(id,number,name,extra={})=>({jp_id:id,name,number,set_total:'069',rarity:'rare_c_c',card_type:'Pokémon',types_en:['Grass'],pokedex_number:127,img:'https://img.test/'+id+'.jpg',author:['Shin Nagasawa'],url:'https://www.pokemon-card.com/card/'+id,...extra});

test('rarity symbols, card kinds and DexTCG set aliases are derived from the source’s own spellings',()=>{
 assert.deepEqual(['rare_c_c','rare_sr_c','rare_MUR','prismstar','hikaru','rare_s_2','rare_unknown',null].map(rarityLabel),['C','SR','MUR','Prism Star','Holo','S',null,null]);
 assert.deepEqual([kindOf('Pokémon'),kindOf('グッズ'),kindOf('特殊エネルギー'),kindOf('支援者'),kindOf('???')],[{kind:'pokemon',detail:null},{kind:'trainer',detail:'item'},{kind:'energy',detail:'special'},{kind:'trainer',detail:'supporter'},{kind:null,detail:null}]);
 assert.deepEqual([dexAliases('XY5-Bt'),dexAliases('BW2-B'),dexAliases('DPt1-B'),dexAliases('BW8-Brf'),dexAliases('S6a'),dexAliases('SV-P')],[['xy5t'],['bw2'],['dpt1','pt1'],['bw8rf'],[],[]]);
});

test('cards convert with an ID per set, a safe number, an https image and no invented data',()=>{
 const card=convertCard(raw(39585,'001','カイロス'),'S6a','ja');
 assert.deepEqual([card.externalId,card.collectorNumber,card.rarity,card.setTotal,card.kind,card.dexIds,card.types],['S6a:39585','001','C','69','pokemon',[127],['Grass']]);
 assert.equal(card.imageUrl,'https://img.test/39585.jpg');
 assert.equal(convertCard(raw(1,'','x',{img:'http://insecure'}),'S','ja').imageUrl,null);
 assert.equal(convertCard(raw(1,'','x'),'S','ja').collectorNumber,'-');
 assert.equal(convertCard({name:'x'},'S','ja'),null);
 // Traditional Chinese cards have no ID field; it comes from the card's address.
 assert.equal(convertCard({name:'妙蛙種子',number:'001',url:'https://asia.pokemon-card.com/tw/card-search/detail/3969/',img:'',card_type:'Pokémon'},'AC1a','zh-tw').externalId,'AC1a:3969');
});

test('a pack names sets from DexTCG, drops repeated cards, and validates what it is given',()=>{
 const pack=buildPack({language:'ja',generatedOn:'2026-01-01T00:00:00Z',names:new Map([['xy5t','Tidal Storm']]),folders:[
  {folder:'XY5-Bt',cards:[raw(1,'001','a'),raw(1,'001','a again'),raw(2,'002','b',{set_total:'070'}),raw(3,'003','c',{set_total:'070'})]},{folder:'S6a',cards:[]}]});
 assert.equal(pack.format,PACK_FORMAT);assert.equal(pack.sets.length,1);
 const set=pack.sets[0];
 assert.deepEqual([set.name,set.aliases,set.printedTotal,set.cards.length],['Tidal Storm',['xy5t'],70,3]);
 assert.deepEqual(pack.skipped,['XY5-Bt: duplicate card XY5-Bt:1','S6a: no usable cards']);
 assert.deepEqual(validatePack(JSON.parse(JSON.stringify(pack))),{sets:1,cards:3});
 for(const bad of [{},{...pack,format:'x'},{...pack,provider:'tcgdex'},{...pack,language:'fr'},{...pack,sets:[]},{...pack,sets:[set,set]},{...pack,sets:[{...set,cards:[]}]},
  {...pack,sets:[{...set,cards:[set.cards[0],set.cards[0]]}]},{...pack,sets:[{...set,cards:[{...set.cards[0],name:''}]}]}])assert.throws(()=>validatePack(bad));
});

test('sets another provider already holds are skipped, the pack’s own sets are only retried when incomplete (or refreshed), and DexTCG aliases count',()=>{
 const pack=buildPack({language:'ja',folders:[{folder:'SV2a',cards:[raw(1,'001','a')]},{folder:'XY5-Bt',cards:[raw(2,'001','b'),raw(5,'002','b2')]},{folder:'S4a',cards:[raw(3,'001','c')]},{folder:'DPt1-B',cards:[raw(4,'001','d')]},{folder:'S6a',cards:[raw(6,'001','e')]}]});
 const existing=[{id:'SV2a',externalId:'SV2a',code:'SV2A',name:'151',providerId:'tcgdex',cardCount:1},{id:'XY5-Bt',code:'XY5-Bt',name:'Tidal Storm',providerId:'ptcgdb',cardCount:1},{id:'pt1',externalId:'pt1',code:'PT1',name:'Galactic',providerId:'tcgdex'},{id:'S6a',code:'S6a',name:'Eevee',providerId:'ptcgdb',cardCount:1}];
 const plan=planPackImport(pack,existing);
 assert.deepEqual(plan.importing.map(set=>set.externalId),['XY5-Bt','S4a']);
 assert.deepEqual(plan.skipped.map(entry=>[entry.id,entry.reason]),[['SV2a','already in the catalogue (151)'],['DPt1-B','already in the catalogue (Galactic)'],['S6a','already imported from this pack']]);
 assert.deepEqual(planPackImport(pack,existing,{refresh:true}).importing.map(set=>set.externalId),['XY5-Bt','S4a','S6a']);
});

test('catalogue records carry kinds, types, species, all three finishes and the printed total',()=>{
 const pack=buildPack({language:'ja',folders:[{folder:'S6a',cards:[raw(1,'001','カイロス'),raw(2,'002','ボール',{card_type:'グッズ',pokedex_number:null,types_en:[],rarity:null})]}]});
 const [pokemon,item]=pack.sets[0].cards.map(card=>packCardRecord(card,{127:'Pinsir'},'ja'));
 assert.deepEqual(pokemon.finishes,['normal','reverse','holo']);assert.deepEqual(pokemon.traits.map(t=>t.type+':'+t.code),['card_kind:pokemon','pokemon_type:grass']);
 assert.deepEqual(pokemon.subjects,[{kind:'species',code:'127',name:'Pinsir',sortKey:127}]);assert.deepEqual(pokemon.attributes,{setTotal:'69'});assert.deepEqual(pokemon.aliases,['ptcgdb:ja:S6a:1']);
 assert.deepEqual(item.traits.map(t=>t.type+':'+t.code),['card_kind:trainer','trainer_kind:item']);assert.deepEqual([item.rarity,item.subjects],[null,[]]);
 assert.deepEqual(packSetRecord(pack.sets[0]),{externalId:'S6a',code:'S6a',name:'S6a',releaseDate:null,printedTotal:69,attributes:{aliases:[],total:2}});
});

const file=(name,text)=>({name,size:text.length,arrayBuffer:async()=>new TextEncoder().encode(text).buffer});
test('DexTCG rows find pack sets by alias and cards by number narrowed with the printed total',async()=>{
 const HEAD='Type;Locale;Set;Id;Number;Name;Variant;Quantity;Folder Quantity\r\n';
 const csv=HEAD+['collection;Japanese;Tidal Storm;jpn_xy5t-1;1/69;Bulbasaur;Normal;1','collection;Japanese;Start Deck 100;jpn_si-5;5/414;Pikachu;Normal;2','collection;Japanese;Start Deck 100;jpn_si-5;5/100;Pikachu;Normal;1','collection;Japanese;Start Deck 100;jpn_si-9;9;Pikachu;Normal;1'].map(row=>row+';').join('\r\n');
 const card=(uuid,id,number,total)=>({uuid,id,name:'x',localId:number,setId:'s',printedTotal:total,variants:{normal:true}});
 const catalogue={sets:[]},ja={sets:[{id:'XY5-Bt',code:'XY5-Bt',name:'Tidal Storm',aliases:['xy5t']},{id:'SI',code:'SI',name:'SI',aliases:[]}]};
 const sets={'XY5-Bt':[card('u1','a','001','69')],SI:[card('u2','b','005','414'),card('u3','c','005','100'),card('u4','d','009',null),card('u5','e','009',null)]};
 const rows=await resolveDexRows([file('o.csv',csv)],{owned:true,catalogue,catalogues:{ja},loadSet:async(id)=>sets[id]});
 assert.deepEqual(rows.map(r=>[r.status,r.catalogueCard?.uuid||r.reason.slice(0,24)]),[['matched','u1'],['matched','u2'],['matched','u3'],['matched','u4']]);
 assert.match(rows[3].approx,/identical printings/);
});

test('a pack built from a DexTCG export keeps one set per code with its cards, ignores repeated variants, and matches the importer again',async()=>{
 const rows=[{language:'ja',set:'Start Deck 100',id:'jpn_si-5',number:'5/414',name:'Pikachu',rarity:'No Rarity',illustrator:'A'},{language:'ja',set:'Start Deck 100',id:'jpn_si-5',number:'5/414',name:'Pikachu',rarity:'Common',illustrator:'A'},
  {language:'ja',set:'Start Deck 100',id:'jpn_si-9',number:'9/414',name:'Eevee',rarity:'Rare',illustrator:''},{language:'ja',set:'Charizard VMAX Starter Set',id:'jpn_svmc-2',number:'2/21',name:'Charizard VMAX',rarity:'',illustrator:''},{language:'ja',set:'',id:'jpn_x-1',number:'1',name:'x'}];
 const pack=buildDexPack({language:'ja',rows,generatedOn:'2026-01-01T00:00:00Z'});
 assert.deepEqual([pack.provider,pack.sets.map(s=>[s.externalId,s.code,s.name,s.aliases,s.printedTotal,s.cards.length]),pack.skipped.length],['dextcg',[['dex:ja:si','si','Start Deck 100',['si'],414,2],['dex:ja:svmc','svmc','Charizard VMAX Starter Set',['svmc'],21,1]],1]);
 assert.deepEqual(pack.sets[0].cards.map(c=>[c.externalId,c.collectorNumber,c.rarity,c.setTotal]),[['jpn_si-5','5',null,'414'],['jpn_si-9','9','Rare','414']]);
 assert.deepEqual(validatePack(JSON.parse(JSON.stringify(pack))),{sets:2,cards:3});
 assert.throws(()=>validatePack({...pack,language:'Japanese'}),/Unsupported pack language/);assert.throws(()=>validatePack({...pack,provider:'other'}),/Unsupported pack source/);
 assert.equal(packCardRecord(pack.sets[0].cards[0],{},'ja','dextcg').aliases[0],'dextcg:ja:jpn_si-5');
 // The importer finds these sets by DexTCG's own code and the card by number and printed total.
 const HEAD='Type;Locale;Set;Id;Number;Name;Variant;Quantity;Folder Quantity\r\n';
 const csv=HEAD+['collection;Japanese;Start Deck 100;jpn_si-5;5/414;Pikachu;Normal;2','collection;Japanese;Charizard VMAX Starter Set;jpn_svmc-2;2/21;Charizard VMAX;Holo;1'].map(row=>row+';').join('\r\n');
 const sets=pack.sets.map(s=>({id:s.externalId,code:s.code,name:s.name,aliases:s.aliases}));
 const cards=new Map(pack.sets.map(s=>[s.externalId,s.cards.map(c=>({uuid:c.externalId,id:c.externalId,localId:c.collectorNumber,printedTotal:c.setTotal,name:c.name,setId:s.externalId}))]));
 const matched=await resolveDexRows([file('o.csv',csv)],{owned:true,catalogue:{sets:[]},catalogues:{ja:{sets}},loadSet:async id=>cards.get(id)});
 assert.deepEqual(matched.map(r=>[r.status,r.catalogueCard.uuid]),[['matched','jpn_si-5'],['matched','jpn_svmc-2']]);
});

test('older sets resolve what a number cannot: shared codes by their cards, twin printings, basic energies and unnumbered sets by Pokémon',async()=>{
 const HEAD='Type;Locale;Set;Id;Number;Name;Variant;Quantity;Folder Quantity\r\n';
 const rowsOf=list=>HEAD+list.map(row=>'collection;Japanese;'+row+';1;').join('\r\n');
 const c=(uuid,name,number,total=null,dexIds=[])=>({uuid,id:uuid,name,localId:number,printedTotal:total,setId:'s',dexIds});
 const ja={sets:[{id:'XY6',code:'XY6',name:'Emerald Break',aliases:[]},{id:'XY6-B',code:'XY6-B',name:'Emerald Break',aliases:['xy6']},{id:'SI',code:'SI',name:'SI',aliases:[]},{id:'M6a',code:'M6a',name:'30th',aliases:[]},{id:'DP1',code:'DP1',name:'Space-Time Creation',aliases:[]}]};
 const sets={XY6:[c('p1','プロモ','001')],'XY6-B':[c('b15','チルット','015','78')],
  SI:[c('s2','ザルードV','045','414'),c('s1','ザルードV','045','414')],
  M6a:[c('e1','基本草エネルギー','-'),c('e2','基本炎エネルギー','-'),c('n1','タマタマ','001','103')],
  DP1:[c('d1','ミツハニー','DPBP#478','',[415]),c('d2','ポニータ','DPBP#083','',[77]),c('d3','カラナクシ にしのうみ','DPBP#485','',[422]),c('d4','カラナクシ ひがしのうみ','DPBP#486','',[422]),c('d5','ギャロップ','DPBP#084','',[78]),c('d6','ギャロップ レベルX','DPBP#085','',[78])]};
 const species={415:'Combee',77:'Ponyta',78:'Rapidash',422:'Shellos'};
 const csv=rowsOf(['Emerald Break;jpn_xy6-15;15/78;Swablu;Normal','Start Deck 100;jpn_sI-45;45/414;Zarude V;Normal','30th;jpn_m6a-170;170/103;Basic Fire Energy;Holo','Space-Time Creation;jpn_dp1-14;14/122;Combee;Normal','Space-Time Creation;jpn_dp1-21;21/122;Shellos East Sea;Normal','Space-Time Creation;jpn_dp1-22;22/122;Rapidash;Normal','30th;jpn_m6a-9;9/103;Pikachu;Normal']);
 const rows=await resolveDexRows([file('o.csv',csv)],{owned:true,catalogue:{sets:[],species},catalogues:{ja},loadSet:async id=>sets[id]});
 assert.deepEqual(rows.map(r=>[r.status,r.catalogueCard?.uuid||r.reason.slice(0,24)]),[['matched','b15'],['matched','s1'],['matched','e2'],['matched','d1'],['matched','d4'],['skipped','Several cards share this'],['skipped','Card number not found in']]);
 assert.deepEqual([rows[0].setId,rows[2].approx.slice(0,18),rows[3].approx.slice(0,18),rows[1].approx.slice(0,15)],['XY6-B','Matched as a basic','Matched by Pokémon','Several identic']);
 assert.equal(rows[6].approx,undefined);
});

test('a supplement set never takes a card its own set already has, but catches the ones it lacks',async()=>{
 const HEAD='Type;Locale;Set;Id;Number;Name;Variant;Quantity;Folder Quantity\r\n';
 const csv=HEAD+['collection;Japanese;30th;jpn_m6a-1;1/103;Exeggcute;Holo;1;','collection;Japanese;30th;jpn_m6a-169;169/103;Basic Grass Energy;Holo;1;'].join('\r\n');
 const c=(uuid,number,name,total=null)=>({uuid,id:uuid,name,localId:number,printedTotal:total,setId:'s',dexIds:[]});
 const ja={sets:[{id:'M6a',code:'M6a',name:'30th',aliases:[]},{id:'dex:ja:m6a',code:'m6a',name:'30th',aliases:['m6a'],supplement:true}]};
 const sets={M6a:[c('real','001','タマタマ')],'dex:ja:m6a':[c('twin','1','Exeggcute','103'),c('energy','169','Basic Grass Energy','103')]};
 const rows=await resolveDexRows([file('o.csv',csv)],{owned:true,catalogue:{sets:[]},catalogues:{ja},loadSet:async id=>sets[id]});
 assert.deepEqual(rows.map(r=>[r.status,r.catalogueCard.uuid,r.setId]),[['matched','real','M6a'],['matched','energy','dex:ja:m6a']]);
});

test('a DexTCG-built supplement set sits next to the set that already exists, and is skipped only when it was imported before',()=>{
 const pack=buildDexPack({language:'ja',rows:[{language:'ja',set:'Classic Deck',id:'jpn_cll-12',number:'12/34',name:'Zapdos',rarity:'',supplement:true},{language:'ja',set:'Other Deck',id:'jpn_oth-1',number:'1',name:'Mew',rarity:''}]});
 assert.deepEqual(pack.sets.map(s=>[s.code,s.supplement||false]),[['cll',true],['oth',false]]);
 const existing=[{id:'CLL',externalId:'CLL',code:'CLL',name:'Classic Deck',providerId:'ptcgdb'},{id:'OTH',externalId:'OTH',code:'OTH',name:'Other Deck',providerId:'ptcgdb'}];
 assert.deepEqual(planPackImport(pack,existing).importing.map(s=>s.code),['cll']);
 assert.deepEqual(planPackImport(pack,[...existing,{id:'dex:ja:cll',externalId:'dex:ja:cll',code:'cll',name:'Classic Deck',providerId:'dextcg',cardCount:1}]).importing,[]);
});

test('a DexTCG-built English set is skipped when the catalogue already has a set of that name, and never replaces another provider’s set',()=>{
 const pack=buildDexPack({language:'en',rows:[{language:'en',set:'Generations',id:'g1-13',number:'13',name:'Ninetales EX',rarity:'Rare'},{language:'en',set:'Energies 2022',id:'en22-1',number:'1',name:'Fire Energy',rarity:''}]});
 const plan=planPackImport(pack,[{id:'g1',externalId:'g1',code:'G1',name:'Generations',providerId:'tcgdex'}]);
 assert.deepEqual([plan.importing.map(s=>s.name),plan.skipped.map(s=>s.id)],[['Energies 2022'],['dex:en:g1']]);
});

const product=(id,name,number,extra=[])=>({productId:id,name,imageUrl:`https://tcgplayer-cdn.tcgplayer.com/product/${id}_200w.jpg`,extendedData:[{name:'Number',value:number},...extra]});
test('TCGplayer products become cards: only numbered products, variants folded into the base card, "(#n)" and number suffixes stripped',()=>{
 const cards=tcgcsvCards({groupId:7},[product(1,'Diglett','1/24',[{name:'Rarity',value:'Common'},{name:'CardType',value:'Fighting'}]),product(2,'Diglett (Mirror Holofoil)','1/24'),product(3,'Pidgeotto (#2)','2/30'),product(4,'Basic Grass Energy - 009/095','9/95',[{name:'Card Type',value:'Basic Energy'}]),
  {productId:5,name:'Booster Box',extendedData:[]},product(6,'Mew','',[])]);
 assert.deepEqual(cards.map(c=>[c.externalId,c.collectorNumber,c.name,c.rarity,c.setTotal,c.kind,c.types]),[['g7:1','1','Diglett','Common','24','pokemon',['Fighting']],['g7:3','2','Pidgeotto',null,'30',null,[]],['g7:4','9','Basic Grass Energy',null,'95','energy',[]]]);
 assert.equal(cards[0].imageUrl,'https://tcgplayer-cdn.tcgplayer.com/product/1_200w.jpg');assert.equal(cards[2].detail,'basic');
 // When only a variant product exists, it is kept.
 assert.equal(tcgcsvCards({groupId:7},[product(9,'Mew (Cosmos Holo)','5/20')])[0].name,'Mew (Cosmos Holo)');
});

test('a TCGplayer group is only taken for a set when the export’s cards verify it: numbers, names and printed totals agree, a year in the name is in the group’s name, and one group completes one set',()=>{
 const rows=n=>Array.from({length:n},(_,i)=>({externalId:'d'+i,collectorNumber:String(i+1),name:'Basic Grass Energy',setTotal:'8'}));
 const energies=tcgcsvCards({groupId:1,name:'MEE: Mega Evolution Energies'},Array.from({length:8},(_,i)=>product(100+i,'Basic Grass Energy',`${i+1}/8`)));
 const wrongTotal=tcgcsvCards({groupId:2,name:'Energies 2005'},Array.from({length:8},(_,i)=>product(200+i,'Basic Grass Energy',`${i+1}/40`)));
 assert.equal(groupHits(rows(3),energies),3);assert.equal(groupHits(rows(3),wrongTotal),0);
 // "Energies 2011" must not take the 2025 energies group just because the energy cards look alike.
 assert.equal(pickGroup('Energies 2011',rows(3),[{group:{groupId:1,name:'MEE: Mega Evolution Energies'},cards:energies}]),null);
 assert.equal(pickGroup('Energies 2025',rows(3),[{group:{groupId:1,name:'MEE: Mega Evolution Energies 2025'},cards:energies}]).group.groupId,1);
 // Two sets that both fit one group: the better fit keeps it, the other looks further and stays as exported.
 const set=(id,name,cards)=>({externalId:id,name,cards});
 const a=set('a','Twin Deck One',rows(3)),b=set('b','Twin Deck Two',rows(2)),group={group:{groupId:5,name:'Twin Deck One and Two'},cards:energies};
 const assigned=assignGroups([{set:a,candidates:[group]},{set:b,candidates:[group]}]);
 assert.deepEqual([...assigned].map(([id,pick])=>[id,pick.group.groupId]),[['a',5]]);
 assert.deepEqual(candidateGroups('Start Deck 100',[{groupId:1,name:'SI: Start Deck 100'},{groupId:2,name:'Unrelated Set'},{groupId:3,name:'Start Deck'}]).map(g=>g.groupId),[1,3]);
});

test('completing a set takes the whole group, keeps the export’s cards the group lacks, keeps DexTCG’s name and code, and records where it came from',()=>{
 const set=buildDexPack({language:'en',rows:[{language:'en',set:'Generations',id:'g1-13',number:'13/83',name:'Ninetales EX',rarity:'Rare'},{language:'en',set:'Generations',id:'g1-99',number:'99/83',name:'Secret Thing',rarity:''}]}).sets[0];
 const cards=tcgcsvCards({groupId:1728},[product(1,'Ninetales EX','13/83',[{name:'Rarity',value:'Ultra Rare'}]),product(2,'Venusaur EX','1/83')]);
 const full=enrichDexSet(set,{group:{groupId:1728,name:'Generations'},cards,hits:1});
 assert.deepEqual([full.name,full.code,full.aliases,full.printedTotal,full.cards.map(c=>c.name)],['Generations','g1',['g1'],83,['Venusaur EX','Ninetales EX','Secret Thing']]);
 assert.deepEqual(full.source,{tcgcsvGroup:1728,name:'Generations',matched:1,ofExport:2,added:2,kept:1});
 assert.deepEqual(validatePack({format:'pokedex-hunt-catalogue-pack',version:1,game:'pokemon',provider:'dextcg',language:'en',sets:[full]}),{sets:1,cards:3});
});