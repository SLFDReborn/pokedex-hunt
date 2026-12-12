import {pad,sprite,parseNumbers,applyWants,decodeBackup,encodeBackup,mergeWants,matches,sortResults,physicalCatalogue,countSetMatches,groupSets,setSeriesCode} from './model.js?v=0.2.0';
import {demo} from './demo.js';
import {loadDb,storeDb,fullUpdate,targetedUpdate,pool} from './database.js?v=0.2.0';
import {resolveCardImage,loadImage,saveVerifiedImage,MissingScanError,createImageQueue} from './images.js?v=0.2.0';
import {createSyncEngine,isSupabaseConfigured} from './supabase-sync.js?v=0.2.0';
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const safeUrl=s=>{try{const u=new URL(s);return u.protocol==='https:'?esc(u.href):'./icon.svg'}catch{return './icon.svg'}};
const key='dex-hunt-wants-v1';let wants={};try{const raw=localStorage.getItem(key);if(raw)wants=decodeBackup(JSON.parse(raw))}catch{}
let db=physicalCatalogue(demo),chosen=new Set(),limit=60,busy=false,noticeTimer,sync=null,syncStarting=false,syncState={mode:isSupabaseConfigured()?'connecting':'local-only',message:isSupabaseConfigured()?'Preparing shared-list sync…':'Local-only mode. Add the public Supabase configuration to enable family sync.'};
const name=n=>db.species[n]||`Pokémon #${pad(n)}`;
const status=p=>`<span class="status ${p==='orange'?'upgrade':''}">${p==='red'?'Missing':'Upgrade'}</span>`;
const empty=s=>`<div class="empty">${esc(s)}</div>`;
const img=(url,alt,cls='')=>`<img class="${cls}" src="${safeUrl(url)}" alt="${esc(alt)}" loading="lazy" decoding="async">`;
function notify(msg,error=false){clearTimeout(noticeTimer);$('notice').textContent=msg;$('notice').classList.toggle('error',error);if(!error)noticeTimer=setTimeout(()=>$('notice').textContent='',6500)}
function save(next,{queue=true}={}){try{const previous=wants;localStorage.setItem(key,JSON.stringify(encodeBackup(next)));wants=next;limit=60;render();if(queue)sync?.localChanged(previous,next);return true}catch(e){notify('Could not save your list: '+e.message,true);return false}}
function openTab(tab){document.body.dataset.tab=tab;document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.tab===tab)));document.querySelectorAll('.view').forEach(s=>s.hidden=s.id!==tab);render()}
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>openTab(b.dataset.tab));
function renderWants(){const q=$('wantSearch').value.trim().toLowerCase(),f=$('wantFilter').value;const rows=Object.keys(wants).map(Number).filter(n=>(f==='all'||wants[n]===f)&&(!q||[name(n),String(n),'#'+pad(n),pad(n)].some(v=>v.toLowerCase().includes(q)))).sort((a,b)=>(wants[a]==='red'?0:1)-(wants[b]==='red'?0:1)||a-b);
 $('wantGrid').innerHTML=rows.length?rows.map(n=>`<article class="want ${wants[n]==='orange'?'orangeborder':''}"><span class="number">#${pad(n)}</span>${img(sprite(n),name(n))}<h3>${esc(name(n))}</h3>${status(wants[n])}<div class="actions"><button class="secondary" data-move="${n}">${wants[n]==='red'?'To upgrade':'To missing'}</button><button class="primary" data-done="${n}">Collected</button></div></article>`).join(''):empty(Object.keys(wants).length?'No Pokémon match the filter.':'No wants yet. Open Manage & offline to add your Pokédex numbers.');
 $('print').disabled=!Object.values(wants).includes('red');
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
 const counts=countSetMatches(db.cards,wants,chosen);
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
mobileShop.addEventListener('change',()=>{if(mobileShop.matches&&$('shop').dataset.step==='sets'){$('setList').hidden=false;$('setToggle').textContent='Hide sets';$('setToggle').setAttribute('aria-expanded','true')}});
function results(){return db.cards.map(c=>matches(c,wants,chosen,$('rarityFilter').value,$('shopPriority').value,$('cardSearch').value)).filter(Boolean).sort(sortResults)}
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
 $('cardGrid').innerHTML=rows.length?rows.slice(0,limit).map(c=>{const s=setMap.get(c.setId)||{};return `<article class="card ${c.priority==='orange'?'orangeborder':''}">${status(c.priority)}<div class="card-preview" data-image-id="${esc(c.id)}" aria-label="${esc(c.name)} card image"><span class="image-note">Loading card image…</span></div><h3>${esc(c.name)}</h3><div class="meta">${esc(s.code||c.setId)} · ${esc(c.localId)}${s.official?'/'+s.official:''} · ${esc(c.rarity)}</div><div class="meta">${c.matched.map(n=>'#'+pad(n)+' '+esc(name(n))).join(', ')}</div><button class="primary" data-card="${esc(c.id)}">Found it</button></article>`}).join(''):empty(!chosen.size?'Choose a set above.':!Object.keys(wants).length?'Add some wants first.':db.mode==='sample'?'No matching sample cards. Download the full English catalogue.':'No matching cards in the downloaded data for these filters.');
 $('more').hidden=rows.length<=limit;
 if(previewObserver)previewObserver.disconnect();
 const cards=new Map(rows.slice(0,limit).map(c=>[c.id,c]));
 for(const box of $('cardGrid').querySelectorAll('[data-image-id]')){
   box.card=cards.get(box.dataset.imageId);
   if(previewObserver)previewObserver.observe(box);else showCardImage(box);
 }

}
function renderSync(){
 const state=syncState||{},connected=!!state.list,decision=state.mode==='needs-import';
 $('syncPanel').dataset.state=state.mode||'local-only';
 $('syncStatus').textContent=state.message||(configured?'Shared-list sync is ready.':'Local-only mode. Add the public Supabase configuration to enable family sync.');
 $('syncIdentity').hidden=!connected;$('syncIdentity').textContent=connected?`${state.list.name} · shared access`:'';
 $('syncRefresh').hidden=!connected||decision;
 $('syncDecision').hidden=!decision;
 if(decision&&state.preview){
  const p=state.preview;$('syncCounts').textContent=`This device: ${p.localCount} wants · Shared: ${p.sharedCount} wants · After merge: ${p.mergedCount}`;
  $('syncPreview').textContent=p.collisions?`${p.collisions} priority collision${p.collisions===1?'':'s'}: red missing wins (${p.localRedWins} from this device, ${p.sharedRedWins} from shared). ${p.added} device-only want${p.added===1?'':'s'} would be added.`:`No priority collisions. ${p.added} device-only want${p.added===1?'':'s'} would be added.`;
 }
 const backup=sync?.latestBackup?.();$('downloadRecovery').hidden=!backup;
 $('connection').textContent=!navigator.onLine?'Offline':state.pending?`${state.pending} pending`:'Online';
}
function render(){const entries=Object.values(wants);$('redCount').textContent=entries.filter(x=>x==='red').length;$('orangeCount').textContent=entries.filter(x=>x==='orange').length;$('dbStatus').textContent=db.mode==='sample'?'Sample catalogue · not complete':`${db.mode==='full'?'Full English catalogue downloaded':'Catalogue for downloaded wants only'} · ${db.sets.length} sets · ${db.cards.length.toLocaleString()} Pokémon cards · ${db.updated?new Date(db.updated).toLocaleString():''}`;renderWants();renderSets();renderCards();renderSync()}
for(const id of ['wantSearch','wantFilter'])$(id).addEventListener('input',renderWants);
$('setSearch').addEventListener('input',renderSets);for(const id of ['cardSearch','rarityFilter','shopPriority'])$(id).addEventListener('input',()=>{limit=60;renderCards()});
$('clearSets').onclick=()=>{chosen.clear();limit=60;renderSets();renderCards()};
$('setToggle').onclick=()=>{$('setList').hidden=!$('setList').hidden;$('setToggle').textContent=$('setList').hidden?'Show sets':'Hide sets';$('setToggle').setAttribute('aria-expanded',String(!$('setList').hidden))};
$('more').onclick=()=>{limit+=60;renderCards()};
function showFound(ids){const dialog=$('foundDialog');$('foundText').textContent='Select which Pokémon needs to be updated. Your other wants stay unchanged.';$('foundChoices').innerHTML=ids.map(n=>`<p><strong>#${pad(n)} ${esc(name(n))}</strong></p><button class="primary" type="button" data-done="${n}">Mark collected / remove want</button>${wants[n]==='red'?`<button class="secondary" type="button" data-move="${n}">Move to upgrade instead</button>`:''}`).join('');dialog.showModal()}
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.set){chosen.has(b.dataset.set)?chosen.delete(b.dataset.set):chosen.add(b.dataset.set);limit=60;renderSets();renderCards()}else if(b.dataset.card){const row=results().find(c=>c.id===b.dataset.card);if(row)showFound(row.matched)}else if(b.dataset.move){const n=b.dataset.move;save({...wants,[n]:wants[n]==='red'?'orange':'red'});if($('foundDialog').open)$('foundDialog').close();notify('Priority updated.')}else if(b.dataset.done){const n=b.dataset.done;if(!$('foundDialog').open){showFound([Number(n)]);return}const next={...wants};delete next[n];save(next);$('foundDialog').close();notify(`#${pad(n)} marked collected!`)}});
document.addEventListener('load',e=>{if(e.target instanceof HTMLImageElement&&!e.target.closest('.card-preview')&&e.target.currentSrc.startsWith('https://'))saveVerifiedImage(e.target.currentSrc)},true);
document.addEventListener('error',e=>{if(e.target instanceof HTMLImageElement&&!e.target.dataset.fallback){e.target.dataset.fallback='true';e.target.src='./icon.svg'}},true);
$('addForm').onsubmit=e=>{e.preventDefault();const red=parseNumbers($('redInput').value),orange=parseNumbers($('orangeInput').value);if(red.invalid.length||orange.invalid.length){notify('Invalid input: '+[...red.invalid,...orange.invalid].join(', '),true);return}if(!red.ids.length&&!orange.ids.length){notify('Enter at least one Pokédex number.',true);return}save(applyWants(wants,red.ids,orange.ids));$('redInput').value=$('orangeInput').value='';notify('Wants saved. '+(db.mode==='targeted'?'Refresh the catalogue for newly added Pokémon.':''));openTab('wants')};
function downloadJson(value,filename){const blob=new Blob([JSON.stringify(value,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
$('export').onclick=()=>downloadJson(encodeBackup(wants),'pokedex-hunt-wants.json');
$('importFile').onchange=async e=>{try{const file=e.target.files[0];if(!file)return;const incoming=decodeBackup(JSON.parse(await file.text()));const replace=$('importMode').value==='replace';if(replace){
 const shared=!!sync?.isReady?.();
 if(shared){const answer=prompt('This replaces both the device and shared family wants. Pending changes are kept safe. Type REPLACE to continue.');if(answer!=='REPLACE'){notify('Replace import cancelled.');return}sync.backup('before-shared-replace-import')}
 else if(!confirm('Replace your existing local want list with this backup?'))return;
 }save(replace?incoming:mergeWants(wants,incoming));notify(replace?'Want list replaced. Shared changes will sync per Pokémon.':'Want list merged.')}catch(err){notify('Import failed: '+err.message,true)}finally{e.target.value=''}};
$('demo').onclick=()=>{save(applyWants(wants,[25,100,162],[6,101]));notify('Sample wants added. Select Base Set, 151 or Darkness Ablaze in Shop by set.');openTab('wants')};
function report(message,done,total){$('taskStatus').textContent=message;$('progress').hidden=false;if(total){$('progress').max=total;$('progress').value=done}else $('progress').removeAttribute('value')}
function task(active){busy=active;$('updateDb').disabled=active;$('cacheImages').disabled=active;if(!active)$('progress').hidden=true}
$('updateDb').onclick=async()=>{if(busy)return;task(true);try{const data=await fullUpdate(wants,report,db);if(data.mode==='targeted'&&db.mode==='full')throw Error('Full refresh unavailable. Keeping your existing full catalogue.');if(data.mode==='targeted'&&data.failures?.length){if(db.mode==='targeted'){const merged=new Map([...db.cards,...data.cards].map(c=>[c.id,c]));data.cards=[...merged.values()];data.covered=[...new Set([...db.covered,...data.covered])]} }const clean=physicalCatalogue(data);await storeDb(clean);db=clean;chosen=new Set([...chosen].filter(id=>db.sets.some(s=>s.id===id)));render();report(data.mode==='full'?'Full English card catalogue saved.':`Downloaded cards for ${data.covered.length} wanted Pokémon. ${data.failures?.length||0} failed; retry to refresh. Full catalogue unavailable.`,1,1);notify('Database saved on this device.')}catch(e){report('Download failed. Previous catalogue kept. '+e.message,1,1);notify('Database update failed: '+e.message,true)}finally{task(false);refreshStorage()}};
$('cacheImages').onclick=async()=>{if(busy)return;task(true);try{
 if(!('caches'in window))throw Error('Offline caching requires localhost or HTTPS.');
 const urls=[...new Set([...Object.keys(wants).map(sprite),...db.sets.map(s=>s.symbol)].filter(Boolean))];
 const cards=db.cards.filter(c=>c.dexIds.some(n=>wants[n]));
 const jobs=[...urls.map(url=>({url})),...cards.map(card=>({card}))];let done=0,failed=0,missing=0;
 await pool(jobs,4,async job=>{try{
   const url=job.card?(await resolveCardImage(job.card)).url:job.url;
   if(!job.card)await loadImage(url);
   if(!await saveVerifiedImage(url))throw Error('Could not store image');
 }catch(err){if(err instanceof MissingScanError)missing++;else failed++}finally{report(`Saving verified images ${++done}/${jobs.length}`,done,jobs.length)}});
 report(`Saved ${done-failed-missing} verified images; ${missing} scans not published; ${failed} could not download or cache.`,1,1);
 notify('Offline image download finished.');
 }catch(e){notify(e.message,true)}finally{task(false);refreshStorage()}};
$('print').onclick=async()=>{const ids=Object.keys(wants).map(Number).filter(n=>wants[n]==='red').sort((a,b)=>a-b);if(!ids.length)return;$('printArea').innerHTML=Array.from({length:Math.ceil(ids.length/9)},(_,i)=>`<div class="printSheet">${ids.slice(i*9,i*9+9).map(n=>`<div class="placeholder"><span>#${pad(n)}</span><img src="${safeUrl(sprite(n))}" alt=""><b>${esc(name(n))}</b></div>`).join('')}</div>`).join('');await Promise.race([Promise.all([...$('printArea').querySelectorAll('img')].map(i=>i.decode().catch(()=>{}))),new Promise(r=>setTimeout(r,6000))]);window.print()};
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
$('syncRefresh').onclick=()=>sync?.retry();
$('mergeToShared').onclick=()=>sync?.resolveFirstConnect('merge').catch(error=>notify('Could not merge wants: '+error.message,true));
$('useShared').onclick=()=>sync?.resolveFirstConnect('shared').catch(error=>notify('Could not load shared wants: '+error.message,true));
$('downloadRecovery').onclick=()=>{const backup=sync?.latestBackup?.();if(backup)downloadJson(backup.wants,`pokedex-hunt-recovery-${backup.createdAt.slice(0,10)}.json`)};
async function initializeSync(){
 if(!isSupabaseConfigured()){renderSync();return}if(sync||syncStarting)return;syncStarting=true;
 try{
  await serviceWorkerReady;
  sync=await createSyncEngine({storage:localStorage,getLocalWants:()=>wants,writeLocalWants:next=>save(next,{queue:false}),onState:state=>{syncState=state;renderSync()},onFirstConnect:()=>renderSync(),online:()=>navigator.onLine});
  await sync.start();renderSync();
 }catch(error){sync=null;syncState={mode:'error',message:`Shared sync could not start; local mode still works. ${error.message}`};renderSync()}finally{syncStarting=false}
}
window.addEventListener('online',()=>{render();sync?sync.retry():initializeSync()});window.addEventListener('offline',()=>{render();sync?.refresh()});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')sync?.refresh()});
const serviceWorkerReady='serviceWorker'in navigator?navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(()=>navigator.serviceWorker.ready).catch(e=>{notify('Offline app shell could not be enabled: '+e.message,true)}):Promise.resolve();
render();initializeSync();loadDb().then(saved=>{if(saved?.sets&&saved?.cards){db=physicalCatalogue(saved);render();storeDb(db).catch(()=>{})}}).catch(e=>notify('Could not load the saved catalogue: '+e.message,true));
