import {decksFor,huntDecks,deckContains,deckMatchesWant,deckOptions,deckBrowser,deckRelevance} from './product-decks.js?v=0.28.0';
import {cardInfo,cardNumber,setLine} from './card-tile.js?v=0.28.0';
import {fetchHuntDecks} from './lorcana-deck-state.js?v=0.28.0';
import {MODE_LABEL,FINISH_LABEL,loadLists,loadHunt,huntRows,foundOperation,reportFind,groupHuntRows} from './lorcana-wishlists.js?v=0.28.0';
import {createMultiSelect} from './multiselect.js?v=0.28.0';
import {inkIcon,inkIcons} from './card-filters.js?v=0.28.0';
import {splitCardName} from './lorcana-catalogue.js?v=0.28.0';
import {autoLoadMore} from './auto-more.js?v=0.28.0';
import {setupLinkedHunt} from './workspace-hunt.js?v=0.28.0';

const SELECTION_KEY=userId=>`dex-hunt-lorcana-hunt-lists-v1:${userId}`;

// Lorcana Hunt: the cards the selected wishlists still look for. Owners record a card they have ("Got it"), viewers report one they
// found for the owners, and owners accept or decline those reports. Everything is loaded on demand; Refresh fetches it again.
export function setupLorcanaHunt({getAccount,rpc,notify}) {
  const $=id=>document.getElementById(id);
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let account=null,lists=[],selected=new Set(),hunt=null,inbox={items:[],pendingCount:0,feedbackCount:0},active=false,busy=false,loaded=false,generation=0,limit=60;
  // Published decks that are owned in a collection the selected wishlists compare with are not hunted for; the decks people built in
  // those collections are offered while some of their cards are still wanted.
  const published=decksFor('lorcana');
  let ownedCodes=new Set(),customDecks=[];
  const stillWanted=deck=>!!hunt&&lists.some(list=>selected.has(list.id)&&deckRelevance(deck,hunt,list.id,list.variants).copies>0);
  const decks=()=>huntDecks([...published,...customDecks],ownedCodes,stillWanted);
  const chosenDeck=()=>decks().find(deck=>deck.id===$('lorcanaHuntDeck').value);
  function fillDeckOptions(){
    const keep=$('lorcanaHuntDeck').value;
    $('lorcanaHuntDeck').innerHTML=deckOptions(decks(),keep);
    if(keep&&!chosenDeck())$('lorcanaHuntDeck').value='';
  }
  const accountKey=value=>value?.userId||'';
  const cloud=()=>!!account&&!!account.userId;
  const online=()=>navigator.onLine!==false;
  const current=token=>generation===token;
  const status=message=>{$('lorcanaHuntStatus').textContent=message;};
  // The empty slots of active decks and binders, next to the wants: "Got it" there adds the copy and places it.
  const slots=setupLinkedHunt({rpc,notify,online:()=>navigator.onLine!==false,panelId:'lorcanaHuntSlots',changed:()=>refresh(true)});
  const thumb=url=>typeof url==='string'&&url.startsWith('https://')?`<img src="${esc(url)}" alt="" loading="lazy" decoding="async">`:'<span class="lorcana-thumb" aria-hidden="true"></span>';
  const listOf=id=>lists.find(l=>l.id===id);
  let huntInks=new Set(),huntRarities=new Set();
  const inkSelect=createMultiSelect($('lorcanaHuntInk'),{label:'Ink',noun:'inks',filter:true,onChange:ids=>{huntInks=ids;limit=60;renderGrid();}});
  const raritySelect=createMultiSelect($('lorcanaHuntRarity'),{label:'Rarity',noun:'rarities',filter:true,onChange:ids=>{huntRarities=ids;limit=60;renderGrid();}});
  const listSelect=createMultiSelect($('lorcanaHuntLists'),{label:'Hunting in',noun:'wishlists',onChange:ids=>{
    selected=ids;
    try{localStorage.setItem(SELECTION_KEY(account.userId),JSON.stringify([...selected]));}catch{}
    refresh(true);
  }});

  function renderLists(){
    listSelect.setOptions(lists.map(l=>({id:l.id,label:l.name,detail:l.permission==='owner'?'Owner':'View only'})),selected);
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
    // Inks and rarities on offer are those of the cards found; a choice that no longer applies is dropped.
    const cards=[...(hunt?.cards.values()||[])],inks=[...new Set(cards.flatMap(card=>card.ink))].sort(),rarities=[...new Set(cards.map(card=>card.rarity).filter(Boolean))].sort();
    huntInks=new Set([...huntInks].filter(ink=>inks.includes(ink)));huntRarities=new Set([...huntRarities].filter(rarity=>rarities.includes(rarity)));
    inkSelect.setOptions(inks.map(ink=>({id:ink,label:ink,icon:inkIcon(ink)})),huntInks);raritySelect.setOptions(rarities.map(rarity=>({id:rarity,label:rarity})),huntRarities);
  }
  function matchRow(card,match){
    const list=listOf(match.listId);
    // The wishlist is only named when there is more than one to tell apart.
    const label=[selected.size>1?(list?.name||'Wishlist'):'',match.finish?(FINISH_LABEL[match.finish]||match.finish):''].filter(Boolean).join(' · ');
    return `<div class="lorcana-hunt-match" data-want="${esc(match.wantId)}" data-list="${esc(match.listId)}"><span class="lorcana-mode ${esc(match.mode)}">${MODE_LABEL[match.mode]}${match.mode==='collect'?'':` ×${match.remaining}`}</span>${label?`<span class="meta">${esc(label)}</span>`:''}</div>`;
  }
  // One button per card. Owners say "Got it" (a viewer's list only allows "I found one", which tells the owners).
  const isOwner=match=>listOf(match.listId)?.permission==='owner';
  const finishOptions=(card,match)=>match.finish?[match.finish]:card.finishes;
  const groupAction=group=>group.blocks.some(entry=>entry.matches.some(isOwner))?'found':'report';
  const actionLabel=action=>action==='found'?'Got it':'I found one';
  let groupsByKey=new Map();
  function renderGrid(){
    const grid=$('lorcanaHuntGrid');
    $('lorcanaHuntDeckBrowser').innerHTML=deckBrowser(decks(),hunt,lists.filter(list=>selected.has(list.id)),$('lorcanaHuntDeck').value);
    if(!cloud()){grid.innerHTML='<div class="empty">Sign in to hunt for the cards on your Lorcana wishlists.</div>';$('lorcanaHuntMore').hidden=true;return;}
    if(!hunt){grid.innerHTML='';$('lorcanaHuntMore').hidden=true;return;}
    const rows=groupHuntRows(huntRows(hunt,{set:$('lorcanaHuntSet').value,mode:$('lorcanaHuntMode').value,query:$('lorcanaHuntSearch').value,inks:huntInks,rarities:huntRarities}).filter(row=>deckContains(chosenDeck(),row.card)).map(row=>({...row,matches:row.matches.filter(match=>deckMatchesWant(chosenDeck(),row.card,match))})).filter(row=>row.matches.length));
    groupsByKey=new Map(rows.map(group=>[group.key,group]));
    $('lorcanaHuntResults').textContent=`${rows.length} cards to look for${hunt.complete?'':' (showing the first batch; narrow the wishlists to see the rest)'}`;
    // Printings with the same art are one card to look for: one tile (the printing of the chosen set when filtering, else the first), with the wants of all
    // its printings; the popup of Got it lists the versions.
    const wantRows=(card,blocks)=>{const seen=new Map();for(const entry of blocks)for(const match of entry.matches)if(!seen.has(matchKey(match)))seen.set(matchKey(match),match);return [...seen.values()].map(match=>matchRow(card,match)).join('');};
    grid.innerHTML=rows.slice(0,limit).map(group=>{
      const {card,blocks}=group,action=groupAction(group);
      return `<article class="card lorcana-hunt-card" data-group="${esc(group.key)}"><div class="card-art">${card.image?`<img src="${esc(card.image)}" alt="${esc(card.name)}" loading="lazy" decoding="async">`:'<div class="card-preview">No image available</div>'}${blocks.length>1?`<span class="card-badges"><span class="version-badge" title="Printings with the same art">${blocks.length} versions</span></span>`:''}</div>${(({title,subtitle})=>`<div class="card-heading${subtitle?' has-sub':''}"><h3>${esc(title)}</h3>${subtitle?`<p class="card-subtitle">${esc(subtitle)}</p>`:''}</div>`)(splitCardName(card.name))}${cardInfo(card)}<div class="card-foot">${inkIcons(card.ink)}</div>${wantRows(card,blocks)}<div class="lorcana-hunt-actions"><button class="${action==='found'?'primary':'secondary'}" type="button" data-action="${action}"${busy||!online()?' disabled':''}>${actionLabel(action)}</button></div></article>`;
    }).join('')
      ||`<div class="empty">${selected.size?'Nothing to look for right now. Add wants to your wishlists, or everything is already in your collections.':'Choose at least one wishlist.'}</div>`;    $('lorcanaHuntMore').hidden=rows.length<=limit;
  }
  function render(){
    $('lorcanaHuntRefresh').disabled=!cloud()||!online()||busy;
    renderLists();renderInbox();fillSets();fillDeckOptions();renderGrid();
  }

  async function fetchAll(token){
    const ids=[...selected];
    const [result,found,owned]=await Promise.all([ids.length?loadHunt(rpc,ids):{cards:new Map(),matches:[],complete:true},rpc('wishlist_find_inbox',{p_game:'lorcana'}),fetchHuntDecks(rpc,lists.filter(list=>selected.has(list.id)).map(list=>list.collectionId))]);
    if(!current(token))return false;
    hunt=result;ownedCodes=owned.ownedProducts;customDecks=owned.customDecks;inbox={items:found.items||[],pendingCount:found.pendingCount||0,feedbackCount:found.feedbackCount||0};
    return true;
  }
  async function refresh(keepSelection=false){
    if(!active)return;
    const token=++generation;
    if(!cloud()){lists=[];hunt=null;inbox={items:[],pendingCount:0,feedbackCount:0};loaded=false;render();status('Sign in under Profile to hunt.');return;}
    if(!online()){render();status('Connect to hunt.');return;}
    busy=true;render();status('Searching your wishlists…');
    try{
      if(!keepSelection||!lists.length){
        lists=await loadLists(rpc);if(!current(token))return;
        let saved=null;try{saved=JSON.parse(localStorage.getItem(SELECTION_KEY(account.userId))||'null');}catch{}
        selected=new Set(lists.filter(l=>!Array.isArray(saved)||saved.includes(l.id)).map(l=>l.id));
      }
      if(!await fetchAll(token))return;
      slots.show(lists.filter(list=>selected.has(list.id)));
      loaded=true;status(lists.length?'':'Create a Lorcana wishlist first, under Lists.');
    }catch(error){if(current(token)){loaded=false;status(`Could not load Hunt. ${error.message}`);}}
    finally{if(current(token)){busy=false;limit=60;render();}}
  }
  $('lorcanaHuntDeckBrowser').addEventListener('click',event=>{const button=event.target.closest?.('[data-deck]');if(button){$('lorcanaHuntDeck').value=button.dataset.deck;limit=60;renderGrid();}});
  $('lorcanaHuntRefresh').onclick=()=>refresh();
  for(const id of ['lorcanaHuntSearch','lorcanaHuntSet','lorcanaHuntMode','lorcanaHuntDeck'])$(id).addEventListener(id==='lorcanaHuntSearch'?'input':'change',()=>{limit=60;renderGrid();});
  $('lorcanaHuntMore').onclick=()=>{limit+=60;renderGrid();};
  autoLoadMore($('lorcanaHuntMore'),()=>{limit+=60;renderGrid();});

  async function act(work,done){
    if(busy)return;busy=true;render();
    try{const message=await work();busy=false;await refresh(true);status(typeof message==='string'&&message?message:done);}
    catch(error){busy=false;render();status(error.code==='40001'?'Someone changed this wishlist at the same time. Refresh and try again.':error.message);}
  }
  // Recording a card: straight away when it is clear (one printing, one want, one finish), otherwise the person picks the version, the finish
  // and, when several wants ask for it, which one it counts for.
  function record(match,card,finish){
    if(isOwner(match))act(async()=>{const result=await foundOperation(rpc,match,card.id,finish);return result.addedToCollection?`Added ${card.name} to your collection.`:`Recorded ${card.name}.`;},`Recorded ${card.name}.`);
    else act(()=>reportFind(rpc,match,card.id),`The owners were told you found ${card.name}.`);
  }
  let found=null;
  const matchKey=match=>`${match.wantId}|${match.listId}`;
  const foundChoice=()=>{
    const block=found.group.blocks.find(entry=>entry.card.id===found.cardId)||found.group.blocks[0];
    const match=block.matches.find(item=>matchKey(item)===found.matchKey)||block.matches[0];
    const options=finishOptions(block.card,match);
    return {block,match,options,finish:options.includes(found.finish)?found.finish:options[0]||null};
  };
  function renderFound(){
    const {block,match,options,finish}=foundChoice(),{group}=found;
    $('lorcanaHuntFoundTitle').textContent=group.card.name;
    $('lorcanaHuntFoundVersionsRow').hidden=group.blocks.length<2;
    $('lorcanaHuntFoundVersions').innerHTML=group.blocks.map(entry=>`<label class="hunt-version"><input type="radio" name="lorcanaHuntFoundVersion" value="${esc(entry.card.id)}"${entry.card.id===block.card.id?' checked':''}>${thumb(entry.card.image)}<span><strong>${esc(setLine(entry.card))}</strong><small>${esc(cardNumber(entry.card))}${entry.card.rarity?' · '+esc(entry.card.rarity):''}</small></span></label>`).join('');
    $('lorcanaHuntFoundWantRow').hidden=block.matches.length<2;
    $('lorcanaHuntFoundWant').innerHTML=block.matches.map(item=>`<option value="${esc(matchKey(item))}"${matchKey(item)===matchKey(match)?' selected':''}>${esc(listOf(item.listId)?.name||'Wishlist')} · ${MODE_LABEL[item.mode]}${item.mode==='collect'?'':` ×${item.remaining}`}${item.finish?` · ${FINISH_LABEL[item.finish]||esc(item.finish)}`:''}</option>`).join('');
    $('lorcanaHuntFoundFinishRow').hidden=options.length<2;
    $('lorcanaHuntFoundFinish').innerHTML=options.map(option=>`<option value="${esc(option)}"${option===finish?' selected':''}>${FINISH_LABEL[option]||esc(option)}</option>`).join('');
    $('lorcanaHuntFoundConfirm').textContent=actionLabel(isOwner(match)?'found':'report');
    $('lorcanaHuntFoundConfirm').disabled=busy||!online();
  }
  $('lorcanaHuntGrid').addEventListener('click',event=>{
    const button=event.target.closest('[data-action]');if(!button)return;
    const group=groupsByKey.get(button.closest('[data-group]')?.dataset.group);if(!group)return;
    const [only]=group.blocks;
    if(group.blocks.length===1&&only.matches.length===1&&finishOptions(only.card,only.matches[0]).length<=1){record(only.matches[0],only.card,only.matches[0].finish||null);return;}
    found={group,cardId:only.card.id,matchKey:null,finish:null};
    renderFound();$('lorcanaHuntFoundDialog').showModal();
  });
  $('lorcanaHuntFoundVersions').addEventListener('change',event=>{if(!found||!event.target?.value)return;found.cardId=event.target.value;found.matchKey=null;found.finish=null;renderFound();});
  $('lorcanaHuntFoundWant').addEventListener('change',()=>{if(!found)return;found.matchKey=$('lorcanaHuntFoundWant').value;found.finish=null;renderFound();});
  $('lorcanaHuntFoundFinish').addEventListener('change',()=>{if(found)found.finish=$('lorcanaHuntFoundFinish').value;});
  $('lorcanaHuntFoundForm').addEventListener('submit',event=>{
    event.preventDefault();
    if(!found)return;
    const {block,match,options,finish}=foundChoice();
    $('lorcanaHuntFoundDialog').close();found=null;
    record(match,block.card,options.length>1?finish:match.finish||null);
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
    account=next;lists=[];selected=new Set();hunt=null;inbox={items:[],pendingCount:0,feedbackCount:0};loaded=false;generation++;busy=false;slots.reset();render();
    if(active){refresh();return true;}
    return false;
  }
  // Inventory or wants may have changed on another tab; refresh relevance on return.
  function setActive(value){active=value;const started=contextChanged();if(active&&!started){refresh();}}
  return {contextChanged,setActive};
}
