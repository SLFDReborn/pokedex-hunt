import {normalizeCard,setCode,MAX_DEX,isPocketSet,physicalCatalogue} from './model.js?v=0.13.19';
const API='https://api.tcgdex.net/v2/en';
const gql='https://api.tcgdex.net/v2/graphql';
export async function json(url,opts={}){const r=await fetch(url,{...opts,signal:AbortSignal.timeout(45000)});if(!r.ok)throw Error(`HTTP ${r.status} from ${new URL(url).hostname}`);return r.json()}
export const get=(path)=>json(API+path);
export const getIn=(language,path)=>language==='en'?get(path):json(`https://api.tcgdex.net/v2/${encodeURIComponent(language)}${path}`);
export async function pool(list,limit,job){let i=0;await Promise.all(Array.from({length:Math.min(limit,list.length)},async()=>{while(i<list.length){let n=i++;await job(list[n],n)}}))}
export function storeDb(data){return dbTransaction('readwrite',s=>s.put(data,'catalogue'))}
export function loadDb(){return dbTransaction('readonly',s=>s.get('catalogue'))}
function dbTransaction(mode,fn){return new Promise((resolve,reject)=>{const req=indexedDB.open('pokedex-hunt-v1',1);req.onupgradeneeded=()=>req.result.createObjectStore('catalogue');req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result;const tx=db.transaction('catalogue',mode);let result;const op=fn(tx.objectStore('catalogue'));op.onsuccess=()=>{result=op.result};tx.oncomplete=()=>{db.close();resolve(result)};tx.onerror=()=>{db.close();reject(tx.error)};tx.onabort=()=>{db.close();reject(tx.error||Error('Database transaction aborted'))}}})}
export async function speciesNames(){const data=await json('https://pokeapi.co/api/v2/pokemon-species?limit=2000');const names={};for(const p of data.results){const id=Number(p.url.split('/').filter(Boolean).at(-1));if(id<=MAX_DEX)names[id]=p.name.split('-').map(w=>w[0].toUpperCase()+w.slice(1)).join(' ')}Object.assign(names,{29:'Nidoran♀',32:'Nidoran♂',83:"Farfetch’d",122:'Mr. Mime',233:'Porygon2',250:'Ho-Oh',439:'Mime Jr.',474:'Porygon-Z',669:'Flabébé',772:'Type: Null',782:'Jangmo-o',783:'Hakamo-o',784:'Kommo-o',785:'Tapu Koko',786:'Tapu Lele',787:'Tapu Bulu',788:'Tapu Fini',865:"Sirfetch’d",866:'Mr. Rime',987:'Flutter Mane',1005:'Roaring Moon',1009:'Walking Wake',1010:'Iron Leaves',1011:'Dipplin',1020:'Gouging Fire',1021:'Raging Bolt',1022:'Iron Boulder',1023:'Iron Crown'});return names}
function toSet(s){return {id:s.id,name:s.name,code:setCode(s),symbol:s.symbol?s.symbol+'.png':null,official:s.cardCount?.official||null,date:s.releaseDate||null,serieId:s.serie?.id||null,serieName:s.serie?.name||null}}
async function graph(query){const r=await json(gql,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query})});if(r.errors?.length)throw Error(r.errors.map(x=>x.message).join('; '));return r.data}
export async function fullUpdate(wants,report,old){
  report('Fetching English sets and National Pokédex…',0,1);
  const [raw,speciesResult]=await Promise.all([get('/sets'),speciesNames().catch(()=>old.species)]);
  if(!Array.isArray(raw)||!raw.length)throw Error('TCGdex returned no sets.');
  let pocketIds=new Set();
  try {const pocket=await get('/series/tcgp');pocketIds=new Set((pocket.sets||[]).map(s=>s.id))}catch{}
  let sets=raw.filter(s=>!pocketIds.has(s.id)&&!isPocketSet(s)).map(toSet);
  const species={...old.species,...speciesResult};
  // The GraphQL endpoint supplies the rich catalogue in pages; restrict it to IDs
  // from the explicitly English REST set list.
  try{
    const setIds=new Set(sets.map(x=>x.id));
    let cards=[],seen=new Set();
    for(let page=1;page<=200;page++){
      report(`Downloading English card metadata · page ${page} · ${cards.length.toLocaleString()} Pokémon cards`,page,0);
      const data=await graph(`{ cards(pagination:{page:${page},itemsPerPage:500}) { id localId name image rarity dexId set { id } } }`);
      if(!Array.isArray(data?.cards))throw Error('Unexpected GraphQL response');
      if(!data.cards.length)break;
      const fresh=data.cards.filter(c=>!seen.has(c.id));if(!fresh.length)throw Error('Pagination repeated a page');
      for(const c of fresh){seen.add(c.id);if(setIds.has(c.set?.id)&&Array.isArray(c.dexId)&&c.dexId.length){const card=normalizeCard(c);if(card.dexIds.length)cards.push(card)}}
      if(page===200)throw Error('Catalogue paging limit reached');
    }
    if(cards.length<5000)throw Error('Full catalogue returned too few Pokémon cards');
    // Verify language from image paths for records that have one.
    if(cards.some(c=>c.image&&/assets\.tcgdex\.net\/(?!en\/)/.test(c.image)))throw Error('GraphQL did not return only English images');
    report('Fetching set abbreviations and release dates…',0,sets.length);
    let done=0;
    await pool(sets,4,async(s,i)=>{try{sets[i]={...sets[i],...toSet(await get('/sets/'+encodeURIComponent(s.id)))}}catch{}report('Fetching set abbreviations and release dates…',++done,sets.length)});
    return physicalCatalogue({mode:'full',sets,species,cards,covered:[],updated:new Date().toISOString()});
  }catch(err){
    report('Full catalogue unavailable; downloading complete records for your current wants instead…',0,0);
    return targetedUpdate({mode:'targeted',sets,species,cards:[],covered:[],updated:null},wants,report);
  }
}
export async function targetedUpdate(base,wants,report){
 const ids=Object.keys(wants).map(Number).filter(n=>!base.covered.includes(n));const map=new Map(base.cards.map(c=>[c.id,c]));let done=0;const covered=[...base.covered];const failures=[];
 await pool(ids,2,async(n)=>{try{report(`Finding cards for Pokémon #${n}…`,done,ids.length);
 const brief=await get('/cards?dexId=eq:'+n);
 if(!Array.isArray(brief))throw Error('Unexpected card list');const jobs=brief.filter(c=>!map.has(c.id)&&base.sets.some(s=>s.id===c.id.substring(0,c.id.lastIndexOf('-'))));let failed=false;
 await pool(jobs,4,async(c)=>{try{const detail=await get('/cards/'+encodeURIComponent(c.id));const normalized=normalizeCard(detail);if(normalized.dexIds.includes(n))map.set(c.id,normalized)}catch{failed=true}});
 if(failed)failures.push(n);else covered.push(n);
 }catch{failures.push(n)}finally{done++;report(`Downloaded wants ${done}/${ids.length}`,done,ids.length)}});
 const used=new Set([...map.values()].map(c=>c.setId));const sets=base.sets.slice();await pool(sets.map((s,i)=>({s,i})).filter(({s})=>used.has(s.id)&&!s.date),4,async({s,i})=>{try{sets[i]={...sets[i],...toSet(await get('/sets/'+encodeURIComponent(s.id)))}}catch{}});
 return physicalCatalogue({...base,sets,cards:[...map.values()],covered:[...new Set(covered)],failures,updated:new Date().toISOString()});
}
