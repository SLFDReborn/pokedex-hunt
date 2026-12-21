import test from 'node:test';
import assert from 'node:assert/strict';
import {setupLorcana} from '../lorcana.js';
import {storeInventorySnapshot,inventoryStorageKey} from '../lorcana-storage.js';
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('Lorcana UI ignores stale account reads, isolates previews and handles cross-tab snapshots without refresh loops',async t=>{
 const nodes=new Map(),events=new Map(),values=new Map();
 const node=id=>{
  if(!nodes.has(id))nodes.set(id,{value:'',textContent:'',innerHTML:'',hidden:false,disabled:false,open:false,files:[],
   addEventListener(name,fn){this[name]=fn;},replaceChildren(){this.innerHTML='';},showModal(){this.open=true;},close(){this.open=false;}});
  return nodes.get(id);
 };
 const originals=new Map();
 const setGlobal=(key,value)=>{originals.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});};
 t.after(()=>{for(const [key,descriptor] of originals){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}});
 const storage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)};
 const card={id:'lorcana:lorcanajson:en:1',name:'Ariel',setCode:'1',setName:'First',number:'1',variants:['normal','foil'],dreamborn:{setNumber:'1',cardNumber:'1'}};
 setGlobal('document',{getElementById:node});setGlobal('window',{addEventListener:(name,fn)=>events.set(name,fn)});
 setGlobal('navigator',{onLine:true});setGlobal('localStorage',storage);
 setGlobal('fetch',async()=>({ok:true,json:async()=>({language:'en',generatedOn:'2026-01-01',cards:[card]})}));
 let context={key:'a:list',listId:'list',cloud:true,canEdit:true,name:'A'},calls=0;
 const requests=[];
 const controller=setupLorcana({getContext:()=>context,notify:()=>{},rpc:()=>{calls++;return new Promise(resolve=>requests.push(resolve));}});
 controller.setActive(true);await flush();assert.equal(requests.length,1);
 context={...context,key:'b:list',name:'B'};controller.contextChanged();await flush();assert.equal(requests.length,2);
 requests[0]({revision:1,entries:[{cardId:card.id,variant:'normal',quantity:99}]});await flush();
 assert(!node('lorcanaSummary').textContent.includes('99'));assert.equal(storage.getItem('dex-hunt-lorcana-v1:a:list'),null);
 requests[1]({revision:2,entries:[{cardId:card.id,variant:'foil',quantity:2}]});await flush();
 assert.match(node('lorcanaSummary').textContent,/2 owned copies/);assert.equal(node('lorcanaImport').disabled,false);
 storeInventorySnapshot(storage,context,{revision:3,entries:[{cardId:card.id,variant:'foil',quantity:3}]});
 events.get('storage')({key:inventoryStorageKey(context)});await flush();
 assert.equal(calls,2);assert.match(node('lorcanaSummary').textContent,/3 owned copies/);
 let resolveFile;node('lorcanaFile').files=[{name:'cards.csv',size:50,text:()=>new Promise(resolve=>{resolveFile=resolve;})}];
 const importing=node('lorcanaFile').onchange();context=null;controller.contextChanged();
 resolveFile('Set Number,Card Number,Variant,Count\n1,1,normal,1');await importing;await flush();
 assert.equal(node('lorcanaImportDialog').open,false);assert.equal(node('lorcanaImport').disabled,true);
 assert.equal(node('lorcanaSummary').textContent,'No inventory loaded.');
 assert(!node('lorcanaGrid').innerHTML.includes('Ariel'));
});
