import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {slug,groupsOf,hasGroupData,groupProgress,groupCover,groupRefOfWant,kindOfSub} from '../card-groups.js';

const card=(id,name,extra={})=>({id,externalId:id,name,setCode:'1',setName:'First',number:id,rarity:'Common',color:'Amber',kind:'Character',franchise:[],subtypes:[],family:null,image:`https://img.test/${id}.jpg`,variants:['normal','foil'],sourceListed:true,...extra});
const catalogue={sets:[{id:'s1',code:'1',name:'First',releaseDate:'2023-08-18'},{id:'s2',code:'2',name:'Second',releaseDate:'2023-11-17'}],cards:[
  card('a','Elsa - Snow Queen',{franchise:['Frozen'],color:'Amethyst',rarity:'Uncommon',family:'f1'}),
  card('b','Elsa - Snow Queen',{franchise:['Frozen'],color:'Amethyst',rarity:'Special',family:'f1',setCode:'2',setName:'Second'}),
  card('c','Elsa - Spirit of Winter',{franchise:['Frozen'],color:'Amethyst',rarity:'Legendary',setCode:'2',setName:'Second'}),
  card('d','Let It Go',{kind:'Action',franchise:['Frozen'],color:'Amber-Amethyst',setCode:'2',setName:'Second'}),
  card('e','Anna - True-Hearted',{franchise:['Frozen'],color:'Sapphire',subtypes:['Hero']}),
  card('f','Hidden - Card',{sourceListed:false})]};

test('groups are resolved from the catalogue: characters by name, franchises, sets, inks and subtypes, listed cards only',()=>{
  assert.equal(slug('Chip ’n’ Dale!'),'chip-n-dale');
  const characters=groupsOf(catalogue,'character');
  assert.deepEqual([...characters.keys()],['elsa','anna']);
  assert.deepEqual(characters.get('elsa').cards.map(item=>item.id),['a','b','c']);
  assert.deepEqual([...groupsOf(catalogue,'franchise').get('frozen').cards.map(item=>item.id)],['a','e','b','c','d']);
  assert.deepEqual([...groupsOf(catalogue,'set').keys()],['1','2']);
  assert.equal(groupsOf(catalogue,'set').get('2').releaseDate,'2023-11-17');
  assert.deepEqual(groupsOf(catalogue,'ink').get('amethyst').cards.map(item=>item.id),['a','b','c','d']);
  assert.deepEqual([...groupsOf(catalogue,'subtype').keys()],['hero']);
  assert.deepEqual([...groupsOf(catalogue,'cardType').keys()].sort(),['action','character']);
  assert.equal(groupsOf(catalogue,'character'),characters,'cached');
  assert.equal(kindOfSub('franchises'),'franchise');
});

test('progress counts any finish, one card per art family unless every printing counts, and picks the rarest art as the cover',()=>{
  const group=groupsOf(catalogue,'character').get('elsa'),copies={a:0,b:2,c:0};
  const grouped=groupProgress(group,item=>copies[item.id]||0);
  assert.deepEqual([grouped.total,grouped.owned,grouped.missing,grouped.percent,grouped.complete],[2,1,1,50,false]);
  assert.equal(grouped.units[0].card.id,'b','the owned printing represents its family');
  assert.deepEqual(grouped.units.map(unit=>unit.cards.length),[2,1]);
  const all=groupProgress(group,item=>copies[item.id]||0,'all');
  assert.deepEqual([all.total,all.owned,all.percent],[3,1,33]);
  assert.equal(groupProgress(group,()=>1).complete,true);
  assert.deepEqual(groupCover(group).map(item=>item.id),['c','a']);
  assert.deepEqual(groupCover({cards:[card('z','X - Y',{image:null})]}),[]);
});

test('wishlist wants find their group from label and detail, and unknown ones are not linked',()=>{
  const want=(extra)=>({kind:'subject',label:'Elsa',detail:'Character',targetId:'x',...extra});
  assert.deepEqual(groupRefOfWant(want(),catalogue),{kind:'character',key:'elsa'});
  assert.deepEqual(groupRefOfWant(want({kind:'set',label:'Second',detail:'Set 2',targetId:'s2'}),catalogue),{kind:'set',key:'2'});
  assert.deepEqual(groupRefOfWant(want({kind:'trait',label:'Frozen',detail:'Franchise'}),catalogue),{kind:'franchise',key:'frozen'});
  assert.deepEqual(groupRefOfWant(want({kind:'trait',label:'Amethyst',detail:'Ink'}),catalogue),{kind:'ink',key:'amethyst'});
  assert.deepEqual(groupRefOfWant(want({kind:'trait',label:'Action',detail:'Card kind'}),catalogue),{kind:'cardType',key:'action'});
  assert.deepEqual(groupRefOfWant(want({kind:'trait',label:'Hero',detail:'Subtype'}),catalogue),{kind:'subtype',key:'hero'});
  assert.equal(groupRefOfWant(want({label:'Nobody'}),catalogue),null);
  assert.equal(groupRefOfWant(want({kind:'card'}),catalogue),null);
  assert.equal(groupRefOfWant(want({kind:'subject',detail:'Species'}),catalogue),null);
});

test('the offline file only supports sets and inks, as it has no card types or franchises',async()=>{
  const offline=JSON.parse(await readFile(new URL('../data/lorcana-en.json',import.meta.url),'utf8'));
  assert.deepEqual(['set','ink','character','franchise','subtype','cardType'].map(kind=>hasGroupData(offline,kind)),[true,true,false,false,false,false]);
  assert.equal(groupsOf(offline,'set').size>=15,true);
  assert.deepEqual([...groupsOf(offline,'ink').keys()].sort(),['amber','amethyst','emerald','ruby','sapphire','steel']);
  assert.equal(hasGroupData(catalogue,'character'),true);
});