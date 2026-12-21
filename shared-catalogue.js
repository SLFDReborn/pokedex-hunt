import {catalogueRpc} from './supabase-sync.js?v=0.13.3';
import {get,pool,speciesNames} from './database.js?v=0.13.3';
import {isPocketSet,normalizeCard,setCode} from './model.js?v=0.13.3';
import {createCatalogueIndexCache} from './catalogue-cache.js?v=0.13.3';
import {POKEMON_GAME,POKEMON_PROVIDER,pokemonCatalogRecord,pokemonCatalogSet} from './catalog-pokemon.js?v=0.13.3';
import {CATALOG_LANGUAGE,pokemonCardFromCatalog,pokemonIndexFromCatalog,pokemonSearchArguments} from './catalog-pokemon-read.js?v=0.13.3';

const indexCache=createCatalogueIndexCache(()=>catalogueRpc('catalog_index',{p_game:POKEMON_GAME,p_language:CATALOG_LANGUAGE}).then(pokemonIndexFromCatalog).catch(error=>{throw Error('Shared catalogue unavailable. Check that migrations through 023 are installed. '+error.message)}));
export const clearCatalogueIndex=()=>indexCache.clear();
export const sharedCatalogueIndex=(force=false)=>indexCache.get(force);
export async function searchSharedCards(query,offset=0,limit=24){
 const {args,empty}=pokemonSearchArguments(query,await sharedCatalogueIndex(),offset,limit);
 if(empty)return {total:0,cards:[]};
 const result=await catalogueRpc('catalog_search',args);
 return {total:result.total,cards:result.cards.map(pokemonCardFromCatalog)};
}
// Reloads cards saved on this device by their TCGdex IDs (at most 500 per call).
export async function sharedCardsByIds(ids){
 const wanted=[...new Set(ids)];if(!wanted.length)return [];
 const cards=await catalogueRpc('catalog_cards_by_external_ids',{p_game:POKEMON_GAME,p_language:CATALOG_LANGUAGE,p_external_ids:wanted});
 return cards.map(pokemonCardFromCatalog);
}

export async function huntSharedCards(listIds,setIds,report=()=>{},current=()=>true){
 const cards=[];let after='';
 while(current()){
  const page=await catalogueRpc('catalogue_hunt',{p_list_ids:listIds,p_set_ids:setIds,p_after:after,p_limit:500});
  if(!current())return null;
  cards.push(...page);report(`${cards.length.toLocaleString()} matching cards downloaded from the shared catalogue.`);
  if(page.length<500)return cards;
  const next=page.at(-1).id;if(next===after)throw Error('Catalogue pagination did not advance.');after=next;
 }
 return null;
}

// Only this administrative workflow contacts the upstream catalogue in a
// configured app. No secret/service-role key is needed or accepted here.
export async function availableCatalogueSets(){
 const info=await sharedCatalogueIndex(true);
 if(!info.admin)throw Error('Catalogue administrator required.');
 const rows=await get('/sets');
 if(!Array.isArray(rows)||!rows.length)throw Error('TCGdex returned no English sets.');
 const imported=new Map(info.sets.map(set=>[set.id,set]));
 return rows.filter(set=>!isPocketSet(set)).map(set=>({...set,previous:imported.get(set.id),code:setCode(set)}));
}

async function retryGet(path,stopped=()=>false){
 let failure;
 for(let attempt=0;attempt<3;attempt++){
  if(stopped())throw Error('Import stopped.');
  try{return await get(path)}catch(error){failure=error;if(attempt<2)await new Promise(resolve=>setTimeout(resolve,750*(attempt+1)))}
 }
 throw failure;
}
export async function importCatalogueSets(sets,report,stopped=()=>false){
 if(!(await sharedCatalogueIndex(true)).admin)throw Error('Catalogue administrator required.');
 report('Refreshing Pokémon names…');
 const names=await speciesNames();
 await catalogueRpc('catalogue_seed_pokemon',{p_species:names});
 let completed=0;const failures=[],warnings=[];
 for(const brief of sets){
  if(stopped())break;
  try{
   report(`${completed+failures.length+1}/${sets.length}: fetching ${brief.name}…`);
   const raw=await retryGet('/sets/'+encodeURIComponent(brief.id),stopped);
   if(raw.id!==brief.id||isPocketSet(raw)||!Array.isArray(raw.cards)||!raw.cards.length)throw Error('Missing or invalid physical set manifest.');
   const ids=raw.cards.map(card=>card.id);
   if(new Set(ids).size!==ids.length)throw Error('Set manifest contains duplicate card IDs.');
   const cards=new Array(ids.length),raws=new Array(ids.length);let fetched=0,firstFailure=null;
   // Drain workers before leaving a failed set, avoiding orphaned requests.
   await pool(ids,4,async(id,i)=>{
    if(stopped()||firstFailure)return;
    try{
     const card=await retryGet('/cards/'+encodeURIComponent(id),stopped);
     if(card.id!==id||card.set?.id!==raw.id)throw Error('Card ID or set does not match the manifest.');
     raws[i]=card;
     cards[i]={...normalizeCard(card),category:card.category||'Unknown',variants:card.variants||{},illustrator:card.illustrator||null,source:'tcgdex',language:'en'};
     fetched++;report(`${raw.name}: ${fetched}/${ids.length} cards downloaded…`);
    }catch(error){firstFailure=error}
   });
   if(stopped())break;
   if(firstFailure)throw firstFailure;
   const asset=value=>value?value.replace(/(?:\.png)?$/i,'.png'):null;
   const set={id:raw.id,name:raw.name,code:setCode(raw),language:'en',date:raw.releaseDate||null,serieId:raw.serie?.id||null,serieName:raw.serie?.name||null,official:raw.cardCount?.official||null,total:raw.cardCount?.total||ids.length,symbol:asset(raw.symbol),logo:asset(raw.logo)};
   report(`${raw.name}: publishing ${cards.length} cards…`);
   // Both catalogues receive every set: the legacy one still feeds Hunt until the lists move over, the multi-game one feeds search.
   await catalogueRpc('catalogue_import_set',{p_set:set,p_cards:cards,p_expected_ids:ids});
   await catalogueRpc('catalog_import_set',{p_game:POKEMON_GAME,p_provider:POKEMON_PROVIDER,p_language:CATALOG_LANGUAGE,p_set:pokemonCatalogSet(raw,setCode(raw),ids),p_cards:raws.map(card=>pokemonCatalogRecord(card,names)),p_expected_ids:ids});
   completed++;clearCatalogueIndex();
  }catch(error){failures.push({id:brief.id,name:brief.name,message:error.message});report(`${brief.name} failed: ${error.message}`)}
 }
 return {completed,failures,warnings,stopped:stopped()};
}

export function setupCatalogueAdmin({onImported=()=>{}}={}){
 const $=id=>document.getElementById(id);let userId=null,epoch=0,sets=[],running=false,stop=false;
 const status=message=>{$('catalogueAdminStatus').textContent=message};
 const buttons=()=>{$('checkCatalogueSets').disabled=running;for(const id of ['importMissingSets','importCatalogueSet','refreshAllSets','catalogueSet'])$(id).disabled=running||!sets.length;$('stopCatalogueImport').hidden=!running};
 buttons();
 async function check(){
  sets=await availableCatalogueSets();const missing=sets.filter(set=>!set.previous);
  $('catalogueSet').replaceChildren(...sets.map(set=>{const option=document.createElement('option');option.value=set.id;option.textContent=`${set.code} · ${set.name}${set.previous?' · imported '+new Date(set.previous.importedAt).toLocaleDateString():' · not imported'}`;return option}));
  status(`${sets.length-missing.length}/${sets.length} English physical sets imported. ${missing.length} new or unfinished sets available.`);
  buttons();
 }
 async function run(selected){
  if(running||!selected.length){if(!selected.length)status('No sets to import. Use Import / refresh selected to update an existing set.');return}
  running=true;stop=false;buttons();
  try{
   const result=await importCatalogueSets(selected,status,()=>stop);
   let refreshError='';
   try{await check()}catch(error){refreshError=' Could not refresh the set list: '+error.message}
   const summary=`${result.stopped?'Stopped. ':''}${result.completed} sets published. ${result.failures.length} failed.${result.failures.length?' '+result.failures.map(f=>`${f.name}: ${f.message}`).join(' | '):''}${result.warnings.length?' '+result.warnings.join(' | '):''} Published sets are saved; Import missing sets resumes the remaining work.`;
   status(summary+refreshError);
   try{await onImported()}catch(error){status(summary+' Could not refresh this device: '+error.message)}
  }catch(error){status('Import could not finish: '+error.message)}finally{running=false;buttons()}
 }
 $('checkCatalogueSets').onclick=()=>check().catch(error=>status(error.message));
 $('importMissingSets').onclick=()=>run(sets.filter(set=>!set.previous));
 $('importCatalogueSet').onclick=()=>run(sets.filter(set=>set.id===$('catalogueSet').value));
 $('refreshAllSets').onclick=()=>run(sets.filter(set=>set.previous));
 $('stopCatalogueImport').onclick=()=>{stop=true;status('Stopping after requests in progress finish. The current unpublished set will be retried next time.')};
 return async user=>{
  const id=user?.id||null;if(id===userId)return;userId=id;const token=++epoch;stop=true;sets=[];clearCatalogueIndex();$('catalogueAdminPanel').hidden=true;
  if(!id)return;
  try{const info=await sharedCatalogueIndex();if(token!==epoch)return;$('catalogueAdminPanel').hidden=!info.admin;if(info.admin)status(`${info.sets.length} sets · ${info.cardCount.toLocaleString()} cards in the shared catalogue. Check for sets to start or resume an import.`)}catch(error){if(token===epoch)document.getElementById('taskStatus').textContent=error.message}
 };
}
