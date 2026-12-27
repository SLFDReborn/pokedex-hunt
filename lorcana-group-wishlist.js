import {MODE_LABEL} from './lorcana-wishlists.js?v=0.22.0';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const HELP={need:'Need: any card of this character will do; Hunt hides it once the linked collection holds that many.',upgrade:'Upgrade: you want another copy even if you already own one.',collect:'Collect: Hunt shows every matching card the linked collection does not hold yet.'};

// The dialog behind "Add to wishlist" on a group page: choose one of your wishlists and how the whole group counts. A character can be a
// Need, Upgrade or Collect; the other groups can only be collected, which needs a wishlist with a linked collection.
//   host.targets() -> {lists:[{id,name,collectionId}], selectedId}   host.add(listId, ref, label, mode, quantity) -> {status, mode, listName}
export function setupGroupWishlist(host){
  const $=id=>document.getElementById(id);
  let target=null,lists=[],busy=false;
  const status=message=>{$('groupWishlistStatus').textContent=message;};
  const modesOf=()=>target?.ref.kind==='character'?['need','upgrade','collect']:['collect'];
  function renderModes(){
    const list=lists.find(entry=>entry.id===$('groupWishlistList').value),hasCollection=!!list?.collectionId,keep=$('groupWishlistMode').value;
    $('groupWishlistMode').innerHTML=modesOf().map(mode=>`<option value="${mode}"${mode==='collect'&&!hasCollection?' disabled':''}>${MODE_LABEL[mode]}${mode==='collect'&&!hasCollection?' (link a collection first)':''}</option>`).join('');
    const usable=modesOf().filter(mode=>mode!=='collect'||hasCollection),pick=usable.includes(keep)?keep:usable.includes('collect')?'collect':usable[0];
    if(pick)$('groupWishlistMode').value=pick;
    const mode=$('groupWishlistMode').value;
    $('groupWishlistHelp').textContent=list&&!usable.length?'This wishlist has no collection linked, so it cannot collect. Link one under Lists, or choose another wishlist.':HELP[mode]||'';
    $('groupWishlistQuantityRow').hidden=mode==='collect';
    $('groupWishlistConfirm').disabled=busy||!list||!usable.length;
  }
  $('groupWishlistList').addEventListener('change',()=>{status('');renderModes();});
  $('groupWishlistMode').addEventListener('change',()=>{status('');renderModes();});
  $('groupWishlistForm').addEventListener('submit',async event=>{
    event.preventDefault();
    const id=$('groupWishlistList').value,mode=$('groupWishlistMode').value;
    if(busy||!target||!id||!mode)return;
    busy=true;renderModes();status('Adding…');
    try{
      const result=await host.add(id,target.ref,target.label,mode,Math.max(1,Math.min(999,Number($('groupWishlistQuantity').value)||1)));
      status(result.status==='exists'?`${target.label} is already on ${result.listName} as ${MODE_LABEL[result.mode]}. Change it under Lists.`:`${target.label} added to ${result.listName} as ${MODE_LABEL[result.mode]}.`);
    }catch(error){
      status(error.code==='40001'?'Someone changed this wishlist at the same time. Try again.':`Could not add. ${error.message}`);
    }finally{busy=false;renderModes();}
  });
  return {
    async open(ref,label,info){
      target={ref,label};lists=[];busy=false;
      $('groupWishlistTitle').textContent=`Add ${label}`;
      $('groupWishlistKind').textContent=info;
      $('groupWishlistList').innerHTML='';$('groupWishlistConfirm').disabled=true;$('groupWishlistQuantity').value='1';status('Loading your wishlists…');
      $('groupWishlistDialog').showModal();
      try{
        const targets=await host.targets();
        lists=targets.lists;
        $('groupWishlistList').innerHTML=lists.map(list=>`<option value="${esc(list.id)}"${list.id===targets.selectedId?' selected':''}>${esc(list.name)}</option>`).join('');
        if(targets.selectedId)$('groupWishlistList').value=targets.selectedId;
        status(lists.length?'':'You do not own a wishlist yet. Create one under Lists first.');
      }catch(error){status(error.message);}
      renderModes();
    }
  };
}
