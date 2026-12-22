import {SyncStore, SYNC_STATE_KEY, SYNC_BACKUP_KEY} from './sync-storage.js?v=0.13.12';
import {cardTargetKey, cleanCard} from './collection.js?v=0.13.12';
export {SYNC_STATE_KEY, SYNC_BACKUP_KEY, cardTargetKey};

const validPriority=value=>value===null||value==='red'||value==='orange';
const validDex=value=>Number.isInteger(value)&&value>=1&&value<=1025;
const validQuantity=value=>Number.isInteger(value)&&value>=0&&value<=999;
const copyWants=wants=>Object.fromEntries(Object.entries(wants||{}).filter(([dex,priority])=>validDex(Number(dex))&&validPriority(priority)&&priority!==null));
export const emptyRemote=()=>({wants:{},versions:{},quantities:{},quantityVersions:{},cards:{}});

export function diffWants(before,after){
 const a=copyWants(before),b=copyWants(after),ids=new Set([...Object.keys(a),...Object.keys(b)]);
 return [...ids].map(Number).sort((x,y)=>x-y).filter(dex=>a[dex]!==b[dex]).map(dex=>({dexNumber:dex,priority:b[dex]||null}));
}

export function mergeWantStates(local,shared){
 const merged={...copyWants(shared)};
 for(const [dex,priority] of Object.entries(copyWants(local)))if(priority==='red'||!merged[dex])merged[dex]=priority;
 return merged;
}

export function mergePreview(local,shared){
 const a=copyWants(local),b=copyWants(shared),merged=mergeWantStates(a,b);
 let added=0,collisions=0,localRedWins=0,sharedRedWins=0;
 for(const [dex,priority] of Object.entries(a)){
  if(!b[dex])added++;
  else if(b[dex]!==priority){collisions++;if(priority==='red')localRedWins++;else sharedRedWins++}
 }
 return {localCount:Object.keys(a).length,sharedCount:Object.keys(b).length,mergedCount:Object.keys(merged).length,added,collisions,localRedWins,sharedRedWins,merged};
}

export function rowsToRemote(rows){
 const wants={},versions={},quantities={},quantityVersions={};
 for(const row of rows||[]){
  const dex=Number(row.dex_number),version=Number(row.version),quantity=row.quantity==null?(row.priority?1:0):Number(row.quantity),quantityVersion=Number(row.quantity_version||1);
  if(!validDex(dex)||!Number.isInteger(version)||version<1||!validPriority(row.priority))continue;
  versions[dex]=version;quantities[dex]=validQuantity(quantity)?quantity:row.priority?1:0;quantityVersions[dex]=quantityVersion;if(row.priority&&quantities[dex]>0)wants[dex]=row.priority;
 }
 return {wants,versions,quantities,quantityVersions};
}

export function rowsToExactRemote(rows){
 const cards={};
 for(const row of rows||[]){
  const card={cardId:row.card_id,setId:row.set_id,collectorNumber:row.collector_number,cardName:row.card_name,language:row.language||'en',variant:row.variant||'standard',priority:row.priority,quantity:Number(row.quantity),version:Number(row.version),quantityVersion:Number(row.quantity_version)};
  if(cleanCard({...card,priority:card.priority||'red',quantity:card.quantity||1})&&Number.isSafeInteger(card.version)&&card.version>0)cards[cardTargetKey(card.cardId,card.language,card.variant)]=card;
 }
 return cards;
}

export function applyPending(remote,pending,userId,listId){
 const wants=copyWants(remote);
 for(const operation of pending||[])if(operation.userId===userId&&operation.listId===listId&&validDex(operation.dexNumber)&&validPriority(operation.priority)){
  if(operation.priority)wants[operation.dexNumber]=operation.priority;else delete wants[operation.dexNumber];
 }
 return wants;
}

export function applyPendingCollection(remote,pending,userId,listId){
 const wants=copyWants(remote.wants),quantities={...remote.quantities},cards=Object.fromEntries(Object.entries(remote.cards||{}).map(([key,card])=>[key,{...card}]));
 for(const operation of pending||[]){
  if(operation.userId!==userId||operation.listId!==listId)continue;
  if(!operation.kind||operation.kind==='species-priority'){
   if(operation.priority){wants[operation.dexNumber]=operation.priority;if(!quantities[operation.dexNumber])quantities[operation.dexNumber]=1}else{delete wants[operation.dexNumber];quantities[operation.dexNumber]=0}
  }else if(operation.kind==='species-quantity'){
   const dex=operation.dexNumber,next=Math.min(999,Math.max(0,(quantities[dex]||0)+operation.quantityDelta));quantities[dex]=next;if(next===0)delete wants[dex];else if(!wants[dex])wants[dex]=operation.revivePriority;
  }else if(operation.kind==='exact-set'){
   const key=cardTargetKey(operation.card.cardId,operation.card.language,operation.card.variant),existing=cards[key];cards[key]={...operation.card,priority:operation.priority,quantity:existing?.quantity||1,version:existing?.version||0,quantityVersion:existing?.quantityVersion||0};
  }else if(operation.kind==='exact-quantity'){
   const key=cardTargetKey(operation.card.cardId,operation.card.language,operation.card.variant),existing=cards[key],next=Math.min(999,Math.max(0,(existing?.quantity||0)+operation.quantityDelta));if(next===0)delete cards[key];else cards[key]={...(existing||operation.card),priority:existing?.priority||operation.revivePriority,quantity:next};
  }
 }
 return {wants,quantities,cards:Object.fromEntries(Object.entries(cards).filter(([,card])=>card.priority&&card.quantity>0))};
}

export function loadSyncState(storage){return new SyncStore(storage).read()}

export function saveRecoveryBackup(storage,wants,reason,userId=null,listId=null,now=new Date(),quantities={},exactWants={}){
 const clean=copyWants(wants),backup={createdAt:now.toISOString(),reason,userId,listId,wants:{format:'pokedex-hunt-wants',version:1,red:[],orange:[]}};
 for(const [dex,priority] of Object.entries(clean))backup.wants[priority].push(Number(dex));
 backup.wants.red.sort((a,b)=>a-b);backup.wants.orange.sort((a,b)=>a-b);
 backup.collection={format:'pokedex-hunt-wants',version:2,species:Object.keys(clean).map(Number).sort((a,b)=>a-b).map(dexNumber=>({dexNumber,priority:clean[dexNumber],quantity:quantities[dexNumber]||1})),exactCards:Object.values(exactWants).map(card=>({...card}))};
 if(!userId||!listId)throw Error('Select a signed-in list before saving recovery.');
 new SyncStore(storage).backup(backup);return backup;
}

export function loadRecoveryBackups(storage,userId,listId){return userId&&listId?new SyncStore(storage).backups(userId,listId):[]}

