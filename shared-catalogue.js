import {catalogueRpc} from './supabase-sync.js?v=0.14.4';
import {getIn,pool,speciesNames} from './database.js?v=0.14.4';
import {isPocketSet,setCode} from './model.js?v=0.14.4';
import {createCatalogueIndexCache} from './catalogue-cache.js?v=0.14.4';
import {POKEMON_GAME,POKEMON_PROVIDER,pokemonCatalogRecord,pokemonCatalogSet} from './catalog-pokemon.js?v=0.14.4';
import {CATALOG_LANGUAGE,pokemonCardFromCatalog,pokemonIndexFromCatalog,pokemonSearchArguments} from './catalog-pokemon-read.js?v=0.14.4';
import {validatePack,planPackImport,packCardRecord,packSetRecord} from './catalog-pack.js?v=0.14.4';
import {validateSupplement,applySupplement} from './catalog-images.js?v=0.14.4';

// Languages TCGdex publishes (and the database has seeded). Only English feeds the wishlist screens; the others are for collections.
export const CATALOGUE_LANGUAGES={en:'English',ja:'日本語 (Japanese)','zh-cn':'简体中文 (Simplified Chinese)','zh-tw':'繁體中文 (Traditional Chinese)',ko:'한국어 (Korean)',fr:'Français',de:'Deutsch',es:'Español',it:'Italiano',pt:'Português',nl:'Nederlands'};
export const languageName=code=>CATALOGUE_LANGUAGES[code]||code;
// English set IDs have a TCGdex pocket pattern; in other languages the same pattern would also match real sets (S1a, M1L), so only the Pocket-specific IDs count.
export const isPocketSetIn=(set,language=CATALOG_LANGUAGE)=>language===CATALOG_LANGUAGE?isPocketSet(set):String(set?.serie?.id||'').toLowerCase()==='tcgp'||/^(?:[ab]\d+[a-z]?|p-[a-z])$/i.test(String(set?.id||''));

const indexCaches=new Map();
const cacheFor=language=>{
 if(!indexCaches.has(language))indexCaches.set(language,createCatalogueIndexCache(()=>catalogueRpc('catalog_index',{p_game:POKEMON_GAME,p_language:language}).then(pokemonIndexFromCatalog).catch(error=>{throw Error('Shared catalogue unavailable. Check that migrations through 023 are installed. '+error.message)})));
 return indexCaches.get(language);
};
export const clearCatalogueIndex=()=>{for(const cache of indexCaches.values())cache.clear()};
export const sharedCatalogueIndex=(force=false,language=CATALOG_LANGUAGE)=>cacheFor(language).get(force);
// Languages that have at least one imported Pokémon set, English first.
export async function pokemonCatalogueLanguages(){
 const info=await catalogueRpc('catalog_info',{p_game:POKEMON_GAME});
 const codes=new Set((info?.revisions||[]).filter(entry=>entry.game===POKEMON_GAME).map(entry=>entry.language));
 return [...codes].sort((a,b)=>(a===CATALOG_LANGUAGE?-1:b===CATALOG_LANGUAGE?1:languageName(a).localeCompare(languageName(b))));
}
export async function searchSharedCards(query,offset=0,limit=24,language=CATALOG_LANGUAGE){
 const {args,empty}=pokemonSearchArguments(query,await sharedCatalogueIndex(false,language),offset,limit);
 if(empty)return {total:0,cards:[]};
 const result=await catalogueRpc('catalog_search',args);
 return {total:result.total,cards:result.cards.map(pokemonCardFromCatalog)};
}
// Reloads cards saved on this device by their TCGdex IDs (at most 500 per call).
export async function sharedCardsByIds(ids,language=CATALOG_LANGUAGE){
 const wanted=[...new Set(ids)];if(!wanted.length)return [];
 const cards=await catalogueRpc('catalog_cards_by_external_ids',{p_game:POKEMON_GAME,p_language:language,p_external_ids:wanted});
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
export async function availableCatalogueSets(language=CATALOG_LANGUAGE){
 const info=await sharedCatalogueIndex(true,language);
 if(!info.admin)throw Error('Catalogue administrator required.');
 const rows=await retryGet('/sets',()=>false,language);
 if(!Array.isArray(rows)||!rows.length)throw Error(`TCGdex returned no ${languageName(language)} sets.`);
 const imported=new Map(info.sets.map(set=>[set.id,set]));
 // Sets TCGdex lists without any cards cannot be imported; they are flagged instead of being offered again and again.
 return rows.filter(set=>!isPocketSetIn(set,language)).map(set=>({...set,previous:imported.get(set.id),code:setCode(set),empty:set.cardCount?.total===0}));
}

async function retryGet(path,stopped=()=>false,language=CATALOG_LANGUAGE){
 let failure;
 for(let attempt=0;attempt<3;attempt++){
  if(stopped())throw Error('Import stopped.');
  try{return await getIn(language,path)}catch(error){failure=error;if(/^HTTP 4\d\d/.test(error?.message||''))break;if(attempt<2)await new Promise(resolve=>setTimeout(resolve,750*(attempt+1)))}
 }
 // fetch() reports every network-level failure (service down, blocked, CORS error on a 5xx) as the same bare TypeError.
 if(failure?.name==='TypeError')throw Error('Could not reach api.tcgdex.net ('+failure.message+'). Open https://api.tcgdex.net/v2/'+language+'/sets in a new tab: if it does not show a list of sets, the TCGdex service is down or blocked on this network (VPN, firewall or a content blocker) and the check will work again when it is reachable.');
 if(failure?.name==='TimeoutError')throw Error('api.tcgdex.net did not answer in time. Try again in a moment.');
 if(/^HTTP 404/.test(failure?.message||'')&&path==='/sets')throw Error(`TCGdex has no ${languageName(language)} catalogue (${language}).`);
 throw failure;
}
export async function importCatalogueSets(sets,report,stopped=()=>false,language=CATALOG_LANGUAGE){
 if(!(await sharedCatalogueIndex(true,language)).admin)throw Error('Catalogue administrator required.');
 report('Refreshing Pokémon names…');
 // Species names stay English for every language: the species themselves are shared, and card names carry the language.
 let names;
 try{names=await speciesNames()}catch(error){throw Error(error?.name==='TypeError'?'Could not reach pokeapi.co for the Pokémon names ('+error.message+'). Try again when it is reachable.':error.message)}
 await catalogueRpc('catalog_seed_species',{p_game:POKEMON_GAME,p_species:names});
 let completed=0;const failures=[],warnings=[],skipped=[];
 for(const brief of sets){
  if(stopped())break;
  try{
   report(`${completed+failures.length+skipped.length+1}/${sets.length}: fetching ${brief.name}…`);
   const raw=await retryGet('/sets/'+encodeURIComponent(brief.id),stopped,language);
   if(raw.id!==brief.id)throw Error('TCGdex returned a different set than requested.');
   if(isPocketSetIn(raw,language)){warnings.push(`${brief.name}: Pokémon TCG Pocket set, not imported.`);skipped.push(brief.id);continue}
   if(!Array.isArray(raw.cards)||!raw.cards.length){warnings.push(`${brief.name}: TCGdex lists this set without any cards, so there is nothing to import yet.`);skipped.push(brief.id);continue}
   const ids=raw.cards.map(card=>card.id);
   if(new Set(ids).size!==ids.length)throw Error('Set manifest contains duplicate card IDs.');
   const raws=new Array(ids.length);let fetched=0,firstFailure=null;
   // Drain workers before leaving a failed set, avoiding orphaned requests.
   await pool(ids,4,async(id,i)=>{
    if(stopped()||firstFailure)return;
    try{
     const card=await retryGet('/cards/'+encodeURIComponent(id),stopped,language);
     if(card.id!==id||card.set?.id!==raw.id)throw Error('Card ID or set does not match the manifest.');
     raws[i]=card;
     fetched++;report(`${raw.name}: ${fetched}/${ids.length} cards downloaded…`);
    }catch(error){firstFailure=error}
   });
   if(stopped())break;
   if(firstFailure)throw firstFailure;
   report(`${raw.name}: publishing ${raws.length} cards…`);
   await catalogueRpc('catalog_import_set',{p_game:POKEMON_GAME,p_provider:POKEMON_PROVIDER,p_language:language,p_set:pokemonCatalogSet(raw,setCode(raw),ids),p_cards:raws.map(card=>pokemonCatalogRecord(card,names,language)),p_expected_ids:ids});
   completed++;clearCatalogueIndex();
  }catch(error){failures.push({id:brief.id,name:brief.name,message:error.message});report(`${brief.name} failed: ${error.message}`)}
 }
 return {completed,failures,warnings,skipped,stopped:stopped()};
}

// Catalogue packs (see catalog-pack.js): sets of a second data source, uploaded as one file. Sets another provider already holds are skipped.
export async function previewCataloguePack(pack,{refresh=false}={}){
 const summary=validatePack(pack),info=await sharedCatalogueIndex(true,pack.language);
 if(!info.admin)throw Error('Catalogue administrator required.');
 const plan=planPackImport(pack,info.sets,{refresh});
 return {...summary,language:pack.language,importing:plan.importing,skipped:plan.skipped,importingCards:plan.importing.reduce((total,set)=>total+set.cards.length,0)};
}
// A set is published in one request. A dropped connection or a busy API should not cost the set, so each is tried a few times.
const withRetries=async(work,tries=3)=>{for(let attempt=1;;attempt++){try{return await work()}catch(error){if(attempt>=tries||/administrator|invalid|unknown|mismatch|incomplete/i.test(error?.message||''))throw error;await new Promise(resolve=>setTimeout(resolve,1500*attempt))}}};
export async function importCataloguePack(pack,report,stopped=()=>false,{refresh=false}={}){
 const plan=await previewCataloguePack(pack,{refresh}),language=pack.language;
 if(!plan.importing.length)return {completed:0,failures:[],skipped:plan.skipped,stopped:false};
 report('Refreshing Pokémon names…');
 let names;
 try{names=await speciesNames()}catch(error){throw Error(error?.name==='TypeError'?'Could not reach pokeapi.co for the Pokémon names ('+error.message+'). Try again when it is reachable.':error.message)}
 await withRetries(()=>catalogueRpc('catalog_seed_species',{p_game:POKEMON_GAME,p_species:names}));
 let completed=0;const failures=[];
 for(const set of plan.importing){
  if(stopped())break;
  report(`${completed+failures.length+1}/${plan.importing.length}: publishing ${set.name} (${set.cards.length} cards)…`);
  try{
   await withRetries(()=>catalogueRpc('catalog_import_set',{p_game:POKEMON_GAME,p_provider:pack.provider,p_language:language,p_set:packSetRecord(set),p_cards:set.cards.map(card=>packCardRecord(card,names,language,pack.provider)),p_expected_ids:set.cards.map(card=>card.externalId)}));
   completed++;clearCatalogueIndex();
  }catch(error){failures.push({id:set.externalId,name:set.name,message:error.message})}
 }
 return {completed,failures,skipped:plan.skipped,stopped:stopped()};
}

export function setupCatalogueAdmin({onImported=()=>{}}={}){
 const $=id=>document.getElementById(id);let userId=null,epoch=0,sets=[],running=false,stop=false,language=CATALOG_LANGUAGE;
 const skippedHere=new Set();let pendingPack=null,pendingImages=null;
 const status=message=>{$('catalogueAdminStatus').textContent=message};
 const buttons=()=>{$('checkCatalogueSets').disabled=running;$('catalogueLanguage').disabled=running;$('cataloguePackChoose').disabled=running;$('cataloguePackRun').disabled=running||!pendingPack;$('catalogueImagesChoose').disabled=running;$('catalogueImagesRun').disabled=running||!pendingImages;for(const id of ['importMissingSets','importCatalogueSet','refreshAllSets','catalogueSet'])$(id).disabled=running||!sets.length;$('stopCatalogueImport').hidden=!running};
 $('catalogueLanguage').innerHTML=Object.entries(CATALOGUE_LANGUAGES).map(([code,name])=>`<option value="${code}">${name}</option>`).join('');
 buttons();
 const skipKey=id=>language+':'+id;
 const isMissing=set=>!set.previous&&!set.empty&&!skippedHere.has(skipKey(set.id));
 async function check(){
  const checking=language;
  const found=await availableCatalogueSets(checking);if(checking!==language)return;sets=found;
  const missing=sets.filter(isMissing),empty=sets.filter(set=>!set.previous&&(set.empty||skippedHere.has(skipKey(set.id))));
  $('catalogueSet').replaceChildren(...sets.map(set=>{const option=document.createElement('option');option.value=set.id;option.textContent=`${set.code} · ${set.name}${set.previous?' · imported '+new Date(set.previous.importedAt).toLocaleDateString():set.empty||skippedHere.has(skipKey(set.id))?' · no cards at TCGdex':' · not imported'}`;return option}));
  status(`${sets.length-missing.length-empty.length}/${sets.length} ${languageName(language)} physical sets imported. ${missing.length} new or unfinished sets available.${empty.length?` ${empty.length} more ${empty.length===1?'is':'are'} listed by TCGdex without cards (${empty.slice(0,6).map(set=>set.name).join(', ')}${empty.length>6?', …':''}).`:''}`);
  buttons();
 }
 async function run(selected){
  if(running||!selected.length){if(!selected.length)status('No sets to import. Use Import / refresh selected to update an existing set.');return}
  running=true;stop=false;buttons();const importing=language;
  try{
   const result=await importCatalogueSets(selected,status,()=>stop,importing);
   for(const id of result.skipped)skippedHere.add(importing+':'+id);
   let refreshError='';
   try{await check()}catch(error){refreshError=' Could not refresh the set list: '+error.message}
   const summary=`${result.stopped?'Stopped. ':''}${result.completed} sets published. ${result.failures.length} failed.${result.failures.length?' '+result.failures.map(f=>`${f.name}: ${f.message}`).join(' | '):''}${result.warnings.length?' '+result.warnings.join(' | '):''} Published sets are saved; Import missing sets resumes the remaining work.`;
   status(summary+refreshError);
   try{await onImported()}catch(error){status(summary+' Could not refresh this device: '+error.message)}
  }catch(error){status('Import could not finish: '+error.message)}finally{running=false;buttons()}
 }
 $('catalogueLanguage').onchange=()=>{language=$('catalogueLanguage').value;sets=[];$('catalogueSet').replaceChildren(Object.assign(document.createElement('option'),{value:'',textContent:'Check for sets first'}));status(`${languageName(language)} selected. Check for sets to see what TCGdex has and what is already imported.`);buttons()};
 $('checkCatalogueSets').onclick=()=>check().catch(error=>status(error.message));
 $('importMissingSets').onclick=()=>run(sets.filter(isMissing));
 $('importCatalogueSet').onclick=()=>run(sets.filter(set=>set.id===$('catalogueSet').value));
 $('refreshAllSets').onclick=()=>run(sets.filter(set=>set.previous));
 $('stopCatalogueImport').onclick=()=>{stop=true;status('Stopping after requests in progress finish. The current unpublished set will be retried next time.')};
 // ---- catalogue packs: choose a file, read what it would do, then import
 $('cataloguePackChoose').onclick=()=>{$('cataloguePackFile').value='';$('cataloguePackFile').click()};
 $('cataloguePackFile').onchange=async()=>{
  const file=$('cataloguePackFile').files[0];pendingPack=null;buttons();if(!file)return;
  try{
   if(file.size>120*1024*1024)throw Error('Choose a pack smaller than 120 MB.');
   status('Reading the pack…');
   const pack=JSON.parse(await file.text()),refresh=$('cataloguePackRefresh').checked,plan=await previewCataloguePack(pack,{refresh});
   pendingPack=pack;buttons();
   const own=plan.skipped.filter(set=>set.own).length,others=plan.skipped.length-own;
   status(`${languageName(pack.language)} pack: ${plan.sets} sets, ${plan.cards.toLocaleString('en')} cards. ${plan.importing.length} sets (${plan.importingCards.toLocaleString('en')} cards) would be imported${own?`; ${own} were already imported from this pack`:''}${others?`; ${others} are skipped because the catalogue already has them (${plan.skipped.filter(set=>!set.own).slice(0,5).map(set=>set.name).join(', ')}${others>5?', …':''})`:''}. Click Import pack to publish.`);
  }catch(error){status('This pack cannot be used: '+error.message)}
 };
 $('cataloguePackRun').onclick=async()=>{
  if(running||!pendingPack)return;
  running=true;stop=false;buttons();const pack=pendingPack;
  try{
   const result=await importCataloguePack(pack,status,()=>stop,{refresh:$('cataloguePackRefresh').checked});
   const summary=`${result.stopped?'Stopped. ':''}${result.completed} sets published from the pack. ${result.failures.length} failed.${result.failures.length?' '+result.failures.slice(0,8).map(f=>`${f.name}: ${f.message}`).join(' | ')+(result.failures.length>8?` | … and ${result.failures.length-8} more`:'')+' Choose the same pack and import again: only the sets that are missing are retried.':''}${result.skipped.length?` ${result.skipped.length} not imported because they are already in the catalogue.`:''}`;
   status(summary);pendingPack=result.failures.length||result.stopped?pack:null;
   try{await onImported()}catch(error){status(summary+' Could not refresh this device: '+error.message)}
  }catch(error){status('Pack import could not finish: '+error.message)}finally{running=false;buttons()}
 };
 // ---- image supplements: a second source of card images (scripts/build-image-supplement.mjs); only cards without an image are filled
 $('catalogueImagesChoose').onclick=()=>{$('catalogueImagesFile').value='';$('catalogueImagesFile').click()};
 $('catalogueImagesFile').onchange=async()=>{
  const file=$('catalogueImagesFile').files[0];pendingImages=null;buttons();if(!file)return;
  try{
   if(file.size>60*1024*1024)throw Error('Choose a file smaller than 60 MB.');
   const supplement=JSON.parse(await file.text()),summary=validateSupplement(supplement);
   const info=await sharedCatalogueIndex(true,supplement.language);if(!info.admin)throw Error('Catalogue administrator required.');
   pendingImages=supplement;buttons();
   status(`${languageName(supplement.language)} image supplement: ${summary.images.toLocaleString('en')} images for ${summary.sets} sets. Cards that already have an image are never changed. Click Add images to publish.`);
  }catch(error){status('This image supplement cannot be used: '+error.message)}
 };
 $('catalogueImagesRun').onclick=async()=>{
  if(running||!pendingImages)return;
  running=true;stop=false;buttons();const supplement=pendingImages;
  try{
   const result=await applySupplement(supplement,catalogueRpc,{report:status,stopped:()=>stop});
   clearCatalogueIndex();
   const summary=`${result.stopped?'Stopped. ':''}${result.updated.toLocaleString('en')} images added, ${result.alreadyHadImage.toLocaleString('en')} cards already had one, ${result.unmatched.toLocaleString('en')} numbers matched no card. ${result.failures.length} sets failed.${result.failures.length?' '+result.failures.slice(0,6).map(f=>`${f.id}: ${f.message}`).join(' | ')+' Choose the same file and add again: finished cards are skipped.':''}`;
   status(summary);pendingImages=result.failures.length||result.stopped?supplement:null;
   try{await onImported()}catch(error){status(summary+' Could not refresh this device: '+error.message)}
  }catch(error){status('Adding images could not finish: '+error.message)}finally{running=false;buttons()}
 };
 return async user=>{
  const id=user?.id||null;if(id===userId)return;userId=id;const token=++epoch;stop=true;sets=[];clearCatalogueIndex();$('catalogueAdminPanel').hidden=true;
  if(!id)return;
  try{const info=await sharedCatalogueIndex(false,language);if(token!==epoch)return;$('catalogueAdminPanel').hidden=!info.admin;if(info.admin)status(`${info.sets.length} ${languageName(language)} sets · ${info.cardCount.toLocaleString()} cards in the shared catalogue. Check for sets to start or resume an import.`)}catch(error){if(token===epoch)document.getElementById('taskStatus').textContent=error.message}
 };
}
