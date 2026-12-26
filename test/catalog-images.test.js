import test from 'node:test';
import assert from 'node:assert/strict';
import {numberKey,tcgplayerCards,pickTcgplayerGroup,pickGroupByDate,pickProductByName,nameAgreement,agrees,matchByName,tcgplayerCardProducts,rankNumberlessGroups,matchVintageCards,largeImageUrl,pokemontcgSetFor,pokemontcgImageUrl,validateSupplement,applySupplement,SUPPLEMENT_FORMAT} from '../catalog-images.js';

const product=(name,number,id)=>({name,imageUrl:`https://tcgplayer-cdn.tcgplayer.com/product/${id}_200w.jpg`,extendedData:number?[{name:'Number',value:number}]:[]});

test('card numbers compare the same with leading zeros, printed totals and promo prefixes',()=>{
 assert.deepEqual(['001/078','001','1','SWSH001','TG01/TG30',' 12 '].map(numberKey),['1','1','1','swsh001','tg01','12']);
});

test('TCGplayer products become a number to image map, preferring the base product and ignoring sealed products',()=>{
 const cards=tcgplayerCards([product('Booster Box',null,1),product('Cacnea',"001/078",10),product('Cacnea (Mirror Holo)','001/078',11),product('Cacnea Prerelease Stamp','001/078',12),product('Cactus','002/078',13),{name:'No image',extendedData:[{name:'Number',value:'003/078'}]}]);
 assert.deepEqual([...cards.images],[['1','https://tcgplayer-cdn.tcgplayer.com/product/10_200w.jpg'],['2','https://tcgplayer-cdn.tcgplayer.com/product/13_200w.jpg']]);
 assert.equal(cards.printedTotal,78);
});

test('a set takes the group with its code as abbreviation, unless the printed totals disagree',()=>{
 const groups=[{groupId:1,abbreviation:'SV1S'},{groupId:2,abbreviation:'sm1+'},{groupId:3,abbreviation:'SM1+'}];
 assert.equal(pickTcgplayerGroup({id:'SV1S'},groups).groupId,1);
 assert.equal(pickTcgplayerGroup({id:'x',abbreviation:{official:'sv1s'}},groups).groupId,1);
 assert.equal(pickTcgplayerGroup({id:'SV9'},groups),null);
 const totals={2:{printedTotal:60,images:new Map()},3:{printedTotal:72,images:new Map()}};
 assert.equal(pickTcgplayerGroup({id:'SM1+',cardCount:{official:72}},groups,group=>totals[group.groupId]).groupId,3);
 assert.equal(pickTcgplayerGroup({id:'SM1+',cardCount:{official:99}},groups,group=>totals[group.groupId]),null);
 // A wrong official total does not reject a group that holds (nearly) every wanted number.
 const full={2:{printedTotal:60,images:new Map()},3:{printedTotal:72,images:new Map(['1','2','3','4','5','6','7','8','9','10'].map(key=>[key,'u']))}};
 assert.equal(pickTcgplayerGroup({id:'SM1+',cardCount:{official:50}},groups,group=>full[group.groupId],['1','2','3','4','5','6','7','8','9','10']).groupId,3);
 assert.equal(pickTcgplayerGroup({id:'SM1+',cardCount:{official:50}},groups,group=>full[group.groupId],['1','2','3','4','5','6','7','8','9','10','11','12','13']),null);
});

test('without a matching code, the group published around the release date that holds the numbers is used',()=>{
 const images=keys=>({printedTotal:30,images:new Map(keys.map(key=>[key,'u']))});
 const groups=[{groupId:1,name:'Flight of Legends',publishedOn:'2004-04-09T00:00:00'},{groupId:2,name:'Other',publishedOn:'2004-04-10T00:00:00'},{groupId:3,name:'Late',publishedOn:'2005-01-01T00:00:00'}];
 const cards={1:images(['1','2','3','4']),2:images(['1']),3:images(['1','2','3','4'])};
 const wanted=['1','2','3','4'];
 assert.equal(pickGroupByDate({name:'伝説の飛翔',releaseDate:'2004-04-09',cardCount:{official:30}},groups,g=>cards[g.groupId],wanted).groupId,1);
 assert.equal(pickGroupByDate({name:'伝説の飛翔',releaseDate:'2004-04-09',cardCount:{official:31}},groups,g=>cards[g.groupId],wanted),null);
 assert.equal(pickGroupByDate({name:'Flight Kit',releaseDate:'2004-04-09'},groups,g=>cards[g.groupId],wanted).groupId,1);
 assert.equal(pickGroupByDate({name:'Unrelated Set',releaseDate:'2004-04-09'},groups,g=>cards[g.groupId],wanted),null);
 assert.equal(pickGroupByDate({name:'x',releaseDate:'nope'},groups,g=>cards[g.groupId],wanted),null);
});

test('in a group that holds several decks a number resolves by the card name, and never to another card',()=>{
 const found=tcgplayerCards([product('Fletchling (#1)','1/30',1),product('Spoink','1/30',2),product('Noivern (#13 - Non-Holo)','13/30',3),product('Eevee (13)','13/30',4),product('Granbull (#29)','29/30',5)]);
 assert.equal(pickProductByName(found,'001','Spoink'),'https://tcgplayer-cdn.tcgplayer.com/product/2_200w.jpg');
 assert.equal(pickProductByName(found,'13','Noivern'),'https://tcgplayer-cdn.tcgplayer.com/product/3_200w.jpg');
 assert.equal(pickProductByName(found,'29','Switch'),null);
 assert.equal(pickProductByName(found,'99','Spoink'),null);
});

test('popups ask for the large version of a stored image; other sources are left alone',()=>{
 assert.equal(largeImageUrl('https://tcgplayer-cdn.tcgplayer.com/product/567118_200w.jpg'),'https://tcgplayer-cdn.tcgplayer.com/product/567118_in_1000x1000.jpg');
 assert.equal(largeImageUrl('https://images.pokemontcg.io/sv1/1.png'),'https://images.pokemontcg.io/sv1/1_hires.png');
 assert.equal(largeImageUrl('https://images.pokemontcg.io/sv1/1_hires.png'),'https://images.pokemontcg.io/sv1/1_hires.png');
 assert.equal(largeImageUrl('https://assets.tcgdex.net/ja/SV/SV1S/001/high.png'),'https://assets.tcgdex.net/ja/SV/SV1S/001/high.png');
 assert.equal(largeImageUrl(null),'');
});

test('pokemontcg.io sets are matched by name and release date and numbers lose leading zeros',()=>{
 const api=[{id:'swsh45',name:'Shining Fates',releaseDate:'2021/02/19'},{id:'a1',name:'Twin',releaseDate:'2020/01/01'},{id:'a2',name:'Twin',releaseDate:'2022/05/05'}];
 assert.equal(pokemontcgSetFor({name:'Shining Fates'},api).id,'swsh45');
 assert.equal(pokemontcgSetFor({name:'Twin',releaseDate:'2022-05-05'},api).id,'a2');
 assert.equal(pokemontcgSetFor({name:'Twin'},api),null);
 assert.deepEqual([pokemontcgImageUrl('sv1','001'),pokemontcgImageUrl('swsh45','SV001')],['https://images.pokemontcg.io/sv1/1.png','https://images.pokemontcg.io/swsh45/SV001.png']);
});

test('a supplement only holds https images from the known hosts and is sent set by set',async()=>{
 const good={format:SUPPLEMENT_FORMAT,version:1,game:'pokemon',provider:'tcgdex',language:'ja',sets:[{externalId:'SM1S',images:[{number:'001',url:'https://tcgplayer-cdn.tcgplayer.com/product/1_200w.jpg'}]},{externalId:'SM1M',images:[{number:'002',url:'https://images.pokemontcg.io/x/2.png'}]}]};
 assert.deepEqual(validateSupplement(good),{sets:2,images:2,language:'ja'});
 assert.throws(()=>validateSupplement({...good,format:'other'}),/not a TCG Hunt/);
 assert.throws(()=>validateSupplement({...good,sets:[{externalId:'A',images:[{number:'1',url:'https://evil.example/a.jpg'}]}]}),/Invalid image entry/);
 assert.throws(()=>validateSupplement({...good,sets:[{externalId:'A',images:[{number:'1',url:'http://tcgplayer-cdn.tcgplayer.com/a.jpg'}]}]}),/Invalid image entry/);
 const calls=[];
 const result=await applySupplement(good,async(name,args)=>{calls.push([name,args.p_set_external_id,args.p_images.length,args.p_language]);if(args.p_set_external_id==='SM1M')throw Error('Unknown set.');return {updated:1,alreadyHadImage:2,unmatched:3};});
 assert.deepEqual(calls,[['catalog_set_images','SM1S',1,'ja'],['catalog_set_images','SM1M',1,'ja']]);
 assert.deepEqual([result.updated,result.alreadyHadImage,result.unmatched,result.failures],[1,2,3,[{id:'SM1M',message:'Unknown set.'}]]);
});

const card=(name,hp,type,stage,rarity,id)=>({name,imageUrl:`https://tcgplayer-cdn.tcgplayer.com/product/${id}_200w.jpg`,extendedData:[{name:'CardType',value:type},{name:'HP',value:String(hp)},{name:'Stage',value:stage},{name:'Rarity',value:rarity}]});

test('numberless vintage cards match by species, HP, type and stage, and only when the choice is unique',()=>{
 const products=tcgplayerCardProducts([card('Pikachu',40,'Lightning','Basic','Common',1),card('Pikachu',60,'Lightning','Basic','Rare',2),card('Raichu',90,'Lightning','Stage 1','Rare',3),
  card('Mew',50,'Psychic','Basic','Holo Rare',4),card('Mewtwo',60,'Psychic','Basic','Holo Rare',5),card('Dark Charizard',80,'Fire','Stage 2','Rare',6),card('Charmander',50,'Fire','Basic','Common',7),card('Charmander',50,'Fire','Basic','Common',8),{name:'Booster Pack',imageUrl:'https://tcgplayer-cdn.tcgplayer.com/product/9_200w.jpg',extendedData:[]}]);
 assert.equal(products.length,8);
 const names={25:'Pikachu',26:'Raichu',151:'Mew',6:'Charizard',4:'Charmander'};
 const cards=[{localId:'001',dexId:[25],hp:40,types:['Lightning'],stage:'Basic',rarity:'Common'},{localId:'002',dexId:[26],hp:90,types:['Lightning'],stage:'Stage1',rarity:'Rare'},
  {localId:'003',dexId:[151],hp:50,types:['Psychic'],stage:'Basic',rarity:'Holo Rare'},{localId:'004',dexId:[6],hp:80,types:['Fire'],stage:'Stage2',rarity:'Rare'},
  {localId:'005',dexId:[4],hp:50,types:['Fire'],stage:'Basic',rarity:'Common'},{localId:'006',dexId:[25],hp:70,types:['Lightning'],stage:'Basic',rarity:'Common'}];
 const matched=matchVintageCards(cards,products,dex=>names[dex]);
 assert.deepEqual([...matched.keys()],['001','002','003','004']);
 assert.equal(matched.get('003'),'https://tcgplayer-cdn.tcgplayer.com/product/4_200w.jpg');
});

test('numberless groups are ranked by date and size, with no-rarity printings last',()=>{
 const sizes={1:90,2:100,3:20,4:100};
 const groups=[{groupId:1,name:'Expansion Pack (No Rarity)',publishedOn:'1996-10-20'},{groupId:2,name:'Expansion Pack',publishedOn:'1996-10-20'},{groupId:3,name:'Tiny',publishedOn:'1996-10-20'},{groupId:4,name:'Far',publishedOn:'1997-10-20'}];
 const ranked=rankNumberlessGroups({releaseDate:'1996-10-20'},groups,group=>new Array(sizes[group.groupId]),100,14).map(group=>group.groupId);
 assert.deepEqual(ranked,[2,1]);
 assert.deepEqual(rankNumberlessGroups({releaseDate:'1996-10-20'},groups,group=>new Array(sizes[group.groupId]),100,400).map(group=>group.groupId),[2,4,1]);
});
test('a group is rejected when its numbers exist but its products are other cards; a Classic Collection is matched by name',()=>{
 const main=tcgplayerCards([product('Greninja ex - 021/128','21/128',1),product('Sylveon ex','1/128',2),product('Espeon','2/128',3),product('Umbreon','3/128',4)]);
 const classic=tcgplayerCards([product('Charizard','4/102',10),product('Pikachu & Zekrom GX','33/181',11),product('Delcatty','5/109',12),product('Charizard ex','6/102',13)]);
 const cards=[{localId:'001',name:'Charizard'},{localId:'002',name:'Delcatty'},{localId:'003',name:'Pikachu & Zekrom GX'}];
 assert.equal(agrees(nameAgreement(cards,main)),false);
 assert.deepEqual(nameAgreement([{localId:'001',name:'Sylveon ex'},{localId:'002',name:'Espeon'}],main),{checked:2,agreed:2});
 assert.equal(agrees({checked:0,agreed:0}),false);
 const named=matchByName(cards,classic);
 assert.deepEqual([...named.keys()],['001','002','003']);
 assert.equal(named.get('001'),'https://tcgplayer-cdn.tcgplayer.com/product/10_200w.jpg');
 assert.equal(matchByName([{localId:'1',name:'Charizard'},{localId:'2',name:'Charizard'}],classic).size,0);
});