const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// The dialog behind "Add missing to wishlist": choose one of your wishlists and add every card the deck still lacks as a Need.
//   host.targets() -> {lists:[{id,name,collectionId}], selectedId}   host.collectionId() -> the collection the deck was measured against
//   host.add(listId, items) -> {added, raised, unchanged, skipped, listName}
export function setupDeckWishlist(host){
  const $=id=>document.getElementById(id);
  let items=[],lists=[],busy=false;
  const status=message=>{$('deckWishlistStatus').textContent=message;};
  const copies=key=>items.reduce((sum,item)=>sum+item[key],0);
  function renderNote(){
    const list=lists.find(entry=>entry.id===$('deckWishlistList').value);
    $('deckWishlistNote').textContent=!list?'':list.collectionId&&list.collectionId===host.collectionId()
      ?'This wishlist compares with the collection the deck was measured against, so each Need asks for the copies the deck needs and Hunt shows what is still missing.'
      :`This wishlist ${list.collectionId?'compares with another collection':'has no collection'}, so each Need asks for the copies still missing.`;
    $('deckWishlistConfirm').disabled=busy||!list||!items.length;
  }
  $('deckWishlistList').addEventListener('change',()=>{status('');renderNote();});
  $('deckWishlistForm').addEventListener('submit',async event=>{
    event.preventDefault();
    const id=$('deckWishlistList').value;
    if(busy||!id||!items.length)return;
    busy=true;renderNote();status('Adding…');
    try{
      const result=await host.add(id,items),parts=[`${result.added} added`,result.raised?`${result.raised} raised`:'',result.unchanged?`${result.unchanged} already wanted`:'',result.skipped?`${result.skipped} left alone (already wanted as Upgrade or Collect)`:''].filter(Boolean);
      status(`${result.listName}: ${parts.join(', ')}.`);
    }catch(error){
      status(error.code==='40001'?'Someone changed this wishlist at the same time. Try again.':`Could not add. ${error.message}`);
    }finally{busy=false;renderNote();}
  });
  return {
    async open(deck,needs){
      items=needs;lists=[];busy=false;
      $('deckWishlistSummary').textContent=`${deck.name}: ${items.length} ${items.length===1?'card':'cards'}, ${copies('missing')} ${copies('missing')===1?'copy':'copies'} not in your collection yet.`;
      $('deckWishlistList').innerHTML='';$('deckWishlistNote').textContent='';$('deckWishlistConfirm').disabled=true;status('Loading your wishlists…');
      $('deckWishlistDialog').showModal();
      try{
        const targets=await host.targets();
        lists=targets.lists;
        $('deckWishlistList').innerHTML=lists.map(list=>`<option value="${esc(list.id)}"${list.id===targets.selectedId?' selected':''}>${esc(list.name)}</option>`).join('');
        if(targets.selectedId)$('deckWishlistList').value=targets.selectedId;
        status(lists.length?'':'You do not own a wishlist yet. Create one under Lists first.');
      }catch(error){status(error.message);}
      renderNote();
    }
  };
}
