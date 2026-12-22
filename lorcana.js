import {inventoryKey,mergeInventory,previewDreamborn,exportDreamborn,exportImportReport,encodeInventory,decodeInventory,validOwned} from './lorcana-core.js?v=0.13.7';
import {readInventorySnapshot,storeInventorySnapshot,saveLocalInventory,inventoryStorageKey} from './lorcana-storage.js?v=0.13.7';
import {loadLorcanaCatalogue,browserSnapshotStore} from './lorcana-catalogue.js?v=0.13.7';
import {storeCollections,readCollections,chooseCollection,selectedCollectionKey,fetchCollectionSnapshot,saveCollectionSnapshot} from './lorcana-collections.js?v=0.13.7';

// getAccount() returns {local:true} without Supabase, {userId} when signed in, or null. Signed-in people work in collections
// stored in the database; the local-only mode keeps one inventory in this browser and the bundled catalogue.
export function setupLorcana({getAccount,rpc,notify,store=null}) {
  const $=id=>document.getElementById(id);
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let account=null,collections=[],selectedId=null,context=null,snapshot=null,catalogue=null,catalogueMode='',cataloguePromise=null,cacheStore=store,generation=0,loading=false,saving=false,active=false,limit=60,preview=null,sharingToken=0;
  const accountKey=value=>value?.local?'local':value?.userId||'';
  const current=token=>generation===token;
  const cloud=()=>!!account&&!account.local;
  const selected=()=>collections.find(c=>c.id===selectedId)||null;
  const online=()=>navigator.onLine!==false;
  const canEdit=()=>!!context&&!!snapshot&&!loading&&!saving&&(context.cloud?context.permission==='owner'&&online():true);
  const status=message=>{$('lorcanaStatus').textContent=message;};
  const retireDeniedSnapshot=(ctx,error)=>{
    if(ctx?.cloud&&(error.code==='42501'||error.unauthorized))try{localStorage.removeItem(inventoryStorageKey(ctx));}catch{}
  };
  const download=(value,name,type)=>{const url=URL.createObjectURL(new Blob([value],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  const deriveContext=()=>{
    if(!account)return null;
    if(account.local)return {key:'local',name:'Local collection',cloud:false};
    const c=selected();
    return c?{key:account.userId+':'+c.id,collectionId:c.id,name:c.name,permission:c.permission,cloud:true}:null;
  };
  function closePreview(){preview=null;if($('lorcanaImportDialog').open)$('lorcanaImportDialog').close();$('lorcanaImportRows').replaceChildren();$('lorcanaFile').value='';}
  function fillSets(data){
    const sets=new Map(data.cards.map(card=>[card.setCode,card.setName]));
    const keep=$('lorcanaSet').value;
    $('lorcanaSet').innerHTML='<option value="">All sets</option>'+[...sets].sort((a,b)=>a[0].localeCompare(b[0],undefined,{numeric:true})).map(([code,name])=>`<option value="${esc(code)}">${esc(code)} · ${esc(name)}</option>`).join('');
    if(sets.has(keep))$('lorcanaSet').value=keep;
  }
  async function loadCatalogue(){
    const mode=account?.local?'local':'cloud';
    if(mode==='local'&&catalogue&&catalogueMode==='local')return catalogue;
    if(!cataloguePromise){
      cataloguePromise=(async()=>{
        let data;
        if(mode==='local'){
          const response=await fetch('./data/lorcana-en.json?v=0.13.7');
          if(!response.ok)throw Error('English Lorcana catalogue could not load.');
          data=await response.json();if(data.language!=='en'||!Array.isArray(data.cards))throw Error('Invalid Lorcana catalogue.');
        }else{
          cacheStore=cacheStore||browserSnapshotStore();
          data=await loadLorcanaCatalogue({rpc,store:cacheStore,online:online()});
        }
        catalogue=data;catalogueMode=mode;fillSets(data);
        return data;
      })().finally(()=>{cataloguePromise=null;});
    }
    return cataloguePromise;
  }
  function renderPicker(){
    const signedIn=cloud();
    $('lorcanaPicker').hidden=!signedIn;
    const busy=loading||saving;
    $('lorcanaCollection').innerHTML=collections.map(c=>`<option value="${esc(c.id)}"${c.id===selectedId?' selected':''}>${esc(c.name)}${c.permission==='owner'?'':' (view only)'}</option>`).join('')||'<option value="">No collections yet</option>';
    $('lorcanaCollection').disabled=!collections.length||busy;
    $('lorcanaNewCollection').disabled=!signedIn||!online()||busy;
    const c=selected();
    $('lorcanaShare').disabled=!c||c.permission!=='owner'||!online()||busy;
    $('lorcanaAccess').textContent=!signedIn?'':!c?'Create a collection to start tracking cards. You can share it with family later.':c.permission==='owner'?'You own this collection. Owners can edit it and manage who can see it.':'View only: the owners of this collection edit it.';
  }
  function render(){
    $('lorcanaRefresh').disabled=loading||saving||!account;
    $('lorcanaImport').disabled=!canEdit()||!catalogue;
    $('lorcanaExport').disabled=!snapshot||!catalogue||loading||saving;
    $('lorcanaBackup').disabled=!snapshot||loading||saving;
    $('lorcanaImportApply').disabled=!preview||!preview.entries.length||!canEdit();
    const entries=snapshot?.entries||[],counts=new Map(entries.map(row=>[inventoryKey(row.cardId,row.variant),row.quantity]));
    const totals={normal:0,foil:0};for(const row of entries)totals[row.variant]+=row.quantity;
    $('lorcanaSummary').textContent=snapshot?`${totals.normal+totals.foil} owned copies · ${totals.normal} regular · ${totals.foil} foil · ${new Set(entries.filter(r=>r.quantity).map(r=>r.cardId)).size} printings`: 'No inventory loaded.';
    if(!account){$('lorcanaGrid').innerHTML='<div class="empty">Sign in to open your Lorcana collections.</div>';return;}
    if(!catalogue){$('lorcanaGrid').innerHTML='<div class="empty">Load the English Lorcana catalogue to browse cards.</div>';return;}
    if(!context){$('lorcanaGrid').innerHTML='<div class="empty">Create or choose a collection to start adding cards.</div>';$('lorcanaResults').textContent='';$('lorcanaMore').hidden=true;return;}
    const known=new Set(catalogue.cards.map(c=>c.id));
    const retired=[...new Set(entries.filter(r=>!known.has(r.cardId)).map(r=>r.cardId))].map(id=>({id,name:id,setCode:'',setName:'Catalogue record unavailable',number:'',variants:['normal','foil']}));
    const q=$('lorcanaSearch').value.trim().toLowerCase(),set=$('lorcanaSet').value,filter=$('lorcanaFilter').value;
    const cards=[...catalogue.cards,...retired].filter(card=>{
      const owned=(counts.get(inventoryKey(card.id,'normal'))||0)+(counts.get(inventoryKey(card.id,'foil'))||0);
      return (!set||card.setCode===set)&&(filter==='all'||(filter==='owned'?owned>0:owned===0))&&(!q||[card.name,card.number,card.identifier,card.setName,card.color].some(v=>String(v||'').toLowerCase().includes(q)));
    });
    $('lorcanaResults').textContent=`${cards.length} matching printings · English catalogue ${String(catalogue.generatedOn).slice(0,10)}`;
    $('lorcanaGrid').innerHTML=cards.slice(0,limit).map(card=>`<article class="card lorcana-card">${card.image?`<img src="${esc(card.image)}" alt="${esc(card.name)}" loading="lazy" decoding="async">`:'<div class="card-preview">No image available</div>'}<h3>${esc(card.name)}</h3><p class="meta">${esc(card.setName)} · ${esc(card.identifier||card.number)}</p>${(card.variants||[]).map(variant=>{
      const quantity=counts.get(inventoryKey(card.id,variant))||0,label=variant==='normal'?'Regular':'Foil';
      return `<form class="lorcana-quantity" data-lorcana-card="${esc(card.id)}" data-variant="${variant}"><label>${label}<input type="number" min="0" max="9999" step="1" value="${quantity}" required aria-label="${esc(card.name)}: ${label} copies owned" ${canEdit()?'':'disabled'}></label><button class="secondary" type="submit" ${canEdit()?'':'disabled'}>Save</button></form>`;
    }).join('')}</article>`).join('')||'<div class="empty">No cards match these filters. Choose All cards to start adding your collection.</div>';
    $('lorcanaMore').hidden=cards.length<=limit;
  }
  async function loadCollections(acct){
    let list;
    if(online()){
      // Accept pending invitations first so a freshly shared collection shows up immediately.
      try{await rpc('collection_claim_invites',{});}catch{/* the list below still loads */}
      list=await rpc('collection_list_mine',{});
      try{list=storeCollections(localStorage,acct.userId,list);}catch{notify('Collections loaded, but this browser could not save an offline copy.',true);}
    }else list=readCollections(localStorage,acct.userId)||[];
    collections=list;
    let remembered=null;try{remembered=localStorage.getItem(selectedCollectionKey(acct.userId));}catch{}
    selectedId=chooseCollection(collections,remembered)?.id||null;
  }
  async function loadInventory(ctx,token){
    if(online()){
      const value=await fetchCollectionSnapshot(rpc,ctx.collectionId);
      if(!current(token))return;
      snapshot=value;
      try{storeInventorySnapshot(localStorage,ctx,value);}catch{notify('Inventory loaded, but this browser could not save an offline copy.',true);}
      status(ctx.permission==='owner'?'Changes are saved to this collection.':'View only · the owners of this collection edit it.');
    }else{
      snapshot=readInventorySnapshot(localStorage,ctx);
      status(snapshot?'Offline snapshot · reconnect to edit or refresh.':'Connect to download this collection’s inventory first.');
    }
  }
  async function refresh(){
    if(!active||saving)return;
    const acct=account,token=++generation;let ctx=null;closePreview();loading=true;render();renderPicker();
    status('Loading English cards and inventory…');
    try{
      if(!acct){snapshot=null;context=null;status('Sign in under Profile to open your Lorcana collections.');return;}
      await loadCatalogue();if(!current(token))return;
      if(acct.local){
        ctx=context=deriveContext();snapshot=readInventorySnapshot(localStorage,ctx);
        status('Saved on this device. Export a backup to keep a separate copy.');
      }else{
        await loadCollections(acct);if(!current(token))return;
        ctx=context=deriveContext();renderPicker();
        if(!ctx){snapshot=null;status(collections.length?'Choose a collection.':'Create your first collection to start tracking cards.');return;}
        await loadInventory(ctx,token);
      }
    }catch(error){retireDeniedSnapshot(ctx,error);if(current(token)){snapshot=null;status(`Could not load inventory. ${error.message}`);}}
    finally{if(current(token)){loading=false;render();renderPicker();}}
  }
  async function selectCollection(id){
    if(!cloud()||!collections.some(c=>c.id===id))return;
    selectedId=id;try{localStorage.setItem(selectedCollectionKey(account.userId),id);}catch{}
    const token=++generation;closePreview();snapshot=null;context=deriveContext();loading=true;limit=60;render();renderPicker();
    status('Loading inventory…');
    try{await loadInventory(context,token);}
    catch(error){retireDeniedSnapshot(context,error);if(current(token)){snapshot=null;status(`Could not load inventory. ${error.message}`);}}
    finally{if(current(token)){loading=false;render();renderPicker();}}
  }
  async function save(entries,revision){
    if(!canEdit())throw Error('Select an editable collection and connect before saving.');
    const ctx=context,token=generation,next=mergeInventory(snapshot.entries,entries);saving=true;render();renderPicker();
    try{
      let value;
      if(ctx.cloud){
        if(!online())throw Error('Connect before saving inventory.');
        value=await saveCollectionSnapshot(rpc,ctx.collectionId,revision,next);
      }else{
        if(!navigator.locks)throw Error('This browser needs Web Locks support to edit local inventory safely.');
        value=await navigator.locks.request(inventoryStorageKey(ctx),()=>{
          if(!current(token))throw Error('Selected collection changed.');
          return saveLocalInventory(localStorage,ctx,revision,next);
        });
      }
      if(!current(token))return;
      snapshot=value;
      if(ctx.cloud)try{storeInventorySnapshot(localStorage,ctx,value);}catch{notify('Saved to the collection; offline storage is unavailable.',true);}
      closePreview();status('Owned quantities saved.');
    }catch(error){
      retireDeniedSnapshot(ctx,error);
      if(current(token)){closePreview();snapshot=null;status(`Save could not be confirmed. Refresh inventory before trying again. ${error.message}`);}
    }finally{if(current(token)){saving=false;render();renderPicker();}}
  }

  // ---- collection management: create, rename and share
  const rememberCollections=()=>{try{storeCollections(localStorage,account.userId,collections);}catch{}};
  $('lorcanaNewCollection').onclick=()=>{$('lorcanaCreateName').value='';$('lorcanaCreateStatus').textContent='';$('lorcanaCreateDialog').showModal();};
  $('lorcanaCreateCancel').onclick=()=>$('lorcanaCreateDialog').close();
  $('lorcanaCreateForm').onsubmit=async event=>{
    event.preventDefault();const name=$('lorcanaCreateName').value.trim(),acct=account;if(!name||!cloud())return;
    $('lorcanaCreateStatus').textContent='Creating…';
    try{
      const created=await rpc('collection_create',{p_name:name});
      if(accountKey(acct)!==accountKey(account))return;
      collections=[...collections,{id:created.id,name:created.name,permission:'owner',revision:0}];rememberCollections();
      $('lorcanaCreateDialog').close();await selectCollection(created.id);
    }catch(error){$('lorcanaCreateStatus').textContent=error.message;}
  };
  $('lorcanaCollection').onchange=()=>{const id=$('lorcanaCollection').value;if(id&&id!==selectedId)selectCollection(id);};
  const shareStatus=message=>{$('lorcanaShareStatus').textContent=message;};
  function renderMembers(rows){
    $('lorcanaMembers').replaceChildren(...rows.map(row=>{
      const item=document.createElement('li'),label=document.createElement('span');item.className='lorcana-member';
      const self=row.type==='member'&&row.id===account.userId;
      label.textContent=row.type==='member'?`${row.displayName}${row.email&&row.displayName!==row.email?' · '+row.email:''}${self?' (you)':''}`:`${row.email} · invited, waiting for sign-in`;
      item.append(label);
      const select=document.createElement('select');select.setAttribute('aria-label',`Access for ${row.displayName||row.email}`);
      for(const [value,text] of [['owner','Owner'],['viewer','Viewer']]){const option=document.createElement('option');option.value=value;option.textContent=text;select.append(option);}
      select.value=row.permission;
      select.onchange=()=>manage(row.type==='member'?'collection_set_member_permission':'collection_invite',row.type==='member'?{p_collection_id:selectedId,p_user_id:row.id,p_permission:select.value}:{p_collection_id:selectedId,p_email:row.email,p_permission:select.value},'Access updated.');
      const remove=document.createElement('button');remove.type='button';remove.className='secondary';remove.textContent=row.type==='member'?'Remove':'Cancel invite';
      remove.onclick=()=>manage(row.type==='member'?'collection_remove_member':'collection_cancel_invite',row.type==='member'?{p_collection_id:selectedId,p_user_id:row.id}:{p_collection_id:selectedId,p_invite_id:row.id},row.type==='member'?'Member removed.':'Invitation cancelled.');
      remove.hidden=self;
      item.append(select,remove);return item;
    }));
  }
  async function loadSharing(){
    const id=selectedId,token=++sharingToken;
    try{const rows=await rpc('collection_get_sharing',{p_collection_id:id});if(token!==sharingToken||id!==selectedId)return;renderMembers(rows);}
    catch(error){if(token===sharingToken)shareStatus(error.message);}
  }
  async function manage(name,args,done){
    const id=selectedId;shareStatus('Saving…');
    try{await rpc(name,args);if(id!==selectedId)return;shareStatus(done);}catch(error){shareStatus(error.message);}
    await loadSharing();
    // Someone who demoted themselves loses edit rights; refresh the collection list and the screen.
    try{if(online()&&cloud()){collections=await rpc('collection_list_mine',{});rememberCollections();if(!selected())selectedId=null;context=deriveContext();render();renderPicker();}}catch{}
  }
  $('lorcanaShare').onclick=()=>{
    const c=selected();if(!c||c.permission!=='owner')return;
    $('lorcanaShareName').value=c.name;shareStatus('');$('lorcanaMembers').replaceChildren();$('lorcanaShareDialog').showModal();loadSharing();
  };
  $('lorcanaShareClose').onclick=()=>{sharingToken++;$('lorcanaShareDialog').close();};
  $('lorcanaRenameForm').onsubmit=async event=>{
    event.preventDefault();const c=selected(),name=$('lorcanaShareName').value.trim();if(!c||!name)return;
    shareStatus('Saving…');
    try{await rpc('collection_rename',{p_collection_id:c.id,p_name:name});c.name=name;rememberCollections();context=deriveContext();renderPicker();render();shareStatus('Name saved.');}
    catch(error){shareStatus(error.message);}
  };
  $('lorcanaInviteForm').onsubmit=async event=>{
    event.preventDefault();const email=$('lorcanaInviteEmail').value.trim(),id=selectedId;if(!email||!id)return;
    shareStatus('Saving…');
    try{
      const result=await rpc('collection_invite',{p_collection_id:id,p_email:email,p_permission:$('lorcanaInvitePermission').value});
      $('lorcanaInviteEmail').value='';
      shareStatus(result.status==='member'?`${result.email} now has access.`:`${result.email} will get access when they sign in with that email.`);
    }catch(error){shareStatus(error.message);}
    await loadSharing();
  };

  // ---- inventory editing, import and export
  $('lorcanaGrid').addEventListener('submit',async event=>{
    const form=event.target.closest('[data-lorcana-card]');if(!form)return;event.preventDefault();
    const quantity=Number(form.querySelector('input').value);if(!validOwned(quantity)||!canEdit())return;
    await save([{cardId:form.dataset.lorcanaCard,variant:form.dataset.variant,quantity}],snapshot.revision);
  });
  for(const id of ['lorcanaSearch','lorcanaSet','lorcanaFilter'])$(id).addEventListener(id==='lorcanaSearch'?'input':'change',()=>{limit=60;render();});
  $('lorcanaMore').onclick=()=>{limit+=60;render();};
  $('lorcanaRefresh').onclick=refresh;
  $('lorcanaImport').onclick=()=>{$('lorcanaFile').value='';$('lorcanaFile').click();};
  // Backups keep the stable provider IDs (lorcana:lorcanajson:en:N); database collections map them to card IDs and back.
  const toBackupEntries=()=>{
    if(catalogueMode==='local')return snapshot.entries;
    const byId=new Map(catalogue.cards.map(c=>[c.id,c]));
    return snapshot.entries.map(row=>({...row,cardId:byId.get(row.cardId)?.legacyId})).filter(row=>row.cardId);
  };
  function previewBackup(text){
    const decoded=decodeInventory(JSON.parse(text)),old=new Map(snapshot.entries.map(r=>[inventoryKey(r.cardId,r.variant),r.quantity]));
    const byKey=catalogueMode==='local'?new Map(catalogue.cards.map(c=>[c.id,c])):new Map(catalogue.cards.map(c=>[c.legacyId,c]));
    const entries=[],rows=decoded.map((row,index)=>{
      const card=byKey.get(row.cardId),cardId=card?.id||row.cardId,line={...row,line:index+1,name:card?.name||row.cardId,before:old.get(inventoryKey(cardId,row.variant))||0};
      if(!card&&catalogueMode!=='local')return {...line,reason:'Not in the catalogue yet'};
      entries.push({cardId,variant:row.variant,quantity:row.quantity});return line;
    });
    return {entries,rows};
  }
  $('lorcanaFile').onchange=async()=>{
    const file=$('lorcanaFile').files[0],ctx=context,token=generation,revision=snapshot?.revision;
    if(!file||!canEdit())return;
    try{
      if(file.size>3000000)throw Error('Choose a file smaller than 3 MB.');
      const text=await file.text();if(!current(token)||!canEdit()||snapshot.revision!==revision)throw Error('Collection changed; preview the file again.');
      const result=file.name.toLowerCase().endsWith('.json')?previewBackup(text):previewDreamborn(text,catalogue,snapshot.entries);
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
  $('lorcanaBackup').onclick=()=>{if(snapshot)download(JSON.stringify(encodeInventory(toBackupEntries()),null,2),'lorcana-inventory.json','application/json');};
  window.addEventListener('storage',event=>{
    if(!active||!context||event.key!==inventoryStorageKey(context)||saving||loading)return;
    try{
      const next=readInventorySnapshot(localStorage,context);
      if(!next||!snapshot||next.revision>snapshot.revision){generation++;closePreview();snapshot=next;render();status('Inventory changed in another tab. Review the current counts before editing.');}
    }catch{snapshot=null;closePreview();render();status('Saved inventory could not be read. Refresh before editing.');}
  });
  window.addEventListener('online',()=>{if(active)refresh();});
  window.addEventListener('offline',()=>{if(active){render();renderPicker();status('Offline. Reconnect to edit or refresh.');}});
  function contextChanged(){
    const next=getAccount();
    if(accountKey(next)===accountKey(account)){account=next;return false;}
    const sameCatalogue=(next?.local?'local':'cloud')===catalogueMode;
    account=next;collections=[];selectedId=null;context=null;snapshot=null;if(!sameCatalogue)catalogue=null;
    generation++;loading=false;saving=false;closePreview();limit=60;render();renderPicker();
    if(active){refresh();return true;}
    return false;
  }
  function setActive(value){active=value;const started=contextChanged();if(!active)closePreview();else if(!started)refresh();}
  return {contextChanged,setActive,loadCatalogue};
}
