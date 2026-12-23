import {authenticatedRpc as rpc} from './supabase-sync.js?v=0.13.19';

// Notifications stay in memory and are discarded on account changes. All
// membership checks, decisions and quantity changes are enforced by the RPCs.
export function setupSocialFinds({notify,onAccepted=async()=>{}}){
 const $=id=>document.getElementById(id);
 let userId=null,items=[],index=0,serial=0,inFlight=null,lastFetch=0,busy=false;
 let request=null,requestBusy=false,problem='',message='',displayedId=null,accountEpoch=0;
 const drafts=new Map();
 const current=()=>items[index];
 const online=()=>navigator.onLine;
 const imageUrl=value=>{try{const url=new URL(value);return url.protocol==='https:'?url.href:null}catch{return null}};
 const date=value=>value?new Date(value).toLocaleString():'';
 function render(){
  const pending=items.filter(item=>item.kind==='received').length,feedback=items.length-pending;
  $('huntNotifications').hidden=!userId;
  $('huntNotificationBadge').hidden=!userId||!items.length;
  $('huntNotificationBadge').textContent=String(items.length);
  document.querySelector('.bottom-nav [data-tab="shop"]').setAttribute('aria-label',items.length?`Hunt, ${pending} finds to review, ${feedback} feedback updates`:'Hunt');
  $('openHuntNotifications').textContent=items.length?`${pending} found card${pending===1?'':'s'} to review${feedback?` · ${feedback} feedback update${feedback===1?'':'s'}`:''}`:'Check found cards';
  $('huntNotificationStatus').textContent=!online()?'Reconnect to receive and review finds.':problem||'';
  $('refreshHuntNotifications').disabled=!online()||busy;
  const row=current();
  $('findReviewEmpty').hidden=!!row;$('findReviewCard').hidden=!row;
  $('findReviewNavigation').hidden=!items.length;
  $('findReviewPage').textContent=items.length?`Card ${index+1} of ${items.length}`:'No new finds';
  $('previousFind').disabled=busy||index===0;
  $('nextFind').disabled=busy||index>=items.length-1;
  $('findReviewStatus').textContent=message||problem||(!online()?'Reconnect before accepting, declining or acknowledging feedback.':'');
  if(row){
   const incoming=row.kind==='received';
   $('findReviewName').textContent=row.cardName;
   $('findReviewMeta').textContent=`${row.setId} · #${row.number} · ${row.listName} (${row.marker})`;
   $('findReviewTarget').textContent=`1 copy · ${row.targetLabel}`;
   $('findReviewBy').textContent=`Found by ${row.finderName} · ${date(row.createdAt)}`;
   $('findReviewNote').textContent=row.note||'No note included.';
   const url=imageUrl(row.image),missing=!url||$('findReviewImage').dataset.failed===url;
   $('findReviewImage').hidden=missing;$('findReviewCard').classList.toggle('no-image',missing);
   if(url){if($('findReviewImage').getAttribute('src')!==url)$('findReviewImage').src=url;$('findReviewImage').alt=row.cardName}
   else $('findReviewImage').removeAttribute('src');
   $('findReviewFeedbackGroup').hidden=!incoming;
   $('findReviewOutcome').hidden=incoming;
   $('findReviewOutcome').textContent=incoming?'':`${row.reviewerName||'A list owner'} ${row.status} your find.${row.status==='accepted'?` ${row.remaining} still wanted.`:''}${row.feedback?'\n\n'+row.feedback:'\n\nNo feedback included.'}`;
   if(displayedId!==row.id||document.activeElement!==$('findReviewFeedback'))$('findReviewFeedback').value=drafts.get(row.id)||'';
   $('findReviewFeedback').disabled=busy||!online();
   for(const id of ['acceptHuntFind','declineHuntFind']){$(id).hidden=!incoming;$(id).disabled=busy||!online()}
   $('readFindFeedback').hidden=incoming;$('readFindFeedback').disabled=busy||!online();
   displayedId=row.id;
  }else displayedId=null;
  $('sendSocialFind').disabled=requestBusy||!online();
  $('socialFindNote').disabled=requestBusy;
 }
 async function refresh(force=false){
  if(!userId||!online()||busy)return false;
  // Keep the card being reviewed stable while someone types feedback. Each
  // decision still checks fresh permissions/status in the database.
  if(!force&&$('huntNotificationsDialog').open)return true;
  if(!force&&inFlight)return inFlight;
  if(!force&&Date.now()-lastFetch<25000)return true;
  const account=userId,token=++serial;lastFetch=Date.now();
  const job=(async()=>{
   try{
    const data=await rpc('hunt_find_inbox');
    if(account!==userId||token!==serial)return false;
    const selected=current()?.id;items=data.items||[];
    const retained=items.findIndex(item=>item.id===selected);index=retained>=0?retained:Math.min(index,Math.max(0,items.length-1));
    for(const id of drafts.keys())if(!items.some(item=>item.id===id))drafts.delete(id);
    problem='';render();return true;
   }catch(error){
    if(account===userId&&token===serial){problem='Find notifications unavailable. '+error.message+(error.message.includes('hunt_find_inbox')?' Apply migration 007 if it is not installed yet.':'');render()}
    return false;
   }
  })();
  inFlight=job;try{return await job}finally{if(inFlight===job)inFlight=null}
 }
 function remove(id){items=items.filter(item=>item.id!==id);drafts.delete(id);index=Math.min(index,Math.max(0,items.length-1));render()}
 async function review(decision){
  const row=current();if(!row||row.kind!=='received'||busy||!online())return;
  const account=userId,epoch=accountEpoch,feedback=$('findReviewFeedback').value;
  busy=true;++serial;message=decision==='accepted'?'Accepting find…':'Declining find…';render();
  try{
   const result=await rpc('review_hunt_find',{p_id:row.id,p_decision:decision,p_feedback:feedback});
   if(account!==userId||epoch!==accountEpoch)return;
   message=result.alreadyReviewed?`This find was already ${result.status} by ${result.reviewerName||'another owner'}.`:
    result.status==='accepted'?`Accepted for ${row.listName}. One copy recorded; ${result.remaining} still wanted.`:'Declined. The finder will see your response in Hunt.';
   remove(row.id);
   if(result.status==='accepted')try{await onAccepted()}catch{if(epoch===accountEpoch)message+=' The decision is saved; refresh your lists to see the updated quantity.'}
  }catch(error){if(account===userId&&epoch===accountEpoch)message=error.message}
  finally{if(account===userId&&epoch===accountEpoch){busy=false;render();await refresh(true)}}
 }
 async function acknowledge(){
  const row=current();if(!row||row.kind!=='feedback'||busy||!online())return;
  const account=userId,epoch=accountEpoch;busy=true;++serial;message='';render();
  try{await rpc('read_hunt_find_feedback',{p_id:row.id});if(account===userId&&epoch===accountEpoch)remove(row.id)}
  catch(error){if(account===userId&&epoch===accountEpoch)message=error.message}
  finally{if(account===userId&&epoch===accountEpoch){busy=false;render();await refresh(true)}}
 }
 $('openHuntNotifications').onclick=()=>{message='';render();$('huntNotificationsDialog').showModal();refresh(true)};
 $('refreshHuntNotifications').onclick=()=>refresh(true);
 $('previousFind').onclick=()=>{if(!busy&&index>0){index--;message='';render()}};
 $('nextFind').onclick=()=>{if(!busy&&index<items.length-1){index++;message='';render()}};
 $('findReviewFeedback').oninput=()=>{if(current())drafts.set(current().id,$('findReviewFeedback').value)};
 $('acceptHuntFind').onclick=()=>review('accepted');
 $('declineHuntFind').onclick=()=>review('declined');
 $('readFindFeedback').onclick=acknowledge;
 $('findReviewImage').onerror=()=>{$('findReviewImage').dataset.failed=$('findReviewImage').getAttribute('src');$('findReviewImage').hidden=true;$('findReviewCard').classList.add('no-image')};
 $('socialFindForm').onsubmit=async event=>{
  event.preventDefault();if(!request||requestBusy||!online())return;
  const submitted=request,account=userId,epoch=accountEpoch;
  if(submitted.account!==account){$('socialFindStatus').textContent='Your account changed. Select Found again.';return}
  requestBusy=true;$('socialFindStatus').textContent='Notifying list owners…';render();
  try{
   const result=await rpc('submit_hunt_find',{...submitted.args,p_note:$('socialFindNote').value});
   if(account!==userId||request!==submitted)return;
   $('socialFindDialog').close();request=null;
   notify(result.duplicate?(result.status==='pending'?'This find is already waiting for an owner to review it.':`This find was already ${result.status}.`):`Notified the owners of ${submitted.listName}. Their wants stay unchanged until they accept.`);
  }catch(error){if(account===userId&&request===submitted)$('socialFindStatus').textContent=error.message}
  finally{if(account===userId&&epoch===accountEpoch){requestBusy=false;render()}}
 };
 // Closing a submitted dialog does not start a second request or discard its ID.
 $('socialFindDialog').addEventListener('cancel',event=>{if(requestBusy)event.preventDefault()});
 setInterval(()=>{if(document.visibilityState==='visible')refresh()},30000);
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refresh()});
 window.addEventListener('online',()=>{render();refresh(!$('huntNotificationsDialog').open)});
 window.addEventListener('offline',()=>render());
 render();
 return {
  refresh,
  setUser(user){
   const next=user?.id||null;if(next===userId)return;
   userId=next;++serial;++accountEpoch;items=[];index=0;inFlight=null;lastFetch=0;busy=false;request=null;requestBusy=false;problem='';message='';displayedId=null;drafts.clear();
   for(const id of ['socialFindDialog','huntNotificationsDialog'])if($(id).open)$(id).close();
   $('socialFindNote').value='';$('socialFindStatus').textContent='';$('findReviewFeedback').value='';render();
   for(const id of ['socialFindDescription','socialFindTarget','findReviewName','findReviewMeta','findReviewTarget','findReviewBy','findReviewNote','findReviewOutcome'])$(id).textContent='';
   $('findReviewImage').removeAttribute('src');
   if(userId)refresh(true);
  },
  compose(choice,card){
   if(!userId||!online()){notify('Connect and sign in to notify this list’s owners.',true);return}
   if(requestBusy){notify('Your previous find is still being sent.',true);return}
   request={account:userId,listName:choice.list.name,args:{p_id:crypto.randomUUID(),p_list_id:choice.list.listId,p_card_id:card.id,p_target_kind:choice.dex?'species':'exact',p_dex_number:choice.dex||0,p_language:choice.card?.language||'en',p_variant:choice.card?.variant||'standard'}};
   $('socialFindDescription').textContent=`${card.name} #${card.localId} · ${choice.list.name} (${choice.list.marker})`;
   $('socialFindTarget').textContent=`1 copy · ${choice.label}. The owners will decide whether to accept this find.`;
   $('socialFindNote').value='';$('socialFindStatus').textContent='';render();$('socialFindDialog').showModal();$('socialFindNote').focus();
  }
 };
}
