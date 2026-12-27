import {kindOfSub,kindInfo,groupsOf,groupProgress,groupCover,hasGroupData} from './card-groups.js?v=0.22.0';
import {GROUP_SUBS} from './lorcana-views.js?v=0.22.0';
import {splitCardName} from './lorcana-catalogue.js?v=0.22.0';
import {inkIcons} from './card-filters.js?v=0.22.0';
import {formatDeckDate} from './lorcana-decks.js?v=0.22.0';
import {autoLoadMore} from './auto-more.js?v=0.22.0';
import {setupGroupWishlist} from './lorcana-group-wishlist.js?v=0.22.0';
import {MODE_LABEL} from './lorcana-wishlists.js?v=0.22.0';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const PAGE=60;
const SORTS={name:'Name',size:'Most cards',complete:'Most complete',least:'Least complete',release:'Release date'};

// The Characters, Franchises and Sets views of the Database and Collection tabs, and the page of one group: every card of it, which ones the
// collection holds and which it does not. The Lorcana screen supplies the data; this module draws and reports what was chosen.
//   host.views (lorcana-views) host.catalogue() host.ready() host.message() host.hasInventory() host.ownedOf(card) -> copies in any finish
//   host.wantedBy(cards) -> names of the wishlists that still want one of them   host.wishlistedBy(ref) -> [{name,mode}] wishlists that hold the group itself
//   host.canWishlist() host.wishlistTargets() host.addToWishlist(listId,ref,label,mode,quantity)   host.variants() -> 'grouped'|'all'   host.setVariants(grouped)   host.openCard(cardId)   host.collectionName()
export function setupLorcanaGroups(host){
  const $=id=>document.getElementById(id);
  let limit=PAGE,lastKind='',lastDetail='';
  const current=()=>host.views.view();
  const ownedOnly=()=>host.views.mode()==='collection';
  const kind=()=>kindOfSub(current().sub);
  const catalogue=()=>host.catalogue();
  const ownedOf=card=>host.hasInventory()?host.ownedOf(card):0;
  const progressOf=group=>host.hasInventory()?groupProgress(group,ownedOf,host.variants()):null;
  const BOOKMARK='<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M7 3.5h10a1 1 0 0 1 1 1V21l-6-4-6 4V4.5a1 1 0 0 1 1-1Z"/></svg>';
  const wishlistText=entries=>entries.map(entry=>entry.name+' ('+(MODE_LABEL[entry.mode]||entry.mode)+')').join(', ');
  const wishIcon=entries=>entries.length?'<span class="group-wish" role="img" aria-label="On a wishlist: '+esc(wishlistText(entries))+'" title="On your wishlist: '+esc(wishlistText(entries))+'">'+BOOKMARK+'</span>':'';
  const wantedBadge=names=>names.length?`<span class="wishlist-badge" title="${esc(names.join(', '))}">★ Still wanted</span>`:'';
  const bar=progress=>progress?`<div class="deck-progress" role="img" aria-label="${progress.percent}% owned"><span style="width:${progress.percent}%"></span></div>`:'';
  const cover=group=>{
    const cards=groupCover(group);
    return `<div class="deck-cover${cards.length<2?' single':''}">${cards.map(card=>`<img src="${esc(card.image)}" alt="" loading="lazy" decoding="async">`).join('')||'<span class="deck-cover-blank"></span>'}</div>`;
  };
  const unitCount=(group,variants)=>variants==='all'?group.cards.length:new Set(group.cards.map(card=>card.family||card.id)).size;
  const sortOptions=info=>info.kind==='set'?['release','name','complete','least']:['size','name','complete','least'];

  function renderList(info){
    const groups=[...groupsOf(catalogue(),info.kind).values()];
    if(lastKind!==info.kind){
      lastKind=info.kind;limit=PAGE;$('lorcanaGroupSearch').value='';
      $('lorcanaGroupSort').innerHTML=sortOptions(info).map(value=>`<option value="${value}">${SORTS[value]}</option>`).join('');
      $('lorcanaGroupSort').value=sortOptions(info)[0];
    }
    $('lorcanaGroupSearch').placeholder=`Search ${info.label.toLowerCase()}`;
    $('lorcanaGroupSinglesLabel').hidden=info.kind!=='character';
    const query=$('lorcanaGroupSearch').value.trim().toLowerCase(),singles=$('lorcanaGroupSingles').checked,variants=host.variants();
    let rows=groups.filter(group=>!query||group.label.toLowerCase().includes(query)).map(group=>({group,size:unitCount(group,variants),progress:progressOf(group)}));
    if(info.kind==='character'&&!singles&&!query)rows=rows.filter(row=>row.size>1);
    if(ownedOnly())rows=rows.filter(row=>row.progress?.owned>0);
    const sort=$('lorcanaGroupSort').value,percent=row=>row.progress?row.progress.percent:0;
    const by={name:(a,b)=>a.group.label.localeCompare(b.group.label,undefined,{numeric:true}),size:(a,b)=>b.size-a.size||by.name(a,b),complete:(a,b)=>percent(b)-percent(a)||b.size-a.size,least:(a,b)=>percent(a)-percent(b)||b.size-a.size,
      release:(a,b)=>String(a.group.releaseDate||'9999').localeCompare(String(b.group.releaseDate||'9999'))||a.group.key.localeCompare(b.group.key,undefined,{numeric:true})};
    rows.sort(by[sort]||by.name);
    $('lorcanaGroupResults').textContent=`${rows.length} ${rows.length===1?info.one.toLowerCase():info.label.toLowerCase()}${host.hasInventory()?` · counting ${host.collectionName()}`:''}`;
    $('lorcanaGroupGrid').innerHTML=rows.slice(0,limit).map(({group,size,progress})=>{
      const date=info.kind==='set'&&group.releaseDate?formatDeckDate(group.releaseDate):'';
      return `<article class="deck-tile group-tile${progress?.complete?' owned':''}" data-open-group="${esc(group.key)}" role="button" tabindex="0" aria-label="${esc(group.label)}, ${size} cards${progress?`, ${progress.owned} owned, ${progress.percent}%`:''}">${wishIcon(host.wishlistedBy({kind:info.kind,key:group.key}))}${cover(group)}<div class="deck-body"><h3>${esc(group.label)}</h3><p class="meta">${size} ${size===1?'card':'cards'}${date?` · Released ${esc(date)}`:''}</p>${bar(progress)}<div class="card-foot"><span class="owned-line">${progress?`${progress.owned} / ${progress.total} · ${progress.percent}%`:''}</span>${progress?.complete?'<span class="deck-owned">Complete</span>':''}</div></div></article>`;
    }).join('')||'<div class="empty">Nothing matches.</div>';
    $('lorcanaGroupMore').hidden=rows.length<=limit;
  }

  function tile(unit){
    const card=unit.card,{title,subtitle}=splitCardName(card.name);
    const versions=unit.cards.length,wanted=wantedBadge(host.wantedBy(unit.cards));
    const owned=unit.owned?`${unit.copies} ${unit.copies===1?'copy':'copies'} owned`:'Not owned';
    return `<article class="card browse-card ${unit.owned?'owned':'unowned'}" data-lorcana-card="${esc(card.id)}" role="button" tabindex="0" aria-label="${esc(card.name)}, ${esc(owned)}"><div class="card-art">${card.image?`<img src="${esc(card.image)}" alt="" loading="lazy" decoding="async">`:'<div class="card-preview">No image available</div>'}${versions>1||wanted?`<span class="card-badges">${versions>1?`<span class="version-badge" title="Printings with the same art">${versions} versions</span>`:''}${wanted}</span>`:''}</div><div class="card-heading${subtitle?' has-sub':''}"><h3>${esc(title)}</h3>${subtitle?`<p class="card-subtitle">${esc(subtitle)}</p>`:''}</div><p class="meta">${esc(card.setName)} · ${esc(card.identifier||card.number)}${card.rarity?' · '+esc(card.rarity):''}</p><div class="card-foot"><span class="owned-line">${esc(owned)}</span>${inkIcons(card.color)}</div></article>`;
  }
  function renderDetail(info,group){
    const progress=host.hasInventory()?groupProgress(group,ownedOf,host.variants()):groupProgress(group,()=>0,host.variants());
    const known=host.hasInventory(),shown=$('lorcanaGroupDetail').querySelector?.('[data-group-filter]')?.value||'all',opened=info.kind+'/'+group.key,filter=opened===lastDetail?shown:'all';
    lastDetail=opened;
    const units=progress.units.filter(unit=>ownedOnly()?unit.owned:!known||filter==='all'||(filter==='missing'?!unit.owned:unit.owned));
    const date=info.kind==='set'&&group.releaseDate?formatDeckDate(group.releaseDate):'',onWishlist=host.wishlistedBy({kind:info.kind,key:group.key});
    $('lorcanaGroupDetail').innerHTML=`<div class="deck-detail-head"><button class="secondary" type="button" data-group-action="back">← ${esc(info.label)}</button></div>
<section class="deck-hero">${cover(group)}<div class="deck-hero-text"><h2>${esc(group.label)}</h2><p class="meta">${esc(info.one)} · ${progress.total} ${progress.total===1?'card':'cards'}${info.kind==='set'?` · ${esc(group.key)}`:''}${date?` · Released ${esc(date)}`:''}</p>
${known?`${bar(progress)}<p class="deck-completion"><strong>${progress.percent}%</strong> · ${progress.owned} of ${progress.total} in ${esc(host.collectionName())}${progress.complete?' · complete':''}</p>`:'<p class="meta">Open a collection to see which of these cards you own.</p>'}
<p class="meta">${host.variants()==='all'?'Every printing counts separately.':'Printings with the same art count once.'}</p>
${onWishlist.length?`<p class="meta">On your wishlist: ${esc(wishlistText(onWishlist))}</p>`:''}
<div class="button-row"><button class="secondary" type="button" data-group-action="wishlist"${host.canWishlist()?'':' disabled title="Needs an account and a connection"'}>＋ Add to wishlist…</button></div>
${ownedOnly()?'<p class="meta">Showing the cards you own.</p>':known?`<div class="button-row"><label class="group-toggle">Show <select data-group-filter aria-label="Which cards to show"><option value="all"${filter==='all'?' selected':''}>All cards</option><option value="missing"${filter==='missing'?' selected':''}>Missing (${progress.missing})</option><option value="owned"${filter==='owned'?' selected':''}>Owned (${progress.owned})</option></select></label></div>`:''}</div></section>
<div class="cardgrid deck-cards">${units.map(tile).join('')||'<div class="empty">Nothing to show here.</div>'}</div>`;
  }

  function render(){
    const sub=current().sub;
    if(!GROUP_SUBS.includes(sub))return;
    const info=kindInfo(kindOfSub(sub)),ready=catalogue()&&host.ready();
    $('lorcanaGroupVariants').checked=host.variants()!=='all';
    const show=(list,detail)=>{$('lorcanaGroupList').hidden=!list;$('lorcanaGroupDetail').hidden=!detail;};
    if(!ready){$('lorcanaGroupStatus').textContent=host.message()||'Loading…';show(true,false);$('lorcanaGroupGrid').innerHTML='';$('lorcanaGroupResults').textContent='';$('lorcanaGroupMore').hidden=true;return;}
    if(!hasGroupData(catalogue(),info.kind)){
      $('lorcanaGroupStatus').textContent=`${info.label} need the online catalogue: the offline file has no ${info.kind==='franchise'?'franchises':'card types'}. Sign in to use them.`;
      show(true,false);$('lorcanaGroupGrid').innerHTML='';$('lorcanaGroupResults').textContent='';$('lorcanaGroupMore').hidden=true;return;
    }
    $('lorcanaGroupStatus').textContent='';
    const group=current().slug?groupsOf(catalogue(),info.kind).get(current().slug):null;
    if(current().slug&&!group)current().slug='';
    show(!group,!!group);
    if(group)renderDetail(info,group);else renderList(info);
  }

  const openTile=event=>{const tile=event.target.closest?.('[data-open-group]');if(tile)host.views.navigate(current().sub,tile.dataset.openGroup);};
  $('lorcanaGroupGrid').addEventListener('click',openTile);
  $('lorcanaGroupGrid').addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();openTile(event);}});
  for(const id of ['lorcanaGroupSearch','lorcanaGroupSort','lorcanaGroupSingles'])$(id).addEventListener(id==='lorcanaGroupSearch'?'input':'change',()=>{limit=PAGE;render();});
  $('lorcanaGroupVariants').addEventListener('change',()=>host.setVariants($('lorcanaGroupVariants').checked));
  $('lorcanaGroupMore').onclick=()=>{limit+=PAGE;render();};
  autoLoadMore($('lorcanaGroupMore'),()=>{limit+=PAGE;render();});
  const wishlistDialog=setupGroupWishlist({targets:()=>host.wishlistTargets(),add:(listId,ref,label,mode,quantity)=>host.addToWishlist(listId,ref,label,mode,quantity)});
  const detail=$('lorcanaGroupDetail');
  const openCard=event=>{const tile=event.target.closest?.('[data-lorcana-card]');if(tile)host.openCard(tile.dataset.lorcanaCard);};
  detail.addEventListener('click',event=>{
    if(event.target.closest?.('[data-group-action="back"]')){host.views.navigate(current().sub,'');return;}
    if(event.target.closest?.('[data-group-action="wishlist"]')){
      const info=kindInfo(kindOfSub(current().sub)),group=info&&groupsOf(catalogue(),info.kind).get(current().slug);
      if(group)wishlistDialog.open({kind:info.kind,key:group.key},group.label,info.one);
      return;
    }
    openCard(event);
  });
  detail.addEventListener('change',event=>{if(event.target.closest?.('[data-group-filter]'))render();});
  detail.addEventListener('keydown',event=>{if((event.key==='Enter'||event.key===' ')&&event.target.closest?.('[data-lorcana-card]')){event.preventDefault();openCard(event);}});

  return {render};
}
