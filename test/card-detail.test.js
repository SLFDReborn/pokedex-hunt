import test from 'node:test';
import assert from 'node:assert/strict';
import {copiesText,totalCopies,ownedHtml,factsHtml,listPanelHtml} from '../card-detail.js';
import {multiSelectSummary,createMultiSelect} from '../multiselect.js';
import {mergeIndexes,cardFacts,collectionCard} from '../pokemon-collection-core.js';

test('the popup says how many copies are owned and only lets owners change them',()=>{
 assert.deepEqual([copiesText(0),copiesText(1),copiesText(3)],['No copies owned','1 copy owned','3 copies owned']);
 const view={finishes:[{code:'normal',label:'Regular',quantity:2},{code:'reverse',label:'Reverse holo',quantity:0}],editable:true,saving:false};
 assert.equal(totalCopies(view),2);
 const html=ownedHtml(view);
 assert.match(html,/2 copies owned/);assert.equal((html.match(/data-finish="/g)||[]).length,2);
 assert.match(html,/data-delta="-1" aria-label="One fewer Reverse holo" disabled/);assert.doesNotMatch(html.split('data-finish="reverse"')[1],/data-delta="1"[^>]*disabled/);
 assert.equal((ownedHtml({...view,editable:false}).match(/disabled/g)||[]).length,6);
 assert.equal(ownedHtml({finishes:[]}),'');
 assert.equal(factsHtml([['Set','X & Y'],['Empty',''],['None',null]]),'<div><dt>Set</dt><dd>X &amp; Y</dd></div>');
 assert.match(listPanelHtml({lists:[{id:'1',name:'Wishlist',detail:'DNA'}],selectedId:'1',modes:[{code:'red',label:'Need'},{code:'orange',label:'Upgrade'}],message:'Added.'}),/data-mode="red"[\s\S]*data-mode="orange"[\s\S]*Added\./);
 assert.match(listPanelHtml({lists:[],note:'Create a list first.'}),/Create a list first\./);
});

test('the multiselect summarises its choice and reports changes',()=>{
 const options=[{id:'a',label:'Family'},{id:'b',label:'Mine'},{id:'c',label:'Shared'}];
 assert.equal(multiSelectSummary(options,new Set(['a','b','c'])),'All 3 lists');
 assert.equal(multiSelectSummary(options,new Set(['b'])),'Mine');
 assert.equal(multiSelectSummary(options,new Set(['a','b']),'wishlists'),'2 of 3 wishlists');
 assert.equal(multiSelectSummary(options,new Set()),'No lists selected');
 assert.equal(multiSelectSummary([],new Set()),'No lists');
 const root={innerHTML:'',addEventListener(name,fn){this[name]=fn;}},changes=[];
 const select=createMultiSelect(root,{onChange:ids=>changes.push([...ids]),doc:null});
 select.setOptions(options,['a','b','c']);
 assert.match(root.innerHTML,/All 3 lists/);assert.doesNotMatch(root.innerHTML,/type="checkbox"/);
 root.click({target:{closest:s=>s==='[data-ms-toggle]'?{}:null}});assert.match(root.innerHTML,/data-ms-id="a" checked/);
 root.change({target:{closest:s=>s==='[data-ms-id]'?{checked:false,dataset:{msId:'b'}}:null}});
 assert.deepEqual(changes,[['a','c']]);assert.match(root.innerHTML,/2 of 3 lists/);
 root.click({target:{closest:s=>s==='[data-ms-none]'?{}:null}});assert.deepEqual(changes.at(-1),[]);
 root.click({target:{closest:s=>s==='[data-ms-all]'?{}:null}});assert.deepEqual(changes.at(-1),['a','b','c']);
});

test('Pokémon filters merge across languages and the popup lists the card details',()=>{
 const en={language:'en',sets:[{id:'sv1',uuid:'u1',name:'Scarlet',code:'SVI',date:'2023-03-31'}],rarityTiers:[{code:'rare',label:'Rare'}],cardKinds:[{id:1,code:'pokemon',label:'Pokémon'}],cardTypes:[{id:7,code:'fire',label:'Fire'}]};
 const ja={language:'ja',sets:[{id:'sv1',uuid:'u2',name:'Scarlet',code:'SV1S',date:'2023-01-20'}],rarityTiers:[{code:'rare',label:'Rare'},{code:'promo',label:'Promo'}],cardKinds:[{id:1,code:'pokemon',label:'Pokémon'}],cardTypes:[]};
 const merged=mergeIndexes([en,ja],code=>({en:'English',ja:'Japanese'}[code]));
 assert.deepEqual(merged.sets.map(s=>s.label),['Scarlet · SVI [English]','Scarlet · SV1S [Japanese]']);
 assert.deepEqual([merged.rarityTiers.map(t=>t.code),merged.cardKinds.length,merged.cardTypes.length,merged.multi],[['rare','promo'],1,1,true]);
 assert.equal(mergeIndexes([en]).sets[0].label,'Scarlet · SVI');
 const card=collectionCard({id:'11111111-1111-4111-8111-111111111111',externalId:'sv1-7',name:'Pikachu',collectorNumber:'7',language:'ja',setName:'Scarlet',setCode:'SVI',finishes:['normal'],
  traits:[{type:'card_kind',label:'Pokémon'},{type:'pokemon_type',label:'Lightning'},{type:'stage',label:'Basic'}],subjects:[{kind:'species',code:'25',name:'Pikachu'}],attributes:{hp:60},illustrator:'Ken'});
 assert.deepEqual(Object.fromEntries(cardFacts(card,code=>({ja:'Japanese'}[code]))),{Set:'Scarlet (SVI)',Number:'7',Language:'Japanese','Card type':'Pokémon','Energy type':'Lightning',Stage:'Basic','Pokémon':'Pikachu #25',HP:60,Illustrator:'Ken'});
});
