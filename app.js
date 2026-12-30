import {setupLorcana} from './lorcana.js?v=0.27.0';
import {setupCardDetail} from './card-detail.js?v=0.27.0';
import {createMultiSelect} from './multiselect.js?v=0.27.0';
import {autoLoadMore} from './auto-more.js?v=0.27.0';
import {energyIcon,pokemonTypeIcons,ENERGY_TYPES,TIER_OPTIONS,rarityTierOf,passesAny,energyCodesOf} from './card-filters.js?v=0.27.0';
import {setupLorcanaLists} from './lorcana-lists.js?v=0.27.0';
import {setupLorcanaHunt} from './lorcana-hunt.js?v=0.27.0';
import {foldFilters} from './filter-fold.js?v=0.27.0';
import {setupPokemonCollection} from './pokemon-collection.js?v=0.27.0';
import {imageDisplayUrl} from './image-policy.js?v=0.27.0';
import {refreshSavedCards,mergeCatalogueMetadata} from './catalogue-cache.js?v=0.27.0';
import {exactIdentity,exactKey,decodeCollectionBackup,mergeCollection} from './collection.js?v=0.27.0';
import {pad,sprite,parseNumbers,applyWants,decodeBackup,encodeBackup,mergeWants,matches,sortResults,physicalCatalogue,groupSets,setSeriesCode,normalizeCard} from './model.js?v=0.27.0';
import {demo} from './demo.js?v=0.27.0';
import {loadDb,storeDb,fullUpdate,targetedUpdate,pool,get} from './database.js?v=0.27.0';
import {resolveCardImage,loadImage,saveVerifiedImage,MissingScanError,createImageQueue,clearSavedImages} from './images.js?v=0.27.0';
import {createSyncEngine,isSupabaseConfigured,signInWithGoogle,authenticatedRpc} from './supabase-sync.js?v=0.27.0';
import {searchIndex,searchCardBriefs,cardSearchPage,fold} from './catalog-search.js?v=0.27.0';
import {sharedCatalogueIndex,sharedCardsByIds,searchSharedCards,huntSharedCards,setupCatalogueAdmin,clearCatalogueIndex,pokemonCatalogueLanguages,languageName} from './shared-catalogue.js?v=0.27.0';
import {setupCatalogDatabaseAdmin} from './catalog-admin.js?v=0.27.0';
import {setupSocialFinds} from './social-finds.js?v=0.27.0';
import {setupDexImport} from './dextcg-import.js?v=0.27.0';
import {createSharingLoader} from './list-sharing.js?v=0.27.0';
import {setupTestAccounts} from './test-accounts.js?v=0.27.0';
import {createFeatures} from './workspace-api.js?v=0.27.0';
import {setLegacyUpgrade} from './lorcana-wishlists.js?v=0.27.0';
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const trustedUrl=s=>{try{const u=new URL(s);return u.protocol==='https:'?u.href:'./icon.svg'}catch{return './icon.svg'}};
const safeUrl=s=>esc(trustedUrl(s));
const key='dex-hunt-wants-v1',legacyClaimKey='dex-hunt-legacy-wants-owner-v1',configured=isSupabaseConfigured();
let activeWantsKey=configured?null:key,activeExtrasKey=configured?null:key+':extras',wants={},wantQuantities={},exactWants={};
function readWants(storageKey){try{const raw=storageKey&&localStorage.getItem(storageKey);return raw?decodeBackup(JSON.parse(raw)):null}catch{return null}}
function readExtras(storageKey){try{const value=JSON.parse(storageKey&&localStorage.getItem(storageKey)||'null');return value?.version===1&&value.quantities&&value.cards?value:null}catch{return null}}
function normalizeExtras(){for(const dex of Object.keys(wants)){const quantity=Number(wantQuantities[dex]);wantQuantities[dex]=Number.isInteger(quantity)&&quantity>0?Math.min(999,quantity):1}for(const dex of Object.keys(wantQuantities))if(!wants[dex])delete wantQuantities[dex]}
function persistExtras(){if(activeExtrasKey)localStorage.setItem(activeExtrasKey,JSON.stringify({version:1,quantities:wantQuantities,cards:exactWants}))}
if(activeWantsKey){let saved;try{saved=JSON.parse(localStorage.getItem(activeWantsKey+':collection-v2')||'null')}catch{}wants=saved?.wants||readWants(activeWantsKey)||{};const extras=saved||readExtras(activeExtrasKey);wantQuantities=extras?.quantities||{};exactWants=extras?.cards||{};normalizeExtras()}
function switchWantsContext(context){
 if(!configured)return;
 if(!context?.user||!context?.list){activeWantsKey=null;activeExtrasKey=null;wants={};wantQuantities={};exactWants={};limit=60;render();return}
 const contextId=`${context.user.id}:${context.list.listId}`,nextKey=`${key}:${contextId}`,nextExtrasKey=nextKey+':extras';
 let next=readWants(nextKey);
 if(!next&&!context.list.isSample){
  const claimed=localStorage.getItem(legacyClaimKey),legacy=readWants(key);
  if(legacy&&Object.keys(legacy).length&&(!claimed||claimed===contextId)){
   next=legacy;localStorage.setItem(legacyClaimKey,contextId);localStorage.setItem(nextKey,JSON.stringify(encodeBackup(next)));
  }
 }
 let collection=null;try{collection=JSON.parse(localStorage.getItem(nextKey+':collection-v2')||'null')}catch{}
 if(collection){next=collection.wants}
 let extras=collection?{quantities:collection.quantities,cards:collection.cards}:readExtras(nextExtrasKey);if(!extras&&localStorage.getItem(legacyClaimKey)===contextId){extras=readExtras(key+':extras');if(extras)localStorage.setItem(nextExtrasKey,JSON.stringify(extras))}activeWantsKey=nextKey;activeExtrasKey=nextExtrasKey;wants=next||{};wantQuantities=extras?.quantities||{};exactWants=extras?.cards||{};normalizeExtras();limit=60;render();
}
let db=physicalCatalogue(demo),chosen=new Set(),limit=60,busy=false,noticeTimer,sync=null,syncStarting=false,sharingRows=[],sharingLoading=false,shoppingOverview={lists:[],byList:{}},syncState={mode:configured?'connecting':'local-only',message:configured?'Preparing private-list sign-in…':'Local-only mode. Add the public Supabase configuration to enable family sync.'};
const lorcanaAccount=()=>{
 if(!configured)return {local:true};
 // The signed-in person stays the same through transient sync states (resuming a tab, retrying), so screens do not reload.
 return syncState.user?{userId:syncState.user.id}:null;
};
const cardDetail=setupCardDetail();
// What the database supports. After the per-game update there is no Upgrade want and lists are not created or shared on their own: the collection is.
function applyFeatures(value){
 document.body.classList.toggle('per-game',!!value.perGameCollections);setLegacyUpgrade(!value.perGameCollections);
 if(value.perGameCollections&&$('wantFilter').value==='orange'){$('wantFilter').value='all'}
 const upgrade=$('wantFilter').querySelector('option[value="orange"]');if(upgrade)upgrade.hidden=!!value.perGameCollections;
 if(typeof renderWants==='function')renderWants();
}
const features=createFeatures({rpc:authenticatedRpc,onChange:applyFeatures});
const lorcana=setupLorcana({rpc:authenticatedRpc,notify,getAccount:lorcanaAccount,cardDetail,features,onRoute:()=>pushRoute(),wishlist:{load:()=>lorcanaLists.addTargets(),add:(listId,mode,card)=>lorcanaLists.addCard(listId,card,mode),deckTargets:()=>lorcanaLists.deckTargets(),addNeeds:(listId,items,collectionId)=>lorcanaLists.addNeeds(listId,items,collectionId),addGroup:(listId,ref,label,mode,quantity)=>lorcanaLists.addGroup(listId,ref,label,mode,quantity)}});
const lorcanaLists=setupLorcanaLists({rpc:authenticatedRpc,notify,getAccount:lorcanaAccount,loadCatalogue:()=>lorcana.loadCatalogue(),openGroup:(ref,collectionId,variants)=>{lorcana.prepareGroup(ref,collectionId,variants);openTab('database');pushRoute()}});
const lorcanaHunt=setupLorcanaHunt({rpc:authenticatedRpc,notify,getAccount:lorcanaAccount});
foldFilters(document.querySelector('#lorcanaCardsPanel .browse-filters'));foldFilters(document.getElementById('lorcanaHuntSearch').parentElement);
const pokemonCollection=setupPokemonCollection({rpc:authenticatedRpc,notify,getAccount:lorcanaAccount,cardDetail,features,onRoute:()=>pushRoute(),
 wishlist:{load:()=>pokemonWishlistTargets(),add:(listId,priority,card)=>addPokemonCardToList(listId,priority,card)},
 catalogue:{index:(language='en')=>sharedCatalogueIndex(false,language),searchCards:searchSharedCards,cardsByExternalIds:sharedCardsByIds,languages:pokemonCatalogueLanguages,languageName}});
const currentGame=()=>document.body.dataset.game==='lorcana'?'lorcana':'pokemon';
function setGame(game){
 const isLorcana=game==='lorcana';document.body.dataset.game=isLorcana?'lorcana':'pokemon';
 for(const button of document.querySelectorAll('.game-switch [data-game]'))button.setAttribute('aria-pressed',String(button.dataset.game===(isLorcana?'lorcana':'pokemon')));
 $('lorcanaSection').hidden=!isLorcana;
 cardDetail.close();
 lorcanaLists.setActive(isLorcana);
 openTab(document.body.dataset.tab||'database');
}
for(const button of document.querySelectorAll('.game-switch [data-game]'))button.onclick=()=>{if(currentGame()===button.dataset.game)return;setGame(button.dataset.game);pushRoute()};
const sharingLoader=createSharingLoader({
 getContext:()=>({userId:syncState.user?.id,listId:syncState.list?.listId,canManage:syncState.canManageList&&sync?.canManageList()}),
 fetchRows:()=>sync.listSharing(),
 onChange:state=>{sharingRows=state.rows;sharingLoading=state.loading;renderSync()},
 onError:error=>notify('Could not load list members: '+error.message,true)
});
const socialFinds=setupSocialFinds({notify,onAccepted:async()=>{await sync?.refresh();render()}});
const testAccounts=setupTestAccounts({configured,getUser:()=>syncState.user,notify,refresh:async()=>{socialFinds.setUser(null);await sync?.retry();socialFinds.setUser(syncState.user)}});
const dexImporter=setupDexImport({configured,notify,
 getContext:()=>({key:activeWantsKey,name:syncState.list?.name||'local collection',canEdit:editingAllowed()}),
 getCatalogue:()=>db,getExisting:()=>exactWants,
 cacheCatalogue:async(index,cards)=>{db={...db,mode:configured?'shared':db.mode,sets:[...new Map([...db.sets,...index.sets].map(set=>[set.id,set])).values()],cards:[...new Map([...db.cards,...cards].map(card=>[card.id,card])).values()],species:{...db.species,...index.species}};await storeDb(db)},
 applyCards:async(cards,contextKey)=>{
  if(activeWantsKey!==contextKey||!editingAllowed())throw Error('Selected list or access changed.');
  if(configured){
   if(!navigator.onLine)throw Error('Connect to save this import.');
   const listId=syncState.list.listId;await sync.flush();
   if(activeWantsKey!==contextKey||!editingAllowed())throw Error('Selected list or access changed.');
   if(syncState.pending)throw Error('Finish syncing pending changes before importing.');
   const result=await authenticatedRpc('import_exact_card_wants',{p_list_id:listId,p_cards:cards});
   if(activeWantsKey===contextKey){await sync.refresh();render()}
   return result;
  }
  const next={...exactWants},result={added:0,increased:0,unchanged:0};
  for(const card of cards){const key=exactKey(card),old=next[key];if(!old){next[key]=card;result.added++}else if(old.quantity<card.quantity){next[key]={...old,quantity:card.quantity};result.increased++}else result.unchanged++}
  // Persist the whole local merge before replacing the visible state.
  localStorage.setItem(activeWantsKey+':collection-v2',JSON.stringify({wants,quantities:wantQuantities,cards:next}));exactWants=next;render();return result;
 }
});
const name=n=>db.species[n]||`Pokémon #${pad(n)}`;
const status=p=>`<span class="status ${p==='orange'?'upgrade':''}">${p==='red'?'Missing':'Upgrade'}</span>`;
const exactStatus=p=>`<span class="status ${p==='orange'?'upgrade':''}">${p==='red'?'Need':'Upgrade'}</span>`;
const empty=s=>`<div class="empty">${esc(s)}</div>`;
const img=(url,alt,cls='')=>`<img class="${cls}" src="${safeUrl(url)}" alt="${esc(alt)}" loading="lazy" decoding="async">`;
function notify(msg,error=false){for(const node of document.querySelectorAll('.list-dialog[open] .dialog-notice')){node.textContent=msg;node.classList.toggle('error',error)}clearTimeout(noticeTimer);$('notice').textContent=msg;$('notice').classList.toggle('error',error);if(!error)noticeTimer=setTimeout(()=>$('notice').textContent='',6500)}
function save(next,{queue=true,quantities=wantQuantities}={}){
 try{
  if(!activeWantsKey){if(queue)notify('Sign in and select a list before editing wants.',true);return false}
  if(queue&&configured)return !!sync?.localChanged(wants,next);
  const counts=Object.fromEntries(Object.keys(next).map(dex=>[dex,quantities[dex]||1]));
  if(!configured)localStorage.setItem(activeWantsKey+':collection-v2',JSON.stringify({wants:next,quantities:counts,cards:exactWants}));
  wants={...next};wantQuantities=counts;limit=60;render();return true;
 }catch(error){notify('Could not save your list: '+error.message,true);return false}
}
function saveExact(next){
 if(!configured)localStorage.setItem(activeWantsKey+':collection-v2',JSON.stringify({wants,quantities:wantQuantities,cards:next}));
 exactWants={...next};limit=60;render();return true;
}
let catalogTab='wants';const scrollPositions={};
function openTab(tab){
 const lorcanaMode=currentGame()==='lorcana',browse=tab==='database'||tab==='collection';
 if(tab==='wants'||tab==='exact'){catalogTab=tab;tab='catalog'}
 scrollPositions[document.body.dataset.tab||'database']=window.scrollY;
 document.body.dataset.tab=tab;
 document.querySelectorAll('.bottom-nav [data-tab]').forEach(button=>{if(button.dataset.tab===tab)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current')});
 const view=browse?'collection':tab;
 for(const id of ['collection','catalog','shop','manage'])$(id).hidden=id!==view;
 selectCatalogTab(catalogTab);render();window.scrollTo({top:scrollPositions[tab]||0,behavior:'instant'});
 if(tab==='shop'&&!lorcanaMode)socialFinds.refresh();
 lorcanaHunt.setActive(lorcanaMode&&tab==='shop');
 const mode=tab==='database'?'database':'collection';
 lorcana.setMode(mode);lorcana.setActive(lorcanaMode&&browse);
 pokemonCollection.setMode(mode);pokemonCollection.setActive(!lorcanaMode&&browse);
 if(tab==='shop'&&!lorcanaMode&&navigator.onLine)prepareSearchIndex().then(()=>{renderSets();renderCards()}).catch(error=>notify('Using saved sets. Could not refresh the set index: '+error.message,true));
}
function selectCatalogTab(tab){catalogTab=tab;for(const id of ['wants','exact'])$(id).hidden=id!==tab;document.querySelectorAll('[data-catalog-tab]').forEach(button=>{const selected=button.dataset.catalogTab===tab;button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1})}
document.querySelectorAll('.bottom-nav [data-tab]').forEach(button=>button.onclick=()=>{openTab(button.dataset.tab);pushRoute()});
// The address mirrors the game and tab (#lorcana/catalog), so reloads, links and the back button return to the same screen.
let routing=false;
const ROUTE=/^#(pokemon|lorcana)\/(database|collection|catalog|shop|manage)(?:\/(decks|characters|franchises|sets|inks|types|subtypes|binders|wishlist)(?:\/([^/]+))?)?$/;
function pushRoute(){if(routing)return;const tab=document.body.dataset.tab,suffix=tab==='database'||tab==='collection'?(currentGame()==='lorcana'?lorcana:pokemonCollection).route():'';const hash=`#${currentGame()}/${tab}${suffix}`;if(location.hash!==hash)history.pushState(null,'',hash)}
function applyRoute(){
 const match=ROUTE.exec(location.hash);if(!match)return;
 routing=true;
 try{if(currentGame()!==match[1])setGame(match[1]);openTab(match[2]);if(match[2]==='database'||match[2]==='collection')(match[1]==='lorcana'?lorcana:pokemonCollection).open(match[3]||'cards',match[4]?decodeURIComponent(match[4]):'',match[2])}finally{routing=false}
}
window.addEventListener('popstate',applyRoute);
document.querySelectorAll('[data-catalog-tab]').forEach(button=>{button.onclick=()=>selectCatalogTab(button.dataset.catalogTab);button.onkeydown=event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();const tab=event.key==='Home'?'wants':event.key==='End'?'exact':catalogTab==='wants'?'exact':'wants';selectCatalogTab(tab);$(tab==='wants'?'pokemonTab':'cardsTab').focus()}}});
function renderWants(){const q=$('wantSearch').value.trim().toLowerCase(),f=$('wantFilter').value;const rows=Object.keys(wants).map(Number).filter(n=>(f==='all'||wants[n]===f)&&(!q||[name(n),String(n),'#'+pad(n),pad(n)].some(v=>v.toLowerCase().includes(q)))).sort((a,b)=>(wants[a]==='red'?0:1)-(wants[b]==='red'?0:1)||a-b);
 $('wantGrid').innerHTML=rows.length?rows.map(n=>{const quantity=wantQuantities[n]||1;return `<article class="want ${wants[n]==='orange'?'orangeborder':''}"><span class="number">#${pad(n)}</span>${img(sprite(n),name(n))}<h3>${esc(name(n))}</h3><div class="target-badges">${status(wants[n])}<span class="quantity">×${quantity}</span></div><div class="actions"><button class="secondary" data-move="${n}">${wants[n]==='red'?'To upgrade':'To missing'}</button><button class="secondary" data-more-species="${n}">Need another</button><button class="primary" data-done="${n}">${quantity>1?'Found one':'Collected'}</button></div></article>`}).join(''):empty(Object.keys(wants).length?'No Pokémon match the filter.':configured&&!syncState?.user?'Sign in under Profile to open your collection.':'No Pokémon yet. Tap Add Pokémon to start your collection.');
 $('print').disabled=!Object.values(wants).includes('red');
}
function renderExact(){
 const query=$('exactWantSearch').value.trim().toLowerCase(),filter=$('exactWantFilter').value,setMap=new Map(db.sets.map(set=>[set.id,set])),cardMap=new Map(db.cards.map(card=>[card.id,card]));
 const rows=Object.entries(exactWants).map(([key,card])=>({key,...card})).filter(card=>card.quantity>0&&(filter==='all'||card.priority===filter)&&(!query||[card.cardName,card.cardId,card.setId,card.collectorNumber,card.variant,card.variant==='standard'?'any finish':'',card.language].some(value=>String(value).toLowerCase().includes(query))));
 const groups=new Map();
 for(const card of rows){if(!groups.has(card.cardId))groups.set(card.cardId,{card,targets:[],priority:card.priority});const group=groups.get(card.cardId);group.targets.push(card);if(card.priority==='red')group.priority='red'}
 const cards=[...groups.values()].sort((a,b)=>(a.priority==='red'?0:1)-(b.priority==='red'?0:1)||a.card.setId.localeCompare(b.card.setId)||a.card.collectorNumber.localeCompare(b.card.collectorNumber,undefined,{numeric:true}));
 const variantName=value=>value==='standard'?'Any finish':String(value).replace(/\b\w/g,letter=>letter.toUpperCase());
 $('exactWantGrid').innerHTML=cards.length?cards.map(({card,targets,priority})=>{
  const catalogue=cardMap.get(card.cardId),set=setMap.get(card.setId);
  targets.sort((a,b)=>(a.priority==='red'?0:1)-(b.priority==='red'?0:1)||a.language.localeCompare(b.language)||a.variant.localeCompare(b.variant));
  return `<article class="card exact-card ${priority==='orange'?'orangeborder':''}">${catalogue?.image?img(imageDisplayUrl(catalogue),card.cardName):'<div class="card-preview"><span class="image-note">Image available after catalogue refresh</span></div>'}<h3>${esc(card.cardName)}</h3><div class="meta">${esc(set?.code||card.setId)} · #${esc(card.collectorNumber)}</div><div class="exact-finishes">${targets.map(target=>{const encoded=encodeURIComponent(target.key),label=variantName(target.variant);return `<section class="exact-finish"><div class="exact-finish-heading"><strong>${esc(label)}</strong><span class="muted">${esc(target.language.toUpperCase())}</span></div><div class="target-badges">${exactStatus(target.priority)}<span class="quantity" aria-label="${target.quantity} copies wanted">×${target.quantity}</span></div><div class="quantity-actions"><button class="secondary" data-move-exact="${encoded}" aria-label="${target.priority==='red'?'Move to upgrade':'Move to needed'}: ${esc(label)}">${target.priority==='red'?'To upgrade':'To needed'}</button><button class="secondary" data-more-exact="${encoded}" aria-label="Need another ${esc(label)} copy">Need another</button><button class="primary" data-found-exact="${encoded}" aria-label="Record one ${esc(label)} copy found">${target.quantity>1?'Found one':'Collected'}</button></div></section>`}).join('')}</div></article>`;
 }).join(''):empty(Object.keys(exactWants).length?'No exact cards match the filter.':'No card wants yet. Tap Add card to search the online catalogue.');
}
const eraOpen=new Map();let previousSetQuery='';
function renderSets(){
 const q=$('setSearch').value.trim();
 if(!previousSetQuery)for(const group of $('setList').querySelectorAll('details[data-era]'))eraOpen.set(group.dataset.era,group.open);
 const groups=groupSets(db.sets,q);
 $('setList').innerHTML=groups.length?groups.map((g,i)=>{
   const count=g.sets.filter(s=>chosen.has(s.id)).length;
   const open=!!q||(eraOpen.has(g.id)?eraOpen.get(g.id):i===0||count>0);
   return `<details class="era-group" data-era="${esc(g.id)}" ${open?'open':''}><summary><span class="era-name">${esc(g.name)} <span class="era-code">${esc(g.id.toUpperCase())}</span></span><span class="era-summary">${count?count+' selected · ':''}${g.sets.length} sets</span></summary><label class="series-selection"><input type="checkbox" data-series="${esc(g.id)}" ${groupSets(db.sets).find(series=>series.id===g.id)?.sets.every(set=>chosen.has(set.id))?'checked':''}> Select entire ${esc(g.name)} series</label><div class="era-setgrid">${g.sets.map(s=>`<button class="set" data-set="${esc(s.id)}" aria-pressed="${chosen.has(s.id)}" title="Set ID: ${esc(s.id)}">${s.symbol?img(s.symbol,''):'<span class="pill">TCG</span>'}<span class="set-text"><b>${esc(s.code)}${setSeriesCode(s)!==String(s.code).toUpperCase()?` <span class="series-code">${esc(setSeriesCode(s))}</span>`:''}</b>${esc(s.name)}</span></button>`).join('')}</div></details>`;
 }).join(''):empty('No matching sets.');
 for(const input of $('setList').querySelectorAll('[data-series]')){const sets=groupSets(db.sets).find(group=>group.id===input.dataset.series)?.sets||[],count=sets.filter(set=>chosen.has(set.id)).length;input.indeterminate=count>0&&count<sets.length}
 previousSetQuery=q;
 $('selectedSets').innerHTML=db.sets.filter(s=>chosen.has(s.id)).map(s=>`<button class="chip" data-set="${esc(s.id)}">${esc(s.code)} · ${esc(setSeriesCode(s))} · ${esc(s.name)} ×</button>`).join('');
}
function updateShopSummary(){
 renderHuntLists();
 const matched=results(),counts={total:matched.length,red:matched.filter(card=>card.priority==='red').length,orange:matched.filter(card=>card.priority==='orange').length};
 $('selectedCardCount').textContent=counts.total+' card'+(counts.total===1?'':'s');
 $('selectedSetCount').textContent=chosen.size+' set'+(chosen.size===1?'':'s')+' selected';
 $('selectedRedCount').textContent=counts.red;
 $('selectedOrangeCount').textContent=counts.orange;
 $('viewCards').textContent='View '+counts.total+' card'+(counts.total===1?'':'s')+' →';
 $('viewCards').disabled=chosen.size===0||shoppingTargets({huntOnly:true}).lists.length===0;
 if(sharedHuntPending){$('selectedCardCount').textContent='Searching catalogue…';$('viewCards').textContent='View cards →'}
 $('resultSetsSummary').textContent=chosen.size+' selected set'+(chosen.size===1?'':'s');
}
const mobileShop=matchMedia('(max-width: 760px)');
function setShopStep(step){
 $('shop').dataset.step=step;
 if(step==='sets'&&mobileShop.matches){$('setList').hidden=false;$('setToggle').textContent='Hide sets';$('setToggle').setAttribute('aria-expanded','true')}
 window.scrollTo({top:0,behavior:'instant'});
 if(step==='cards')renderCards();
}
$('viewCards').onclick=()=>{if(chosen.size&&shoppingTargets({huntOnly:true}).lists.length){setShopStep('cards');prepareHunt()}};
$('backToSets').onclick=()=>setShopStep('sets');
const onShopLayoutChange=()=>{if(mobileShop.matches&&$('shop').dataset.step==='sets'){$('setList').hidden=false;$('setToggle').textContent='Hide sets';$('setToggle').setAttribute('aria-expanded','true')}};
if(mobileShop.addEventListener)mobileShop.addEventListener('change',onShopLayoutChange);else mobileShop.addListener?.(onShopLayoutChange);
function exactMatchesFilters(card,target){
 if(!target||!chosen.has(card.setId))return false;const priority=$('shopPriority').value;if(priority!=='all'&&target.priority!==priority)return false;const query=$('cardSearch').value.trim().toLowerCase();return !query||[card.name,card.localId,card.id,card.setId].some(value=>String(value).toLowerCase().includes(query));
}
let huntFindBusy=false;
let huntEnergy=new Set(),huntRarities=new Set();
const huntEnergySelect=createMultiSelect($('huntEnergy'),{label:'Energy',noun:'energy types',filter:true,onChange:ids=>{huntEnergy=ids;limit=60;renderCards()}});
const huntRaritySelect=createMultiSelect($('huntRarity'),{label:'Rarity',noun:'rarities',filter:true,onChange:ids=>{huntRarities=ids;limit=60;renderCards()}});
huntEnergySelect.setOptions(ENERGY_TYPES.map(type=>({id:type.code,label:type.label,icon:energyIcon(type.label)})),huntEnergy);
huntRaritySelect.setOptions(TIER_OPTIONS.map(tier=>({id:tier.code,label:tier.label})),huntRarities);
const huntExclusions=new Map();
function excludedHuntLists(){const account=syncState.user?.id||'local';if(!huntExclusions.has(account))huntExclusions.set(account,new Set());return huntExclusions.get(account)}
function shoppingTargets({huntOnly=false}={}){
 const activeId=syncState.list?.listId||'local',fallback={listId:activeId,name:syncState.list?.name||'My list',marker:syncState.list?.marker||'ME',permission:syncState.list?.permission||'owner'};
 const accessible=configured?(syncState.user?(shoppingOverview.lists.length?shoppingOverview.lists:syncState.memberships||[]):[]):[fallback];
 const lists=huntOnly?accessible.filter(list=>!excludedHuntLists().has(list.listId)):accessible,byList={};
 for(const list of lists)byList[list.listId]=list.listId===activeId?{wants,quantities:wantQuantities,cards:exactWants}:shoppingOverview.byList[list.listId]||{wants:{},quantities:{},cards:{}};
 return {lists,byList,activeId};
}
const huntSelect=createMultiSelect($('huntLists'),{label:'Hunting in',noun:'lists',onChange:included=>{const excluded=excludedHuntLists();excluded.clear();for(const list of shoppingTargets().lists)if(!included.has(list.listId))excluded.add(list.listId);limit=60;renderCards()}});
function renderHuntLists(){
 const {lists}=shoppingTargets(),excluded=excludedHuntLists();
 huntSelect.setOptions([...lists].sort((a,b)=>(a.permission==='viewer')-(b.permission==='viewer')||a.name.localeCompare(b.name)).map(list=>({id:list.listId,label:list.name,badge:list.marker,detail:list.permission==='viewer'?'View only':'Owner'})),lists.filter(list=>!excluded.has(list.listId)).map(list=>list.listId));
}
function results(){
 const {lists,byList,activeId}=shoppingTargets({huntOnly:true});
 const cloudResult=configured&&navigator.onLine&&sharedHuntLoadedKey===sharedHuntContext().key;
 const catalogue=new Map(db.cards.filter(card=>!cloudResult||sharedHuntIds.has(card.id)).map(card=>[card.id,card]));
 for(const targets of Object.values(byList))for(const target of Object.values(targets.cards||{}))if(!catalogue.has(target.cardId))catalogue.set(target.cardId,{id:target.cardId,name:target.cardName,setId:target.setId,localId:target.collectorNumber,dexIds:[],rarity:'Unknown',language:target.language,variant:target.variant});
 const exactTargets=new Map();for(const list of lists){const grouped=new Map();for(const target of Object.values(byList[list.listId]?.cards||{})){if(target.quantity<1)continue;if(!grouped.has(target.cardId))grouped.set(target.cardId,[]);grouped.get(target.cardId).push(target)}exactTargets.set(list.listId,grouped)}
 return [...catalogue.values()].map(card=>{
  const markers=[];let activeSpecies=null,activeExact=null;
  for(const list of lists){const targets=byList[list.listId]||{wants:{},quantities:{},cards:{}},species=matches(card,targets.wants||{},chosen,'all',$('shopPriority').value,$('cardSearch').value),exactMatches=(exactTargets.get(list.listId)?.get(card.id)||[]).filter(target=>exactMatchesFilters(card,target));
   if(species){const quantity=species.matched.reduce((sum,dex)=>sum+(targets.quantities?.[dex]||1),0);markers.push({list,shape:'circle',priority:species.priority,quantity,matched:species.matched});if(list.listId===activeId)activeSpecies=species}
   for(const exactMatch of exactMatches){markers.push({list,shape:'square',priority:exactMatch.priority,quantity:exactMatch.quantity,target:exactMatch});if(list.listId===activeId&&!activeExact)activeExact=exactMatch}
  }
  if(!markers.length)return null;markers.sort((a,b)=>(a.list.permission==='viewer')-(b.list.permission==='viewer')||a.list.name.localeCompare(b.list.name));
  return {...card,markers,matched:activeSpecies?.matched||[],speciesPriority:activeSpecies?.priority||null,exactTarget:activeExact,ownedMatch:markers.some(marker=>marker.list.permission!=='viewer'),priority:markers.some(marker=>marker.priority==='red')?'red':'orange'};
 }).filter(card=>card&&passesAny(huntRarities,[rarityTierOf(card)])&&passesAny(huntEnergy,energyCodesOf(card))).sort((a,b)=>Number(b.ownedMatch)-Number(a.ownedMatch)||sortResults(a,b));
}
function targetMarkers(card){return `<div class="list-target-markers">${card.markers.map(marker=>{const viewer=marker.list.permission==='viewer',kind=marker.shape==='circle'?'Pokémon target':'Exact-card target',quantity=marker.quantity>1?`<span class="marker-quantity">×${marker.quantity}</span>`:'';return `<span class="list-target-marker ${marker.shape} ${marker.priority}${viewer?' viewer':''}" title="${esc(marker.list.name)} · ${kind} · ${marker.priority==='red'?'Need':'Upgrade'} ×${marker.quantity}${viewer?' · view only':''}" aria-label="${esc(marker.list.name)}: ${kind}, ${marker.priority==='red'?'need':'upgrade'}, quantity ${marker.quantity}${viewer?', view only':''}">${esc(marker.list.marker||'?')}${quantity}</span>`}).join('')}</div>`}
const queueImage=createImageQueue(4);
async function showCardImage(box){
 if(!box.card||box.dataset.loading)return;
 box.dataset.loading='true';
 try{
   const result=await queueImage(()=>resolveCardImage(box.card,{refreshMetadata:!configured}),()=>box.isConnected);
   if(!result||!box.isConnected)return;
   const {url,image}=result;
   image.alt=box.card.name+' card';image.loading='eager';
   box.replaceChildren(image);box.classList.add('has-image');
   saveVerifiedImage(url);
 }catch(err){
   if(!box.isConnected)return;
   box.innerHTML='<span class="image-note">'+(err instanceof MissingScanError?'No scan published by TCGdex yet':'Card image could not load')+'<br><button type="button" class="retry-image secondary">Retry</button></span>';
   box.querySelector('button').onclick=()=>{delete box.dataset.loading;box.innerHTML='<span class="image-note">Retrying image…</span>';showCardImage(box)};
 }
}
const previewObserver='IntersectionObserver'in window?new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){previewObserver.unobserve(entry.target);showCardImage(entry.target)}},{rootMargin:'300px'}):null;
function renderCards(){scheduleSharedHunt();updateShopSummary();const rows=results(),setMap=new Map(db.sets.map(s=>[s.id,s]));let missing=[...new Set(Object.values(shoppingTargets({huntOnly:true}).byList).flatMap(target=>Object.keys(target.wants)))].filter(n=>db.mode==='targeted'&&!db.covered.includes(Number(n))).length;
 const info=configured?(navigator.onLine?'':'Offline · showing saved cards only'):db.mode==='sample'?'Sample catalogue only — download the database in Profile.':missing?`${missing} wants not downloaded yet — update the database.`:'';
 $('resultCount').textContent=(chosen.size?`${rows.length} matching cards · ${chosen.size} selected set${chosen.size===1?'':'s'}`:'Select one or more sets to see cards.')+(info?' · '+info:'');
 $('cardGrid').innerHTML=rows.length?rows.slice(0,limit).map(c=>{const s=setMap.get(c.setId)||{};return `<article class="card ${c.priority==='orange'?'orangeborder':''}">${targetMarkers(c)}<div class="card-preview" data-image-id="${esc(c.id)}" aria-label="${esc(c.name)} card image"><span class="image-note">Loading card image…</span></div><h3>${esc(c.name)}</h3><div class="meta">${esc(s.code||c.setId)} · ${esc(c.localId)}${s.official?'/'+s.official:''} · ${esc(c.rarity)}</div><div class="card-foot"><span class="foot-note"></span>${pokemonTypeIcons(c)}</div><button class="primary" data-hunt-found="${esc(c.id)}" ${huntFindBusy?'disabled':''}>Found</button></article>`}).join(''):empty(!chosen.size?'Choose a set above.':!shoppingTargets({huntOnly:true}).lists.length?'Include at least one list in step 1.':'No matching cards across the included lists for these filters.');
 $('more').hidden=rows.length<=limit;
 if(previewObserver)previewObserver.disconnect();
 const cards=new Map(rows.slice(0,limit).map(c=>[c.id,c]));
 for(const box of $('cardGrid').querySelectorAll('[data-image-id]')){
   box.card=cards.get(box.dataset.imageId);
   if(previewObserver)previewObserver.observe(box);else showCardImage(box);
 }

}
function renderSync(){
 lorcana.contextChanged();lorcanaLists.contextChanged();lorcanaHunt.contextChanged();pokemonCollection.contextChanged();
 dexImporter.contextChanged();
 const state=syncState||{},connected=!!state.list,signedIn=!!state.user,decision=state.mode==='needs-import',owner=state.list?.permission==='owner';
 $('syncPanel').dataset.state=state.mode||'local-only';
 $('syncStatus').textContent=state.message||(configured?'Private-list sync is ready.':'Local-only mode. Add the public Supabase configuration to enable family sync.');
 $('googleSignIn').hidden=!configured||signedIn;$('signOut').hidden=!signedIn;$('syncRefresh').hidden=!signedIn||decision;
 $('authAccount').hidden=!signedIn;
 if(signedIn){
  const metadata=state.user.user_metadata||{};$('authName').textContent=metadata.full_name||metadata.name||[metadata.given_name,metadata.family_name].filter(Boolean).join(' ')||state.user.email?.split('@')[0]||'Collector';$('authEmail').textContent=state.user.email||'';
  const avatar=metadata.avatar_url||metadata.picture;$('authAvatar').hidden=!avatar;if(avatar)$('authAvatar').src=trustedUrl(avatar);
 }
 const memberships=state.memberships||[];
 $('ownedCollections').textContent=memberships.filter(list=>list.permission==='owner').length;
 $('viewedCollections').textContent=memberships.filter(list=>list.permission==='viewer').length;
 $('catalogCollection').innerHTML=memberships.length?memberships.map(list=>`<option value="${esc(list.listId)}" ${list.listId===state.list?.listId?'selected':''}>[${esc(list.marker)}] ${esc(list.name)}</option>`).join(''):'<option>Local collection</option>';
 $('catalogCollection').disabled=!connected||memberships.length<2;
 renderHuntLists();
 $('catalogListName').textContent=state.list?.name||(configured?(signedIn?'No list yet':'Not signed in'):'Local list');
 $('catalogAccess').textContent=connected?(owner?'':'View only'):configured?'Sign in under Profile.':'Saved on this device';
 $('openListManager').disabled=configured&&!signedIn;
 $('backupCollectionName').textContent='Export and import: '+(state.list?.name||'local collection');
 $('openPokemonSearch').disabled=$('openCardSearch').disabled=configured&&!sync?.canEdit?.();
 for(const label of document.querySelectorAll('.dialog-collection'))label.textContent='Collection: '+(state.list?.name||'local collection');
 $('openCreateList').hidden=!signedIn;$('openCreateList').disabled=!sync||state.mode==='connecting';
 $('openEditList').hidden=!owner;$('openEditList').disabled=decision||!state.canManageList;
 $('createListForm').hidden=!signedIn;
 $('listSettingsForm').hidden=!owner||decision||!state.canManageList;
 $('syncIdentity').textContent=state.list?`[${state.list.marker}] ${state.list.name} · Owner`:'';
 $('profileLists').innerHTML=memberships.length?[...memberships].sort((a,b)=>(a.permission==='viewer')-(b.permission==='viewer')||a.name.localeCompare(b.name)).map(list=>`<button class="profile-list secondary" type="button" data-open-list="${esc(list.listId)}"><span class="list-abbreviation">${esc(list.marker)}</span><span><strong>${esc(list.name)}</strong><small>${list.permission==='owner'?'Owner':'View only'}${list.listId===state.list?.listId?' · Selected':''}</small></span><span aria-hidden="true">→</span></button>`).join(''):`<p class="muted">${signedIn?'No lists yet. Create your first list under Lists.':configured?'Sign in to see your lists.':'Your local list is available under Lists.'}</p>`;
 if(!signedIn){if($('createListDialog').open)$('createListDialog').close();if($('editListDialog').open)$('editListDialog').close()}
 else if($('editListDialog').open&&(state.mode==='no-lists'||state.list&&(state.list.listId!==$('editListDialog').dataset.listId||!owner)))$('editListDialog').close();
 $('sharingPanel').hidden=!owner||decision;
 if(owner){
  $('inviteForm').hidden=!state.canManageList;
  $('sharingList').innerHTML=!state.canManageList?'<p class="muted">Connect to load list members and manage sharing.</p>':sharingLoading?'<p class="muted">Loading members…</p>':sharingRows.length?sharingRows.map(row=>row.entry_type==='invite'?`<div class="sharing-entry"><span><strong>${esc(row.display_name||row.email)}</strong><small>${esc(row.email)}</small></span><i class="permission">Pending ${esc(row.permission)}</i><button class="secondary" type="button" data-cancel-invite="${esc(row.entry_id)}">Cancel invite</button></div>`:`<div class="sharing-entry"><span><strong>${esc(row.display_name||row.email)}</strong><small>${esc(row.email)}</small></span><select class="member-permission" data-member-permission="${esc(row.entry_id)}" aria-label="Access for ${esc(row.display_name||row.email)}"><option value="owner" ${row.permission==='owner'||row.permission==='editor'?'selected':''}>Owner</option><option value="viewer" ${row.permission==='viewer'?'selected':''}>View only</option></select><button class="secondary" type="button" data-remove-member="${esc(row.entry_id)}">Remove</button></div>`).join(''):'<p class="muted">Only you have access.</p>';
 }
 $('syncDecision').hidden=!decision;
 if(decision&&state.preview){
  const p=state.preview;$('syncCounts').textContent=`This device: ${p.localCount} Pokémon + ${p.localExactCount||0} exact · Shared: ${p.sharedCount} Pokémon + ${p.sharedExactCount||0} exact · After species merge: ${p.mergedCount} Pok?mon, ${p.mergedSpeciesCopies||p.mergedCount} copies`;
  $('syncPreview').textContent=p.collisions?`${p.collisions} priority collision${p.collisions===1?'':'s'}: red missing wins (${p.localRedWins} from this device, ${p.sharedRedWins} from shared). ${p.added} device-only want${p.added===1?'':'s'} would be added.`:`No priority collisions. ${p.added} device-only want${p.added===1?'':'s'} would be added.`;
 }
 const backup=sync?.latestBackup?.();$('downloadRecovery').hidden=!backup;
 $('pendingRecovery').hidden=!state.list||!state.pending; $('pendingRecoveryStatus').textContent=state.blocked?state.blocked+' edits need review. Export your saved edits before discarding them.':'Saved edits are waiting to sync.';
 $('connection').textContent=!navigator.onLine?'Offline':state.pending?`${state.pending} pending`:signedIn?'Private':'Local';
}
function render(){const species=Object.keys(wants);$('dbStatus').textContent=configured?`Shared catalogue in Supabase · ${db.cards.length.toLocaleString()} cards saved on this device`:db.mode==='sample'?'Sample catalogue · not complete':`${db.mode==='full'?'Full English catalogue downloaded':'Catalogue for downloaded wants only'} · ${db.sets.length} sets · ${db.cards.length.toLocaleString()} Pokémon cards · ${db.updated?new Date(db.updated).toLocaleString():''}`;renderWants();renderExact();renderSets();renderCards();renderSync();const readOnly=configured&&!editingAllowed();document.querySelectorAll('[data-move],[data-done],[data-more-species],[data-move-exact],[data-more-exact],[data-found-exact],[data-add-exact],#addForm textarea,#addForm button,#importMode,#importFile').forEach(element=>element.disabled=readOnly)}
for(const id of ['wantSearch','wantFilter'])$(id).addEventListener('input',renderWants);
$('exactWantSearch').addEventListener('input',renderExact);$('exactWantFilter').addEventListener('input',renderExact);
$('setSearch').addEventListener('input',renderSets);for(const id of ['cardSearch','shopPriority'])$(id).addEventListener('input',()=>{limit=60;renderCards()});
$('clearSets').onclick=()=>{chosen.clear();limit=60;renderSets();renderCards()};
$('setToggle').onclick=()=>{$('setList').hidden=!$('setList').hidden;$('setToggle').textContent=$('setList').hidden?'Show sets':'Hide sets';$('setToggle').setAttribute('aria-expanded',String(!$('setList').hidden))};
$('more').onclick=()=>{limit+=60;renderCards()};
autoLoadMore($('more'),()=>{limit+=60;renderCards()});
function showHuntFound(cardId){
 if(huntFindBusy)return;
 const card=results().find(row=>row.id===cardId);if(!card)return;
 const {byList}=shoppingTargets({huntOnly:true}),choices=[];
 for(const marker of card.markers){
  if(marker.shape==='circle')for(const dex of marker.matched)choices.push({list:marker.list,dex,quantity:byList[marker.list.listId]?.quantities[dex]||1,label:`Pokémon #${pad(dex)} · ${name(dex)}`});
  else choices.push({list:marker.list,card:marker.target,quantity:marker.quantity,label:`Exact card · ${card.name} #${card.localId} · ${marker.target.language.toUpperCase()} · ${marker.target.variant==='standard'?'Any finish':marker.target.variant}`});
 }
 if(!choices.length){notify('This card no longer matches an included list.',true);return}
 const account=syncState.user?.id||null;
 if(choices.length===1){chooseHuntFind(choices[0],account,card);return}
 $('huntFoundDescription').textContent=`${card.name} #${card.localId} — choose the list and target this copy is for.`;
 $('huntFoundStatus').textContent='Owned lists update immediately. Viewed lists notify their owners for review.';
 $('huntFoundChoices').innerHTML=choices.map((choice,index)=>`<button class="secondary hunt-found-choice" type="button" data-found-choice="${index}"><span class="list-abbreviation">${esc(choice.list.marker)}</span><span><strong>${esc(choice.list.name)}</strong><small>${esc(choice.label)} · ×${choice.quantity} outstanding</small><small>${choice.list.permission==='viewer'?'Notify owners':'Record find'}</small></span></button>`).join('');
 for(const button of $('huntFoundChoices').querySelectorAll('[data-found-choice]'))button.onclick=()=>chooseHuntFind(choices[Number(button.dataset.foundChoice)],account,card);
 $('huntFoundDialog').showModal();
}
function chooseHuntFind(choice,account,card){
 if((syncState.user?.id||null)!==account){notify('Your account changed. Select Found again.',true);return}
 if(choice.list.permission==='viewer'){
  if(!shoppingTargets({huntOnly:true}).lists.some(list=>list.listId===choice.list.listId&&list.permission==='viewer')){notify('List access changed. Refresh Hunt.',true);return}
  if($('huntFoundDialog').open)$('huntFoundDialog').close();socialFinds.compose(choice,card);
 }else recordHuntFind(choice,account);
}
async function recordHuntFind(choice,account){
 if(huntFindBusy)return;
 const dialog=$('huntFoundDialog'),fromDialog=dialog.open;
 huntFindBusy=true;renderCards();for(const button of $('huntFoundChoices').querySelectorAll('button'))button.disabled=true;
 try{
  if((syncState.user?.id||null)!==account)throw Error('The signed-in account changed. Please select Found again.');
  const eligible=shoppingTargets({huntOnly:true}).lists.find(list=>list.listId===choice.list.listId&&list.permission==='owner');
  if(!eligible)throw Error('This list is no longer available for recording a find.');
  if(configured){
   if(!sync)throw Error('Sign in before recording a find.');
   if(syncState.list?.listId!==choice.list.listId)await sync.selectList(choice.list.listId);
   if(fromDialog&&!dialog.open)return;
   if(syncState.user?.id!==account||syncState.list?.listId!==choice.list.listId||!sync.canEdit())throw Error('List access changed. Please select Found again.');
   if(!sync.isReady())throw Error('Finish connecting this list under Profile, then try Found again.');
  }
  let saved=false;
  if(choice.dex){if(!wants[choice.dex])throw Error('This Pokémon is already collected.');saved=adjustSpecies(choice.dex,-1)}
  else {const target=exactWants[exactKey(choice.card)];if(!target||target.quantity<1)throw Error('This exact card is already collected.');saved=adjustExact(target,-1)}
  if(!saved)throw Error('The find could not be saved. Please try again.');
  if(dialog.open)dialog.close();notify(`Found one copy for ${choice.list.name}.`);
 }catch(error){if(dialog.open)$('huntFoundStatus').textContent=error.message;else notify('Could not record find: '+error.message,true)}
 finally{huntFindBusy=false;renderCards();for(const button of $('huntFoundChoices').querySelectorAll('button'))button.disabled=false}
}
function showFound(ids){const dialog=$('foundDialog');$('foundText').textContent='Select which Pokémon this physical card satisfies. Exact-card wants are kept separate.';$('foundChoices').innerHTML=ids.map(n=>`<p><strong>#${pad(n)} ${esc(name(n))}</strong> <span class="quantity">×${wantQuantities[n]||1}</span></p><button class="primary" type="button" data-done="${n}">${(wantQuantities[n]||1)>1?'Found one copy':'Mark collected'}</button>${wants[n]==='red'?`<button class="secondary" type="button" data-move="${n}">Move to upgrade instead</button>`:''}`).join('');dialog.showModal()}
function requireSyncMethod(method){if(typeof sync?.[method]==='function')return true;notify('This device is still using an older app version. Refresh or reopen TCG Hunt, then try again.',true);return false}
function adjustSpecies(dex,delta){const priority=wants[dex]||'red';if(configured)return requireSyncMethod('adjustSpeciesQuantity')&&sync.adjustSpeciesQuantity(Number(dex),delta,priority);const nextQuantity=Math.min(999,Math.max(0,(wantQuantities[dex]||0)+delta)),nextWants={...wants},nextQuantities={...wantQuantities};if(nextQuantity){nextWants[dex]=priority;nextQuantities[dex]=nextQuantity}else{delete nextWants[dex];delete nextQuantities[dex]}return save(nextWants,{queue:false,quantities:nextQuantities})}
function setExact(card,priority){if(configured)return requireSyncMethod('setExactCard')&&sync.setExactCard(card,priority);const key=exactKey(card),existing=exactWants[key];return saveExact({...exactWants,[key]:{...card,priority,quantity:existing?.quantity||1}})}
async function pokemonWishlistTargets(){
 if(!configured||!syncState.user)throw Error('Sign in under Profile to use lists.');
 const owned=(syncState.memberships||[]).filter(list=>list.permission==='owner');
 return {lists:owned.map(list=>({id:list.listId,name:list.name,detail:list.marker})),selectedId:owned.find(list=>list.listId===syncState.list?.listId)?.listId||owned[0]?.listId||null,modes:[{code:'red',label:'Need'},...(features.get().perGameCollections?[]:[{code:'orange',label:'Upgrade'}])],note:'Create a list under Lists first.'};
}
async function addPokemonCardToList(listId,priority,card){
 if(!sync)throw Error('Lists are not ready yet.');
 if(listId!==syncState.list?.listId)await sync.selectList(listId);
 if(!editingAllowed())throw Error('Select a list you own to add cards.');
 const identity=exactIdentity({cardId:card.id,setId:card.setId,collectorNumber:card.number,cardName:card.name,language:card.language,variant:'standard'}),label=priority==='red'?'Need':'Upgrade';
 if(exactWants[exactKey(identity)]?.priority===priority)return `${card.name} is already on ${syncState.list?.name||'the list'} as ${label}.`;
 if(!setExact(identity,priority))throw Error('This card could not be added. Try again in a moment.');
 render();
 return `${card.name} added to ${syncState.list?.name||'the list'} as ${label}.`;
}
function adjustExact(card,delta){if(configured)return requireSyncMethod('adjustExactQuantity')&&sync.adjustExactQuantity(card,delta,card.priority);const key=exactKey(card),next={...exactWants},quantity=Math.min(999,Math.max(0,(card.quantity||0)+delta));if(quantity)next[key]={...card,quantity};else delete next[key];return saveExact(next)}
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.dataset.set){chosen.has(b.dataset.set)?chosen.delete(b.dataset.set):chosen.add(b.dataset.set);limit=60;renderSets();renderCards();return}
 if(b.dataset.huntFound){showHuntFound(b.dataset.huntFound);return}
 if(b.dataset.move){const n=b.dataset.move;if(save({...wants,[n]:wants[n]==='red'?'orange':'red'})){if($('foundDialog').open)$('foundDialog').close();notify('Priority updated.')}return}
 if(b.dataset.moreSpecies){const n=Number(b.dataset.moreSpecies),before=wantQuantities[n]||1;if(adjustSpecies(n,1))notify(`Now looking for ${before+1} copies of #${pad(n)}.`);return}
 if(b.dataset.done){const n=Number(b.dataset.done);if(!$('foundDialog').open){showFound([n]);return}const before=wantQuantities[n]||1;if(adjustSpecies(n,-1)){$('foundDialog').close();notify(before>1?`Found one #${pad(n)}. ${before-1} still needed.`:`#${pad(n)} marked collected!`)}return}
 if(b.dataset.addExact){const catalogue=db.cards.find(card=>card.id===b.dataset.addExact);if(!catalogue)return;const card=exactIdentity(catalogue),existing=exactWants[exactKey(card)];if(existing){if(adjustExact(existing,1))notify(`Now looking for ${existing.quantity+1} copies of ${existing.cardName}.`)}else if(setExact(card,'red'))notify(`${card.cardName} #${card.collectorNumber} added as an exact card want.`);return}
 if(b.dataset.moveExact){const card=exactWants[decodeURIComponent(b.dataset.moveExact)];if(card&&setExact(card,card.priority==='red'?'orange':'red'))notify('Exact card status updated.');return}
 if(b.dataset.moreExact){const card=exactWants[decodeURIComponent(b.dataset.moreExact)];if(card&&adjustExact(card,1))notify(`Now looking for ${card.quantity+1} copies of ${card.cardName}.`);return}
 if(b.dataset.foundExact){const card=exactWants[decodeURIComponent(b.dataset.foundExact)];if(card&&adjustExact(card,-1))notify(card.quantity>1?`Found one ${card.cardName}. ${card.quantity-1} still needed.`:`${card.cardName} marked collected.`)}
});
document.addEventListener('load',e=>{if(e.target instanceof HTMLImageElement&&!e.target.closest('.card-preview')&&e.target.currentSrc.startsWith('https://'))saveVerifiedImage(e.target.currentSrc)},true);
document.addEventListener('error',e=>{if(e.target instanceof HTMLImageElement&&!e.target.dataset.fallback){e.target.dataset.fallback='true';e.target.src='./icon.svg'}},true);
$('addForm').onsubmit=e=>{e.preventDefault();const red=parseNumbers($('redInput').value),orange=parseNumbers($('orangeInput').value);if(red.invalid.length||orange.invalid.length){notify('Invalid input: '+[...red.invalid,...orange.invalid].join(', '),true);return}if(!red.ids.length&&!orange.ids.length){notify('Enter at least one Pokédex number.',true);return}if(!save(applyWants(wants,red.ids,orange.ids)))return;$('redInput').value=$('orangeInput').value='';notify('Wants saved. '+(db.mode==='targeted'?'Refresh the catalogue for newly added Pokémon.':''));openTab('wants')};
function downloadJson(value,filename){const blob=new Blob([JSON.stringify(value,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function encodeCollectionBackup(){return {format:'pokedex-hunt-wants',version:2,species:Object.keys(wants).map(Number).sort((a,b)=>a-b).map(dexNumber=>({dexNumber,priority:wants[dexNumber],quantity:wantQuantities[dexNumber]||1})),exactCards:Object.values(exactWants).map(card=>({...card})).sort((a,b)=>a.cardId.localeCompare(b.cardId))}}
function applyCollection(next){
 if(configured){if(!sync?.replaceCollection(next))throw Error('The import was not saved. Check the sync status and retry.');return}
 localStorage.setItem(activeWantsKey+':collection-v2',JSON.stringify(next));
 wants=next.wants;wantQuantities=next.quantities;exactWants=next.cards;render();
}
$('export').onclick=()=>downloadJson(encodeCollectionBackup(),'pokedex-hunt-wants-v2.json');
$('importFile').onchange=async e=>{try{const file=e.target.files[0];if(!file)return;const incoming=decodeCollectionBackup(JSON.parse(await file.text())),replace=$('importMode').value==='replace';if(replace){
 const shared=!!sync?.isReady?.();
 if(shared){const answer=prompt('This replaces both the device and shared family wants. Pending changes are kept safe. Type REPLACE to continue.');if(answer!=='REPLACE'){notify('Replace import cancelled.');return}sync.backup('before-shared-replace-import')}
 else if(!confirm('Replace your existing local want list with this backup?'))return;
 }const target=replace?incoming:mergeCollection({wants,quantities:wantQuantities,cards:exactWants},incoming);applyCollection(target);notify(replace?'Want list replaced. Shared changes will sync per target.':'Want list merged.')}catch(err){notify('Import failed: '+err.message,true)}finally{e.target.value=''}};
let searchContext=null,searchGeneration=0,searchBriefs=[],searchCards=[],searchOffset=0,searchBusy=false,indexLoading=false,huntLoading=false;
let sharedHuntKey='',sharedHuntTimer,sharedHuntGeneration=0,sharedHuntPending=false;
let sharedHuntLoadedKey='',sharedHuntIds=new Set();
const refreshCatalogDatabaseAdmin=setupCatalogDatabaseAdmin();
const refreshCatalogueAdmin=setupCatalogueAdmin({onImported:async()=>{
 clearCatalogueIndex();sharedHuntKey='';await prepareSearchIndex();render();
}});
function sharedHuntContext(){
 const {lists,byList}=shoppingTargets({huntOnly:true}),ids=lists.map(list=>list.listId).sort(),setIds=[...chosen].sort();
 const targets=ids.map(id=>[id,Object.keys(byList[id]?.wants||{}).sort(),[...new Set(Object.values(byList[id]?.cards||{}).filter(card=>card.quantity>0).map(card=>card.cardId))].sort()]);
 // Reuse metadata while only priorities/quantities/markers change. The pending
 // flag guarantees another query after new local wants have reached Supabase.
 return {ids,setIds,key:JSON.stringify([syncState.user?.id,targets,setIds,Boolean(syncState.pending),db.catalogueRevision])};
}
function scheduleSharedHunt(){
 if(!configured||!navigator.onLine||!syncState.user||document.body.dataset.tab!=='shop'||!chosen.size){
  if(sharedHuntPending){++sharedHuntGeneration;clearTimeout(sharedHuntTimer);sharedHuntKey='';sharedHuntPending=false}
  return;
 }
 const context=sharedHuntContext();if(context.key===sharedHuntKey)return;
 sharedHuntKey=context.key;const generation=++sharedHuntGeneration;clearTimeout(sharedHuntTimer);
 if(!context.ids.length){sharedHuntPending=false;$('huntLoadStatus').textContent='Include a list to search the catalogue.';return}
 sharedHuntPending=true;
 $('huntLoadStatus').textContent='Searching the shared catalogue…';
 sharedHuntTimer=setTimeout(()=>loadSharedHunt(context,generation),250);
}
async function loadSharedHunt(context,generation){
 const current=()=>generation===sharedHuntGeneration&&context.key===sharedHuntContext().key&&navigator.onLine;
 try{
  const index=await sharedCatalogueIndex();
  await refreshSavedMetadata(index);
  if(!current())return;
  if(!index.sets.length)throw Error('No sets imported yet. A catalogue administrator can import them under Profile.');
  const cards=await huntSharedCards(context.ids,context.setIds,message=>{if(current())$('huntLoadStatus').textContent=message},current);
  if(!cards||!current())return;
  sharedHuntLoadedKey=context.key;sharedHuntIds=new Set(cards.map(card=>card.id));
  db={...db,mode:'shared',updated:new Date().toISOString(),cards:[...new Map([...db.cards,...cards].map(card=>[card.id,card])).values()]};
  await storeDb(db);if(!current())return;sharedHuntPending=false;renderCards();renderExact();
  $('huntLoadStatus').textContent='Shared catalogue searched. Downloaded cards are available offline.';
 }catch(error){if(current()){sharedHuntPending=false;renderCards();$('huntLoadStatus').textContent='Showing saved cards. '+error.message+' Use View cards to retry.'}}
}
async function prepareHunt(){
 if(configured){sharedHuntKey='';scheduleSharedHunt();return}
 if(huntLoading||busy||!navigator.onLine)return;huntLoading=true;
 try{
  await prepareSearchIndex();const collections=Object.values(shoppingTargets({huntOnly:true}).byList),allWants=Object.assign({},...collections.map(collection=>collection.wants)),known=new Set(db.cards.map(card=>card.id));
  const exact=[...new Map(collections.flatMap(collection=>Object.values(collection.cards||{})).map(card=>[card.cardId,card])).values()].filter(card=>!known.has(card.cardId));
  const extra=[];let failed=0;
  await pool(exact,4,async target=>{try{extra.push(normalizeCard(await get('/cards/'+encodeURIComponent(target.cardId))))}catch{failed++}});
  db={...db,cards:[...new Map([...db.cards,...extra].map(card=>[card.id,card])).values()]};
  if(db.mode!=='full'){
   const data=await targetedUpdate(db,allWants,message=>{$('huntLoadStatus').textContent=message});
   db={...db,cards:[...new Map([...db.cards,...data.cards].map(card=>[card.id,card])).values()],sets:[...new Map([...db.sets,...data.sets].map(set=>[set.id,set])).values()],covered:[...new Set([...(db.covered||[]),...data.covered])]};failed+=data.failures?.length||0;
  }
  await storeDb(db);render();$('huntLoadStatus').textContent=failed?'Some card records could not download. Return to sets and view cards again to retry.':'Cards saved for offline hunting.';
 }catch(error){$('huntLoadStatus').textContent='Showing saved cards. Download could not finish: '+error.message}finally{huntLoading=false}
}
function editingAllowed(){return !configured||!!(sync?.canEdit?.()&&sync?.isReady?.())}
function validSearchContext(){return searchContext===activeWantsKey&&editingAllowed()}
let revisionRefresh=null;
async function refreshSavedMetadata(index){
 if(!configured||db.mode==='sample'||db.catalogueRevision===index.revision)return;
 if(revisionRefresh){await revisionRefresh;if(db.catalogueRevision===index.revision)return}
 const account=syncState.user?.id;
 const current=()=>account&&syncState.user?.id===account&&navigator.onLine;
 const job=(async()=>{
  const cards=await refreshSavedCards(db.cards,sharedCardsByIds,current);
  if(!cards||!current())return;
  db=mergeCatalogueMetadata(db,index,cards);sharedHuntKey='';await storeDb(db);render();
 })();
 revisionRefresh=job;try{await job}finally{if(revisionRefresh===job)revisionRefresh=null}
}
async function checkCatalogueRevision(){
 if(!configured||!syncState.user||!navigator.onLine||document.visibilityState!=='visible')return;
 try{await refreshSavedMetadata(await sharedCatalogueIndex())}catch(error){$('taskStatus').textContent='Saved cards remain available. Catalogue refresh failed: '+error.message}
}
setInterval(checkCatalogueRevision,60000);
async function prepareSearchIndex(){
 const index=await searchIndex();
 await refreshSavedMetadata(index);
 db={...db,mode:configured?'shared':db.mode==='sample'?'targeted':db.mode,cards:db.mode==='sample'?[]:db.cards,species:{...db.species,...index.species},sets:db.mode==='sample'?index.sets:[...new Map([...db.sets,...index.sets].map(set=>[set.id,set])).values()],catalogueRevision:index.revision??db.catalogueRevision};
 await storeDb(db);$('catalogSetOptions').innerHTML=index.sets.map(set=>`<option value="${esc(set.code)}">${esc(set.name)}</option>`).join('');fillSharedFilters(index);return index;
}
// Rarity groups and card types exist only in the shared catalogue, so the filters stay hidden without it.
function fillSharedFilters(index){
 const shown=configured&&Array.isArray(index.rarityTiers);$('exactSharedFilters').hidden=!shown;if(!shown)return;
 const fill=(id,any,rows)=>{const select=$(id),chosen=select.value;select.replaceChildren(new Option(any,''),...rows.map(row=>new Option(row.label,row.code)));if(rows.some(row=>row.code===chosen))select.value=chosen};
 fill('exactRaritySearch','Any rarity',index.rarityTiers);fill('exactKindSearch','Any card type',index.cardKinds);
}
function renderPokemonSearch(){
 const query=fold($('pokemonSearch').value),numeric=/^#?\d+$/.test($('pokemonSearch').value.trim()),dex=Number($('pokemonSearch').value.trim().replace(/^#/,''));
 const rows=Object.entries(db.species).filter(([id,label])=>query&&(numeric?Number(id)===dex:fold(label).includes(query))).slice(0,60);
 $('pokemonSearchResults').innerHTML=rows.map(([id,label])=>`<article class="pokemon-search-row">${img(sprite(id),label)}<div><strong>${esc(label)}</strong><small>#${pad(id)}${wants[id]?' · '+(wants[id]==='red'?'Need':'Upgrade')+' ×'+(wantQuantities[id]||1):''}</small></div><div class="button-row"><button class="primary" data-search-dex="${id}" data-priority="red">Need</button><button class="secondary" data-search-dex="${id}" data-priority="orange">Upgrade</button></div></article>`).join('');
 $('pokemonSearchStatus').textContent=indexLoading?'Loading the Pokémon index…':!query?'Search any Pokémon by name or National Pokédex number.':rows.length?`${rows.length} Pokémon shown.`:'No matching Pokémon in the available index. Connect to the internet to refresh it.';
}
function renderCardSearch(){
 const sets=new Map(db.sets.map(set=>[set.id,set]));
 $('exactSearchGrid').innerHTML=searchCards.map(card=>{const target=exactWants[exactKey(exactIdentity(card))];return `<article class="card">${card.image?img(imageDisplayUrl(card),card.name):'<div class="card-preview">No scan available</div>'}<h3>${esc(card.name)}</h3><div class="meta">${esc(sets.get(card.setId)?.name||card.setId)} · ${esc(sets.get(card.setId)?.code||card.setId)} #${esc(card.localId)}</div>${target?`<span class="status ${target.priority==='orange'?'upgrade':''}">${target.priority==='red'?'Need':'Upgrade'} ×${target.quantity}</span>`:''}<div class="button-row"><button class="primary" data-search-card="${esc(card.id)}" data-priority="red">Need</button><button class="secondary" data-search-card="${esc(card.id)}" data-priority="orange">Upgrade</button></div></article>`}).join('');
 $('moreExactSearch').hidden=searchOffset>=searchBriefs.length;
 $('moreExactSearch').disabled=searchBusy;
}
async function loadSearchPage(generation){
 const page=await cardSearchPage(searchBriefs,searchOffset);
 if(generation!==searchGeneration||!$('cardSearchDialog').open)return;
 searchOffset+=24;searchCards.push(...page);renderCardSearch();
 db={...db,cards:[...new Map([...db.cards,...page].map(card=>[card.id,card])).values()]};
 await storeDb(db);
 $('exactSearchStatus').textContent=searchCards.length?`${searchCards.length} cards shown${searchOffset<searchBriefs.length?' · more results available':''}. Choose Need or Upgrade.`:'No matching cards in the available catalogue. Try another Pokémon, set or card number.';
}
async function openSearch(kind){
 if(!editingAllowed()){notify('Select a collection you own before adding wants.',true);return}
 searchContext=activeWantsKey;const dialog=$(kind==='pokemon'?'pokemonSearchDialog':'cardSearchDialog');dialog.showModal();
 if(kind==='pokemon'){indexLoading=true;renderPokemonSearch()}
 try{await prepareSearchIndex();if(kind==='pokemon'){indexLoading=false;renderPokemonSearch()}}
 catch(error){indexLoading=false;if(kind==='pokemon'){renderPokemonSearch();$('pokemonSearchStatus').textContent='Using the saved Pokémon index. Online refresh failed: '+error.message}}
}
$('openPokemonSearch').onclick=()=>openSearch('pokemon');$('openCardSearch').onclick=()=>openSearch('card');
$('pokemonSearch').oninput=renderPokemonSearch;
document.querySelectorAll('[data-close-dialog]').forEach(button=>button.onclick=()=>$(button.dataset.closeDialog).close());
$('cardSearchDialog').addEventListener('close',()=>{searchGeneration++;searchBusy=false;$('runCatalogSearch').disabled=false});
$('catalogSearchForm').onsubmit=async event=>{
 event.preventDefault();if(searchBusy)return;
 const query={pokemon:$('exactCardSearch').value.trim(),set:$('exactSetSearch').value.trim(),number:$('exactNumberSearch').value.trim(),rarity:configured?$('exactRaritySearch').value:'',kind:configured?$('exactKindSearch').value:''};
 if(!query.pokemon&&!query.set&&!query.number&&!query.rarity&&!query.kind){$('exactSearchStatus').textContent='Enter a Pokémon, set, card number, rarity or card type first.';return}
 const generation=++searchGeneration;searchBusy=true;searchBriefs=[];searchCards=[];searchOffset=0;renderCardSearch();$('runCatalogSearch').disabled=true;$('exactSearchStatus').textContent='Searching the English card catalogue…';
 try{if(!navigator.onLine)throw Error('Online card search needs an internet connection. Your saved wants remain available offline.');const index=await prepareSearchIndex();const briefs=await searchCardBriefs(query,index);if(generation!==searchGeneration)return;searchBriefs=briefs;await loadSearchPage(generation)}
 catch(error){if(generation===searchGeneration)$('exactSearchStatus').textContent='Search could not finish. '+error.message}
 finally{if(generation===searchGeneration){searchBusy=false;$('runCatalogSearch').disabled=false;renderCardSearch()}}
};
$('moreExactSearch').onclick=async()=>{if(searchBusy)return;searchBusy=true;const generation=searchGeneration;renderCardSearch();try{await loadSearchPage(generation)}catch(error){if(generation===searchGeneration)$('exactSearchStatus').textContent='Could not load this page. Try Load more cards again. '+error.message}finally{if(generation===searchGeneration){searchBusy=false;renderCardSearch()}}};
document.addEventListener('change',event=>{const input=event.target.closest('[data-series]');if(!input)return;const group=groupSets(db.sets).find(series=>series.id===input.dataset.series);for(const set of group?.sets||[])input.checked?chosen.add(set.id):chosen.delete(set.id);limit=60;renderSets();renderCards()});
document.addEventListener('click',async event=>{
 const button=event.target.closest('[data-search-dex],[data-search-card]');if(!button)return;
 const message=button.dataset.searchDex?$('pokemonSearchStatus'):$('exactSearchStatus');
 if(!validSearchContext()){message.textContent='The active collection changed. Close this search and reopen it for the selected collection.';return}
 const priority=button.dataset.priority;
 if(button.dataset.searchDex){const dex=Number(button.dataset.searchDex);if(save({...wants,[dex]:priority})){renderPokemonSearch();message.textContent=`${name(dex)} saved as ${priority==='red'?'Need':'Upgrade'}.`}return}
 const card=searchCards.find(card=>card.id===button.dataset.searchCard);if(!card)return;
 try{
  button.disabled=true;const context=searchContext;
  db={...db,cards:[...new Map([...db.cards,card].map(item=>[item.id,item])).values()]};await storeDb(db);
  if(context!==activeWantsKey||!validSearchContext()){message.textContent='The active collection changed. Reopen search before adding this card.';return}
  if(setExact(exactIdentity(card),priority)){renderCardSearch();message.textContent=`${card.name} #${card.localId} saved as ${priority==='red'?'Need':'Upgrade'}.`;renderCards()}
 }catch(error){message.textContent='Could not save this card: '+error.message}finally{button.disabled=false}
});
function report(message,done,total){$('taskStatus').textContent=message;$('progress').hidden=false;if(total){$('progress').max=total;$('progress').value=done}else $('progress').removeAttribute('value')}
function task(active){busy=active;$('updateDb').disabled=active;$('cacheImages').disabled=active;if(!active)$('progress').hidden=true}
async function downloadSharedWants(){
 if(!syncState.user)throw Error('Sign in before downloading shared catalogue cards.');
 if(!navigator.onLine)throw Error('Connect to the internet to update your offline library.');
 const userId=syncState.user.id;
 clearCatalogueIndex();const index=await prepareSearchIndex();
 if(!index.sets.length)throw Error('No shared sets imported yet. A catalogue administrator can import them under Profile.');
 const ids=shoppingTargets().lists.map(list=>list.listId);
 if(!ids.length)throw Error('Create or join a list before downloading wanted cards.');
 const cards=await huntSharedCards(ids,null,message=>report(message,0,0),()=>syncState.user?.id===userId);
 if(!cards)throw Error('Account changed; download cancelled.');
 db={...db,mode:'shared',updated:new Date().toISOString(),cards:[...new Map([...db.cards,...cards].map(card=>[card.id,card])).values()]};
 await storeDb(db);render();report(`${cards.length.toLocaleString()} matching cards saved for offline use across ${ids.length} lists.`,1,1);
 notify('Offline catalogue updated from Supabase.');
}
$('updateDb').onclick=async()=>{if(busy)return;task(true);try{if(configured){await downloadSharedWants();return}const allWants=Object.assign({},...Object.values(shoppingTargets().byList).map(targets=>targets.wants));const data=await fullUpdate(allWants,report,db);if(data.mode==='targeted'&&db.mode==='full')throw Error('Full refresh unavailable. Keeping your existing full catalogue.');if(data.mode==='targeted'&&data.failures?.length){if(db.mode==='targeted'){const merged=new Map([...db.cards,...data.cards].map(c=>[c.id,c]));data.cards=[...merged.values()];data.covered=[...new Set([...db.covered,...data.covered])]} }const retained=new Map([...db.cards,...data.cards].map(card=>[card.id,card]));data.cards=[...retained.values()];const clean=physicalCatalogue(data);await storeDb(clean);db=clean;chosen=new Set([...chosen].filter(id=>db.sets.some(s=>s.id===id)));render();report(data.mode==='full'?'Full English card catalogue saved.':`Downloaded cards for ${data.covered.length} wanted Pokémon. ${data.failures?.length||0} failed; retry to refresh. Full catalogue unavailable.`,1,1);notify('Database saved on this device.')}catch(e){report('Download failed. Previous catalogue kept. '+e.message,1,1);notify('Database update failed: '+e.message,true)}finally{task(false);refreshStorage()}};
$('cacheImages').onclick=async()=>{if(busy)return;task(true);try{
 if(!('caches'in window))throw Error('Offline caching requires localhost or HTTPS.');
 if(configured)await downloadSharedWants();
 const targets=Object.values(shoppingTargets().byList),allWants=Object.assign({},...targets.map(target=>target.wants)),exactIds=new Set(targets.flatMap(target=>Object.values(target.cards||{}).map(card=>card.cardId)));
 const urls=[...new Set([...Object.keys(allWants).map(sprite),...db.sets.map(s=>s.symbol)].filter(Boolean))];
 const cards=db.cards.filter(c=>c.dexIds.some(n=>allWants[n])||exactIds.has(c.id));
 const jobs=[...urls.map(url=>({url})),...cards.map(card=>({card}))];let done=0,failed=0,missing=0;
 await pool(jobs,4,async job=>{try{
   const url=job.card?(await resolveCardImage(job.card,{refreshMetadata:!configured})).url:job.url;
   if(!job.card)await loadImage(url);
   if(!await saveVerifiedImage(url))throw Error('Could not store image');
 }catch(err){if(err instanceof MissingScanError)missing++;else failed++}finally{report(`Saving verified images ${++done}/${jobs.length}`,done,jobs.length)}});
 report(`Saved ${done-failed-missing} verified images; ${missing} scans not published; ${failed} could not download or cache.`,1,1);
 notify('Offline image download finished.');
 }catch(e){notify(e.message,true)}finally{task(false);refreshStorage()}};
$('print').onclick=async()=>{const ids=Object.keys(wants).map(Number).filter(n=>wants[n]==='red').sort((a,b)=>a-b).flatMap(n=>Array(wantQuantities[n]||1).fill(n));if(!ids.length)return;$('printArea').innerHTML=Array.from({length:Math.ceil(ids.length/9)},(_,i)=>`<div class="printSheet">${ids.slice(i*9,i*9+9).map(n=>`<div class="placeholder"><span>#${pad(n)}</span><img src="${safeUrl(sprite(n))}" alt=""><b>${esc(name(n))}</b></div>`).join('')}</div>`).join('');await Promise.race([Promise.all([...$('printArea').querySelectorAll('img')].map(i=>i.decode().catch(()=>{}))),new Promise(r=>setTimeout(r,6000))]);window.print()};
async function refreshStorage(){
 const info=$('storageStatus'),button=$('protectStorage');
 if(!navigator.storage?.persisted){info.textContent='Persistent storage is not supported in this browser.';button.disabled=true;return}
 try {
  const protectedData=await navigator.storage.persisted();
  const estimate=await navigator.storage.estimate?.();
  const size=estimate?.usage==null?'':(' · '+(estimate.usage/1048576).toFixed(1)+' MB stored for this site');
  info.textContent=(protectedData?'Offline data protected from automatic storage eviction':'Normal browser storage · may be cleared under storage pressure')+size;
  button.disabled=protectedData;
  button.textContent=protectedData?'Offline data protected':'Protect offline data';
 }catch{info.textContent='Could not check browser storage.'}
}
$('clearImages').onclick=async()=>{if(!confirm('Remove downloaded scans from this device? Your wants and catalogue metadata will stay saved.'))return;try{await clearSavedImages();await refreshStorage();notify('Downloaded images cleared. You can download them again when connected.')}catch(error){notify(error.message,true)}};
$('protectStorage').onclick=async()=>{try{
 const granted=await navigator.storage.persist();
 await refreshStorage();
 notify(granted?'Offline data protected against automatic eviction.':'Your browser did not grant persistent storage. Keep regular JSON backups.');
 }catch(e){notify('Unable to request persistent storage: '+e.message,true)}};
refreshStorage();
$('googleSignIn').onclick=async()=>{const button=$('googleSignIn'),label=button.textContent;button.disabled=true;button.textContent='Opening Google…';notify('Opening secure Google sign-in…');try{await signInWithGoogle()}catch(error){button.disabled=false;button.textContent=label;notify('Google sign-in could not start: '+error.message,true)}};
$('signOut').onclick=()=>sync&&sync.signOut().catch(error=>notify('Could not sign out: '+error.message,true));
$('syncRefresh').onclick=()=>sync&&sync.retry().then(()=>refreshSharing(true)).catch(error=>notify('Could not refresh lists: '+error.message,true));
$('catalogCollection').onchange=e=>sync&&sync.selectList(e.target.value).then(()=>{render();refreshSharing(true)}).catch(error=>notify('Could not switch collections: '+error.message,true));
$('openCreateList').onclick=()=>{$('createListDialog').querySelector('.dialog-notice').textContent='';$('createListDialog').showModal();$('newListName').focus()};
$('openListManager').onclick=()=>$('listManagerDialog').showModal();
function openEditList(){
 if(!sync?.canManageList())return;
 const dialog=$('editListDialog');dialog.dataset.listId=syncState.list.listId;
 $('listName').value=syncState.list.name;$('listMarker').value=syncState.list.marker;
 $('inviteEmail').value='';dialog.querySelector('.dialog-notice').textContent='';
 if(!dialog.open)dialog.showModal();refreshSharing(true);
}
$('openEditList').onclick=openEditList;
document.addEventListener('click',async event=>{const button=event.target.closest('[data-open-list]');if(!button||!sync)return;button.disabled=true;try{await sync.selectList(button.dataset.openList);openTab('catalog');refreshSharing(true)}catch(error){notify('Could not open list: '+error.message,true)}finally{button.disabled=false}});
$('createListForm').onsubmit=async event=>{
 event.preventDefault();const input=$('newListName'),markerInput=$('newListMarker'),name=input.value.trim(),marker=markerInput.value.trim().toUpperCase(),button=event.submitter;
 if(!name||!marker||!sync||button?.disabled)return;
 if(button)button.disabled=true;
 try{await sync.createList(name,marker);input.value='';markerInput.value='';$('createListDialog').close();openTab('catalog');openEditList();notify(`Created “${name}”. You can now invite others.`)}
 catch(error){notify('Could not create list: '+error.message,true)}
 finally{if(button)button.disabled=false}
};
$('listSettingsForm').onsubmit=async event=>{
 event.preventDefault();const name=$('listName').value.trim(),marker=$('listMarker').value.trim().toUpperCase(),button=event.submitter;
 if(!name||!marker||!sync||button?.disabled)return;
 if(button)button.disabled=true;
 try{await sync.renameList(name,marker);notify('List settings saved.');refreshSharing(true)}
 catch(error){notify('Could not save list settings: '+error.message,true)}
 finally{if(button)button.disabled=false}
};
$('inviteForm').onsubmit=e=>{e.preventDefault();const input=$('inviteEmail'),email=input.value.trim(),permission=$('invitePermission').value;if(!email||!sync)return;sync.inviteMember(email,permission).then(result=>{input.value='';notify(result?.status==='member'?`${result.email} now has access.`:`Invitation saved for ${result?.email||email}. Ask them to open the app and sign in.`);refreshSharing(true)}).catch(error=>notify('Could not invite that account: '+error.message,true))};
$('mergeToShared').onclick=()=>sync?.resolveFirstConnect('merge').catch(error=>notify('Could not merge wants: '+error.message,true));
$('useShared').onclick=()=>sync?.resolveFirstConnect('shared').catch(error=>notify('Could not load shared wants: '+error.message,true));
$('exportPending').onclick=()=>{if(syncState.user&&syncState.list)downloadJson(sync.pendingExport(),'pokedex-hunt-pending.json')};
$('discardPending').onclick=()=>{if(syncState.user&&syncState.list&&confirm('Discard all unsent edits for the selected list? Export them first if you need a recovery copy.'))try{sync.discardPending()}catch(error){notify(error.message,true)}};
$('downloadRecovery').onclick=()=>{const backup=sync?.latestBackup?.();if(backup)downloadJson(backup.collection||backup.wants,`pokedex-hunt-recovery-${backup.createdAt.slice(0,10)}.json`)};
document.addEventListener('click',e=>{const button=e.target.closest('button');if(!button)return;const memberId=button.dataset.removeMember,inviteId=button.dataset.cancelInvite;if(memberId){if(!confirm('Remove this person from the private list? The final owner cannot be removed.'))return;sync?.removeMember(memberId).then(()=>{notify('List access removed.');return memberId===syncState.user?.id?sync.retry():refreshSharing(true)}).catch(error=>notify('Could not remove access: '+error.message,true))}else if(inviteId){sync?.cancelInvite(inviteId).then(()=>{notify('Invitation cancelled.');refreshSharing(true)}).catch(error=>notify('Could not cancel invitation: '+error.message,true))}});
document.addEventListener('change',e=>{const select=e.target.closest('[data-member-permission]');if(!select)return;const userId=select.dataset.memberPermission,permission=select.value;if(!confirm(`Change this member to ${permission==='owner'?'an owner':'view only'}? The final owner cannot be downgraded.`)){refreshSharing(true);return}sync?.setMemberPermission(userId,permission).then(()=>{notify('Member access updated.');return userId===syncState.user?.id?sync.retry():refreshSharing(true)}).catch(error=>{notify('Could not change access: '+error.message,true);refreshSharing(true)})});
function refreshSharing(force=false){return sharingLoader.refresh(force)}

function clearAccountUi(){
 for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();
 searchGeneration++;searchContext=null;searchBriefs=[];searchCards=[];searchOffset=0;searchBusy=false;
 sharedHuntGeneration++;clearTimeout(sharedHuntTimer);sharedHuntKey='';sharedHuntLoadedKey='';sharedHuntIds=new Set();sharedHuntPending=false;
 clearCatalogueIndex();sharingLoader.clear();
 for(const id of ['inviteEmail','listName','listMarker','newListName','newListMarker','wantSearch','exactWantSearch','pokemonSearch','exactCardSearch','exactSetSearch','exactNumberSearch'])$(id).value='';
 $('addForm').reset();$('huntFoundDescription').textContent='';$('huntFoundStatus').textContent='';
 $('huntFoundChoices').replaceChildren();$('exactSearchGrid').replaceChildren();$('pokemonSearchResults').replaceChildren();
 $('authName').textContent='';$('authEmail').textContent='';$('authAvatar').removeAttribute('src');
 clearTimeout(noticeTimer);$('notice').textContent='';
}
async function initializeSync(){
 if(!isSupabaseConfigured()){renderSync();return}if(sync||syncStarting)return;syncStarting=true;
 try{
  await serviceWorkerReady;
  sync=await createSyncEngine({storage:localStorage,getLocalWants:()=>wants,writeLocalWants:(next,quantities)=>save(next,{queue:false,quantities:quantities||wantQuantities}),getLocalQuantities:()=>wantQuantities,getLocalExactWants:()=>exactWants,writeLocalExactWants:saveExact,onContextChange:switchWantsContext,onOverview:overview=>{shoppingOverview=overview;renderCards()},onState:state=>{if(syncState.user?.id!==state.user?.id)clearAccountUi();syncState=state;features.ensure(state.user?.id);socialFinds.setUser(state.user);testAccounts.setUser(state.user);renderSync();renderCards();refreshCatalogueAdmin(state.user);refreshCatalogDatabaseAdmin(state.user);refreshSharing()},onFirstConnect:()=>renderSync(),online:()=>navigator.onLine});
  await sync.start();renderSync();
 }catch(error){sync=null;syncState={mode:'error',message:`Private sync could not start. ${error.message}`};renderSync()}finally{syncStarting=false}
}
window.addEventListener('storage',event=>{if(event.key?.startsWith('dex-hunt-sync-v2:'))sync?.storageChanged().catch(error=>notify(error.message,true))});
window.addEventListener('online',()=>{sharedHuntKey='';clearCatalogueIndex();render();sync?sync.retry():initializeSync()});window.addEventListener('offline',()=>{render();sync?.refresh()});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){sync?.retry().catch(error=>notify(error.message,true));checkCatalogueRevision()}});
const serviceWorkerReady='serviceWorker'in navigator?navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(()=>navigator.serviceWorker.ready).catch(e=>{notify('Offline app shell could not be enabled: '+e.message,true)}):Promise.resolve();
render();initializeSync();applyRoute();if(!ROUTE.test(location.hash))openTab('database');loadDb().then(saved=>{if(saved?.sets&&saved?.cards){db=physicalCatalogue(saved);render();storeDb(db).catch(()=>{})}}).catch(e=>notify('Could not load the saved catalogue: '+e.message,true));
