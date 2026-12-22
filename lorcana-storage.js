import {validateEntries} from './lorcana-core.js?v=0.13.10';
export const inventoryStorageKey = context => `dex-hunt-lorcana-v1:${context.key}`;
export function validSnapshot(value) {
  if(!Number.isSafeInteger(value?.revision)||value.revision<0)throw Error('Invalid inventory revision.');
  return {revision:value.revision,entries:validateEntries(value.entries)};
}
export function readInventorySnapshot(storage,context,now=Date.now()) {
  const raw=storage.getItem(inventoryStorageKey(context));
  if(!raw)return context.cloud?null:{revision:0,entries:[]};
  const value=JSON.parse(raw);
  if(context.cloud&&(!Number.isFinite(value.verifiedAt)||value.verifiedAt>now||now-value.verifiedAt>7*86400000))return null;
  return validSnapshot(value);
}
export function storeInventorySnapshot(storage,context,value) {
  const snapshot=validSnapshot(value);
  storage.setItem(inventoryStorageKey(context),JSON.stringify({...snapshot,verifiedAt:Date.now()}));
  return snapshot;
}
export function saveLocalInventory(storage,context,expectedRevision,entries) {
  const current=readInventorySnapshot(storage,context);
  if(current.revision!==expectedRevision)throw Error('Inventory changed in another tab. Refresh and review your edit again.');
  return storeInventorySnapshot(storage,context,{revision:current.revision+1,entries:validateEntries(entries)});
}
