import {GAME,MODE_LABEL,FINISH_LABEL,modesFor,groupWants,wantTarget,loadLists,loadList,createList,renameList,setListCollection,setListVariants,deleteList,setWant,adjustWant,saveWant,matchCards,flattenTraits,setImages} from './lorcana-wishlists.js?v=0.25.0';
import {fetchCollectionSnapshot} from './lorcana-collections.js?v=0.25.0';
import {groupsOf,groupProgress,groupCover,groupRefOfWant,slug} from './card-groups.js?v=0.25.0';
import {splitCardName} from './lorcana-catalogue.js?v=0.25.0';
import {cardInfo} from './card-tile.js?v=0.25.0';

const SELECTED_KEY=userId=>`dex-hunt-lorcana-list-v1:${userId}`;

// Lorcana wishlists: pick a wishlist, see what it asks for, add cards, characters, sets and inks, and manage sharing.
// getAccount() returns {local:true}, {userId} or null. Everything here talks to the database, so it needs a connection.
export function setupLorcanaLists({getAccount,rpc,notify,loadCatalogue,openGroup=()=>{}}) {
  const $=id=>document.getElementById(id);
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let account=null,lists=[],collections=[],selectedId=null,list=null,active=false,busy=false,generation=0,sharingToken=0,searchTimer=null,searchToken=0,loaded=false,loadedAt=null;
  let catalogue=null,traits=null,results=[],chosen=null;
  // Wants that stand for a group of cards (a character, franchise, set, ink, type) know which group, and Collect wants how far along it is.
  let refs=new Map(),progress=new Map(),covers=new Map(),sizes=new Map(),editing=null;
  const accountKey=value=>value?.local?'local':value?.userId||'';
  const cloud=()=>!!account&&!account.local&&!!account.userId;
  const online=()=>navigator.onLine!==false;
  const current=token=>generation===token;
  const owner=()=>!!list&&list.permission==='owner';
  const editable=()=>owner()&&!busy&&online();
  const status=message=>{$('lorcanaListStatus').textContent=message;$('lorcanaWantStatus').textContent=message;};
  const safeImage=url=>typeof url==='string'&&url.startsWith('https://')?url:null;
  const thumb=url=>{const image=safeImage(url);return image?`<img src="${esc(image)}" alt="" loading="lazy" decoding="async">`:'<span class="lorcana-thumb" aria-hidden="true"></span>';};
  const collectionName=id=>collections.find(c=>c.id===id)?.name||'a collection';
  const fresh=()=>{loadedAt=new Date();};

  function collectionOptions(selected,allowNone=true){
    return (allowNone?'<option value="">No collection</option>':'')+collections.map(c=>`<option value="${esc(c.id)}"${c.id===selected?' selected':''}>${esc(c.name)}${c.permission==='owner'?'':' (view only)'}</option>`).join('');
  }
  function renderPicker(){
    const signedIn=cloud();
    $('lorcanaListPicker').hidden=!signedIn;
    $('lorcanaListSelect').innerHTML=lists.map(l=>`<option value="${esc(l.id)}"${l.id===selectedId?' selected':''}>${esc(l.name)}${l.permission==='owner'?'':' (view only)'}</option>`).join('')||'<option value="">No wishlists yet</option>';
    $('lorcanaListSelect').disabled=!lists.length||busy;
    $('lorcanaListNew').disabled=!signedIn||!online()||busy;
    $('lorcanaListSettings').disabled=!owner()||!online()||busy;
    $('lorcanaListCollection').innerHTML=collectionOptions(list?.collectionId||'');
    $('lorcanaListCollection').disabled=!owner()||!online()||busy;
    $('lorcanaListVariants').value=list?.variants==='all'?'all':'grouped';
    $('lorcanaListVariants').disabled=!owner()||!online()||busy;
    $('lorcanaListAdd').disabled=!editable();
    $('lorcanaListEdit').disabled=!signedIn;
    $('lorcanaListRefresh').disabled=!signedIn||!online()||busy;
    $('lorcanaListLoaded').textContent=signedIn&&loadedAt?`Last loaded ${loadedAt.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}. Use Refresh to see changes other people made.`:'';
    $('lorcanaListName').textContent=!signedIn?'Not signed in':list?.name||(lists.length?'Loading…':'No wishlist yet');
    $('lorcanaListAccess').textContent=!signedIn?'':!list?(lists.length?'':'Create one to start collecting wants.')
      :list.permission==='owner'?(list.collectionId?`Hunt compares it with ${collectionName(list.collectionId)}${list.variants==='all'?' · master set':''}`:'No collection linked'):'View only';
  }
  let cardIndex=null,indexedCatalogue=null;
  const cardById=id=>{if(indexedCatalogue!==catalogue){indexedCatalogue=catalogue;cardIndex=new Map(catalogue.cards.map(item=>[item.id,item]));}return cardIndex.get(id);};
  const PENCIL='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17Z"/><path d="m14.5 7.5 3 3"/></svg>';
  // A want is a tile like those of the Decks and Characters views: the cards that stand for it, its name, how far along it is, and a small edit icon.
  function wantTile(want,canEdit){
    const ref=refs.get(want.id),done=progress.get(want.id),size=sizes.get(want.id),images=(covers.get(want.id)?.length?covers.get(want.id):[safeImage(want.image)]).filter(Boolean);
    const finish=want.finish?` · ${FINISH_LABEL[want.finish]||esc(want.finish)}`:'',label=esc(want.label);
    const cover=`<div class="deck-cover${images.length<2?' single':''}"${ref?' data-open-group':''}>${images.map(url=>`<img src="${esc(url)}" alt="" loading="lazy" decoding="async">`).join('')||'<span class="deck-cover-blank"></span>'}</div>`;
    const cardOf=want.kind==='card'&&catalogue?cardById(want.targetId):null;
    const split=cardOf?splitCardName(want.label):null;
    const title=ref?`<button type="button" class="lorcana-want-open" data-open-group aria-label="Show the cards of ${label}"><h3>${label}</h3></button>`:split?`<div class="card-heading${split.subtitle?' has-sub':''}"><h3>${esc(split.title)}</h3>${split.subtitle?`<p class="card-subtitle">${esc(split.subtitle)}</p>`:''}</div>`:`<h3>${label}</h3>`;
    const badge=want.mode==='collect'?'Collect':`${MODE_LABEL[want.mode]} ×${want.quantity}`;
    const meter=done?`<div class="deck-progress" role="img" aria-label="${done.percent}% collected"><span style="width:${done.percent}%"></span></div>`:'';
    const edit=owner()?`<button type="button" class="want-edit" data-action="edit" aria-label="Edit ${label}"${canEdit?'':' disabled'}>${PENCIL}</button>`:'';
    const info=cardOf?`${cardInfo(cardOf)}${want.finish?`<p class="meta">${FINISH_LABEL[want.finish]||esc(want.finish)}</p>`:''}`:`<p class="meta">${esc(want.detail)}${finish}${size?` · ${size} ${size===1?'card':'cards'}`:''}</p>`;
    return `<article class="deck-tile lorcana-want-tile" data-want="${esc(want.id)}">${edit}${cover}<div class="deck-body">${title}${info}${meter}<div class="card-foot"><span class="owned-line">${done?`${done.owned} / ${done.total} · ${done.percent}%`:''}</span><span class="lorcana-mode ${esc(want.mode)}">${badge}</span></div></div></article>`;
  }
  function renderWants(){
    const holder=$('lorcanaWants');
    if(!cloud()){holder.innerHTML='<div class="empty">Sign in to open your Lorcana wishlists.</div>';return;}
    if(!list){holder.innerHTML='';return;}
    const groups=groupWants(list.wants);
    if(!groups.length){holder.innerHTML='<div class="empty">Nothing here yet. Choose “Add to wishlist” to look for a card, a character, a set or an ink.</div>';return;}
    const can=editable();
    holder.innerHTML=groups.map(group=>`<h3>${esc(group.title)} · ${group.wants.length}</h3><div class="deck-grid lorcana-want-grid">${group.wants.map(want=>wantTile(want,can)).join('')}</div>`).join('');
  }
  // The edit screen of one want: how it counts, how many, and removing it.
  const MODE_HELP={need:'Need: Hunt hides it once the linked collection holds this many.',upgrade:'Upgrade: you want another copy even if you own one.',collect:'Collect: Hunt shows every matching card the collection does not hold yet.'};
  function renderEdit(){
    if(!editing)return;
    const want=list?.wants.find(item=>item.id===editing&&item.mode),dialog=$('lorcanaWantDialog');
    if(!want){editing=null;if(dialog.open)dialog.close();return;}
    const can=editable();
    $('lorcanaWantTitle').textContent=want.label;
    $('lorcanaWantKind').textContent=`${want.detail}${want.finish?' · '+(FINISH_LABEL[want.finish]||want.finish):''}`;
    $('lorcanaWantMode').innerHTML=modesFor(want.kind).map(mode=>`<option value="${mode}"${mode===want.mode?' selected':''}${mode==='collect'&&!list.collectionId?' disabled':''}>${MODE_LABEL[mode]}${mode==='collect'&&!list.collectionId?' (link a collection first)':''}</option>`).join('');
    $('lorcanaWantMode').value=want.mode;$('lorcanaWantMode').disabled=!can;
    $('lorcanaWantHelp').textContent=MODE_HELP[want.mode]||'';
    $('lorcanaWantQuantityRow').hidden=want.mode==='collect';
    $('lorcanaWantQuantity').textContent=String(want.quantity);
    $('lorcanaWantLess').disabled=!can||want.quantity<=1;$('lorcanaWantMore').disabled=!can;$('lorcanaWantRemove').disabled=!can;
  }
  function openEdit(wantId){
    if(!owner()||!list?.wants.some(item=>item.id===wantId))return;
    editing=wantId;$('lorcanaWantStatus').textContent='';renderEdit();
    if(!$('lorcanaWantDialog').open)$('lorcanaWantDialog').showModal();
  }  const render=()=>{renderPicker();renderWants();renderEdit();};

  async function loadCollections(){
    try{collections=await rpc('collection_list_mine',{});}catch{collections=[];}
  }
  // Which group each such want stands for, and how much of it the list's collection holds. Needs the catalogue; the inventory only for Collect.
  async function loadProgress(){
    refs=new Map();progress=new Map();covers=new Map();sizes=new Map();
    const token=generation,shown=list;
    if(!shown||!shown.wants.length)return;
    try{
      const wantsCollect=!!shown.collectionId&&shown.wants.some(want=>want.mode==='collect');
      const [cat,inventory]=await Promise.all([loadCatalogue(),wantsCollect?fetchCollectionSnapshot(rpc,shown.collectionId).catch(()=>null):null]);
      if(!current(token)||list!==shown||!cat)return;
      catalogue=catalogue||cat;
      const copies=new Map();
      for(const row of inventory?.entries||[])copies.set(row.cardId,(copies.get(row.cardId)||0)+row.quantity);
      for(const want of shown.wants){
        const ref=groupRefOfWant(want,cat);if(!ref)continue;
        refs.set(want.id,ref);
        const group=groupsOf(cat,ref.kind).get(ref.key),found=groupProgress(group,card=>copies.get(card.id)||0,shown.variants);
        covers.set(want.id,groupCover(group).map(card=>card.image));sizes.set(want.id,found.total);
        if(want.mode==='collect'&&inventory)progress.set(want.id,{owned:found.owned,total:found.total,percent:found.percent});
      }
      render();
    }catch{/* the wants stay as they are without links or percentages */}
  }
  async function loadSelected(token){
    list=null;render();
    if(!selectedId)return;
    const loaded=await loadList(rpc,selectedId);
    if(!current(token))return;
    list=loaded;
    loadProgress();
  }
  async function refresh(){
    if(!active)return;
    const token=++generation;
    if(!cloud()){lists=[];list=null;selectedId=null;loaded=false;render();status(account?.local?'Wishlists need an account so you can share them. Sign in under Profile.':'Sign in under Profile to open your Lorcana wishlists.');return;}
    if(!online()){render();status('Connect to open your Lorcana wishlists.');return;}
    busy=true;render();status('Loading wishlists…');
    try{
      const [loadedLists]=await Promise.all([loadLists(rpc),loadCollections()]);if(!current(token))return;
      lists=loadedLists;let remembered=selectedId;if(!remembered)try{remembered=localStorage.getItem(SELECTED_KEY(account.userId));}catch{}
      selectedId=(lists.find(l=>l.id===remembered)||lists[0])?.id||null;
      await loadSelected(token);if(!current(token))return;
      loaded=true;fresh();
      status(!lists.length?'Create your first wishlist.':'');
    }catch(error){if(current(token)){list=null;loaded=false;status(`Could not load wishlists. ${error.message}`);}}
    finally{if(current(token)){busy=false;render();}}
  }
  async function reloadList(message){
    const token=generation,id=selectedId;
    try{const loadedList=await loadList(rpc,id);if(!current(token)||id!==selectedId)return;list=loadedList;fresh();loadProgress();if(message)status(message);}
    catch(error){if(current(token))status(`Could not refresh the wishlist. ${error.message}`);}
    render();
  }
  $('lorcanaListRefresh').onclick=()=>refresh();
  async function selectList(id){
    if(!cloud()||!lists.some(l=>l.id===id))return;
    selectedId=id;try{localStorage.setItem(SELECTED_KEY(account.userId),id);}catch{}
    const token=++generation;busy=true;render();status('Loading wishlist…');
    try{await loadSelected(token);if(current(token))status('');}
    catch(error){if(current(token))status(`Could not load this wishlist. ${error.message}`);}
    finally{if(current(token)){busy=false;render();}}
  }
  $('lorcanaListSelect').onchange=()=>{const id=$('lorcanaListSelect').value;if(id&&id!==selectedId)selectList(id);};
  $('lorcanaListVariants').onchange=async()=>{
    if(!owner())return;const id=selectedId,value=$('lorcanaListVariants').value==='all'?'all':'grouped';busy=true;render();status('Saving…');
    try{await setListVariants(rpc,id,value);if(id===selectedId){list.variants=value;const l=lists.find(x=>x.id===id);if(l)l.variants=value;status(value==='all'?'Master set: every printing is wanted separately.':'Printings with the same art count as one card.');}}
    catch(error){status(error.message);}
    finally{busy=false;render();}
  };
  $('lorcanaListCollection').onchange=async()=>{
    if(!owner())return;const id=selectedId,value=$('lorcanaListCollection').value||null;busy=true;render();status('Saving…');
    try{await setListCollection(rpc,id,value);if(id===selectedId){list.collectionId=value;const l=lists.find(x=>x.id===id);if(l)l.collectionId=value;status('Collection link saved.');}}
    catch(error){status(error.message);}
    finally{busy=false;render();}
  };

  // ---- wants: quantity, mode and removal
  async function act(wantId,action,value){
    const want=list?.wants.find(w=>w.id===wantId);if(!want||!editable())return;
    const target=wantTarget(want),id=list.id;busy=true;render();status('Saving…');
    try{
      if(action==='more')await adjustWant(rpc,id,target,1,want.mode);
      else if(action==='less')await adjustWant(rpc,id,target,-1,want.mode);
      else if(action==='remove')await setWant(rpc,id,target,null,want.version);
      else if(action==='mode'&&value)await setWant(rpc,id,target,value,want.version);
      busy=false;await reloadList('Saved.');
    }catch(error){
      busy=false;
      if(error.code==='40001')await reloadList('Someone changed this wishlist at the same time. It was refreshed; try again.');
      else{status(error.message);render();}
    }
  }
  $('lorcanaWants').addEventListener('click',event=>{
    const open=event.target.closest('[data-open-group]');
    if(open){
      const ref=refs.get(open.closest('[data-want]')?.dataset.want);
      if(ref&&list)openGroup(ref,list.collectionId||null,list.variants);
      return;
    }
    const edit=event.target.closest('[data-action="edit"]');
    if(edit)openEdit(edit.closest('[data-want]')?.dataset.want);
  });
  $('lorcanaWantMode').onchange=()=>{const value=$('lorcanaWantMode').value;const want=list?.wants.find(item=>item.id===editing);if(want&&value&&value!==want.mode)act(editing,'mode',value);};
  $('lorcanaWantLess').onclick=()=>act(editing,'less');
  $('lorcanaWantMore').onclick=()=>act(editing,'more');
  $('lorcanaWantRemove').onclick=()=>{
    const want=list?.wants.find(item=>item.id===editing);
    if(want&&confirm(`Remove ${want.label} from this wishlist?`))act(editing,'remove');
  };
  $('lorcanaWantDialog').onclose=()=>{editing=null;};
  // ---- create
  $('lorcanaListNew').onclick=()=>{$('lorcanaListCreateName').value='';$('lorcanaListCreateCollection').innerHTML=collectionOptions(collections.find(c=>c.permission==='owner')?.id||'');$('lorcanaListCreateStatus').textContent='';$('lorcanaListCreateDialog').showModal();};
  $('lorcanaListCreateCancel').onclick=()=>$('lorcanaListCreateDialog').close();
  $('lorcanaListCreateForm').onsubmit=async event=>{
    event.preventDefault();const name=$('lorcanaListCreateName').value.trim(),collectionId=$('lorcanaListCreateCollection').value||null,key=accountKey(account);if(!name||!cloud())return;
    $('lorcanaListCreateStatus').textContent='Creating…';
    try{
      const created=await createList(rpc,{name,collectionId});
      if(accountKey(account)!==key)return;
      lists=[...lists,created];$('lorcanaListCreateDialog').close();await selectList(created.id);
    }catch(error){$('lorcanaListCreateStatus').textContent=error.message;}
  };

  // ---- settings: rename, share, delete
  const shareStatus=message=>{$('lorcanaListShareStatus').textContent=message;};
  function renderMembers(rows){
    $('lorcanaListMembers').replaceChildren(...rows.map(row=>{
      const item=document.createElement('li'),label=document.createElement('span');item.className='lorcana-member';
      const self=row.type==='member'&&row.id===account.userId;
      label.textContent=row.type==='member'?`${row.displayName}${row.email&&row.displayName!==row.email?' · '+row.email:''}${self?' (you)':''}`:`${row.email} · invited, waiting for sign-in`;
      item.append(label);
      const select=document.createElement('select');select.setAttribute('aria-label',`Access for ${row.displayName||row.email}`);
      for(const [value,text] of [['owner','Owner'],['viewer','Viewer']]){const option=document.createElement('option');option.value=value;option.textContent=text;select.append(option);}
      select.value=row.permission;
      select.onchange=()=>manage(row.type==='member'?'wishlist_set_member_permission':'wishlist_invite',row.type==='member'?{p_list_id:selectedId,p_user_id:row.id,p_permission:select.value}:{p_list_id:selectedId,p_email:row.email,p_permission:select.value},'Access updated.');
      const remove=document.createElement('button');remove.type='button';remove.className='secondary';remove.textContent=row.type==='member'?'Remove':'Cancel invite';
      remove.onclick=()=>manage(row.type==='member'?'wishlist_remove_member':'wishlist_cancel_invite',row.type==='member'?{p_list_id:selectedId,p_user_id:row.id}:{p_list_id:selectedId,p_invite_id:row.id},row.type==='member'?'Member removed.':'Invitation cancelled.');
      remove.hidden=self;
      item.append(select,remove);return item;
    }));
  }
  async function loadSharing(){
    const id=selectedId,token=++sharingToken;
    try{const rows=await rpc('wishlist_get_sharing',{p_list_id:id});if(token!==sharingToken||id!==selectedId)return;renderMembers(rows);}
    catch(error){if(token===sharingToken)shareStatus(error.message);}
  }
  async function manage(name,args,done){
    const id=selectedId;shareStatus('Saving…');
    try{await rpc(name,args);if(id!==selectedId)return;shareStatus(done);}catch(error){shareStatus(error.message);}
    await loadSharing();
    // Someone who demoted themselves loses edit rights; refresh the lists and the screen.
    try{if(online()&&cloud()){lists=await loadLists(rpc);if(!lists.some(l=>l.id===selectedId))selectedId=lists[0]?.id||null;await reloadList();}}catch{}
  }
  $('lorcanaListSettings').onclick=()=>{
    if(!owner())return;
    $('lorcanaListShareName').value=list.name;shareStatus('');$('lorcanaListMembers').replaceChildren();$('lorcanaListShareDialog').showModal();loadSharing();
  };
  $('lorcanaListShareClose').onclick=()=>{sharingToken++;$('lorcanaListShareDialog').close();};
  $('lorcanaListRenameForm').onsubmit=async event=>{
    event.preventDefault();const name=$('lorcanaListShareName').value.trim();if(!owner()||!name)return;
    shareStatus('Saving…');
    try{await renameList(rpc,list,name);list.name=name;const l=lists.find(x=>x.id===list.id);if(l)l.name=name;renderPicker();shareStatus('Name saved.');}
    catch(error){shareStatus(error.message);}
  };
  $('lorcanaListInviteForm').onsubmit=async event=>{
    event.preventDefault();const email=$('lorcanaListInviteEmail').value.trim(),id=selectedId;if(!email||!id)return;
    shareStatus('Saving…');
    try{
      const result=await rpc('wishlist_invite',{p_list_id:id,p_email:email,p_permission:$('lorcanaListInvitePermission').value});
      $('lorcanaListInviteEmail').value='';
      shareStatus(result.status==='member'?`${result.email} now has access.`:`${result.email} will get access when they sign in with that email.`);
    }catch(error){shareStatus(error.message);}
    await loadSharing();
  };
  $('lorcanaListDelete').onclick=async()=>{
    if(!owner()||!confirm(`Delete “${list.name}” with everything on it? This cannot be undone.`))return;
    const id=list.id;shareStatus('Deleting…');
    try{
      await deleteList(rpc,id);
      lists=lists.filter(l=>l.id!==id);selectedId=lists[0]?.id||null;list=null;sharingToken++;$('lorcanaListShareDialog').close();
      render();if(selectedId)await selectList(selectedId);else status('Wishlist deleted. Create a new one when you need it.');
    }catch(error){shareStatus(error.message);}
  };

  // ---- add to the wishlist
  const addStatus=message=>{$('lorcanaAddStatus').textContent=message;};
  const addType=()=>$('lorcanaAddType').value;
  function renderFinishes(options){
    $('lorcanaAddFinish').innerHTML='<option value="">Any finish</option>'+options.map(finish=>`<option value="${finish}">${FINISH_LABEL[finish]||esc(finish)} only</option>`).join('');
  }
  function renderModes(){
    const kind=addType(),modes=modesFor(kind),hasCollection=!!list?.collectionId;
    $('lorcanaAddMode').innerHTML=modes.map(mode=>`<option value="${mode}"${mode==='collect'&&!hasCollection?' disabled':''}>${MODE_LABEL[mode]}${mode==='collect'&&!hasCollection?' (link a collection first)':''}</option>`).join('');
    // A single card is usually a Need; a character, franchise, set or ink is usually something to collect.
    const usable=modes.filter(mode=>mode!=='collect'||hasCollection),first=(kind!=='card'&&usable.includes('collect')?'collect':usable[0]);if(first)$('lorcanaAddMode').value=first;
    renderModeHelp();
  }
  function renderModeHelp(){
    const mode=$('lorcanaAddMode').value,kind=addType();
    $('lorcanaAddModeHelp').textContent=mode==='need'?(kind==='subject'?'Need: any card of this character will do. Hunt hides it once your collection holds enough copies.':'Need: Hunt hides this once your collection holds enough copies.')
      :mode==='upgrade'?'Upgrade: you want another copy even if you already own one, so Hunt keeps showing it.'
      :'Collect: Hunt shows every matching card your collection does not hold yet.';
    $('lorcanaAddQuantityRow').hidden=mode==='collect';
    $('lorcanaAddSubmit').disabled=!chosen;
  }
  function renderChosen(){
    $('lorcanaAddChosen').innerHTML=chosen?`<span class="lorcana-chosen">${thumb(chosen.image)}<span>Selected: <strong>${esc(chosen.label)}</strong>${chosen.detail?`<small>${esc(chosen.detail)}</small>`:''}</span></span>`:'';
    $('lorcanaAddSubmit').disabled=!chosen;
    const kind=addType();
    renderFinishes(kind==='card'&&chosen?.card?chosen.card.variants:['normal','foil']);
  }
  function renderResults(){
    $('lorcanaAddResults').innerHTML=results.map((row,index)=>`<button class="secondary" type="button" role="option" data-pick="${index}">${thumb(row.image)}<span><strong>${esc(row.label)}</strong><small>${esc(row.detail)}</small></span></button>`).join('')
      ||($('lorcanaAddSearch').value.trim()?'<p class="muted">No matches.</p>':'');
  }
  async function resetAddType(){
    const kind=addType();chosen=null;results=[];$('lorcanaAddSearch').value='';
    const searching=kind==='card'||kind==='subject';
    $('lorcanaAddSearchRow').hidden=!searching;$('lorcanaAddPickRow').hidden=searching;
    $('lorcanaAddSearchLabel').textContent=kind==='card'?'Card name, number or ink':'Character name';
    renderResults();renderModes();renderChosen();
    if(searching)return;
    $('lorcanaAddPickLabel').textContent=kind==='set'?'Set':'Ink, card type or subtype';
    $('lorcanaAddPick').innerHTML='<option value="">Loading…</option>';
    try{
      let options;
      if(kind==='set'){
        catalogue=catalogue||await loadCatalogue();
        const images=setImages(catalogue);
        options=[...catalogue.sets].sort((a,b)=>a.code.localeCompare(b.code,undefined,{numeric:true})).map(set=>({id:set.id,label:set.name,detail:`Set ${set.code}`,image:images.get(set.code)||null}));
      }else{
        traits=traits||flattenTraits(await rpc('catalog_traits',{p_game:GAME,p_language:'en'}));
        options=traits.map(trait=>({id:trait.id,label:trait.label,detail:'',image:trait.image}));
      }
      if(addType()!==kind)return;
      results=options;
      $('lorcanaAddPick').innerHTML='<option value="">Choose…</option>'+options.map((row,index)=>`<option value="${index}">${esc(row.label)}${row.detail?` · ${esc(row.detail)}`:''}</option>`).join('');
    }catch(error){addStatus(error.message);$('lorcanaAddPick').innerHTML='<option value="">Unavailable</option>';}
  }
  $('lorcanaListAdd').onclick=async()=>{
    if(!editable())return;
    addStatus('');$('lorcanaAddQuantity').value='1';$('lorcanaAddType').value='card';await resetAddType();$('lorcanaAddDialog').showModal();
    try{catalogue=catalogue||await loadCatalogue();}catch(error){addStatus(`Cards could not load. ${error.message}`);}
  };
  $('lorcanaAddCancel').onclick=()=>$('lorcanaAddDialog').close();
  $('lorcanaAddType').onchange=resetAddType;
  $('lorcanaAddMode').onchange=renderModeHelp;
  $('lorcanaAddSearch').addEventListener('input',()=>{
    const kind=addType(),query=$('lorcanaAddSearch').value.trim(),token=++searchToken;clearTimeout(searchTimer);chosen=null;renderChosen();
    if(!query){results=[];renderResults();return;}
    searchTimer=setTimeout(async()=>{
      try{
        if(kind==='card'){
          catalogue=catalogue||await loadCatalogue();if(token!==searchToken)return;
          results=matchCards(catalogue,query).map(card=>({kind:'card',id:card.id,label:card.name,detail:`${card.setName} · ${card.identifier||card.number}${card.color?' · '+card.color:''}`,image:card.image,card}));
        }else{
          const found=await rpc('catalog_subjects',{p_game:GAME,p_language:'en',p_kind:'character',p_query:query,p_limit:20,p_offset:0});if(token!==searchToken)return;
          results=(found.subjects||[]).map(subject=>({kind:'subject',id:subject.id,label:subject.name,detail:`${subject.cardCount} cards`,image:subject.image}));
        }
        renderResults();
      }catch(error){if(token===searchToken)addStatus(error.message);}
    },200);
  });
  const choose=index=>{
    const row=results[Number(index)];if(!row)return;
    const kind=addType();chosen={kind,id:row.id,label:row.label,detail:row.detail,image:row.image,card:row.card||null};renderChosen();renderModes();
  };
  $('lorcanaAddResults').addEventListener('click',event=>{const button=event.target.closest('[data-pick]');if(button)choose(button.dataset.pick);});
  $('lorcanaAddPick').onchange=()=>{const index=$('lorcanaAddPick').value;if(index==='')chosen=null;else{const row=results[Number(index)];chosen={kind:addType(),id:row.id,label:row.label,detail:row.detail,image:row.image,card:null};}renderChosen();renderModes();};
  $('lorcanaAddForm').onsubmit=async event=>{
    event.preventDefault();if(!chosen||!editable())return;
    const mode=$('lorcanaAddMode').value,finish=$('lorcanaAddFinish').value||null,quantity=Math.max(1,Math.min(999,Number($('lorcanaAddQuantity').value)||1));
    const target={kind:chosen.kind,id:chosen.id,finish},label=chosen.label;
    busy=true;render();addStatus('Adding…');
    try{
      await saveWant(rpc,list,target,mode,quantity);
      busy=false;await reloadList();addStatus(`Added ${label} as ${MODE_LABEL[mode]}.`);
      chosen=null;results=[];$('lorcanaAddSearch').value='';renderResults();renderChosen();
    }catch(error){
      busy=false;render();
      if(error.code==='40001'){await reloadList();addStatus('Someone changed this wishlist at the same time. It was refreshed; add again.');}
      else addStatus(error.message);
    }
  };

  window.addEventListener('online',()=>{if(active&&!loaded)refresh();});
  window.addEventListener('offline',()=>{if(active){render();status('Offline. Connect to open or edit your Lorcana wishlists.');}});
  $('lorcanaListEdit').onclick=()=>$('lorcanaListManageDialog').showModal();

  // ---- adding a card from the card popup (Database and Collection tabs): the wishlists you own, and the add itself
  async function addTargets(){
    if(!cloud())throw Error('Sign in under Profile to use wishlists.');
    if(!online())throw Error('Connect to add cards to a wishlist.');
    const owned=(await loadLists(rpc)).filter(l=>l.permission==='owner');
    return {lists:owned.map(l=>({id:l.id,name:l.name,detail:''})),selectedId:owned.find(l=>l.id===selectedId)?.id||owned[0]?.id||null,
      modes:modesFor('card').map(code=>({code,label:MODE_LABEL[code]})),note:'Create a wishlist under Lists first.'};
  }
  async function addCard(listId,card,mode){
    if(!cloud()||!online())throw Error('Connect to add cards to a wishlist.');
    const target={kind:'card',id:card.id,finish:null},full=await loadList(rpc,listId);
    if(full.permission!=='owner')throw Error('Only the owners of a wishlist can add to it.');
    const existing=full.wants.find(w=>{const t=wantTarget(w);return t.kind==='card'&&t.id===card.id&&!t.finish&&w.mode===mode;});
    if(existing)return `${card.name} is already on ${full.name} as ${MODE_LABEL[mode]}. Change the amount under Lists.`;
    await saveWant(rpc,full,target,mode,1);
    if(listId===selectedId)await reloadList();
    return `${card.name} added to ${full.name} as ${MODE_LABEL[mode]}.`;
  }
  // ---- adding the missing cards of a deck as Need wants (Decks tab)
  async function deckTargets(){
    if(!cloud())throw Error('Sign in under Profile to use wishlists.');
    if(!online())throw Error('Connect to add cards to a wishlist.');
    const owned=(await loadLists(rpc)).filter(l=>l.permission==='owner');
    return {lists:owned.map(l=>({id:l.id,name:l.name,collectionId:l.collectionId})),selectedId:owned.find(l=>l.id===selectedId)?.id||owned[0]?.id||null};
  }
  // items: [{card, finish (null = any), needed, missing}]. A Need compares its quantity with the copies in the wishlist's linked collection,
  // so when that is the collection the deck was measured against the want asks for the copies the deck needs; otherwise for those still missing.
  // Wants that are already Need grow to that quantity and never shrink; a card already wanted as Upgrade or Collect is left alone.
  async function addNeeds(listId,items,collectionId=null){
    if(!cloud()||!online())throw Error('Connect to add cards to a wishlist.');
    const full=await loadList(rpc,listId);
    if(full.permission!=='owner')throw Error('Only the owners of a wishlist can add to it.');
    const compared=!!collectionId&&full.collectionId===collectionId,result={added:0,raised:0,unchanged:0,skipped:0,listName:full.name};
    for(const item of items){
      const quantity=Math.min(999,compared?item.needed:item.missing),finish=item.finish||null;
      const existing=full.wants.find(w=>w.kind==='card'&&w.targetId===item.card.id&&(w.finish||null)===finish);
      if(existing?.mode&&existing.mode!=='need'){result.skipped++;continue;}
      if(existing?.mode==='need'&&existing.quantity>=quantity){result.unchanged++;continue;}
      await saveWant(rpc,full,{kind:'card',id:item.card.id,finish},'need',quantity);
      if(existing?.mode==='need')result.raised++;else result.added++;
    }
    if(listId===selectedId)await reloadList();
    return result;
  }
  // ---- adding a whole group (character, franchise, set, ink, card type, subtype) from its page
  const TRAIT_TYPE={franchise:'franchise',ink:'ink',cardType:'card_kind',subtype:'subtype'};
  async function groupTarget(ref,label){
    if(ref.kind==='set'){
      const cat=await loadCatalogue(),set=(cat?.sets||[]).find(item=>String(item.code)===ref.key);
      if(!set)throw Error('This set is not in the database yet.');
      return {kind:'set',id:set.id};
    }
    if(ref.kind==='character'){
      const found=await rpc('catalog_subjects',{p_game:GAME,p_language:'en',p_kind:'character',p_query:label,p_limit:20,p_offset:0});
      const subject=(found.subjects||[]).find(item=>slug(item.name)===ref.key);
      if(!subject)throw Error('This character is not in the database yet.');
      return {kind:'subject',id:subject.id};
    }
    const types=await rpc('catalog_traits',{p_game:GAME,p_language:'en'});
    const trait=(types||[]).find(type=>type.type===TRAIT_TYPE[ref.kind])?.traits?.find(item=>slug(item.label)===ref.key);
    if(!trait)throw Error('This is not in the database yet.');
    return {kind:'trait',id:String(trait.id)};
  }
  // Adds the group to a wishlist you own. A group that is already wanted (in any mode) is left as it is.
  async function addGroup(listId,ref,label,mode,quantity=1){
    if(!cloud()||!online())throw Error('Connect to add to a wishlist.');
    const full=await loadList(rpc,listId);
    if(full.permission!=='owner')throw Error('Only the owners of a wishlist can add to it.');
    const target=await groupTarget(ref,label);
    if(!modesFor(target.kind).includes(mode)||(mode==='collect'&&!full.collectionId))throw Error(mode==='collect'?'Link a collection to this wishlist first.':'This cannot be added that way.');
    const existing=full.wants.find(want=>want.kind===target.kind&&want.targetId===target.id&&want.mode);
    if(existing)return {status:'exists',mode:existing.mode,listName:full.name};
    await saveWant(rpc,full,{...target,finish:null},mode,mode==='collect'?1:Math.max(1,Math.min(999,quantity)));
    if(listId===selectedId)await reloadList();
    return {status:'added',mode,listName:full.name};
  }
  function contextChanged(){
    const next=getAccount();
    if(accountKey(next)===accountKey(account)){account=next;return false;}
    account=next;lists=[];collections=[];selectedId=null;list=null;loaded=false;loadedAt=null;generation++;busy=false;render();
    if(active){refresh();return true;}
    return false;
  }
  // Coming back to the screen keeps what is loaded; Refresh (or a change of account) fetches again.
  function setActive(value){active=value;const started=contextChanged();if(active&&!started){if(loaded)render();else refresh();}}
  return {contextChanged,setActive,addTargets,addCard,deckTargets,addNeeds,addGroup};
}
