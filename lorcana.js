import {inventoryKey,mergeInventory,previewDreamborn,exportDreamborn,exportImportReport,encodeInventory,decodeInventory,validOwned} from './lorcana-core.js?v=0.12.0';
import {readInventorySnapshot,storeInventorySnapshot,saveLocalInventory,validSnapshot,inventoryStorageKey} from './lorcana-storage.js?v=0.12.0';

export function setupLorcana({getContext,rpc,notify}) {
  const $=id=>document.getElementById(id);
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let context=null,snapshot=null,catalogue=null,cataloguePromise=null,generation=0,loading=false,saving=false,active=false,limit=60,preview=null;
  const current=(ctx,token)=>context?.key===ctx?.key&&generation===token;
  const canEdit=()=>!!context?.canEdit&&!!snapshot&&!loading&&!saving;
  const status=message=>{$('lorcanaStatus').textContent=message;};
  const retireDeniedSnapshot=(ctx,error)=>{
    if(ctx?.cloud&&(error.code==='42501'||error.unauthorized))try{localStorage.removeItem(inventoryStorageKey(ctx));}catch{}
  };
  const download=(value,name,type)=>{const url=URL.createObjectURL(new Blob([value],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  function closePreview(){preview=null;if($('lorcanaImportDialog').open)$('lorcanaImportDialog').close();$('lorcanaImportRows').replaceChildren();$('lorcanaFile').value='';}
  async function loadCatalogue(){
    if(catalogue)return catalogue;
    if(!cataloguePromise)cataloguePromise=fetch('./data/lorcana-en.json?v=0.12.0').then(async response=>{
      if(!response.ok)throw Error('English Lorcana catalogue could not load.');
      const data=await response.json();if(data.language!=='en'||!Array.isArray(data.cards))throw Error('Invalid Lorcana catalogue.');
      catalogue=data;
      const sets=new Map(data.cards.map(card=>[card.setCode,card.setName]));
      $('lorcanaSet').innerHTML='<option value="">All sets</option>'+[...sets].sort((a,b)=>a[0].localeCompare(b[0],undefined,{numeric:true})).map(([code,name])=>`<option value="${esc(code)}">${esc(code)} · ${esc(name)}</option>`).join('');
      return data;
    }).finally(()=>{cataloguePromise=null;});
    return cataloguePromise;
  }
  function render(){
    $('lorcanaRefresh').disabled=loading||saving||!context;
    $('lorcanaImport').disabled=!canEdit()||!catalogue;
    $('lorcanaExport').disabled=!snapshot||!catalogue||loading||saving;
    $('lorcanaBackup').disabled=!snapshot||loading||saving;
    $('lorcanaImportApply').disabled=!preview||!preview.entries.length||!canEdit();
    const entries=snapshot?.entries||[],counts=new Map(entries.map(row=>[inventoryKey(row.cardId,row.variant),row.quantity]));
    const totals={normal:0,foil:0};for(const row of entries)totals[row.variant]+=row.quantity;
    $('lorcanaSummary').textContent=snapshot?`${totals.normal+totals.foil} owned copies · ${totals.normal} regular · ${totals.foil} foil · ${new Set(entries.filter(r=>r.quantity).map(r=>r.cardId)).size} printings`: 'No inventory loaded.';
    if(!context){$('lorcanaGrid').innerHTML='<div class="empty">Sign in and select a list to open your Lorcana collection.</div>';return;}
    if(!catalogue){$('lorcanaGrid').innerHTML='<div class="empty">Load the English Lorcana catalogue to browse cards.</div>';return;}
    const known=new Set(catalogue.cards.map(c=>c.id));
    const retired=[...new Set(entries.filter(r=>!known.has(r.cardId)).map(r=>r.cardId))].map(id=>({id,name:id,setCode:'',setName:'Catalogue record unavailable',number:'',variants:['normal','foil']}));
    const q=$('lorcanaSearch').value.trim().toLowerCase(),set=$('lorcanaSet').value,filter=$('lorcanaFilter').value;
    const cards=[...catalogue.cards,...retired].filter(card=>{
      const owned=(counts.get(inventoryKey(card.id,'normal'))||0)+(counts.get(inventoryKey(card.id,'foil'))||0);
      return (!set||card.setCode===set)&&(filter==='all'||(filter==='owned'?owned>0:owned===0))&&(!q||[card.name,card.number,card.identifier,card.setName,card.color].some(v=>String(v||'').toLowerCase().includes(q)));
    });
    $('lorcanaResults').textContent=`${cards.length} matching printings · English catalogue ${catalogue.generatedOn.slice(0,10)}`;
    $('lorcanaGrid').innerHTML=cards.slice(0,limit).map(card=>`<article class="card lorcana-card">${card.image?`<img src="${esc(card.image)}" alt="${esc(card.name)}" loading="lazy" decoding="async">`:'<div class="card-preview">No image available</div>'}<h3>${esc(card.name)}</h3><p class="meta">${esc(card.setName)} · ${esc(card.identifier||card.number)}</p>${(card.variants||[]).map(variant=>{
      const quantity=counts.get(inventoryKey(card.id,variant))||0,label=variant==='normal'?'Regular':'Foil';
      return `<form class="lorcana-quantity" data-lorcana-card="${esc(card.id)}" data-variant="${variant}"><label>${label}<input type="number" min="0" max="9999" step="1" value="${quantity}" required aria-label="${esc(card.name)}: ${label} copies owned" ${canEdit()?'':'disabled'}></label><button class="secondary" type="submit" ${canEdit()?'':'disabled'}>Save</button></form>`;
    }).join('')}</article>`).join('')||'<div class="empty">No cards match these filters. Choose All cards to start adding your collection.</div>';
    $('lorcanaMore').hidden=cards.length<=limit;
  }
  async function refresh(){
    if(!active||saving)return;
    const ctx=context,token=++generation;closePreview();loading=true;render();
    status('Loading English cards and inventory…');
    try{
      await loadCatalogue();if(!current(ctx,token))return;
      if(!ctx){status('Sign in under Profile, then select or create a list.');return;}
      if(ctx.cloud&&navigator.onLine){
        const value=validSnapshot(await rpc('get_lorcana_inventory',{p_list_id:ctx.listId}));
        if(!current(ctx,token))return;
        snapshot=value;
        try{storeInventorySnapshot(localStorage,ctx,value);}catch{notify('Inventory loaded, but this browser could not save an offline copy.',true);}
        status(ctx.canEdit?'Changes are saved to this shared list.':'View only · select a list you own to edit quantities.');
      }else{
        snapshot=readInventorySnapshot(localStorage,ctx);
        status(ctx.cloud?(snapshot?'Offline snapshot · reconnect to edit or refresh.':'Connect to download this list’s inventory first.'):'Saved on this device. Export a backup to keep a separate copy.');
      }
    }catch(error){retireDeniedSnapshot(ctx,error);if(current(ctx,token)){snapshot=null;status(`Could not load inventory. ${error.message}`);}}
    finally{if(current(ctx,token)){loading=false;render();}}
  }
  async function save(entries,revision){
    if(!canEdit())throw Error('Select an editable collection and connect before saving.');
    const ctx=context,token=generation,next=mergeInventory(snapshot.entries,entries);saving=true;render();
    try{
      let value;
      if(ctx.cloud){
        if(!navigator.onLine)throw Error('Connect before saving inventory.');
        value=validSnapshot(await rpc('save_lorcana_inventory',{p_list_id:ctx.listId,p_expected_revision:revision,p_operation_id:crypto.randomUUID(),p_entries:next}));
      }else{
        if(!navigator.locks)throw Error('This browser needs Web Locks support to edit local inventory safely.');
        value=await navigator.locks.request(inventoryStorageKey(ctx),()=>{
          if(!current(ctx,token))throw Error('Selected collection changed.');
          return saveLocalInventory(localStorage,ctx,revision,next);
        });
      }
      if(!current(ctx,token))return;
      snapshot=value;
      if(ctx.cloud)try{storeInventorySnapshot(localStorage,ctx,value);}catch{notify('Saved to the shared list; offline storage is unavailable.',true);}
      closePreview();status('Owned quantities saved.');
    }catch(error){
      retireDeniedSnapshot(ctx,error);
      if(current(ctx,token)){closePreview();snapshot=null;status(`Save could not be confirmed. Refresh inventory before trying again. ${error.message}`);}
    }finally{if(current(ctx,token)){saving=false;render();}}
  }
  $('lorcanaGrid').addEventListener('submit',async event=>{
    const form=event.target.closest('[data-lorcana-card]');if(!form)return;event.preventDefault();
    const quantity=Number(form.querySelector('input').value);if(!validOwned(quantity)||!canEdit())return;
    await save([{cardId:form.dataset.lorcanaCard,variant:form.dataset.variant,quantity}],snapshot.revision);
  });
  for(const id of ['lorcanaSearch','lorcanaSet','lorcanaFilter'])$(id).addEventListener(id==='lorcanaSearch'?'input':'change',()=>{limit=60;render();});
  $('lorcanaMore').onclick=()=>{limit+=60;render();};
  $('lorcanaRefresh').onclick=refresh;
  $('lorcanaImport').onclick=()=>{$('lorcanaFile').value='';$('lorcanaFile').click();};
  $('lorcanaFile').onchange=async()=>{
    const file=$('lorcanaFile').files[0],ctx=context,token=generation,revision=snapshot?.revision;
    if(!file||!canEdit())return;
    try{
      if(file.size>3000000)throw Error('Choose a file smaller than 3 MB.');
      const text=await file.text();if(!current(ctx,token)||!canEdit()||snapshot.revision!==revision)throw Error('Collection changed; preview the file again.');
      let result;
      if(file.name.toLowerCase().endsWith('.json')){
        const entries=decodeInventory(JSON.parse(text)),index=new Map(catalogue.cards.map(c=>[c.id,c])),old=new Map(snapshot.entries.map(r=>[inventoryKey(r.cardId,r.variant),r.quantity]));
        result={entries,rows:entries.map((r,i)=>({...r,line:i+1,name:index.get(r.cardId)?.name||r.cardId,before:old.get(inventoryKey(r.cardId,r.variant))||0}))};
      }else result=previewDreamborn(text,catalogue,snapshot.entries);
      preview={...result,revision,contextKey:ctx.key};
      const skipped=result.rows.filter(r=>r.reason).length;
      $('lorcanaImportSummary').textContent=`${ctx.name}: ${result.entries.length} matched rows, ${skipped} skipped. Matched quantities will be set to the file’s counts; other cards and finishes stay unchanged. Re-importing this file will not add extra copies.`;
      $('lorcanaImportRows').innerHTML=result.rows.map(row=>`<tr><td>${row.line}</td><td>${esc(row.name||`${row.set} / ${row.number}`)}</td><td>${esc(row.variant)}</td><td>${row.reason?'—':row.before}</td><td>${esc(row.quantity)}</td><td>${esc(row.reason||'Ready')}</td></tr>`).join('');
      $('lorcanaImportApply').textContent=`Import ${result.entries.length} matched rows`;
      render();$('lorcanaImportDialog').showModal();
    }catch(error){notify(error.message,true);}
  };
  $('lorcanaImportApply').onclick=async()=>{if(preview&&preview.contextKey===context?.key&&canEdit())await save(preview.entries,preview.revision);};
  $('lorcanaImportCancel').onclick=closePreview;
  $('lorcanaImportReport').onclick=()=>{if(preview)download(exportImportReport(preview.rows),'lorcana-import-report.csv','text/csv;charset=utf-8');};
  $('lorcanaExport').onclick=()=>{
    if(!snapshot||!catalogue)return;
    const result=exportDreamborn(snapshot.entries,catalogue);
    if(result.skipped.length){
      download(JSON.stringify({skipped:result.skipped},null,2),'lorcana-dreamborn-skipped.json','application/json');
      status(`${result.skipped.length} finishes lack a verified Dreamborn mapping. A report was downloaded. Export a full JSON backup to preserve every owned card.`);
      if(!confirm(`Export the mapped cards only? ${result.skipped.length} finishes will be excluded; their report has been downloaded.`))return;
    }
    download(result.csv,'lorcana-dreamborn.csv','text/csv;charset=utf-8');
    if(!result.skipped.length)status('Dreamborn CSV exported. Review Dreamborn’s import preview and quantity behavior before confirming there.');
  };
  $('lorcanaBackup').onclick=()=>{if(snapshot)download(JSON.stringify(encodeInventory(snapshot.entries),null,2),'lorcana-inventory.json','application/json');};
  window.addEventListener('storage',event=>{
    if(!active||!context||event.key!==inventoryStorageKey(context)||saving||loading)return;
    try{
      const next=readInventorySnapshot(localStorage,context);
      if(!next||!snapshot||next.revision>snapshot.revision){generation++;closePreview();snapshot=next;render();status('Inventory changed in another tab. Review the current counts before editing.');}
    }catch{snapshot=null;closePreview();render();status('Saved inventory could not be read. Refresh before editing.');}
  });
  window.addEventListener('online',()=>{if(active)refresh();});
  window.addEventListener('offline',()=>{contextChanged();if(active)refresh();});
  function contextChanged(){
    const next=getContext();
    if(next?.key===context?.key&&next?.canEdit===context?.canEdit){context=next;return;}
    context=next;generation++;snapshot=null;loading=false;saving=false;closePreview();limit=60;render();
    if(active)refresh();
  }
  function setActive(value){active=value;contextChanged();if(active)refresh();else closePreview();}
  return {contextChanged,setActive};
}
