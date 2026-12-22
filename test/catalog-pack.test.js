import test from 'node:test';
import assert from 'node:assert/strict';
import {rarityLabel,kindOf,dexAliases,convertCard,buildPack,validatePack,planPackImport,packCardRecord,packSetRecord,PACK_FORMAT} from '../catalog-pack.js';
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

test('sets another provider already holds are skipped, the pack’s own sets are updated, and DexTCG aliases count',()=>{
 const pack=buildPack({language:'ja',folders:[{folder:'SV2a',cards:[raw(1,'001','a')]},{folder:'XY5-Bt',cards:[raw(2,'001','b')]},{folder:'S4a',cards:[raw(3,'001','c')]},{folder:'DPt1-B',cards:[raw(4,'001','d')]}]});
 const existing=[{id:'SV2a',externalId:'SV2a',code:'SV2A',name:'151',providerId:'tcgdex'},{id:'XY5-Bt',externalId:'XY5-Bt',code:'XY5-Bt',name:'Tidal Storm',providerId:'ptcgdb'},{id:'pt1',externalId:'pt1',code:'PT1',name:'Galactic',providerId:'tcgdex'}];
 const plan=planPackImport(pack,existing);
 assert.deepEqual(plan.importing.map(set=>set.externalId),['XY5-Bt','S4a']);
 assert.deepEqual(plan.skipped.map(entry=>[entry.id,entry.reason]),[['SV2a','already in the catalogue (151)'],['DPt1-B','already in the catalogue (Galactic)']]);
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
 assert.deepEqual(rows.map(r=>[r.status,r.catalogueCard?.uuid||r.reason.slice(0,24)]),[['matched','u1'],['matched','u2'],['matched','u3'],['skipped','Several cards share this']]);
});
