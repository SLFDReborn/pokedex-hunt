import {get,pool,speciesNames} from './database.js?v=0.13.10';
import {normalizeCard,setCode,isPocketSet,setSeriesCode} from './model.js?v=0.13.10';
import {isSupabaseConfigured} from './supabase-sync.js?v=0.13.10';
import {sharedCatalogueIndex,searchSharedCards} from './shared-catalogue.js?v=0.13.10';

export const fold=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
let indexPromise;
export function searchIndex(){
 if(isSupabaseConfigured())return sharedCatalogueIndex();
 if(!indexPromise)indexPromise=Promise.all([speciesNames(),get('/sets')]).then(([species,rows])=>{
  if(!Array.isArray(rows))throw Error('The catalogue returned an invalid set list.');
  return {species,sets:rows.filter(set=>!isPocketSet(set)).map(set=>({...set,code:setCode(set),symbol:set.symbol?set.symbol+'.png':null,official:set.cardCount?.official||null}))};
 }).catch(error=>{indexPromise=null;throw error});
 return indexPromise;
}
export async function searchCardBriefs({pokemon,set,number,rarity='',kind=''},index){
 if(isSupabaseConfigured()){
  if(!index.sets.length)throw Error('No shared sets imported yet. A catalogue administrator can import them under Profile.');
  const setQuery=fold(set),matched=index.sets.filter(s=>[s.id,s.name,s.code,setSeriesCode(s)].some(value=>fold(value).includes(setQuery)));
  const term=pokemon.trim().replace(/^#/,''),species=Object.entries(index.species).find(([,name])=>fold(name)===fold(term));
  if(/^\d+$/.test(term)&&(Number(term)<1||Number(term)>1025))throw Error('Enter a Pokédex number between 1 and 1025.');
  const query={p_pokemon:species?species[0]:term,p_set_ids:setQuery?matched.map(s=>s.id):null,p_number:number.trim(),rarityTiers:rarity?[rarity]:null,cardKind:kind||null};
  const first=await searchSharedCards(query);
  return {length:first.total,query,first:first.cards};
 }
 const params=new URLSearchParams(),term=pokemon.trim().replace(/^#/,'');
 if(term){
  if(/^\d+$/.test(term)){const dex=Number(term);if(dex<1||dex>1025)throw Error('Enter a Pokédex number between 1 and 1025.');params.set('dexId','eq:'+dex)}
  else {const species=Object.entries(index.species).find(([,name])=>fold(name)===fold(term));params.set(species?'dexId':'name',species?'eq:'+species[0]:term)}
 }
 const setQuery=fold(set),matchedSets=setQuery?index.sets.filter(s=>[s.id,s.name,s.code,setSeriesCode(s)].some(value=>fold(value).includes(setQuery))):index.sets;
 if(setQuery&&!matchedSets.length)return [];
 // Keep English physical set IDs as the boundary, including when searching by number only.
 const allowed=new Set(matchedSets.map(s=>s.id)),rows=[],seen=new Set();
 if(setQuery)params.set('set.id','eq:'+matchedSets.map(s=>s.id).join('|'));
 const localNumber=number.trim().split('/')[0].trim().toUpperCase();
 if(localNumber){const plain=localNumber.replace(/^0+(?=\d)/,'');params.set('localId','eq:'+([...new Set(/^\d+$/.test(plain)?[plain,plain.padStart(2,'0'),plain.padStart(3,'0')]:[localNumber])].join('|')))}
 params.set('sort:field','id');params.set('sort:order','ASC');params.set('pagination:itemsPerPage','250');
 for(let page=1;page<=150;page++){
  params.set('pagination:page',String(page));const batch=await get('/cards?'+params);
  if(!Array.isArray(batch))throw Error('The catalogue returned an invalid card list.');
  if(!batch.length)return rows;
  let fresh=0;
  for(const card of batch){if(seen.has(card.id))continue;seen.add(card.id);fresh++;const setId=card.id.slice(0,card.id.lastIndexOf('-'));if(allowed.has(setId)&&(!number.trim()||fold(card.localId).replace(/^0+(?=\d)/,'')===fold(number.split('/')[0]).replace(/^0+(?=\d)/,'')))rows.push({...card,setId})}
  if(!fresh)throw Error('The catalogue repeated a page. Please narrow your search and try again.');
  if(batch.length<250)return rows;
 }
 throw Error('Too many results. Please add a Pokémon or set filter.');
}
export async function cardSearchPage(briefs,start=0){
 if(briefs.query)return start===0?briefs.first:(await searchSharedCards(briefs.query,start)).cards;
 const page=briefs.slice(start,start+24),cards=[];
 await pool(page,4,async(brief,i)=>{const raw=await get('/cards/'+encodeURIComponent(brief.id));cards[i]=normalizeCard(raw)});
 return cards.filter(card=>!isPocketSet({id:card.setId}));
}
