import {imageCandidates} from './model.js?v=0.13.19';
import {get} from './database.js?v=0.13.19';
import {imageMetadataKey,preferredImageCandidates} from './image-policy.js?v=0.13.19';
export const IMAGE_CACHE='dex-hunt-images-v3';
const LEGACY_CACHE='dex-hunt-images-v2';
const remembered=new Map(), pending=new Map(), saved=new Map();
try{for(const [id,entry] of Object.entries(JSON.parse(localStorage.getItem('dex-hunt-image-urls-v3')||'{}')))if(entry?.url?.startsWith('https://')&&Date.now()-entry.savedAt<30*86400000)remembered.set(id,entry)}catch{}
function remember(id,url){remembered.delete(id);remembered.set(id,{url,savedAt:Date.now()});while(remembered.size>5000)remembered.delete(remembered.keys().next().value);try{localStorage.setItem('dex-hunt-image-urls-v3',JSON.stringify(Object.fromEntries(remembered)))}catch{}}
const unique=urls=>[...new Set(urls.filter(Boolean))];
const hasCache=()=> 'caches' in globalThis;
export async function clearSavedImages(){
 if(hasCache())await Promise.all([IMAGE_CACHE,LEGACY_CACHE].map(name=>caches.delete(name)));
 remembered.clear();saved.clear();
 try{localStorage.removeItem('dex-hunt-image-urls-v3');localStorage.removeItem('dex-hunt-image-urls-v2')}catch{}
}
export class MissingScanError extends Error {constructor(){super('TCGdex has not yet published a scan for this card.');this.name='MissingScanError'}}
export function loadImage(url,timeout=12000){
 return new Promise((resolve,reject)=>{
  const im=new Image();let settled=false;
  const timer=setTimeout(()=>finish(false),timeout);
  function finish(ok){if(settled)return;settled=true;clearTimeout(timer);im.onload=null;im.onerror=null;if(ok&&im.naturalWidth>0)resolve(im);else{im.removeAttribute('src');reject(Error('Image did not load'))}}
  im.onload=()=>finish(true);im.onerror=()=>finish(false);im.decoding='async';im.src=url;
 });
}
async function decodeResponse(response){
 if(!response.ok||!/^image\//i.test(response.headers.get('content-type')||''))throw Error('Not an image response');
 const url=URL.createObjectURL(await response.blob());
 try{return await loadImage(url)}finally{URL.revokeObjectURL(url)}
}
async function cacheMatch(cacheName,url){if(!hasCache())return null;try{return await (await caches.open(cacheName)).match(url)}catch{return null}}
async function evict(cacheName,url){if(hasCache())try{await (await caches.open(cacheName)).delete(url)}catch{}}
async function cacheReadable(url,response){
 if(!hasCache())return false;
 try{await (await caches.open(IMAGE_CACHE)).put(url,response);await evict(LEGACY_CACHE,url);return true}catch{return false}
}
function queueSave(url,response){const task=cacheReadable(url,response);saved.set(url,task);task.then(ok=>{if(!ok&&saved.get(url)===task)saved.delete(url)});return task}
async function attempt(url){
 const current=await cacheMatch(IMAGE_CACHE,url);
 if(current){
  try{const image=current.type==='opaque'?await loadImage(url):await decodeResponse(current);saved.set(url,Promise.resolve(true));return image}catch{await evict(IMAGE_CACHE,url);saved.delete(url)}
 }
 const legacy=await cacheMatch(LEGACY_CACHE,url);
 if(legacy){try{return await loadImage(url)}catch{await evict(LEGACY_CACHE,url)}}
 // A readable single fetch is enough for both live display and durable local storage.
 // If the CDN does not allow CORS, a normal image element remains a fallback.
 let response;
 try{response=await fetch(url,{mode:'cors',signal:AbortSignal.timeout(12000)})}catch{}
 if(response?.ok){
  try{const image=await decodeResponse(response.clone());queueSave(url,response);return image}catch{}
 }
 if(response&&!response.ok)throw Error('Image server returned HTTP '+response.status);
 return loadImage(url);
}
export async function saveVerifiedImage(url){
 if(!hasCache())return false;
 if(saved.has(url))return saved.get(url);
 const current=await cacheMatch(IMAGE_CACHE,url);if(current)return true;
 try{
  const r=await fetch(url,{mode:'cors',signal:AbortSignal.timeout(15000)});
  if(r.ok){await decodeResponse(r.clone());return queueSave(url,r)}
 }catch{}
 // Only use opaque storage for hosts that do not allow readable responses.
 // The caller has already decoded/loaded the image before arriving here.
 try{
  if(await cacheMatch(LEGACY_CACHE,url))return true;
  const res=await fetch(url,{mode:'no-cors',signal:AbortSignal.timeout(15000)});
  if(!res.ok&&res.type!=='opaque')return false;
  await (await caches.open(IMAGE_CACHE)).put(url,res);return true;
 }catch{return false}
}
export async function resolveCardImage(card,{refreshMetadata=true}={}){
 const identity=imageMetadataKey(card);
 if(pending.has(identity))return pending.get(identity);
 const promise=(async()=>{
  const tried=new Set();
  async function tryUrls(urls){
   for(const url of unique(urls)){
    if(tried.has(url))continue;tried.add(url);
    try{const image=await attempt(url);remember(identity,url);return {url,image}}catch{}
   }
   return null;
  }
  const known=preferredImageCandidates(card,remembered.get(identity)?.url);
  let result=await tryUrls(known.slice(0,2));if(result)return result;
  let fresh=[],confirmedMissing=!refreshMetadata&&!known.length;
  if(refreshMetadata&&(!card.source||card.source==='tcgdex')&&(card.language||'en')==='en'&&(typeof navigator==='undefined'||navigator.onLine))try{
   const detail=await get('/cards/'+encodeURIComponent(card.id));
   fresh=imageCandidates(detail.image);confirmedMissing=!fresh.length;
  }catch{}
  result=await tryUrls([...fresh,...known.slice(2)]);
  if(!result){if(confirmedMissing)throw new MissingScanError();throw Error('Could not load card image; retry when connected.')}
  return result;
 })();
 pending.set(identity,promise);try{return await promise}finally{pending.delete(identity)}
}
// Defer offscreen tiles and cap requests when the user selects several sets rapidly.
export function createImageQueue(limit=4){
 let active=0;const jobs=[];
 const run=()=>{while(active<limit&&jobs.length){const {job,valid,resolve,reject}=jobs.shift();if(!valid()){resolve(null);continue}active++;Promise.resolve().then(job).then(resolve,reject).finally(()=>{active--;run()})}};
 return (job,valid=()=>true)=>new Promise((resolve,reject)=>{jobs.push({job,valid,resolve,reject});run()});
}
