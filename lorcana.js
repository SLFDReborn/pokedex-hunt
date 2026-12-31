import {deckContains,deckCopies,deckOptions,wishlistMatches,isProductDeck} from './product-decks.js?v=0.28.0';
import {cardInfo} from './card-tile.js?v=0.28.0';
import {emptyDeckState,setProductOwned,setDeckOwned,draftToDeck,upsertDeck,removeDeck,mergeDeckState,stateOfGame,readDeckSnapshot,storeDeckSnapshot,fetchDeckState,saveDeckConfirmed,decksUnsupported} from './lorcana-deck-state.js?v=0.28.0';
import {setupLorcanaDecks} from './lorcana-decks.js?v=0.28.0';
import {setupLorcanaViews} from './lorcana-views.js?v=0.28.0';
import {setupLorcanaGroups} from './lorcana-groups.js?v=0.28.0';
import {kindInfo,groupRefOfWant} from './card-groups.js?v=0.28.0';
import {loadLists,loadList,loadHunt} from './lorcana-wishlists.js?v=0.28.0';
import {inventoryKey,mergeInventory,previewDreamborn,exportDreamborn,exportImportReport,encodeInventory,decodeInventory,importedQuantity,decodeBackupDecks,summarizeImport,importNeedResult} from './lorcana-core.js?v=0.28.0';
import {readInventorySnapshot,storeInventorySnapshot,inventoryStorageKey} from './lorcana-storage.js?v=0.28.0';
import {loadLorcanaCatalogue,browserSnapshotStore,lorcanaFacts,sortLorcanaCards,matchesLorcanaQuery,lorcanaFilterOptions,groupVariants,versionsOf,splitCardName} from './lorcana-catalogue.js?v=0.28.0';
import {storeCollections,readCollections,chooseCollection,selectedCollectionKey,fetchCollectionSnapshot,saveCollectionSnapshot,collectionsOfGame} from './lorcana-collections.js?v=0.28.0';
import {setupWorkspace} from './workspace.js?v=0.28.0';
import {friendlyError,errorDetail} from './workspace-core.js?v=0.28.0';
import {renderCollectionPicker,setupCollectionSharing} from './collection-sharing.js?v=0.28.0';
import {copiesText} from './card-detail.js?v=0.28.0';
import {autoLoadMore} from './auto-more.js?v=0.28.0';
import {createMultiSelect} from './multiselect.js?v=0.28.0';
import {inkIcon,inkIcons,passesAny} from './card-filters.js?v=0.28.0';

// getAccount() returns {userId} when signed in, or null. Collections and the English catalogue live in the database; the screen keeps an offline copy of
// what it last loaded for the signed-in person.
// The same screen serves the Database tab (every card, owned ones in colour) and the Collection tab (owned cards only); cards open in the shared
// popup (cardDetail), where owners change copies and add the card to a wishlist ({load(), add(listId, mode, card)}).
export function setupLorcana({getAccount,rpc,notify,store=null,cardDetail=null,wishlist=null,features=null,onRoute=()=>{}}) {
  const $=id=>document.getElementById(id);
  const feature=()=>features?.get()||{reservations:false,perGameCollections:false};
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let account=null,collections=[],selectedId=null,context=null,snapshot=null,catalogue=null,cataloguePromise=null,cacheStore=store,generation=0,loading=false,saving=false,active=false,limit=60,preview=null,mode='database',lastStatus='';
  // Deck ownership of the selected collection ({revision,state}); null while unknown. deckAvailable is false on databases without the deck functions.
  let deckSnapshot=null,deckAvailable=true;
  const fullCards=new Map();
  let relevance=null,relevanceLists=[],relevanceRequest=0;
  const chosenDeck=()=>decksUi.visible().find(deck=>deck.id===$('lorcanaDeck').value);
  let deckOptionsHtml='';
  function fillDeckOptions(){
    const list=decksUi.visible(),keep=$('lorcanaDeck').value,html=deckOptions(list,keep);
    if(html!==deckOptionsHtml){$('lorcanaDeck').innerHTML=html;deckOptionsHtml=html;}
    if(keep&&!list.some(deck=>deck.id===keep))$('lorcanaDeck').value='';
  }
  // Groups (characters, franchises, sets ...) that are on one of the person's wishlists in any mode: group key -> [{name, mode}].
  let wishlistGroups=new Map();
  const wishlistedBy=ref=>wishlistGroups.get(ref.kind+'/'+ref.key)||[];
  async function loadWishlistGroups(lists,request,token){
    try{
      const full=await Promise.all(lists.map(list=>loadList(rpc,list.id)));
      if(request!==relevanceRequest||!current(token)||!catalogue)return;
      const index=new Map();
      for(const list of full)for(const want of list.wants){
        if(!want.mode||want.kind==='card')continue;
        const ref=groupRefOfWant(want,catalogue);if(!ref)continue;
        const key=ref.kind+'/'+ref.key;
        if(!index.has(key))index.set(key,[]);
        index.get(key).push({name:list.name,mode:want.mode});
      }
      wishlistGroups=index;render();
    }catch{/* no wishlist icons this time */}
  }
  async function refreshRelevance(){
    const request=++relevanceRequest,token=generation;
    relevance=null;relevanceLists=[];
    if(!wishlist||!cloud()||!online()){wishlistGroups=new Map();render();return;}
    $('lorcanaWishlistStatus').textContent='Loading wishlist relevance…';
    render();
    try{
      const lists=await loadLists(rpc);
      const result=lists.length?await loadHunt(rpc,lists.map(list=>list.id)):{cards:new Map(),matches:[],complete:true};
      if(request!==relevanceRequest||!current(token))return;
      relevance=result;relevanceLists=lists;
      loadWishlistGroups(lists,request,token);
      $('lorcanaWishlistStatus').textContent=result.complete?'Wishlist badges show cards still wanted, after copies in each wishlist’s linked collection.':'Partial wishlist results: some badges and deck counts may be missing.';
    }catch(error){if(request===relevanceRequest&&current(token))$('lorcanaWishlistStatus').textContent='Wishlist relevance unavailable. Refresh to retry.';}
    if(request===relevanceRequest&&current(token))render();
  }
  let inkSelected=new Set(),raritySelected=new Set();
  const rerender=()=>{limit=60;render();};
  const inkSelect=createMultiSelect($('lorcanaInk'),{label:'Ink',noun:'inks',filter:true,onChange:ids=>{inkSelected=ids;rerender();}});
  const raritySelect=createMultiSelect($('lorcanaRarity'),{label:'Rarity',noun:'rarities',filter:true,onChange:ids=>{raritySelected=ids;rerender();}});
  const GROUP_KEY='dex-hunt-lorcana-group-v1';
  let groupVariantsOn=true;
  try{groupVariantsOn=localStorage.getItem(GROUP_KEY)!=='0';}catch{/* grouped */}
  const groupOn=()=>groupVariantsOn;
  const accountKey=value=>value?.userId||'';
  const current=token=>generation===token;
  const cloud=()=>!!account;
  const selected=()=>collections.find(c=>c.id===selectedId)||null;
  const online=()=>navigator.onLine!==false;
  const canEdit=()=>!!context&&!!snapshot&&!loading&&!saving&&context.permission==='owner'&&online();
  const status=message=>{lastStatus=message;$('lorcanaStatus').textContent=message;};
  const retireDeniedSnapshot=(ctx,error)=>{
    if(ctx&&(error.code==='42501'||error.unauthorized))try{localStorage.removeItem(inventoryStorageKey(ctx));}catch{}
  };
  const download=(value,name,type)=>{const url=URL.createObjectURL(new Blob([value],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  const deriveContext=()=>{
    if(!account)return null;
    const c=selected();
    return c?{key:account.userId+':'+c.id,collectionId:c.id,name:c.name,permission:c.permission}:null;
  };
  function closePreview(){preview=null;if($('lorcanaImportDialog').open)$('lorcanaImportDialog').close();$('lorcanaImportRows').replaceChildren();$('lorcanaFile').value='';}
  function fillSets(data){
    const options=lorcanaFilterOptions(data);
    const keep=$('lorcanaSet').value;
    $('lorcanaSet').innerHTML='<option value="">All sets</option>'+options.sets.map(set=>`<option value="${esc(set.code)}">${esc(set.name)} · ${esc(set.code)}</option>`).join('');
    if([...$('lorcanaSet').innerHTML.matchAll(/value="([^"]*)"/g)].some(match=>match[1]===keep))$('lorcanaSet').value=keep;
    inkSelected=new Set([...inkSelected].filter(ink=>options.inks.includes(ink)));raritySelected=new Set([...raritySelected].filter(rarity=>options.rarities.includes(rarity)));
    inkSelect.setOptions(options.inks.map(ink=>({id:ink,label:ink,icon:inkIcon(ink)})),inkSelected);
    raritySelect.setOptions(options.rarities.map(rarity=>({id:rarity,label:rarity})),raritySelected);
  }  async function loadCatalogue(){
    if(!cataloguePromise){
      cataloguePromise=(async()=>{
        cacheStore=cacheStore||browserSnapshotStore();
        const data=await loadLorcanaCatalogue({rpc,store:cacheStore,online:online()});
        catalogue=data;fillSets(data);
        return data;
      })().finally(()=>{cataloguePromise=null;});
    }
    return cataloguePromise;
  }
  function renderPicker(){
    renderCollectionPicker('lorcana',{collections,selectedId,signedIn:cloud(),busy:loading||saving,online:online()});
  }
  const ownedOf=(counts,card)=>(counts.get(inventoryKey(card.id,'normal'))||0)+(counts.get(inventoryKey(card.id,'foil'))||0);
  // Rebuilt only when the inventory changes: decks and groups ask for the copies of thousands of cards.
  let countsFor=null,countsMap=null;
  const countsOf=()=>{if(countsFor!==snapshot||!countsMap){countsFor=snapshot;countsMap=new Map((snapshot?.entries||[]).map(row=>[inventoryKey(row.cardId,row.variant),row.quantity]));}return countsMap;};
  const clearGrid=message=>{$('lorcanaGrid').innerHTML=`<div class="empty">${message}</div>`;$('lorcanaResults').textContent='';$('lorcanaMore').hidden=true;};
  const ownershipFilter=()=>mode==='collection'?'owned':($('lorcanaFilter').value||'all');

  // ---- decks: ownership of published decks (and later the person's own decks) is saved with the collection
  const deckMessage=()=>!account?'Sign in under Profile to get started.':!context?(collections.length?'Choose a collection under Manage…':'Create your first collection under Manage… to get started.'):loading||!catalogue?'Loading…':lastStatus;
  async function loadDecks(ctx,token){
    deckAvailable=true;
    try{
      if(!online()){deckSnapshot=readDeckSnapshot(localStorage,ctx);return;}
      const value=await fetchDeckState(rpc,ctx.collectionId);
      if(!current(token))return;
      deckSnapshot=value;
      try{storeDeckSnapshot(localStorage,ctx,value);}catch{/* works without an offline copy */}
    }catch(error){
      if(!current(token))return;
      deckSnapshot=null;
      if(decksUnsupported(error))deckAvailable=false;
    }
  }
  async function saveDecks(next){
    if(!canEdit()||!deckSnapshot||!deckAvailable)throw Error('Select an editable collection and connect before saving decks.');
    const ctx=context,token=generation;saving=true;render();renderPicker();
    try{
      const value=await saveDeckConfirmed(rpc,ctx.collectionId,deckSnapshot.revision,next);
      workspace.invalidate();
      try{storeDeckSnapshot(localStorage,ctx,value);}catch{/* works without an offline copy */}
      if(current(token))deckSnapshot=value;
    }finally{if(current(token)){saving=false;render();renderPicker();}}
  }
  // Applies an edit to the saved deck state; a failure is shown to the person and the state is read again (it may have changed elsewhere).
  async function changeDecks(edit){
    try{await saveDecks(edit(deckSnapshot.state));return true;}
    catch(error){if(error.cancelled)return false;notify(`Could not save the deck. ${friendlyError(error)}`,true);if(context&&online())loadDecks(context,generation).then(render);return false;}
  }
  const views=setupLorcanaViews({changed:()=>{render();onRoute();}});
  const workspace=setupWorkspace({game:'lorcana',rpc,notify,online,views,collection:selected,features:feature,languages:()=>['en'],canEditDecks:()=>canEdit(),
    message:()=>!account?'Sign in under Profile to open your collections.':!cloud()?'Binders and the wishlist need an account. Sign in under Profile.':!context?(collections.length?'Choose a collection under Manage…':'Create your first collection under Manage… to get started.'):loading||!catalogue?'Loading…':'',
    panels:{binders:'lorcanaBindersPanel',wishlist:'lorcanaWishlistPanel'}});
  const setGroupVariants=grouped=>{groupVariantsOn=grouped;try{localStorage.setItem(GROUP_KEY,groupVariantsOn?'1':'0');}catch{/* not remembered */}$('lorcanaGroup').checked=groupVariantsOn;limit=60;render();};
  // Which wishlists still want each card (from the Hunt result loaded for the badges), indexed once per result.
  let wantedFor=null,wantedIndex=null;
  const wantedBy=cards=>{
    if(!relevance)return [];
    if(wantedFor!==relevance){wantedFor=relevance;wantedIndex=new Map();for(const match of relevance.matches){let lists=wantedIndex.get(match.cardId);if(!lists){lists=new Set();wantedIndex.set(match.cardId,lists);}lists.add(match.listId);}}
    const found=new Set();
    for(const card of cards){const lists=wantedIndex.get(card.id);if(lists)for(const id of lists)found.add(id);}
    return [...found].map(id=>relevanceLists.find(list=>list.id===id)?.name||'Wishlist');
  };
  const groupsUi=setupLorcanaGroups({views,wantedBy,wishlistedBy,
    canWishlist:()=>!!wishlist?.addGroup&&cloud()&&online(),wishlistTargets:()=>wishlist.deckTargets(),
    async addToWishlist(listId,ref,label,mode,quantity){const result=await wishlist.addGroup(listId,ref,label,mode,quantity);refreshRelevance();return result;},catalogue:()=>catalogue,ready:()=>!!account&&!!catalogue&&!!context&&!loading,message:deckMessage,hasInventory:()=>!!snapshot,
    ownedOf:card=>{const counts=countsOf();return (counts.get(inventoryKey(card.id,'normal'))||0)+(counts.get(inventoryKey(card.id,'foil'))||0);},
    variants:()=>groupOn()?'grouped':'all',setVariants:setGroupVariants,openCard:id=>openCard(id),collectionName:()=>context?.name||'this collection'});
  const decksUi=setupLorcanaDecks({views,
    catalogue:()=>catalogue,hasInventory:()=>!!snapshot,state:()=>deckSnapshot?.state||emptyDeckState(),stateAvailable:()=>deckAvailable&&!!deckSnapshot,
    ownedOf:(card,finish)=>countsOf().get(inventoryKey(card.id,finish))||0,
    ready:()=>!!account&&!!catalogue&&!!context&&!loading,canEdit:()=>canEdit(),message:deckMessage,reservations:workspace.reservations,
    relevance:()=>relevance?{hunt:relevance,lists:relevanceLists}:null,
    notify,download:(text,name)=>download(text,name,'text/plain;charset=utf-8'),
    canWishlist:()=>!!wishlist?.deckTargets&&cloud()&&online(),collectionId:()=>context?.collectionId||null,
    wishlistTargets:()=>wishlist.deckTargets(),
    async addNeeds(listId,items){const result=await wishlist.addNeeds(listId,items,context?.collectionId||null);refreshRelevance();return result;},
    openCard:id=>openCard(id),
    showCards:deck=>{$('lorcanaDeck').value=deck.id;limit=60;views.open('cards');render();onRoute();window.scrollTo({top:0,behavior:'instant'});},
    async setOwned(deck,owned){
      await changeDecks(state=>isProductDeck(deck)?setProductOwned(state,deck.code,owned):setDeckOwned(state,deck.id,owned));
    },
    async saveDeck(draft,previous){
      let saved=null;
      const done=await changeDecks(state=>{saved=draftToDeck(draft,previous);return upsertDeck(state,saved);});
      return done?saved:null;
    },
    async deleteDeck(deck){return changeDecks(state=>removeDeck(state,deck.id));},
    async addMissing(items){
      if(!items.length||!canEdit())return;
      const counts=countsOf();
      await save(items.map(item=>({cardId:item.card.id,variant:item.finish,quantity:(counts.get(inventoryKey(item.card.id,item.finish))||0)+item.quantity})),snapshot.revision);
    }
  });
  function render(){views.render();renderCards();fillDeckOptions();decksUi.render();groupsUi.render();workspace.render();}
  function renderCards(){
    $('lorcanaWishlist').disabled=!relevance;
    $('lorcanaManage').disabled=!account;
    $('lorcanaRefresh').disabled=loading||saving||!account;
    $('lorcanaImport').disabled=!canEdit()||!catalogue;
    $('lorcanaExport').disabled=!snapshot||!catalogue||loading||saving;
    $('lorcanaBackup').disabled=!snapshot||loading||saving;
    $('lorcanaImportApply').disabled=!preview||!preview.entries.length||!canEdit();
    const entries=snapshot?.entries||[],counts=countsOf();
    const totals={normal:0,foil:0};for(const row of entries)totals[row.variant]+=row.quantity;
    $('lorcanaName').textContent=context?.name||'No collection';
    $('lorcanaSummary').textContent=snapshot?`${totals.normal+totals.foil} copies · ${totals.normal} regular · ${totals.foil} foil · ${new Set(entries.filter(r=>r.quantity).map(r=>r.cardId)).size} cards`:'';
    if(!account){clearGrid('Sign in under Profile to browse and collect Lorcana cards.');return;}
    if(!catalogue){clearGrid('Loading the Lorcana catalogue…');return;}
    if(!context){clearGrid(collections.length?'Choose a collection under Manage…':'Create your first collection under Manage… to browse and collect cards.');return;}
    const known=new Set(catalogue.cards.map(c=>c.id));
    const retired=[...new Set(entries.filter(r=>!known.has(r.cardId)).map(r=>r.cardId))].map(id=>({id,name:id,setCode:'',setName:'Catalogue record unavailable',number:'',variants:['normal','foil']}));
    const query=$('lorcanaSearch').value.trim(),set=$('lorcanaSet').value,filter=ownershipFilter();
    // Printings with the same art count as one card: copies are added up over the group, and the ownership filter looks at the group's total.
    const grouped=groupOn(),familyOwned=new Map();
    for(const card of catalogue.cards)if(card.family)familyOwned.set(card.family,(familyOwned.get(card.family)||0)+ownedOf(counts,card));
    const ownedIn=card=>grouped&&card.family?familyOwned.get(card.family)||0:ownedOf(counts,card);
    const matching=sortLorcanaCards([...catalogue.cards,...retired],catalogue.sets).filter(card=>
      deckContains(chosenDeck(),card)&&(!relevance||!$('lorcanaWishlist').value||wishlistMatches(relevance,grouped&&card.family&&!chosenDeck()?catalogue.cards.filter(other=>other.family===card.family):[card],chosenDeck()).length>0)&&(!set||card.setCode===set)&&passesAny(inkSelected,String(card.color||'').split('-'))&&passesAny(raritySelected,[card.rarity])&&matchesLorcanaQuery(card,query)
      &&(filter==='all'||(filter==='owned'?ownedIn(card)>0:ownedIn(card)===0)));
    const items=(grouped?groupVariants(matching,card=>ownedOf(counts,card)):matching.map(card=>({key:card.id,cards:[card],owned:ownedOf(counts,card)})))
      .map(item=>({...item,card:item.cards.find(card=>ownedOf(counts,card)>0)||item.cards[0],versions:item.cards[0].family&&grouped?catalogue.cards.filter(card=>card.family===item.cards[0].family).length:1}));
    const cards=items;
    $('lorcanaResults').textContent=`${cards.length} cards ${filter==='owned'?'owned':filter==='missing'?'not owned yet':'in the catalogue'}${cards.length>limit?` · showing ${limit}`:''}`;
    $('lorcanaGrid').innerHTML=cards.slice(0,limit).map(({card,versions,cards:itemCards})=>{
      const owned=ownedIn(card),badge=versions>1?`<span class="version-badge" title="Printings with the same art">${versions} versions</span>`:'';
      const wanted=wishlistMatches(relevance,grouped&&card.family&&!chosenDeck()?catalogue.cards.filter(other=>other.family===card.family):itemCards,chosenDeck());
      const wishlistBadge=wanted.length?`<span class="wishlist-badge" title="${esc([...new Set(wanted.map(match=>relevanceLists.find(list=>list.id===match.listId)?.name||'Wishlist'))].join(', '))}">★ Still wanted</span>`:'';
      const quantity=itemCards.reduce((sum,item)=>sum+deckCopies(chosenDeck(),item),0);
      return `<article class="card browse-card ${owned?'owned':'unowned'}" data-lorcana-card="${esc(card.id)}" role="button" tabindex="0" aria-label="${esc(card.name)}, ${esc(card.setName)} ${esc(card.identifier||card.number)}${versions>1?`, ${versions} versions`:''}. ${esc(copiesText(owned))}"><div class="card-art">${card.image?`<img src="${esc(card.image)}" alt="" loading="lazy" decoding="async">`:'<div class="card-preview">No image available</div>'}${badge||wishlistBadge?`<span class="card-badges">${badge}${wishlistBadge}</span>`:''}</div>${(({title,subtitle})=>`<div class="card-heading${subtitle?' has-sub':''}"><h3>${esc(title)}</h3>${subtitle?`<p class="card-subtitle">${esc(subtitle)}</p>`:''}</div>`)(splitCardName(card.name))}${cardInfo(card)}<div class="card-foot"><span class="owned-line">${esc(copiesText(owned))}${quantity?` &middot; ${quantity} in deck`:''}</span>${inkIcons(card.color)}</div></article>`;
    }).join('')||`<div class="empty">${mode==='collection'?'No owned cards match these filters. Open a card in the Database tab to add copies.':'No cards match these filters.'}</div>`;    $('lorcanaMore').hidden=cards.length<=limit;
  }

  // ---- the card popup: owners change copies there, never in the grid
  const cardById=id=>catalogue?.cards.find(c=>c.id===id)||null;
  const reservedText=new Map();
  function detailView(card){
    const counts=countsOf(),can=canEdit(),full=fullCards.get(card.id)||null;
    const versions=versionsOf(card,catalogue).map(other=>({key:other.id,label:`${other.setName} · ${other.identifier||other.number}${other.rarity?' · '+other.rarity:''}`,copies:ownedOf(counts,other),current:other.id===card.id}));
    return {key:card.id,versions,openVersion:key=>openCard(key),title:card.name,subtitle:`${card.setName} · ${card.identifier||card.number}`,image:full?.attributes?.imageFull||card.image,facts:[...lorcanaFacts(card,full),...(reservedText.get(card.id)?[['Reserved',reservedText.get(card.id)]]:[])],
      finishes:(card.variants||[]).map(variant=>({code:variant,label:variant==='normal'?'Regular':'Foil',quantity:counts.get(inventoryKey(card.id,variant))||0})),
      editable:can,saving:saving,note:can?'':(context&&context.permission!=='owner'?'View only · the owners of this collection edit it.':lastStatus),
      adjust:(variant,delta)=>adjustCopies(card.id,variant,delta),remove:()=>removeCopies(card.id),
      wishlist:wishlist?{load:()=>wishlist.load(),add:(listId,listMode)=>wishlist.add(listId,listMode,card).then(result=>{refreshRelevance();return result;})}:null,onClose:pruneUnowned};
  }
  const refreshDetail=cardId=>{const card=cardById(cardId);if(card)cardDetail?.update(detailView(card));};
  // A card whose last copy was removed stays visible while its popup is open, then leaves the Collection tab.
  const pruneUnowned=()=>{if(mode==='collection')render();};
  async function openCard(cardId){
    const card=cardById(cardId);if(!card||!cardDetail)return;
    cardDetail.open(detailView(card));
    if(cloud()&&online()&&feature().reservations&&context?.collectionId)workspace.availability(card.id).then(text=>{if(text!==(reservedText.get(card.id)||'')){reservedText.set(card.id,text);refreshDetail(card.id);}});
    if(cloud()&&online()&&!fullCards.has(card.id)){
      try{const [full]=await rpc('catalog_cards_by_ids',{p_ids:[card.id]});if(full){fullCards.set(card.id,full);refreshDetail(card.id);}}catch{/* the snapshot details are enough */}
    }
  }
  async function adjustCopies(cardId,variant,delta){
    if(!canEdit())return false;
    const before=countsOf().get(inventoryKey(cardId,variant))||0,after=Math.min(9999,Math.max(0,before+delta));
    if(after===before)return true;
    const revision=snapshot.revision;
    await save([{cardId,variant,quantity:after}],revision);
    refreshDetail(cardId);
    return !!snapshot;
  }
  async function removeCopies(cardId){
    const counts=countsOf(),entries=['normal','foil'].filter(variant=>counts.get(inventoryKey(cardId,variant))>0).map(variant=>({cardId,variant,quantity:0}));
    if(!entries.length||!canEdit())return;
    await save(entries,snapshot.revision);
    refreshDetail(cardId);
  }
  async function loadCollections(acct){
    let list;
    if(online()){
      // Accept pending invitations first so a freshly shared collection shows up immediately.
      try{await rpc('collection_claim_invites',{});}catch{/* the list below still loads */}
      await features?.ensure(acct.userId);
      list=await rpc('collection_list_mine',{});
      try{list=storeCollections(localStorage,acct.userId,list);}catch{notify('Collections loaded, but this browser could not save an offline copy.',true);}
    }else list=readCollections(localStorage,acct.userId)||[];
    collections=collectionsOfGame(list,'lorcana');
    let remembered=null;try{remembered=localStorage.getItem(selectedCollectionKey(acct.userId));}catch{}
    selectedId=chooseCollection(collections,remembered)?.id||null;
  }
  async function loadInventory(ctx,token){
    if(online()){
      // The deck state loads alongside the inventory; it never fails the load (see loadDecks).
      const [value]=await Promise.all([fetchCollectionSnapshot(rpc,ctx.collectionId),loadDecks(ctx,token)]);
      if(!current(token))return;
      snapshot=value;
      try{storeInventorySnapshot(localStorage,ctx,value);}catch{notify('Inventory loaded, but this browser could not save an offline copy.',true);}
      status(ctx.permission==='owner'?'':'View only · the owners of this collection edit it.');
    }else{
      snapshot=readInventorySnapshot(localStorage,ctx);
      status(snapshot?'Offline snapshot · reconnect to edit or refresh.':'Connect to download this collection’s inventory first.');
      await loadDecks(ctx,token);
    }
  }
  async function refresh(){
    if(!active||saving)return;
    const acct=account,token=++generation;let ctx=null;closePreview();workspace.reset();loading=true;render();renderPicker();
    status('Loading English cards and inventory…');
    try{
      if(!acct){snapshot=null;deckSnapshot=null;context=null;status('Sign in under Profile to open your Lorcana collections.');return;}
      await loadCatalogue();if(!current(token))return;
      await loadCollections(acct);if(!current(token))return;
      ctx=context=deriveContext();renderPicker();
      if(!ctx){snapshot=null;deckSnapshot=null;status(collections.length?'Choose a collection.':'Create your first collection to start tracking cards.');return;}
      await loadInventory(ctx,token);
    }catch(error){retireDeniedSnapshot(ctx,error);if(current(token)){snapshot=null;deckSnapshot=null;status(`Could not load inventory. ${error.message}`);}}
    finally{if(current(token)){loading=false;render();renderPicker();refreshRelevance();}}
  }
  async function selectCollection(id){
    if(!cloud()||!collections.some(c=>c.id===id))return;
    selectedId=id;try{localStorage.setItem(selectedCollectionKey(account.userId),id);}catch{}
    const token=++generation;closePreview();workspace.reset();snapshot=null;deckSnapshot=null;context=deriveContext();loading=true;limit=60;render();renderPicker();
    status('Loading inventory…');
    try{await loadInventory(context,token);}
    catch(error){retireDeniedSnapshot(context,error);if(current(token)){snapshot=null;deckSnapshot=null;status(`Could not load inventory. ${error.message}`);}}
    finally{if(current(token)){loading=false;render();renderPicker();refreshRelevance();}}
  }
  async function save(entries,revision){
    if(!canEdit())throw Error('Select an editable collection and connect before saving.');
    const ctx=context,token=generation,next=mergeInventory(snapshot.entries,entries);saving=true;render();renderPicker();
    try{
      if(!online())throw Error('Connect before saving inventory.');
      const value=await saveCollectionSnapshot(rpc,ctx.collectionId,revision,next,entries);
      if(!current(token))return;
      snapshot=value;
      try{storeInventorySnapshot(localStorage,ctx,value);}catch{notify('Saved to the collection; offline storage is unavailable.',true);}
      workspace.invalidate();
      closePreview();status('Owned quantities saved.');
    }catch(error){
      retireDeniedSnapshot(ctx,error);
      if(current(token)){closePreview();snapshot=null;status(`Save could not be confirmed. Refresh inventory before trying again. ${errorDetail(error)?friendlyError(error):error.message}`);}
    }finally{if(current(token)){saving=false;render();renderPicker();refreshRelevance();}}
  }

  // ---- collection management: create, rename and share
  const rememberCollections=()=>{try{storeCollections(localStorage,account.userId,collections);}catch{}};
  setupCollectionSharing('lorcana',{rpc,host:{
    userId:()=>account?.userId||null,selectedId:()=>selectedId,selected,select:selectCollection,
    createArgs:name=>feature().perGameCollections?{p_name:name,p_game:'lorcana'}:{p_name:name},
    created:async created=>{collections=[...collections,{id:created.id,name:created.name,permission:'owner',revision:0,gameId:created.gameId||null,wishlistId:created.wishlistId||null}];rememberCollections();await selectCollection(created.id);},
    renamed:name=>{const c=selected();if(!c)return;c.name=name;rememberCollections();context=deriveContext();renderPicker();render();},
    accessChanged:async()=>{if(online()&&cloud()){collections=collectionsOfGame(await rpc('collection_list_mine',{}),'lorcana');rememberCollections();if(!selected())selectedId=null;context=deriveContext();render();renderPicker();}}
  }});

  // ---- opening cards, filters, import and export
  $('lorcanaGrid').addEventListener('click',event=>{const tile=event.target.closest?.('[data-lorcana-card]');if(tile)openCard(tile.dataset.lorcanaCard);});
  $('lorcanaGrid').addEventListener('keydown',event=>{
    if(event.key!=='Enter'&&event.key!==' ')return;
    const tile=event.target.closest?.('[data-lorcana-card]');if(!tile)return;event.preventDefault();openCard(tile.dataset.lorcanaCard);
  });
  for(const id of ['lorcanaSearch','lorcanaSet','lorcanaFilter','lorcanaDeck','lorcanaWishlist'])$(id).addEventListener(id==='lorcanaSearch'?'input':'change',()=>{limit=60;render();});
  $('lorcanaGroup').checked=groupVariantsOn;
  $('lorcanaGroup').addEventListener('change',()=>setGroupVariants($('lorcanaGroup').checked));
  $('lorcanaMore').onclick=()=>{limit+=60;render();};
  autoLoadMore($('lorcanaMore'),()=>{limit+=60;render();});
  $('lorcanaRefresh').onclick=refresh;
  $('lorcanaManage').onclick=()=>$('lorcanaManageDialog').showModal();
  $('lorcanaImport').onclick=()=>{$('lorcanaFile').value='';$('lorcanaFile').click();};
  // Backups keep the stable provider IDs (lorcana:lorcanajson:en:N); database collections map them to card IDs and back.
  const toBackupEntries=()=>{
    const byId=new Map(catalogue.cards.map(c=>[c.id,c]));
    return snapshot.entries.map(row=>({...row,cardId:byId.get(row.cardId)?.legacyId})).filter(row=>row.cardId);
  };
  function previewBackup(text){
    const parsed=JSON.parse(text),decoded=decodeInventory(parsed),decks=decodeBackupDecks(parsed),old=new Map(snapshot.entries.map(r=>[inventoryKey(r.cardId,r.variant),r.quantity]));
    const byKey=new Map(catalogue.cards.map(c=>[c.legacyId,c]));
    const entries=[],rows=decoded.map((row,index)=>{
      const card=byKey.get(row.cardId),cardId=card?.id||row.cardId,line={...row,line:index+1,name:card?.name||row.cardId,before:old.get(inventoryKey(cardId,row.variant))||0};
      if(!card)return {...line,reason:'Not in the catalogue yet'};
      entries.push({cardId,variant:row.variant,quantity:row.quantity});return line;
    });
    return {entries,rows,decks};
  }
  $('lorcanaFile').onchange=async()=>{
    const file=$('lorcanaFile').files[0],ctx=context,token=generation,revision=snapshot?.revision;
    if(!file||!canEdit())return;
    try{
      if(file.size>3000000)throw Error('Choose a file smaller than 3 MB.');
      const text=await file.text();if(!current(token)||!canEdit()||snapshot.revision!==revision)throw Error('Collection changed; preview the file again.');
      const result=file.name.toLowerCase().endsWith('.json')?previewBackup(text):previewDreamborn(text,catalogue,snapshot.entries);
      preview={...result,revision,contextKey:ctx.key,ready:result.rows.filter(r=>!r.reason),name:ctx.name,existing:snapshot.entries,hunt:null,wishlistStatus:'Loading linked wishlists...',needs:null,coverageStatus:'Loading exact wishlist coverage...',coverageRequest:0};
      $('lorcanaImportMode').value='set';selectImportTab('rows');renderPreview();
      render();$('lorcanaImportDialog').showModal();
      loadImportWishlist(preview,ctx,token);
      loadImportCoverage();
    }catch(error){notify(error.message,true);}
  };
  const importMode=()=>$('lorcanaImportMode').value==='add'?'add':'set';
  const importEntries=()=>preview.entries.map((entry,i)=>({...entry,quantity:importedQuantity(importMode(),preview.ready[i].before,entry.quantity)}));
  async function loadImportWishlist(target,ctx,token){
    try{
      const lists=(await loadLists(rpc)).filter(list=>list.collectionId===ctx.collectionId);
      const hunt=lists.length?await loadHunt(rpc,lists.map(list=>list.id)):{matches:[],complete:true};
      if(preview!==target||!current(token))return;
      target.hunt=hunt;
      target.wishlistStatus=hunt.complete?'':'Partial wishlist results: the count is a minimum; some matches may be missing.';
    }catch(error){
      if(preview!==target||!current(token))return;
      target.wishlistStatus=`Linked wishlist count unavailable: ${friendlyError(error)}`;
    }
    renderPreview();
  }
  async function loadImportCoverage(){
    if(!preview)return;
    const target=preview,request=++target.coverageRequest,token=generation;
    target.needs=null;target.coverageStatus='Loading exact wishlist coverage...';renderPreview();
    try{
      const result=await rpc('lorcana_import_preview',{p_collection_id:context.collectionId,p_expected_revision:target.revision,
        p_items:importEntries().map(entry=>({cardId:entry.cardId,finish:entry.variant,quantity:entry.quantity}))});
      if(preview!==target||!current(token)||target.coverageRequest!==request)return;
      if(result?.revision!==target.revision||!Array.isArray(result.needs))throw Error('Invalid import coverage response.');
      target.needs=result.needs;target.coverageStatus='';
    }catch(error){
      if(preview!==target||!current(token)||target.coverageRequest!==request)return;
      target.coverageStatus=`Exact wishlist coverage unavailable: ${friendlyError(error)} Apply database migration 047 if the preview function is missing.`;
    }
    renderPreview();
  }
  function selectImportTab(tab){
    for(const [name,id] of [['rows','lorcanaImportRowsTab'],['stats','lorcanaImportStatsTab']]){
      const selected=name===tab,button=$(id);
      button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;
      $(name==='rows'?'lorcanaImportRowsPanel':'lorcanaImportStatsPanel').hidden=!selected;
    }
  }
  for(const [tab,id] of [['rows','lorcanaImportRowsTab'],['stats','lorcanaImportStatsTab']]){
    $(id).onclick=()=>selectImportTab(tab);
    $(id).addEventListener('keydown',event=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
      event.preventDefault();
      const next=event.key==='Home'?'rows':event.key==='End'?'stats':tab==='rows'?'stats':'rows';
      selectImportTab(next);$(next==='rows'?'lorcanaImportRowsTab':'lorcanaImportStatsTab').focus();
    });
  }
  function renderPreview(){
    if(!preview)return;
    const mode=importMode(),skipped=preview.rows.length-preview.ready.length;
    $('lorcanaImportSummary').textContent=`${preview.name}: ${preview.entries.length} matched rows, ${skipped} skipped. ${mode==='add'?'The file’s counts will be added to the copies already owned, so importing the same file twice adds them twice.':'Matched quantities will be set to the file’s counts; other cards and finishes stay unchanged. Re-importing this file will not add extra copies.'}${preview.decks?` The backup also holds ${preview.decks.decks.length} of your own decks and ${Object.keys(preview.decks.ownedProducts).length} owned decks; they are added to the decks you already have.`:''}`;
    const after=new Map(preview.entries.map((entry,i)=>[preview.ready[i],importedQuantity(mode,preview.ready[i].before,entry.quantity)]));
    $('lorcanaImportRows').innerHTML=preview.rows.map(row=>`<tr><td>${row.line}</td><td>${esc(row.name||`${row.set} / ${row.number}`)}</td><td>${esc(row.variant)}</td><td>${row.reason?'—':row.before}</td><td>${esc(row.quantity)}</td><td>${row.reason?'—':after.get(row)}</td><td>${esc(row.reason||'Ready')}</td></tr>`).join('');
    const summary=summarizeImport(preview.existing,importEntries(),catalogue,preview.hunt);
    $('lorcanaImportSetRows').innerHTML=summary.sets.length?summary.sets.map(set=>`<tr><td>${esc(set.name)} (${esc(set.code)})</td><td>${set.copies}</td><td>${set.unique}</td></tr>`).join(''):'<tr><td colspan="3">No new copies will be added.</td></tr>';
    $('lorcanaImportWishlistSummary').textContent=summary.wanted===null?preview.wishlistStatus:
      `${summary.wanted} new unique cards still wanted on wishlists linked to ${preview.name}. ${preview.wishlistStatus}`.trim();
    $('lorcanaImportCoverageStatus').textContent=preview.needs?
      `${preview.needs.filter(need=>need.newlyCovered).length} Needs would become fully covered (Ready to complete). Nothing is marked Completed automatically.`:preview.coverageStatus;
    $('lorcanaImportNeedRows').innerHTML=preview.needs?preview.needs.map(need=>`<tr><td>${esc(need.listName)}</td><td>${esc(need.label)}</td><td>${esc(need.finish||'Any')}</td><td>${esc(need.quantity)}</td><td>${esc(need.beforeCovered)}</td><td>${esc(need.afterCovered)}</td><td>${importNeedResult(need)}</td></tr>`).join('')||
      '<tr><td colspan="7">No Needs change coverage.</td></tr>':'';
    $('lorcanaImportApply').textContent=`Import ${preview.entries.length} matched rows`;
  }
  $('lorcanaImportMode').onchange=()=>{renderPreview();loadImportCoverage();};
  // A backup that carries decks restores them after the cards; its decks are added to the ones already there.
  $('lorcanaImportApply').onclick=async()=>{
    if(!preview||preview.contextKey!==context?.key||!canEdit())return;
    const decks=preview.decks,ctx=context;
    await save(importEntries(),preview.revision);
    if(decks&&snapshot&&context===ctx&&deckAvailable&&deckSnapshot&&canEdit()&&(decks.decks.length||Object.keys(decks.ownedProducts).length)){
      await changeDecks(state=>mergeDeckState(state,decks));
    }
  };
  $('lorcanaImportCancel').onclick=closePreview;
  $('lorcanaImportReport').onclick=()=>{
    if(preview)download(exportImportReport(preview.rows,{name:preview.name,mode:importMode(),
      summary:summarizeImport(preview.existing,importEntries(),catalogue,preview.hunt),wishlistStatus:preview.wishlistStatus,
      needs:preview.needs,coverageStatus:preview.coverageStatus}),'lorcana-import-report.csv','text/csv;charset=utf-8');
  };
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
  $('lorcanaBackup').onclick=()=>{if(snapshot)download(JSON.stringify(encodeInventory(toBackupEntries(),deckAvailable&&deckSnapshot?stateOfGame(deckSnapshot.state,'lorcana'):null),null,2),'lorcana-inventory.json','application/json');};
  window.addEventListener('storage',event=>{
    if(!active||!context||event.key!==inventoryStorageKey(context)||saving||loading)return;
    try{
      const next=readInventorySnapshot(localStorage,context);
      if(!next||!snapshot||next.revision>snapshot.revision){generation++;closePreview();snapshot=next;render();refreshRelevance();status('Inventory changed in another tab. Review the current counts before editing.');}
    }catch{snapshot=null;closePreview();render();status('Saved inventory could not be read. Refresh before editing.');}
  });
  window.addEventListener('online',()=>{if(active)refresh();});
  window.addEventListener('offline',()=>{if(active){render();renderPicker();status('Offline. Reconnect to edit or refresh.');}});
  function contextChanged(){
    const next=getAccount();
    if(accountKey(next)===accountKey(account)){account=next;return false;}
    account=next;relevance=null;relevanceLists=[];wishlistGroups=new Map();relevanceRequest++;$('lorcanaWishlistStatus').textContent='';collections=[];selectedId=null;context=null;snapshot=null;deckSnapshot=null;
    generation++;loading=false;saving=false;closePreview();limit=60;render();renderPicker();
    if(active){refresh();return true;}
    return false;
  }
  function setMode(next){if(mode===next)return;mode=next;limit=60;views.setMode(next);if(catalogue)render();else views.render();}
  // A wishlist opens a group on the Database tab: count with the wishlist's collection and its printing rule, so both show the same numbers.
  function prepareGroup(ref,collectionId,variants){
    const acct=getAccount();
    if(collectionId&&acct){
      try{localStorage.setItem(selectedCollectionKey(acct.userId),collectionId);}catch{/* remembered next time */}
      if(cloud()&&selectedId!==collectionId&&collections.some(item=>item.id===collectionId))selectCollection(collectionId);
    }
    if(variants){groupVariantsOn=variants!=='all';try{localStorage.setItem(GROUP_KEY,groupVariantsOn?'1':'0');}catch{/* not remembered */}$('lorcanaGroup').checked=groupVariantsOn;}
    views.open(kindInfo(ref.kind)?.sub||'cards',ref.key,'database');
    render();
  }
  function setActive(value){const was=active;active=value;const started=contextChanged();if(!active)closePreview();else if(!started&&!was)refresh();}
  return {contextChanged,setActive,setMode,loadCatalogue,prepareGroup,route:()=>views.route(),open:(sub,slug)=>{views.open(sub,slug);render();}};
}
