import {pad,sprite,parseNumbers,applyWants,decodeBackup,encodeBackup,mergeWants,matches,sortResults,physicalCatalogue,groupSets,setSeriesCode} from './model.js?v=0.5.0';
import {demo} from './demo.js';
import {loadDb,storeDb,fullUpdate,targetedUpdate,pool} from './database.js?v=0.5.0';
import {resolveCardImage,loadImage,saveVerifiedImage,MissingScanError,createImageQueue} from './images.js?v=0.5.0';
import {createSyncEngine,isSupabaseConfigured,signInWithGoogle} from './supabase-sync.js?v=0.5.0';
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
if(activeWantsKey){wants=readWants(activeWantsKey)||{};const extras=readExtras(activeExtrasKey);wantQuantities=extras?.quantities||{};exactWants=extras?.cards||{};normalizeExtras()}
function switchWantsContext(context){
 if(!configured)return;
 if(!context?.user||!context?.list){activeWantsKey=null;activeExtrasKey=null;wants={};wantQuantities={};exactWants={};limit=60;render();return}
 const contextId=`${context.user.id}:${context.list.listId}`,nextKey=`${key}:${contextId}`,nextExtrasKey=nextKey+':extras';
 let next=readWants(nextKey);
 if(!next){
  const claimed=localStorage.getItem(legacyClaimKey),legacy=readWants(key);
  if(legacy&&Object.keys(legacy).length&&(!claimed||claimed===contextId)){
   next=legacy;localStorage.setItem(legacyClaimKey,contextId);localStorage.setItem(nextKey,JSON.stringify(encodeBackup(next)));
  }
 }
 let extras=readExtras(nextExtrasKey);if(!extras&&localStorage.getItem(legacyClaimKey)===contextId){extras=readExtras(key+':extras');if(extras)localStorage.setItem(nextExtrasKey,JSON.stringify(extras))}activeWantsKey=nextKey;activeExtrasKey=nextExtrasKey;wants=next||{};wantQuantities=extras?.quantities||{};exactWants=extras?.cards||{};normalizeExtras();limit=60;render();
}
let db=physicalCatalogue(demo),chosen=new Set(),limit=60,exactSearchLimit=40,busy=false,noticeTimer,sync=null,syncStarting=false,sharingRows=[],sharingLoading=false,shoppingOverview={lists:[],byList:{}},syncState={mode:configured?'connecting':'local-only',message:configured?'Preparing private-list sign-in…':'Local-only mode. Add the public Supabase configuration to enable family sync.'};
const name=n=>db.species[n]||`Pokémon #${pad(n)}`;
const status=p=>`<span class="status ${p==='orange'?'upgrade':''}">${p==='red'?'Missing':'Upgrade'}</span>`;
const exactStatus=p=>`<span class="status ${p==='orange'?'upgrade':''}">${p==='red'?'Need':'Upgrade'}</span>`;
const empty=s=>`<div class="empty">${esc(s)}</div>`;
const img=(url,alt,cls='')=>`<img class="${cls}" src="${safeUrl(url)}" alt="${esc(alt)}" loading="lazy" decoding="async">`;
function notify(msg,error=false){clearTimeout(noticeTimer);$('notice').textContent=msg;$('notice').classList.toggle('error',error);if(!error)noticeTimer=setTimeout(()=>$('notice').textContent='',6500)}
function save(next,{queue=true,quantities=wantQuantities}={}){try{if(!activeWantsKey){if(queue)notify('Sign in and select a private list before editing wants.',true);return false}if(queue&&configured&&!sync?.canEdit?.()){notify('This list is view only.',true);return false}const previous=wants;localStorage.setItem(activeWantsKey,JSON.stringify(encodeBackup(next)));wants=next;wantQuantities={...quantities};normalizeExtras();persistExtras();limit=60;render();if(queue)sync?.localChanged(previous,next);return true}catch(e){notify('Could not save your list: '+e.message,true);return false}}
function saveExact(next){exactWants={...next};persistExtras();limit=60;render();return true}
function openTab(tab){document.body.dataset.tab=tab;document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.tab===tab)));document.querySelectorAll('.view').forEach(s=>s.hidden=s.id!==tab);render()}
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>openTab(b.dataset.tab));
function renderWants(){const q=$('wantSearch').value.trim().toLowerCase(),f=$('wantFilter').value;const rows=Object.keys(wants).map(Number).filter(n=>(f==='all'||wants[n]===f)&&(!q||[name(n),String(n),'#'+pad(n),pad(n)].some(v=>v.toLowerCase().includes(q)))).sort((a,b)=>(wants[a]==='red'?0:1)-(wants[b]==='red'?0:1)||a-b);
 $('wantGrid').innerHTML=rows.length?rows.map(n=>{const quantity=wantQuantities[n]||1;return `<article class="want ${wants[n]==='orange'?'orangeborder':''}"><span class="number">#${pad(n)}</span>${img(sprite(n),name(n))}<h3>${esc(name(n))}</h3><div class="target-badges">${status(wants[n])}<span class="quantity">×${quantity}</span></div><div class="actions"><button class="secondary" data-move="${n}">${wants[n]==='red'?'To upgrade':'To missing'}</button><button class="secondary" data-more-species="${n}">Need another</button><button class="primary" data-done="${n}">${quantity>1?'Found one':'Collected'}</button></div></article>`}).join(''):empty(Object.keys(wants).length?'No Pokémon match the filter.':configured&&!syncState?.user?'Sign in under Manage & offline to open your private list.':'No wants yet. Open Manage & offline to add your Pokédex numbers.');
 $('print').disabled=!Object.values(wants).includes('red');
}
const exactIdentity=card=>({cardId:card.id||card.cardId,setId:card.setId,collectorNumber:String(card.localId??card.collectorNumber),cardName:card.name||card.cardName,language:String(card.language||'en').toLowerCase(),variant:String(card.variant||'standard').toLowerCase()});
const exactKey=card=>`${card.cardId||card.id}\u001f${card.language||'en'}\u001f${card.variant||'standard'}`;
function renderExact(){
 const query=$('exactWantSearch').value.trim().toLowerCase(),filter=$('exactWantFilter').value,setMap=new Map(db.sets.map(set=>[set.id,set])),cardMap=new Map(db.cards.map(card=>[card.id,card]));
 const rows=Object.entries(exactWants).map(([key,card])=>({key,...card})).filter(card=>card.quantity>0&&(filter==='all'||card.priority===filter)&&(!query||[card.cardName,card.cardId,card.setId,card.collectorNumber].some(value=>String(value).toLowerCase().includes(query)))).sort((a,b)=>(a.priority==='red'?0:1)-(b.priority==='red'?0:1)||a.setId.localeCompare(b.setId)||a.collectorNumber.localeCompare(b.collectorNumber,undefined,{numeric:true}));
 $('exactWantGrid').innerHTML=rows.length?rows.map(card=>{const catalogue=cardMap.get(card.cardId),set=setMap.get(card.setId),encoded=encodeURIComponent(card.key);return `<article class="card exact-card ${card.priority==='orange'?'orangeborder':''}">${catalogue?.image?img(catalogue.image,card.cardName):'<div class="card-preview"><span class="image-note">Image available after catalogue refresh</span></div>'}<h3>${esc(card.cardName)}</h3><div class="meta">${esc(set?.code||card.setId)} · #${esc(card.collectorNumber)} · ${esc(card.language.toUpperCase())}${card.variant!=='standard'?' · '+esc(card.variant):''}</div><div class="target-badges">${exactStatus(card.priority)}<span class="quantity">×${card.quantity}</span></div><div class="quantity-actions"><button class="secondary" data-move-exact="${encoded}">${card.priority==='red'?'To upgrade':'To needed'}</button><button class="secondary" data-more-exact="${encoded}">Need another</button><button class="primary" data-found-exact="${encoded}">${card.quantity>1?'Found one':'Collected'}</button></div></article>`}).join(''):empty(Object.keys(exactWants).length?'No exact cards match the filter.':'No exact card wants yet. Search the downloaded catalogue below.');
 const search=$('exactCardSearch').value.trim().toLowerCase();let matches=[];
 if(search.length>=2)matches=db.cards.filter(card=>{const set=setMap.get(card.setId);return [card.name,card.id,card.localId,set?.name,set?.code,card.setId].some(value=>String(value||'').toLowerCase().includes(search))});
 $('exactSearchStatus').textContent=search.length<2?'Enter at least two characters.':`${matches.length} matching card${matches.length===1?'':'s'} in the downloaded catalogue.`;
 $('exactSearchGrid').innerHTML=matches.slice(0,exactSearchLimit).map(card=>{const set=setMap.get(card.setId),identity=exactIdentity(card),existing=exactWants[exactKey(identity)];return `<article class="card">${card.image?img(card.image,card.name):'<div class="card-preview"><span class="image-note">No scan cached</span></div>'}<h3>${esc(card.name)}</h3><div class="meta">${esc(set?.code||card.setId)} · #${esc(card.localId)} · ${esc(card.rarity)}</div><button class="${existing?'secondary':'primary'}" data-add-exact="${esc(card.id)}">${existing?`Wanted ×${existing.quantity} · add another`:'Add exact card'}</button></article>`}).join('');
 $('moreExactSearch').hidden=matches.length<=exactSearchLimit;
}
const eraOpen=new Map();let previousSetQuery='';
function renderSets(){
 const q=$('setSearch').value.trim();
 if(!previousSetQuery)for(const group of $('setList').querySelectorAll('details[data-era]'))eraOpen.set(group.dataset.era,group.open);
 const groups=groupSets(db.sets,q);
 $('setList').innerHTML=groups.length?groups.map((g,i)=>{
   const count=g.sets.filter(s=>chosen.has(s.id)).length;
   const open=!!q||(eraOpen.has(g.id)?eraOpen.get(g.id):i===0||count>0);
   return `<details class="era-group" data-era="${esc(g.id)}" ${open?'open':''}><summary><span class="era-name">${esc(g.name)} <span class="era-code">${esc(g.id.toUpperCase())}</span></span><span class="era-summary">${count?count+' selected · ':''}${g.sets.length} sets</span></summary><div class="era-setgrid">${g.sets.map(s=>`<button class="set" data-set="${esc(s.id)}" aria-pressed="${chosen.has(s.id)}" title="Set ID: ${esc(s.id)}">${s.symbol?img(s.symbol,''):'<span class="pill">TCG</span>'}<span class="set-text"><b>${esc(s.code)}${setSeriesCode(s)!==String(s.code).toUpperCase()?` <span class="series-code">${esc(setSeriesCode(s))}</span>`:''}</b>${esc(s.name)}</span></button>`).join('')}</div></details>`;
 }).join(''):empty('No matching sets.');
 previousSetQuery=q;
 $('selectedSets').innerHTML=db.sets.filter(s=>chosen.has(s.id)).map(s=>`<button class="chip" data-set="${esc(s.id)}">${esc(s.code)} · ${esc(setSeriesCode(s))} · ${esc(s.name)} ×</button>`).join('');
}
function updateShopSummary(){
 const matched=results(),counts={total:matched.length,red:matched.filter(card=>card.priority==='red').length,orange:matched.filter(card=>card.priority==='orange').length};
 $('selectedCardCount').textContent=counts.total+' card'+(counts.total===1?'':'s');
 $('selectedSetCount').textContent=chosen.size+' set'+(chosen.size===1?'':'s')+' selected';
 $('selectedRedCount').textContent=counts.red;
 $('selectedOrangeCount').textContent=counts.orange;
 $('viewCards').textContent='View '+counts.total+' card'+(counts.total===1?'':'s')+' →';
 $('viewCards').disabled=chosen.size===0;
 $('resultSetsSummary').textContent=chosen.size+' selected set'+(chosen.size===1?'':'s');
}
const mobileShop=matchMedia('(max-width: 760px)');
function setShopStep(step){
 $('shop').dataset.step=step;
 if(step==='sets'&&mobileShop.matches){$('setList').hidden=false;$('setToggle').textContent='Hide sets';$('setToggle').setAttribute('aria-expanded','true')}
 if(mobileShop.matches){window.scrollTo({top:0,behavior:'instant'});}
 if(step==='cards')renderCards();
}
$('viewCards').onclick=()=>{if(chosen.size)setShopStep('cards')};
$('backToSets').onclick=()=>setShopStep('sets');
const onShopLayoutChange=()=>{if(mobileShop.matches&&$('shop').dataset.step==='sets'){$('setList').hidden=false;$('setToggle').textContent='Hide sets';$('setToggle').setAttribute('aria-expanded','true')}};
if(mobileShop.addEventListener)mobileShop.addEventListener('change',onShopLayoutChange);else mobileShop.addListener?.(onShopLayoutChange);
function exactMatchesFilters(card,target){
 if(!target||!chosen.has(card.setId))return false;const priority=$('shopPriority').value;if(priority!=='all'&&target.priority!==priority)return false;const rarity=$('rarityFilter').value,rar=String(card.rarity||'').toLowerCase();if(rarity==='bulk'&&!['common','uncommon'].includes(rar))return false;if(rarity==='standard'&&!['common','uncommon','rare','rare holo','holo rare'].includes(rar))return false;const query=$('cardSearch').value.trim().toLowerCase();return !query||[card.name,card.localId,card.id,card.setId].some(value=>String(value).toLowerCase().includes(query));
}
function shoppingTargets(){
 const activeId=syncState.list?.listId||'local',fallback={listId:activeId,name:syncState.list?.name||'My list',marker:syncState.list?.marker||'ME',permission:syncState.list?.permission||'owner'};
 const lists=shoppingOverview.lists.length?shoppingOverview.lists:[fallback],byList={...shoppingOverview.byList};
 byList[activeId]={wants,quantities:wantQuantities,cards:exactWants};
 return {lists:lists.some(list=>list.listId===activeId)?lists:[fallback,...lists],byList,activeId};
}
function results(){
 const {lists,byList,activeId}=shoppingTargets();
 return db.cards.map(card=>{
  const markers=[];let activeSpecies=null,activeExact=null;
  for(const list of lists){const targets=byList[list.listId]||{wants:{},quantities:{},cards:{}},species=matches(card,targets.wants||{},chosen,$('rarityFilter').value,$('shopPriority').value,$('cardSearch').value),exact=targets.cards?.[exactKey(exactIdentity(card))],exactMatch=exactMatchesFilters(card,exact)?exact:null;
   if(species){const quantity=species.matched.reduce((sum,dex)=>sum+(targets.quantities?.[dex]||1),0);markers.push({list,shape:'circle',priority:species.priority,quantity,matched:species.matched});if(list.listId===activeId)activeSpecies=species}
   if(exactMatch){markers.push({list,shape:'square',priority:exactMatch.priority,quantity:exactMatch.quantity});if(list.listId===activeId)activeExact=exactMatch}
  }
  if(!markers.length)return null;markers.sort((a,b)=>(a.list.permission==='viewer')-(b.list.permission==='viewer')||a.list.name.localeCompare(b.list.name));
  return {...card,markers,matched:activeSpecies?.matched||[],speciesPriority:activeSpecies?.priority||null,exactTarget:activeExact,ownedMatch:markers.some(marker=>marker.list.permission!=='viewer'),priority:markers.some(marker=>marker.priority==='red')?'red':'orange'};
 }).filter(Boolean).sort((a,b)=>Number(b.ownedMatch)-Number(a.ownedMatch)||sortResults(a,b));
}
function targetMarkers(card){return `<div class="list-target-markers">${card.markers.map(marker=>{const viewer=marker.list.permission==='viewer',kind=marker.shape==='circle'?'Pokémon target':'Exact-card target',quantity=marker.quantity>1?`<span class="marker-quantity">×${marker.quantity}</span>`:'';return `<span class="list-target-marker ${marker.shape} ${marker.priority}${viewer?' viewer':''}" title="${esc(marker.list.name)} · ${kind} · ${marker.priority==='red'?'Need':'Upgrade'} ×${marker.quantity}${viewer?' · view only':''}" aria-label="${esc(marker.list.name)}: ${kind}, ${marker.priority==='red'?'need':'upgrade'}, quantity ${marker.quantity}${viewer?', view only':''}">${esc(marker.list.marker||'?')}${quantity}</span>`}).join('')}</div>`}
const queueImage=createImageQueue(4);
async function showCardImage(box){
 if(!box.card||box.dataset.loading)return;
 box.dataset.loading='true';
 try{
   const result=await queueImage(()=>resolveCardImage(box.card),()=>box.isConnected);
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
function renderCards(){updateShopSummary();const rows=results(),setMap=new Map(db.sets.map(s=>[s.id,s]));let missing=Object.keys(wants).filter(n=>db.mode==='targeted'&&!db.covered.includes(Number(n))).length;
 const info=db.mode==='sample'?'Sample catalogue only — download the database in Manage & offline.':missing?`${missing} wants not downloaded yet — update the database.`:'';
 $('resultCount').textContent=(chosen.size?`${rows.length} matching cards · ${chosen.size} selected set${chosen.size===1?'':'s'}`:'Select one or more sets to see cards.')+(info?' · '+info:'');
 $('cardGrid').innerHTML=rows.length?rows.slice(0,limit).map(c=>{const s=setMap.get(c.setId)||{},exactEncoded=c.exactTarget?encodeURIComponent(exactKey(c.exactTarget)):'',editable=sync?.canEdit?.()??true;return `<article class="card ${c.priority==='orange'?'orangeborder':''}">${targetMarkers(c)}<div class="card-preview" data-image-id="${esc(c.id)}" aria-label="${esc(c.name)} card image"><span class="image-note">Loading card image…</span></div><h3>${esc(c.name)}</h3><div class="meta">${esc(s.code||c.setId)} · ${esc(c.localId)}${s.official?'/'+s.official:''} · ${esc(c.rarity)}</div>${c.matched.length?`<div class="meta">Selected list: ${c.matched.map(n=>'#'+pad(n)+' '+esc(name(n))).join(', ')}</div>`:''}${editable&&c.matched.length?`<button class="primary" data-card="${esc(c.id)}">Found for selected list</button>`:''}${editable?(c.exactTarget?`<button class="primary" data-shop-found-exact="${exactEncoded}">Found exact copy</button>`:`<button class="secondary" data-add-exact="${esc(c.id)}">Track exact printing</button>`):''}</article>`}).join(''):empty(!chosen.size?'Choose a set above.':shoppingTargets().lists.length?'No matching cards across your accessible lists.':db.mode==='sample'?'No matching sample cards. Download the full English catalogue.':'No matching cards in the downloaded data for these filters.');
 $('more').hidden=rows.length<=limit;
 if(previewObserver)previewObserver.disconnect();
 const cards=new Map(rows.slice(0,limit).map(c=>[c.id,c]));
 for(const box of $('cardGrid').querySelectorAll('[data-image-id]')){
   box.card=cards.get(box.dataset.imageId);
   if(previewObserver)previewObserver.observe(box);else showCardImage(box);
 }

}
function renderSync(){
 const state=syncState||{},connected=!!state.list,signedIn=!!state.user,decision=state.mode==='needs-import',owner=state.list?.permission==='owner';
 $('syncPanel').dataset.state=state.mode||'local-only';
 $('syncStatus').textContent=state.message||(configured?'Private-list sync is ready.':'Local-only mode. Add the public Supabase configuration to enable family sync.');
 $('googleSignIn').hidden=!configured||signedIn;$('signOut').hidden=!signedIn;$('syncRefresh').hidden=!signedIn||decision;
 $('authAccount').hidden=!signedIn;
 if(signedIn){
  const metadata=state.user.user_metadata||{};$('authName').textContent=metadata.full_name||metadata.name||state.user.email||'Signed in';$('authEmail').textContent=state.user.email||'';
  const avatar=metadata.avatar_url||metadata.picture;$('authAvatar').hidden=!avatar;if(avatar)$('authAvatar').src=trustedUrl(avatar);
 }
 const memberships=state.memberships||[];$('listControls').hidden=!connected;$('createListForm').hidden=!signedIn;
 if(connected){
  $('listSelect').innerHTML=memberships.map(item=>`<option value="${esc(item.listId)}" ${item.listId===state.list.listId?'selected':''}>[${esc(item.marker)}] ${esc(item.name)}${item.permission==='viewer'?' (view only)':''}</option>`).join('');
  $('listSelect').disabled=memberships.length<2;$('syncIdentity').textContent=`${state.list.permission==='owner'?'Owner':'View only'} · only invited members can access this list`;
 }
 $('listSettingsForm').hidden=!owner||decision;
 if(owner){if(document.activeElement!==$('listName'))$('listName').value=state.list.name||'';if(document.activeElement!==$('listMarker'))$('listMarker').value=state.list.marker||''}
 $('sharingPanel').hidden=!owner||decision;
 if(owner){
  $('sharingList').innerHTML=sharingLoading?'<p class="muted">Loading members…</p>':sharingRows.length?sharingRows.map(row=>row.entry_type==='invite'?`<div class="sharing-entry"><span><strong>${esc(row.display_name||row.email)}</strong><small>${esc(row.email)}</small></span><i class="permission">Pending ${esc(row.permission)}</i><button class="secondary" type="button" data-cancel-invite="${esc(row.entry_id)}">Cancel invite</button></div>`:`<div class="sharing-entry"><span><strong>${esc(row.display_name||row.email)}</strong><small>${esc(row.email)}</small></span><select class="member-permission" data-member-permission="${esc(row.entry_id)}" aria-label="Access for ${esc(row.display_name||row.email)}"><option value="owner" ${row.permission==='owner'||row.permission==='editor'?'selected':''}>Owner</option><option value="viewer" ${row.permission==='viewer'?'selected':''}>View only</option></select><button class="secondary" type="button" data-remove-member="${esc(row.entry_id)}">Remove</button></div>`).join(''):'<p class="muted">Only you have access.</p>';
 }
 $('syncDecision').hidden=!decision;
 if(decision&&state.preview){
  const p=state.preview;$('syncCounts').textContent=`This device: ${p.localCount} Pokémon + ${p.localExactCount||0} exact · Shared: ${p.sharedCount} Pokémon + ${p.sharedExactCount||0} exact · After species merge: ${p.mergedCount}`;
  $('syncPreview').textContent=p.collisions?`${p.collisions} priority collision${p.collisions===1?'':'s'}: red missing wins (${p.localRedWins} from this device, ${p.sharedRedWins} from shared). ${p.added} device-only want${p.added===1?'':'s'} would be added.`:`No priority collisions. ${p.added} device-only want${p.added===1?'':'s'} would be added.`;
 }
 const backup=sync?.latestBackup?.();$('downloadRecovery').hidden=!backup;
 $('connection').textContent=!navigator.onLine?'Offline':state.pending?`${state.pending} pending`:signedIn?'Private':'Local';
}
function render(){const species=Object.keys(wants);$('redCount').textContent=species.filter(dex=>wants[dex]==='red').reduce((total,dex)=>total+(wantQuantities[dex]||1),0);$('orangeCount').textContent=species.filter(dex=>wants[dex]==='orange').reduce((total,dex)=>total+(wantQuantities[dex]||1),0);$('dbStatus').textContent=db.mode==='sample'?'Sample catalogue · not complete':`${db.mode==='full'?'Full English catalogue downloaded':'Catalogue for downloaded wants only'} · ${db.sets.length} sets · ${db.cards.length.toLocaleString()} Pokémon cards · ${db.updated?new Date(db.updated).toLocaleString():''}`;renderWants();renderExact();renderSets();renderCards();renderSync();const readOnly=configured&&!sync?.canEdit?.();document.querySelectorAll('[data-move],[data-done],[data-more-species],[data-move-exact],[data-more-exact],[data-found-exact],[data-shop-found-exact],[data-add-exact],[data-card],#addForm textarea,#addForm button,#importMode,#importFile,#demo').forEach(element=>element.disabled=readOnly)}
for(const id of ['wantSearch','wantFilter'])$(id).addEventListener('input',renderWants);
$('exactWantSearch').addEventListener('input',renderExact);$('exactWantFilter').addEventListener('input',renderExact);$('exactCardSearch').addEventListener('input',()=>{exactSearchLimit=40;renderExact()});$('exactAddPriority').addEventListener('input',renderExact);$('moreExactSearch').onclick=()=>{exactSearchLimit+=40;renderExact()};
$('setSearch').addEventListener('input',renderSets);for(const id of ['cardSearch','rarityFilter','shopPriority'])$(id).addEventListener('input',()=>{limit=60;renderCards()});
$('clearSets').onclick=()=>{chosen.clear();limit=60;renderSets();renderCards()};
$('setToggle').onclick=()=>{$('setList').hidden=!$('setList').hidden;$('setToggle').textContent=$('setList').hidden?'Show sets':'Hide sets';$('setToggle').setAttribute('aria-expanded',String(!$('setList').hidden))};
$('more').onclick=()=>{limit+=60;renderCards()};
function showFound(ids){const dialog=$('foundDialog');$('foundText').textContent='Select which Pokémon this physical card satisfies. Exact-card wants are kept separate.';$('foundChoices').innerHTML=ids.map(n=>`<p><strong>#${pad(n)} ${esc(name(n))}</strong> <span class="quantity">×${wantQuantities[n]||1}</span></p><button class="primary" type="button" data-done="${n}">${(wantQuantities[n]||1)>1?'Found one copy':'Mark collected'}</button>${wants[n]==='red'?`<button class="secondary" type="button" data-move="${n}">Move to upgrade instead</button>`:''}`).join('');dialog.showModal()}
function requireSyncMethod(method){if(typeof sync?.[method]==='function')return true;notify('This device is still using an older app version. Refresh or reopen Pokédex Hunt, then try again.',true);return false}
function adjustSpecies(dex,delta){const priority=wants[dex]||'red';if(configured)return requireSyncMethod('adjustSpeciesQuantity')&&sync.adjustSpeciesQuantity(Number(dex),delta,priority);const nextQuantity=Math.min(999,Math.max(0,(wantQuantities[dex]||0)+delta)),nextWants={...wants},nextQuantities={...wantQuantities};if(nextQuantity){nextWants[dex]=priority;nextQuantities[dex]=nextQuantity}else{delete nextWants[dex];delete nextQuantities[dex]}return save(nextWants,{queue:false,quantities:nextQuantities})}
function setExact(card,priority){if(configured)return requireSyncMethod('setExactCard')&&sync.setExactCard(card,priority);const key=exactKey(card),existing=exactWants[key];return saveExact({...exactWants,[key]:{...card,priority,quantity:existing?.quantity||1}})}
function adjustExact(card,delta){if(configured)return requireSyncMethod('adjustExactQuantity')&&sync.adjustExactQuantity(card,delta,card.priority);const key=exactKey(card),next={...exactWants},quantity=Math.min(999,Math.max(0,(card.quantity||0)+delta));if(quantity)next[key]={...card,quantity};else delete next[key];return saveExact(next)}
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.dataset.set){chosen.has(b.dataset.set)?chosen.delete(b.dataset.set):chosen.add(b.dataset.set);limit=60;renderSets();renderCards();return}
 if(b.dataset.card){const row=results().find(c=>c.id===b.dataset.card);if(row)showFound(row.matched);return}
 if(b.dataset.move){const n=b.dataset.move;if(save({...wants,[n]:wants[n]==='red'?'orange':'red'})){if($('foundDialog').open)$('foundDialog').close();notify('Priority updated.')}return}
 if(b.dataset.moreSpecies){const n=Number(b.dataset.moreSpecies),before=wantQuantities[n]||1;if(adjustSpecies(n,1))notify(`Now looking for ${before+1} copies of #${pad(n)}.`);return}
 if(b.dataset.done){const n=Number(b.dataset.done);if(!$('foundDialog').open){showFound([n]);return}const before=wantQuantities[n]||1;if(adjustSpecies(n,-1)){$('foundDialog').close();notify(before>1?`Found one #${pad(n)}. ${before-1} still needed.`:`#${pad(n)} marked collected!`)}return}
 if(b.dataset.shopFoundExact){const card=exactWants[decodeURIComponent(b.dataset.shopFoundExact)];if(card&&adjustExact(card,-1))notify(card.quantity>1?`Found one exact ${card.cardName}. ${card.quantity-1} still needed.`:`Exact ${card.cardName} marked collected.`);return}
 if(b.dataset.addExact){const catalogue=db.cards.find(card=>card.id===b.dataset.addExact);if(!catalogue)return;const card=exactIdentity(catalogue),existing=exactWants[exactKey(card)];if(existing){if(adjustExact(existing,1))notify(`Now looking for ${existing.quantity+1} copies of ${existing.cardName}.`)}else if(setExact(card,$('exactAddPriority').value))notify(`${card.cardName} #${card.collectorNumber} added as an exact card want.`);return}
 if(b.dataset.moveExact){const card=exactWants[decodeURIComponent(b.dataset.moveExact)];if(card&&setExact(card,card.priority==='red'?'orange':'red'))notify('Exact card status updated.');return}
 if(b.dataset.moreExact){const card=exactWants[decodeURIComponent(b.dataset.moreExact)];if(card&&adjustExact(card,1))notify(`Now looking for ${card.quantity+1} copies of ${card.cardName}.`);return}
 if(b.dataset.foundExact){const card=exactWants[decodeURIComponent(b.dataset.foundExact)];if(card&&adjustExact(card,-1))notify(card.quantity>1?`Found one ${card.cardName}. ${card.quantity-1} still needed.`:`${card.cardName} marked collected.`)}
});
document.addEventListener('load',e=>{if(e.target instanceof HTMLImageElement&&!e.target.closest('.card-preview')&&e.target.currentSrc.startsWith('https://'))saveVerifiedImage(e.target.currentSrc)},true);
document.addEventListener('error',e=>{if(e.target instanceof HTMLImageElement&&!e.target.dataset.fallback){e.target.dataset.fallback='true';e.target.src='./icon.svg'}},true);
$('addForm').onsubmit=e=>{e.preventDefault();const red=parseNumbers($('redInput').value),orange=parseNumbers($('orangeInput').value);if(red.invalid.length||orange.invalid.length){notify('Invalid input: '+[...red.invalid,...orange.invalid].join(', '),true);return}if(!red.ids.length&&!orange.ids.length){notify('Enter at least one Pokédex number.',true);return}save(applyWants(wants,red.ids,orange.ids));$('redInput').value=$('orangeInput').value='';notify('Wants saved. '+(db.mode==='targeted'?'Refresh the catalogue for newly added Pokémon.':''));openTab('wants')};
function downloadJson(value,filename){const blob=new Blob([JSON.stringify(value,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function encodeCollectionBackup(){return {format:'pokedex-hunt-wants',version:2,species:Object.keys(wants).map(Number).sort((a,b)=>a-b).map(dexNumber=>({dexNumber,priority:wants[dexNumber],quantity:wantQuantities[dexNumber]||1})),exactCards:Object.values(exactWants).map(card=>({...card})).sort((a,b)=>a.cardId.localeCompare(b.cardId))}}
function decodeCollectionBackup(value){
 if(value?.version===1){const legacy=decodeBackup(value);return {wants:legacy,quantities:Object.fromEntries(Object.keys(legacy).map(dex=>[dex,1])),cards:{}}}
 if(value?.format!=='pokedex-hunt-wants'||value.version!==2||!Array.isArray(value.species)||!Array.isArray(value.exactCards))throw Error('Not a Pokédex Hunt v1 or v2 backup.');
 const nextWants={},quantities={},cards={};for(const row of value.species){if(!Number.isInteger(row.dexNumber)||row.dexNumber<1||row.dexNumber>1025||!['red','orange'].includes(row.priority)||!Number.isInteger(row.quantity)||row.quantity<1||row.quantity>999)throw Error('Backup contains an invalid Pokémon want.');nextWants[row.dexNumber]=row.priority;quantities[row.dexNumber]=row.quantity}
 for(const raw of value.exactCards){const card={...raw,language:String(raw.language||'en').toLowerCase(),variant:String(raw.variant||'standard').toLowerCase()};if(!card.cardId||!card.setId||!card.collectorNumber||!card.cardName||!['red','orange'].includes(card.priority)||!Number.isInteger(card.quantity)||card.quantity<1||card.quantity>999)throw Error('Backup contains an invalid exact card want.');cards[exactKey(card)]=card}
 return {wants:nextWants,quantities,cards};
}
function mergeCollection(current,incoming){const nextWants=mergeWants(current.wants,incoming.wants),quantities={...current.quantities},cards={...current.cards};for(const dex of Object.keys(incoming.wants))quantities[dex]=Math.max(quantities[dex]||0,incoming.quantities[dex]||1);for(const [key,card] of Object.entries(incoming.cards)){const old=cards[key];cards[key]=old?{...old,priority:old.priority==='red'||card.priority==='red'?'red':'orange',quantity:Math.max(old.quantity,card.quantity)}:{...card}}return {wants:nextWants,quantities,cards}}
function applyCollection(next){
 const beforeWants={...wants},beforeQuantities={...wantQuantities},beforeCards={...exactWants};
 if(!configured){save(next.wants,{queue:false,quantities:next.quantities});saveExact(next.cards);return}
 save(next.wants,{quantities:Object.fromEntries(Object.keys(next.wants).map(dex=>[dex,beforeQuantities[dex]||1]))});
 for(const dex of Object.keys(next.wants)){const base=beforeWants[dex]?(beforeQuantities[dex]||1):1,delta=(next.quantities[dex]||1)-base;if(delta)sync.adjustSpeciesQuantity(Number(dex),delta,next.wants[dex])}
 const keys=new Set([...Object.keys(beforeCards),...Object.keys(next.cards)]);for(const key of keys){const old=beforeCards[key],card=next.cards[key];if(!card){sync.adjustExactQuantity(old,-old.quantity,old.priority);continue}if(!old||old.priority!==card.priority)sync.setExactCard(card,card.priority);const base=old?old.quantity:1,delta=card.quantity-base;if(delta)sync.adjustExactQuantity(card,delta,card.priority)}
}
$('export').onclick=()=>downloadJson(encodeCollectionBackup(),'pokedex-hunt-wants-v2.json');
$('importFile').onchange=async e=>{try{const file=e.target.files[0];if(!file)return;const incoming=decodeCollectionBackup(JSON.parse(await file.text())),replace=$('importMode').value==='replace';if(replace){
 const shared=!!sync?.isReady?.();
 if(shared){const answer=prompt('This replaces both the device and shared family wants. Pending changes are kept safe. Type REPLACE to continue.');if(answer!=='REPLACE'){notify('Replace import cancelled.');return}sync.backup('before-shared-replace-import')}
 else if(!confirm('Replace your existing local want list with this backup?'))return;
 }const target=replace?incoming:mergeCollection({wants,quantities:wantQuantities,cards:exactWants},incoming);applyCollection(target);notify(replace?'Want list replaced. Shared changes will sync per target.':'Want list merged.')}catch(err){notify('Import failed: '+err.message,true)}finally{e.target.value=''}};
$('demo').onclick=()=>{save(applyWants(wants,[25,100,162],[6,101]));notify('Sample wants added. Select Base Set, 151 or Darkness Ablaze in Shop by set.');openTab('wants')};
function report(message,done,total){$('taskStatus').textContent=message;$('progress').hidden=false;if(total){$('progress').max=total;$('progress').value=done}else $('progress').removeAttribute('value')}
function task(active){busy=active;$('updateDb').disabled=active;$('cacheImages').disabled=active;if(!active)$('progress').hidden=true}
$('updateDb').onclick=async()=>{if(busy)return;task(true);try{const data=await fullUpdate(wants,report,db);if(data.mode==='targeted'&&db.mode==='full')throw Error('Full refresh unavailable. Keeping your existing full catalogue.');if(data.mode==='targeted'&&data.failures?.length){if(db.mode==='targeted'){const merged=new Map([...db.cards,...data.cards].map(c=>[c.id,c]));data.cards=[...merged.values()];data.covered=[...new Set([...db.covered,...data.covered])]} }const clean=physicalCatalogue(data);await storeDb(clean);db=clean;chosen=new Set([...chosen].filter(id=>db.sets.some(s=>s.id===id)));render();report(data.mode==='full'?'Full English card catalogue saved.':`Downloaded cards for ${data.covered.length} wanted Pokémon. ${data.failures?.length||0} failed; retry to refresh. Full catalogue unavailable.`,1,1);notify('Database saved on this device.')}catch(e){report('Download failed. Previous catalogue kept. '+e.message,1,1);notify('Database update failed: '+e.message,true)}finally{task(false);refreshStorage()}};
$('cacheImages').onclick=async()=>{if(busy)return;task(true);try{
 if(!('caches'in window))throw Error('Offline caching requires localhost or HTTPS.');
 const urls=[...new Set([...Object.keys(wants).map(sprite),...db.sets.map(s=>s.symbol)].filter(Boolean))];
 const cards=db.cards.filter(c=>c.dexIds.some(n=>wants[n])||exactWants[exactKey(exactIdentity(c))]);
 const jobs=[...urls.map(url=>({url})),...cards.map(card=>({card}))];let done=0,failed=0,missing=0;
 await pool(jobs,4,async job=>{try{
   const url=job.card?(await resolveCardImage(job.card)).url:job.url;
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
$('protectStorage').onclick=async()=>{try{
 const granted=await navigator.storage.persist();
 await refreshStorage();
 notify(granted?'Offline data protected against automatic eviction.':'Your browser did not grant persistent storage. Keep regular JSON backups.');
 }catch(e){notify('Unable to request persistent storage: '+e.message,true)}};
refreshStorage();
$('googleSignIn').onclick=async()=>{const button=$('googleSignIn'),label=button.textContent;button.disabled=true;button.textContent='Opening Google…';notify('Opening secure Google sign-in…');try{await signInWithGoogle()}catch(error){button.disabled=false;button.textContent=label;notify('Google sign-in could not start: '+error.message,true)}};
$('signOut').onclick=()=>sync&&sync.signOut().catch(error=>notify('Could not sign out: '+error.message,true));
$('syncRefresh').onclick=()=>sync&&sync.retry().then(()=>refreshSharing(true)).catch(error=>notify('Could not refresh lists: '+error.message,true));
$('listSelect').onchange=e=>sync&&sync.selectList(e.target.value).then(()=>refreshSharing(true)).catch(error=>notify('Could not switch lists: '+error.message,true));
$('createListForm').onsubmit=e=>{e.preventDefault();const input=$('newListName'),markerInput=$('newListMarker'),name=input.value.trim(),marker=markerInput.value.trim().toUpperCase();if(!name||!marker||!sync)return;sync.createList(name,marker).then(()=>{input.value='';markerInput.value='';notify(`Created private list “${name}”.`);refreshSharing(true)}).catch(error=>notify('Could not create list: '+error.message,true))};
$('listSettingsForm').onsubmit=e=>{e.preventDefault();const name=$('listName').value.trim(),marker=$('listMarker').value.trim().toUpperCase();if(!name||!marker||!sync)return;sync.renameList(name,marker).then(()=>{notify('List settings saved.');refreshSharing(true)}).catch(error=>notify('Could not save list settings: '+error.message,true))};
$('inviteForm').onsubmit=e=>{e.preventDefault();const input=$('inviteEmail'),email=input.value.trim(),permission=$('invitePermission').value;if(!email||!sync)return;sync.inviteMember(email,permission).then(result=>{input.value='';notify(result?.status==='member'?`${result.email} now has access.`:`Invitation saved for ${result?.email||email}. Ask them to open the app and sign in.`);refreshSharing(true)}).catch(error=>notify('Could not invite that account: '+error.message,true))};
$('mergeToShared').onclick=()=>sync?.resolveFirstConnect('merge').catch(error=>notify('Could not merge wants: '+error.message,true));
$('useShared').onclick=()=>sync?.resolveFirstConnect('shared').catch(error=>notify('Could not load shared wants: '+error.message,true));
$('downloadRecovery').onclick=()=>{const backup=sync?.latestBackup?.();if(backup)downloadJson(backup.collection||backup.wants,`pokedex-hunt-recovery-${backup.createdAt.slice(0,10)}.json`)};
document.addEventListener('click',e=>{const button=e.target.closest('button');if(!button)return;const memberId=button.dataset.removeMember,inviteId=button.dataset.cancelInvite;if(memberId){if(!confirm('Remove this person from the private list? The final owner cannot be removed.'))return;sync?.removeMember(memberId).then(()=>{notify('List access removed.');return memberId===syncState.user?.id?sync.retry():refreshSharing(true)}).catch(error=>notify('Could not remove access: '+error.message,true))}else if(inviteId){sync?.cancelInvite(inviteId).then(()=>{notify('Invitation cancelled.');refreshSharing(true)}).catch(error=>notify('Could not cancel invitation: '+error.message,true))}});
document.addEventListener('change',e=>{const select=e.target.closest('[data-member-permission]');if(!select)return;const userId=select.dataset.memberPermission,permission=select.value;if(!confirm(`Change this member to ${permission==='owner'?'an owner':'view only'}? The final owner cannot be downgraded.`)){refreshSharing(true);return}sync?.setMemberPermission(userId,permission).then(()=>{notify('Member access updated.');return userId===syncState.user?.id?sync.retry():refreshSharing(true)}).catch(error=>{notify('Could not change access: '+error.message,true);refreshSharing(true)})});
async function refreshSharing(force=false){
 const list=syncState?.list,keyForList=list?.permission==='owner'?list.listId:'';
 if(!keyForList){refreshSharing.token=null;sharingRows=[];sharingLoading=false;renderSync();return}
 if(!force&&refreshSharing.key===keyForList)return;
 const token={};refreshSharing.token=token;refreshSharing.key=keyForList;sharingLoading=true;renderSync();
 try{const rows=await sync.listSharing();if(refreshSharing.token===token)sharingRows=rows}catch(error){if(refreshSharing.token===token){sharingRows=[];notify('Could not load list members: '+error.message,true)}}finally{if(refreshSharing.token===token){sharingLoading=false;renderSync()}}
}
async function initializeSync(){
 if(!isSupabaseConfigured()){renderSync();return}if(sync||syncStarting)return;syncStarting=true;
 try{
  await serviceWorkerReady;
  sync=await createSyncEngine({storage:localStorage,getLocalWants:()=>wants,writeLocalWants:(next,quantities)=>save(next,{queue:false,quantities:quantities||wantQuantities}),getLocalQuantities:()=>wantQuantities,getLocalExactWants:()=>exactWants,writeLocalExactWants:saveExact,onContextChange:switchWantsContext,onOverview:overview=>{shoppingOverview=overview;renderCards()},onState:state=>{const previousOwnerList=syncState?.list?.permission==='owner'?syncState.list.listId:'';syncState=state;renderSync();const nextOwnerList=state.list?.permission==='owner'?state.list.listId:'';if(nextOwnerList&&nextOwnerList!==previousOwnerList)refreshSharing(true);else if(!nextOwnerList){sharingRows=[];sharingLoading=false;refreshSharing.key='';refreshSharing.token=null}},onFirstConnect:()=>renderSync(),online:()=>navigator.onLine});
  await sync.start();renderSync();
 }catch(error){sync=null;syncState={mode:'error',message:`Private sync could not start. ${error.message}`};renderSync()}finally{syncStarting=false}
}
window.addEventListener('online',()=>{render();sync?sync.retry():initializeSync()});window.addEventListener('offline',()=>{render();sync?.refresh()});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')sync?.retry()});
const serviceWorkerReady='serviceWorker'in navigator?navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(()=>navigator.serviceWorker.ready).catch(e=>{notify('Offline app shell could not be enabled: '+e.message,true)}):Promise.resolve();
render();initializeSync();loadDb().then(saved=>{if(saved?.sets&&saved?.cards){db=physicalCatalogue(saved);render();storeDb(db).catch(()=>{})}}).catch(e=>notify('Could not load the saved catalogue: '+e.message,true));
