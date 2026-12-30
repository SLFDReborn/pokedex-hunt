import {allDecks,collectionDecks,findDeck,deckSlug,deckSize,deckTypeLabel,deckIsOwned,deckDate,sortDecks,deckInks,deckCover,deckCompletion,missingCopies,wishlistNeeds,externalIndex,isProductDeck,deckRelevance} from './product-decks.js?v=0.28.0';
import {cardInfo} from './card-tile.js?v=0.28.0';
import {sortLorcanaCards,splitCardName} from './lorcana-catalogue.js?v=0.28.0';
import {inkIcons} from './card-filters.js?v=0.28.0';
import {setupDeckBuilder} from './lorcana-deck-builder.js?v=0.28.0';
import {setupDeckWishlist} from './lorcana-deck-wishlist.js?v=0.28.0';
import {formatDeckList} from './deck-list.js?v=0.28.0';

const FILTERS={
  database:[['all','All decks'],['sold','Sold decks'],['mine','My decks'],['owned','Owned'],['missing','Not owned']],
  collection:[['all','All my decks'],['sold','Sold decks'],['mine','My decks']]
};
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function formatDeckDate(iso){
  const date=iso?new Date(String(iso).length===10?iso+'T00:00:00Z':iso):null;
  return date&&!Number.isNaN(date.getTime())?new Intl.DateTimeFormat(undefined,{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'}).format(date):'';
}

// The Decks view of the Database and Collection tabs: a gallery of decks and a page per deck. The Lorcana screen owns the data
// (catalogue, inventory, deck state, saving) and hands it over through `host`; this module only draws and reports what was chosen.
//   host.catalogue() host.ownedOf(card,finish) host.hasInventory() host.state() -> {ownedProducts,decks}
//   host.stateAvailable() host.canEdit() host.message() host.relevance() -> {hunt,lists}|null
//   host.setOwned(deck,owned) host.addMissing(items) host.openCard(cardId) host.showCards(deck) host.ready() host.views (lorcana-views)
//   host.saveDeck(draft,previousDeck|null) -> the saved deck or null; host.deleteDeck(deck) -> true when it is gone
//   host.canWishlist() host.wishlistTargets() host.addNeeds(listId,items) host.collectionId() host.notify(message,isError) host.download(text,name)
export function setupLorcanaDecks(host){
  const $=id=>document.getElementById(id);
  let busy=false;
  const view=()=>host.views.view(),mode=()=>host.views.mode();
  const all=()=>allDecks('lorcana',host.state());
  const visible=()=>mode()==='collection'?collectionDecks(all(),host.state()):all();
  const byExternal=()=>externalIndex(host.catalogue());
  const completionOf=deck=>host.hasInventory()&&host.catalogue()?deckCompletion(deck,host.ownedOf,byExternal()):null;

  const cover=deck=>{
    const cards=host.catalogue()?deckCover(deck,byExternal()):[];
    return `<div class="deck-cover${cards.length<2?' single':''}">${cards.map(card=>card.image?`<img src="${esc(card.image)}" alt="" loading="lazy" decoding="async">`:'<span class="deck-cover-blank"></span>').join('')||'<span class="deck-cover-blank"></span>'}</div>`;
  };
  const progress=completion=>completion?`<div class="deck-progress" role="img" aria-label="${completion.percent}% of the deck is in the collection"><span style="width:${completion.percent}%"></span></div>`:'';
  const dateLine=deck=>{
    const text=formatDeckDate(deckDate(deck));
    return text?`${isProductDeck(deck)?'Released':'Added'} ${esc(text)}`:'';
  };

  function filterOptions(){
    const select=$('lorcanaDeckFilter'),keep=select.value,options=FILTERS[mode()];
    select.innerHTML=options.map(([value,label])=>`<option value="${value}">${label}</option>`).join('');
    select.value=options.some(([value])=>value===keep)?keep:'all';
  }
  function matches(deck,filter,query){
    const owned=deckIsOwned(deck,host.state());
    if(filter==='sold'&&!isProductDeck(deck))return false;
    if(filter==='mine'&&isProductDeck(deck))return false;
    if(filter==='owned'&&!owned)return false;
    if(filter==='missing'&&owned)return false;
    return !query||[deck.name,deck.code,deck.type,deckTypeLabel(deck)].some(text=>String(text||'').toLowerCase().includes(query));
  }
  function renderList(){
    filterOptions();
    const query=$('lorcanaDeckSearch').value.trim().toLowerCase(),filter=$('lorcanaDeckFilter').value;
    const decks=sortDecks(visible().filter(deck=>matches(deck,filter,query)));
    $('lorcanaDeckResults').textContent=`${decks.length} ${decks.length===1?'deck':'decks'}`;
    $('lorcanaDeckGrid').innerHTML=decks.map(deck=>{
      const completion=completionOf(deck),owned=deckIsOwned(deck,host.state()),inks=deckInks(deck,byExternal()),date=dateLine(deck);
      return `<article class="deck-tile${owned?' owned':''}" data-open-deck="${esc(deckSlug(deck))}" role="button" tabindex="0" aria-label="${esc(deck.name)}, ${esc(deckTypeLabel(deck))}${owned?', owned':''}${completion?`, ${completion.percent}% in the collection`:''}">${wantedBadge(deckWanted(deck)).replace('wishlist-badge','wishlist-badge deck-wanted-badge')}${cover(deck)}<div class="deck-body"><h3>${esc(deck.name)}</h3><p class="meta">${esc(deckTypeLabel(deck))} · ${deckSize(deck)} cards</p>${inkIcons(inks)}${date?`<p class="meta">${date}</p>`:''}${progress(completion)}<div class="card-foot"><span class="owned-line">${completion?`${completion.percent}% in collection`:''}</span>${owned?'<span class="deck-owned">Owned</span>':''}</div></div></article>`;
    }).join('')||`<div class="empty">${mode()==='collection'&&!visible().length?'No owned decks yet. Mark a deck as owned from the Database tab.':'No decks match.'}</div>`;
  }

  const wantedBadge=names=>names.length?`<span class="wishlist-badge" title="${esc(names.join(', '))}">★ Still wanted</span>`:'';
  // The wishlists that still want copies of a deck (counted like the deck page does), and those that still want one card of it.
  function deckWanted(deck){
    const info=host.relevance();
    return info?.hunt?info.lists.filter(list=>(deckRelevance(deck,info.hunt,list.id,list.variants)?.copies||0)>0).map(list=>list.name):[];
  }
  let matchesFor=null,matchesByCard=null;
  function cardWanted(card,entry){
    const info=host.relevance();
    if(!info?.hunt)return [];
    if(matchesFor!==info.hunt){matchesFor=info.hunt;matchesByCard=new Map();for(const match of info.hunt.matches){const rows=matchesByCard.get(match.cardId)||[];rows.push(match);matchesByCard.set(match.cardId,rows);}}
    const names=new Set();
    for(const match of matchesByCard.get(card.id)||[])if(!match.finish||entry.finish==='any'||match.finish===entry.finish)names.add(info.lists.find(list=>list.id===match.listId)?.name||'Wishlist');
    return [...names];
  }
  function relevanceLines(deck){
    const info=host.relevance();
    if(!info?.hunt)return '';
    const lines=info.lists.map(list=>{const copies=deckRelevance(deck,info.hunt,list.id,list.variants)?.copies||0;return copies?`<li>${esc(list.name)}: ${copies} useful ${copies===1?'copy':'copies'}</li>`:'';}).join('');
    return lines?`<p class="meta">Still wanted on your wishlists${info.hunt.complete?'':' (at least)'}:</p><ul class="deck-wanted">${lines}</ul>`:'';
  }
  function cardTile(row){
    const {card,entry,needed,covered}=row;
    if(!card)return `<article class="card browse-card unowned"><div class="card-art"><div class="card-preview">Card not in the catalogue</div></div><div class="card-heading"><h3>Unknown card</h3></div><p class="meta">${esc(entry.setCode)} · ${esc(entry.number)}</p><div class="card-foot"><span class="owned-line">${needed} needed</span></div></article>`;
    const {title,subtitle}=splitCardName(card.name),finish=entry.finish==='foil'?'Foil':entry.finish==='any'?'Any finish':'';
    const have=host.hasInventory()?`${covered}/${needed} owned`:`${needed} in deck`,wanted=cardWanted(card,entry);
    return `<article class="card browse-card ${host.hasInventory()&&covered>=needed?'owned':'unowned'}" data-lorcana-card="${esc(card.id)}" role="button" tabindex="0" aria-label="${esc(card.name)}, ${esc(have)}${finish?', '+finish:''}"><div class="card-art">${card.image?`<img src="${esc(card.image)}" alt="" loading="lazy" decoding="async">`:'<div class="card-preview">No image available</div>'}${finish||wanted?`<span class="card-badges">${finish?`<span class="version-badge">${finish}</span>`:''}${wantedBadge(wanted)}</span>`:''}</div><div class="card-heading${subtitle?' has-sub':''}"><h3>${esc(title)}</h3>${subtitle?`<p class="card-subtitle">${esc(subtitle)}</p>`:''}</div>${cardInfo(card)}<div class="card-foot"><span class="owned-line">${esc(have)}</span>${inkIcons(card.color)}</div></article>`;
  }
  function renderDetail(deck){
    const state=host.state(),owned=deckIsOwned(deck,state),completion=completionOf(deck),can=host.canEdit()&&host.stateAvailable();
    const inks=deckInks(deck,byExternal()),date=dateLine(deck),missing=completion?missingCopies(completion):[];
    const catalogue=host.catalogue();
    const order=new Map(sortLorcanaCards([...new Set((completion?.rows||[]).map(row=>row.card).filter(Boolean))],catalogue.sets).map((card,index)=>[card.id,index]));
    const rows=[...(completion?.rows||deck.entries.map(entry=>({entry,card:byExternal().get(entry.externalId)||null,needed:entry.quantity,covered:0,missing:entry.quantity})))]
      .sort((a,b)=>(order.get(a.card?.id)??1e9)-(order.get(b.card?.id)??1e9)||a.entry.finish.localeCompare(b.entry.finish));
    const ownedButton=`<button class="${owned?'secondary':'primary'}" type="button" data-deck-action="owned"${can&&!busy?'':' disabled'} aria-pressed="${owned}">${owned?'✓ Owned · tap to remove':'I own this deck'}</button>`;
    const mineButtons=isProductDeck(deck)?'':`<button class="secondary" type="button" data-deck-action="edit"${can&&!busy?'':' disabled'}>Edit</button><button class="secondary" type="button" data-deck-action="delete"${can&&!busy?'':' disabled'}>Delete</button>`;
    const copyButton=isProductDeck(deck)?`<button class="secondary" type="button" data-deck-action="copy"${can&&!busy?'':' disabled'}>Copy as my deck</button>`:'';
    const listButton=`<button class="secondary" type="button" data-deck-action="export">Copy list</button>`;
    const wishlistButton=completion&&missing.length?`<button class="secondary" type="button" data-deck-action="wishlist"${host.canWishlist()&&!busy?'':' disabled'} title="${host.canWishlist()?'':'Needs an account and a connection'}">Add missing to wishlist…</button>`:'';
    const note=(!can?`<p class="meta">${host.stateAvailable()?esc(host.message()||'Only the owners of this collection can change it.'):'Saving decks needs the latest database update.'}</p>`:'')+(wishlistButton&&!host.canWishlist()?'<p class="meta">Adding to a wishlist needs an account and a connection.</p>':'');
    const hint=owned&&completion&&!completion.complete&&missing.length?`<div class="deck-hint" role="status"><p>You marked this deck as owned, but ${completion.missing} of its ${completion.total} cards are not in this collection yet.</p><button class="secondary" type="button" data-deck-action="add-missing"${host.canEdit()&&!busy?'':' disabled'}>Add ${completion.missing} missing ${completion.missing===1?'copy':'copies'} to my collection</button></div>`:'';
    $('lorcanaDeckDetail').innerHTML=`<div class="deck-detail-head"><button class="secondary" type="button" data-deck-action="back">← All decks</button></div>
<section class="deck-hero">${cover(deck)}<div class="deck-hero-text"><h2>${esc(deck.name)}</h2><p class="meta">${esc(deckTypeLabel(deck))}${deck.code?' · '+esc(deck.code):''} · ${deckSize(deck)} cards</p>${inkIcons(inks)}${date?`<p class="meta">${date}</p>`:''}${deck.description?`<p>${esc(deck.description)}</p>`:''}${deck.includes?.length?`<p class="meta">Includes the cards of ${deck.includes.map(part=>esc(part.name)).join(', ')} that share its inks.</p>`:''}
${completion?`${progress(completion)}<p class="deck-completion"><strong>${completion.percent}%</strong> in this collection · ${completion.covered} of ${completion.total} cards${completion.complete?' · complete':''}</p>`:'<p class="meta">Open a collection to see how much of this deck you own.</p>'}
<div class="button-row">${ownedButton}<button class="secondary" type="button" data-deck-action="show-cards">Show in Cards tab</button>${mineButtons}${copyButton}${listButton}${wishlistButton}${deck.source?`<a class="deck-source" href="${esc(deck.source)}" target="_blank" rel="noopener">Deck list source</a>`:''}</div>${note}${relevanceLines(deck)}</div></section>${hint}
${isProductDeck(deck)?'':'<div class="reserve-host" data-deck-reserve></div>'}
<div class="cardgrid deck-cards">${rows.map(cardTile).join('')}</div>`;
    if(!isProductDeck(deck))host.reservations?.mount($('lorcanaDeckDetail'),deck.id);
  }

  function render(){
    const current=view();
    if(current.sub!=='decks')return;
    const ready=host.catalogue()&&host.ready();
    $('lorcanaDeckStatus').textContent=ready?'':host.message()||'Loading…';
    $('lorcanaDeckNew').disabled=!ready||!host.canEdit()||!host.stateAvailable()||busy;
    if(!ready){$('lorcanaDeckList').hidden=false;$('lorcanaDeckDetail').hidden=true;$('lorcanaDeckGrid').innerHTML='';$('lorcanaDeckResults').textContent='';return;}
    const deck=current.slug?findDeck(visible(),current.slug):null;
    if(current.slug&&!deck)current.slug='';
    $('lorcanaDeckList').hidden=!!deck;$('lorcanaDeckDetail').hidden=!deck;
    if(deck)renderDetail(deck);else renderList();
  }
  const navigate=(sub,slug='')=>host.views.navigate(sub,slug);

  const openTile=event=>{const tile=event.target.closest?.('[data-open-deck]');if(tile)navigate('decks',tile.dataset.openDeck);};
  $('lorcanaDeckGrid').addEventListener('click',openTile);
  $('lorcanaDeckGrid').addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();openTile(event);}});
  const builder=setupDeckBuilder({catalogue:()=>host.catalogue(),ownedOf:host.ownedOf,hasInventory:host.hasInventory,save:async(draft,previous)=>{
    const deck=await host.saveDeck(draft,previous);
    if(deck)navigate('decks',deckSlug({...deck,kind:'custom'}));
    return deck;
  }});
  $('lorcanaDeckNew').addEventListener('click',()=>builder.open());
  const wishlistDialog=setupDeckWishlist({targets:()=>host.wishlistTargets(),collectionId:()=>host.collectionId(),add:(listId,items)=>host.addNeeds(listId,items)});
  for(const id of ['lorcanaDeckSearch','lorcanaDeckFilter'])$(id).addEventListener(id==='lorcanaDeckSearch'?'input':'change',renderList);
  async function act(work){
    if(busy)return;busy=true;render();
    try{await work();}finally{busy=false;render();}
  }
  async function shareList(deck){
    const text=formatDeckList(deck,byExternal());
    try{await navigator.clipboard.writeText(text);host.notify('Deck list copied.');}
    catch{host.download(text,`deck-${deckSlug(deck)}.txt`);host.notify('Deck list saved as a text file.');}
  }
  const detail=$('lorcanaDeckDetail');
  const openCard=event=>{const tile=event.target.closest?.('[data-lorcana-card]');if(tile)host.openCard(tile.dataset.lorcanaCard);};
  detail.addEventListener('click',event=>{
    const button=event.target.closest?.('[data-deck-action]');
    if(!button){openCard(event);return;}
    const deck=findDeck(visible(),view().slug);
    if(button.dataset.deckAction==='back')navigate('decks','');
    else if(!deck)return;
    else if(button.dataset.deckAction==='show-cards')host.showCards(deck);
    else if(button.dataset.deckAction==='edit')builder.open(deck);
    else if(button.dataset.deckAction==='copy')builder.open(null,{name:`Copy of ${deck.name}`.slice(0,80),description:'',cover:deckCover(deck,byExternal()).map(card=>String(card.externalId)),entries:deck.entries});
    else if(button.dataset.deckAction==='export')shareList(deck);
    else if(button.dataset.deckAction==='wishlist'){const completion=completionOf(deck);if(completion)wishlistDialog.open(deck,wishlistNeeds(completion));}
    else if(button.dataset.deckAction==='delete'){if(confirm(`Delete the deck “${deck.name}”? Its cards stay in your collection.`))act(async()=>{if(await host.deleteDeck(deck))navigate('decks','');});}
    else if(button.dataset.deckAction==='owned')act(()=>host.setOwned(deck,!deckIsOwned(deck,host.state())));
    else if(button.dataset.deckAction==='add-missing'){const completion=completionOf(deck);if(completion)act(()=>host.addMissing(missingCopies(completion)));}
  });
  detail.addEventListener('keydown',event=>{if((event.key==='Enter'||event.key===' ')&&event.target.closest?.('[data-lorcana-card]')){event.preventDefault();openCard(event);}});

  return {render,visible,all};
}
