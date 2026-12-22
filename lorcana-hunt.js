import {MODE_LABEL,FINISH_LABEL,loadLists,loadHunt,huntRows,foundOperation,reportFind} from './lorcana-wishlists.js?v=0.13.10';

const SELECTION_KEY=userId=>`dex-hunt-lorcana-hunt-lists-v1:${userId}`;

// Lorcana Hunt: the cards the selected wishlists still look for. Owners record a card they have ("Got it"), viewers report one they
// found for the owners, and owners accept or decline those reports. Everything is loaded on demand; Refresh fetches it again.
export function setupLorcanaHunt({getAccount,rpc,notify}) {
  const $=id=>document.getElementById(id);
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let account=null,lists=[],selected=new Set(),hunt=null,inbox={items:[],pendingCount:0,feedbackCount:0},active=false,busy=false,loaded=false,generation=0,limit=60;
  const accountKey=value=>value?.local?'local':value?.userId||'';
  const cloud=()=>!!account&&!account.local&&!!account.userId;
  const online=()=>navigator.onLine!==false;
  const current=token=>generation===token;
  const status=message=>{$('lorcanaHuntStatus').textContent=message;};
  const thumb=url=>typeof url==='string'&&url.startsWith('https://')?`<img src="${esc(url)}" alt="" loading="lazy" decoding="async">`:'<span class="lorcana-thumb" aria-hidden="true"></span>';
  const listOf=id=>lists.find(l=>l.id===id);

  function renderLists(){
    $('lorcanaHuntLists').innerHTML=lists.length?lists.map(l=>`<label class="lorcana-hunt-list"><input type="checkbox" data-list="${esc(l.id)}"${selected.has(l.id)?' checked':''}${busy?' disabled':''}> ${esc(l.name)}${l.permission==='owner'?'':' (view only)'}</label>`).join(''):'';
  }
  function renderInbox(){
    const holder=$('lorcanaHuntInbox');
    holder.hidden=!inbox.items.length;
    holder.innerHTML=inbox.items.length?`<h3>Found cards · ${inbox.items.length}</h3>`+inbox.items.map(item=>item.kind==='received'
      ?`<article class="lorcana-find" data-find="${esc(item.id)}">${thumb(item.image)}<div class="lorcana-find-text"><strong>${esc(item.cardName)}</strong><small>${esc(item.setName)} · ${esc(item.number)}</small><p>${esc(item.finderName)} found this for ${esc(item.listName)} (${esc(item.targetLabel)}).${item.note?` “${esc(item.note)}”`:''}</p></div><div class="button-row"><button class="primary" type="button" data-action="accept"${busy?' disabled':''}>Accept</button><button class="secondary" type="button" data-action="decline"${busy?' disabled':''}>Decline</button></div></article>`
      :`<article class="lorcana-find" data-find="${esc(item.id)}">${thumb(item.image)}<div class="lorcana-find-text"><strong>${esc(item.cardName)}</strong><p>${item.status==='accepted'?'Accepted':'Declined'} by ${esc(item.reviewerName||'an owner')}${item.feedback?` — “${esc(item.feedback)}”`:''}</p></div><div class="button-row"><button class="secondary" type="button" data-action="seen"${busy?' disabled':''}>Got it</button></div></article>`).join(''):'';
  }
  function fillSets(){
    const keep=$('lorcanaHuntSet').value,sets=new Map([...(hunt?.cards.values()||[])].map(card=>[card.setCode,card.setName]));
    $('lorcanaHuntSet').innerHTML='<option value="">All sets</option>'+[...sets].sort((a,b)=>a[0].localeCompare(b[0],undefined,{numeric:true})).map(([code,name])=>`<option value="${esc(code)}">${esc(code)} · ${esc(name)}</option>`).join('');
    if(sets.has(keep))$('lorcanaHuntSet').value=keep;
  }
  function matchRow(card,match){
    const list=listOf(match.listId),owner=list?.permission==='owner';
    const finish=match.finish?` · ${FINISH_LABEL[match.finish]||esc(match.finish)}`:'';
    const picker=owner&&!match.finish&&card.finishes.length>1?`<select data-finish aria-label="Finish of the copy you have">${card.finishes.map(f=>`<option value="${esc(f)}">${FINISH_LABEL[f]||esc(f)}</option>`).join('')}</select>`:'';
    const action=owner?`${picker}<button class="primary" type="button" data-action="found"${busy||!online()?' disabled':''}>Got it</button>`:`<button class="secondary" type="button" data-action="report"${busy||!online()?' disabled':''}>I found one</button>`;
    return `<div class="lorcana-hunt-match" data-want="${esc(match.wantId)}" data-list="${esc(match.listId)}"><span class="lorcana-mode ${esc(match.mode)}">${MODE_LABEL[match.mode]}${match.mode==='collect'?'':` ×${match.remaining}`}</span><span class="meta">${esc(list?.name||'Wishlist')}${finish}</span><div class="lorcana-hunt-actions">${action}</div></div>`;
  }
  function renderGrid(){
    const grid=$('lorcanaHuntGrid');
    if(!cloud()){grid.innerHTML='<div class="empty">Sign in to hunt for the cards on your Lorcana wishlists.</div>';$('lorcanaHuntMore').hidden=true;return;}
    if(!hunt){grid.innerHTML='';$('lorcanaHuntMore').hidden=true;return;}
    const rows=huntRows(hunt,{set:$('lorcanaHuntSet').value,mode:$('lorcanaHuntMode').value,query:$('lorcanaHuntSearch').value});
    $('lorcanaHuntResults').textContent=`${rows.length} cards to look for${hunt.complete?'':' (showing the first batch; narrow the wishlists to see the rest)'}`;
    grid.innerHTML=rows.slice(0,limit).map(({card,matches})=>`<article class="card lorcana-hunt-card" data-card="${esc(card.id)}">${card.image?`<img src="${esc(card.image)}" alt="${esc(card.name)}" loading="lazy" decoding="async">`:'<div class="card-preview">No image available</div>'}<h3>${esc(card.name)}</h3><p class="meta">${esc(card.setName)} · ${esc(card.number)}${card.rarity?' · '+esc(card.rarity):''}${card.ink.length?' · '+esc(card.ink.join('/')):''}</p>${matches.map(match=>matchRow(card,match)).join('')}</article>`).join('')
      ||`<div class="empty">${selected.size?'Nothing to look for right now. Add wants to your wishlists, or everything is already in your collections.':'Choose at least one wishlist.'}</div>`;
    $('lorcanaHuntMore').hidden=rows.length<=limit;
  }
  function render(){
    $('lorcanaHuntRefresh').disabled=!cloud()||!online()||busy;
    renderLists();renderInbox();fillSets();renderGrid();
  }

  async function fetchAll(token){
    const ids=[...selected];
    const [result,found]=await Promise.all([ids.length?loadHunt(rpc,ids):{cards:new Map(),matches:[],complete:true},rpc('wishlist_find_inbox',{p_game:'lorcana'})]);
    if(!current(token))return false;
    hunt=result;inbox={items:found.items||[],pendingCount:found.pendingCount||0,feedbackCount:found.feedbackCount||0};
    return true;
  }
  async function refresh(keepSelection=false){
    if(!active)return;
    const token=++generation;
    if(!cloud()){lists=[];hunt=null;inbox={items:[],pendingCount:0,feedbackCount:0};loaded=false;render();status(account?.local?'Hunting needs an account. Sign in under Profile.':'Sign in under Profile to hunt.');return;}
    if(!online()){render();status('Connect to hunt.');return;}
    busy=true;render();status('Searching your wishlists…');
    try{
      if(!keepSelection||!lists.length){
        lists=await loadLists(rpc);if(!current(token))return;
        let saved=null;try{saved=JSON.parse(localStorage.getItem(SELECTION_KEY(account.userId))||'null');}catch{}
        selected=new Set(lists.filter(l=>!Array.isArray(saved)||saved.includes(l.id)).map(l=>l.id));
      }
      if(!await fetchAll(token))return;
      loaded=true;status(lists.length?'':'Create a Lorcana wishlist first, under Manage lists.');
    }catch(error){if(current(token)){loaded=false;status(`Could not load Hunt. ${error.message}`);}}
    finally{if(current(token)){busy=false;limit=60;render();}}
  }
  $('lorcanaHuntRefresh').onclick=()=>refresh();
  $('lorcanaHuntLists').addEventListener('change',event=>{
    const box=event.target.closest('[data-list]');if(!box)return;
    if(box.checked)selected.add(box.dataset.list);else selected.delete(box.dataset.list);
    try{localStorage.setItem(SELECTION_KEY(account.userId),JSON.stringify([...selected]));}catch{}
    refresh(true);
  });
  for(const id of ['lorcanaHuntSearch','lorcanaHuntSet','lorcanaHuntMode'])$(id).addEventListener(id==='lorcanaHuntSearch'?'input':'change',()=>{limit=60;renderGrid();});
  $('lorcanaHuntMore').onclick=()=>{limit+=60;renderGrid();};

  async function act(work,done){
    if(busy)return;busy=true;render();
    try{const message=await work();busy=false;await refresh(true);status(typeof message==='string'&&message?message:done);}
    catch(error){busy=false;render();status(error.code==='40001'?'Someone changed this wishlist at the same time. Refresh and try again.':error.message);}
  }
  $('lorcanaHuntGrid').addEventListener('click',event=>{
    const button=event.target.closest('[data-action]');if(!button)return;
    const row=button.closest('[data-want]'),cardId=button.closest('[data-card]')?.dataset.card;if(!row||!cardId)return;
    const match=hunt?.matches.find(m=>m.wantId===row.dataset.want&&m.cardId===cardId&&m.listId===row.dataset.list),card=hunt?.cards.get(cardId);if(!match||!card)return;
    if(button.dataset.action==='found'){
      const finish=row.querySelector('[data-finish]')?.value||match.finish||null;
      act(async()=>{const result=await foundOperation(rpc,match,cardId,finish);return result.addedToCollection?`Added ${card.name} to your collection.`:`Recorded ${card.name}.`;},`Recorded ${card.name}.`);
    }else if(button.dataset.action==='report')act(()=>reportFind(rpc,match,cardId),`The owners were told you found ${card.name}.`);
  });
  $('lorcanaHuntInbox').addEventListener('click',event=>{
    const button=event.target.closest('[data-action]'),id=button?.closest('[data-find]')?.dataset.find;if(!id)return;
    const decide=decision=>act(()=>rpc('wishlist_review_find',{p_id:id,p_decision:decision,p_feedback:''}),decision==='accepted'?'Accepted. The card was added to the collection where possible.':'Declined.');
    if(button.dataset.action==='accept')decide('accepted');
    else if(button.dataset.action==='decline')decide('declined');
    else if(button.dataset.action==='seen')act(()=>rpc('wishlist_read_find_feedback',{p_id:id}),'');
  });
  window.addEventListener('online',()=>{if(active&&!loaded)refresh();});
  window.addEventListener('offline',()=>{if(active){render();status('Offline. Connect to hunt.');}});

  function contextChanged(){
    const next=getAccount();
    if(accountKey(next)===accountKey(account)){account=next;return false;}
    account=next;lists=[];selected=new Set();hunt=null;inbox={items:[],pendingCount:0,feedbackCount:0};loaded=false;generation++;busy=false;render();
    if(active){refresh();return true;}
    return false;
  }
  // Coming back to the screen keeps what is loaded; Refresh (or a different account) fetches again.
  function setActive(value){active=value;const started=contextChanged();if(active&&!started){if(loaded)render();else refresh();}}
  return {contextChanged,setActive};
}
