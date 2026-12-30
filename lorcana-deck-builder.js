import {matchesLorcanaQuery,sortLorcanaCards,splitCardName} from './lorcana-catalogue.js?v=0.28.0';
import {inkIcons} from './card-filters.js?v=0.28.0';
import {externalIndex,copyWarnings,deckCover,deckCompletion} from './product-decks.js?v=0.28.0';
import {MAX_DECK_COPIES} from './lorcana-deck-state.js?v=0.28.0';
import {parseDeckList,matchDeckList} from './deck-list.js?v=0.28.0';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const FINISH_LABEL={any:'Any finish',normal:'Regular',foil:'Foil'};
const RESULT_LIMIT=24;
const thumb=card=>card?.image?`<img class="deck-thumb" src="${esc(card.image)}" alt="" loading="lazy" decoding="async">`:'<span class="deck-thumb"></span>';

// The dialog to build or edit a deck: a name, a description, up to 60 cards with their finish and count, and the two cards that make its
// picture. Cards you do not own can be added; they are marked as missing. The screen supplies the data and does the saving:
//   host.catalogue() host.ownedOf(card,finish) host.hasInventory()
//   host.save(draft, previousDeck|null) -> the saved deck, or null when it could not be saved (the screen has told the person why)
export function setupDeckBuilder(host){
  const $=id=>document.getElementById(id);
  let draft=null,previous=null,saving=false;
  const catalogue=()=>host.catalogue();
  const index=()=>externalIndex(catalogue());
  const total=()=>draft.entries.reduce((sum,entry)=>sum+entry.quantity,0);
  const asDeck=()=>({name:draft.name,entries:draft.entries,cover:draft.cover,colors:[]});
  const status=message=>{$('deckBuilderStatus').textContent=message;};

  function renderCover(){
    const cards=draft.entries.length?deckCover(asDeck(),index()):[];
    $('deckBuilderCover').innerHTML=`<span class="muted">Picture${draft.cover.length?'':' (chosen automatically · tap ★ on a card to pick two)'}</span><div class="deck-cover${cards.length<2?' single':''}">${cards.map(thumb).join('')||'<span class="deck-cover-blank"></span>'}</div>`;
  }
  function renderEntries(){
    const cards=index(),sum=total();
    $('deckBuilderCount').textContent=`${sum} / ${MAX_DECK_COPIES} cards`;
    const warnings=copyWarnings(asDeck(),cards);
    $('deckBuilderWarnings').textContent=warnings.length?`More than four copies of ${warnings.map(item=>`${item.name} (${item.copies})`).join(', ')}. Lorcana allows four of a card name; you can still save.`:'';
    const completion=host.hasInventory()?deckCompletion(asDeck(),host.ownedOf,cards):null;
    const order=new Map(sortLorcanaCards([...new Set(draft.entries.map(entry=>cards.get(entry.externalId)).filter(Boolean))],catalogue().sets).map((card,position)=>[card.id,position]));
    const rows=draft.entries.map((entry,position)=>({entry,card:cards.get(entry.externalId)||null,missing:completion?.rows[position].missing||0}))
      .sort((a,b)=>(order.get(a.card?.id)??1e9)-(order.get(b.card?.id)??1e9)||a.entry.finish.localeCompare(b.entry.finish));
    $('deckBuilderCards').innerHTML=rows.map(({entry,card,missing})=>{
      const {title,subtitle}=card?splitCardName(card.name):{title:'Unknown card',subtitle:`Catalogue record ${entry.externalId}`};
      const finishes=['any',...(card?.variants||['normal','foil'])];
      return `<li class="deck-row" data-ext="${esc(entry.externalId)}" data-finish="${esc(entry.finish)}">${thumb(card)}<span class="deck-row-name"><strong>${esc(title)}</strong><small>${esc(subtitle)}${card?` · ${esc(card.setName)} ${esc(card.identifier||card.number)}`:''}</small>${missing?`<small class="deck-missing">Not owned: ${missing} missing</small>`:''}</span><select data-act="finish" aria-label="Finish of ${esc(card?.name||'card')}">${finishes.map(finish=>`<option value="${finish}"${finish===entry.finish?' selected':''}>${FINISH_LABEL[finish]}</option>`).join('')}</select><span class="deck-stepper"><button type="button" data-act="less" aria-label="One less">−</button><span aria-live="polite">${entry.quantity}</span><button type="button" data-act="more" aria-label="One more">+</button></span><button type="button" class="deck-star${draft.cover.includes(entry.externalId)?' on':''}" data-act="cover" aria-pressed="${draft.cover.includes(entry.externalId)}" title="Use as the deck's picture" aria-label="Use ${esc(card?.name||'this card')} as the deck's picture">★</button><button type="button" data-act="remove" aria-label="Remove">✕</button></li>`;
    }).join('')||'<li class="muted">No cards yet. Search above to add some.</li>';
    renderCover();
  }
  function renderResults(){
    const query=$('deckBuilderSearch').value.trim();
    if(!query){$('deckBuilderResults').innerHTML='';return;}
    const found=[];
    for(const card of catalogue().cards){if(card.sourceListed!==false&&matchesLorcanaQuery(card,query)){found.push(card);if(found.length>=300)break;}}
    const cards=sortLorcanaCards(found,catalogue().sets).slice(0,RESULT_LIMIT);
    $('deckBuilderResults').innerHTML=cards.map(card=>{
      const {title,subtitle}=splitCardName(card.name),finishes=['any',...(card.variants||['normal'])];
      return `<div class="deck-result" data-card="${esc(card.externalId)}">${thumb(card)}<span class="deck-row-name"><strong>${esc(title)}</strong><small>${esc(subtitle)}${subtitle?' · ':''}${esc(card.setName)} ${esc(card.identifier||card.number)}${card.rarity?' · '+esc(card.rarity):''}</small></span>${inkIcons(card.color)}<select aria-label="Finish of ${esc(card.name)}">${finishes.map(finish=>`<option value="${finish}">${FINISH_LABEL[finish]}</option>`).join('')}</select><button type="button" class="secondary" data-add>Add</button></div>`;
    }).join('')||'<p class="muted">No cards match.</p>';
  }
  function render(){renderEntries();renderResults();$('deckBuilderSave').disabled=saving;}

  const find=(ext,finish)=>draft.entries.find(entry=>entry.externalId===ext&&entry.finish===finish);
  function add(ext,finish){
    if(total()>=MAX_DECK_COPIES){status(`A deck holds at most ${MAX_DECK_COPIES} cards.`);return;}
    const have=find(ext,finish);
    if(have)have.quantity++;else draft.entries.push({externalId:ext,finish,quantity:1});
    status('');renderEntries();
  }
  $('deckBuilderResults').addEventListener('click',event=>{
    const button=event.target.closest?.('[data-add]');if(!button)return;
    const row=button.closest('[data-card]');
    add(row.dataset.card,row.querySelector('select').value);
  });
  $('deckBuilderSearch').addEventListener('input',renderResults);
  $('deckBuilderCards').addEventListener('click',event=>{
    const button=event.target.closest?.('[data-act]');if(!button||button.tagName==='SELECT')return;
    const row=button.closest('[data-ext]'),entry=find(row.dataset.ext,row.dataset.finish),act=button.dataset.act;
    if(!entry)return;
    if(act==='more'){if(total()>=MAX_DECK_COPIES)return status(`A deck holds at most ${MAX_DECK_COPIES} cards.`);entry.quantity++;}
    else if(act==='less'){entry.quantity--;if(entry.quantity<1)draft.entries=draft.entries.filter(other=>other!==entry);}
    else if(act==='remove')draft.entries=draft.entries.filter(other=>other!==entry);
    else if(act==='cover')draft.cover=draft.cover.includes(entry.externalId)?draft.cover.filter(id=>id!==entry.externalId):[...draft.cover,entry.externalId].slice(-2);
    if(!draft.entries.some(other=>other.externalId===entry.externalId))draft.cover=draft.cover.filter(id=>id!==entry.externalId);
    status('');renderEntries();
  });
  $('deckBuilderCards').addEventListener('change',event=>{
    const select=event.target;if(select.dataset?.act!=='finish')return;
    const row=select.closest('[data-ext]'),entry=find(row.dataset.ext,row.dataset.finish);if(!entry)return;
    const other=find(entry.externalId,select.value);
    if(other&&other!==entry){other.quantity+=entry.quantity;draft.entries=draft.entries.filter(item=>item!==entry);}else entry.finish=select.value;
    renderEntries();
  });
  $('deckBuilderImportApply').addEventListener('click',()=>{
    const rows=parseDeckList($('deckBuilderImport').value),out=message=>{$('deckBuilderImportStatus').textContent=message;};
    if(!rows.length)return out('Nothing to add. Paste one card per line, like "3 Elsa - Snow Queen" or "1 Elsa - Snow Queen (foil)".');
    const {entries,notFound}=matchDeckList(rows,catalogue());
    let added=0,skipped=0;
    for(const entry of entries){
      const take=Math.min(entry.quantity,MAX_DECK_COPIES-total());
      skipped+=entry.quantity-take;
      if(take<=0)continue;
      const have=find(entry.externalId,entry.finish);
      if(have)have.quantity+=take;else draft.entries.push({...entry,quantity:take});
      added+=take;
    }
    out([`Added ${added} ${added===1?'card':'cards'}.`,skipped?`Another ${skipped} did not fit: a deck holds at most ${MAX_DECK_COPIES} cards.`:'',notFound.length?`Not found: ${[...new Set(notFound.map(row=>row.name))].slice(0,8).join(', ')}${notFound.length>8?', …':''}.`:''].filter(Boolean).join(' '));
    if(!notFound.length)$('deckBuilderImport').value='';
    renderEntries();
  });
  $('deckBuilderForm').addEventListener('submit',async event=>{
    event.preventDefault();
    if(saving)return;
    draft.name=$('deckBuilderName').value.trim();draft.description=$('deckBuilderDescription').value.trim();draft.owned=$('deckBuilderOwned').checked;
    if(!draft.name)return status('Give the deck a name.');
    if(!draft.entries.length)return status('Add at least one card.');
    if(total()>MAX_DECK_COPIES)return status(`This deck has ${total()} cards; remove ${total()-MAX_DECK_COPIES} to save it (a deck holds at most ${MAX_DECK_COPIES}).`);
    saving=true;$('deckBuilderSave').disabled=true;status('Saving…');
    try{
      const deck=await host.save(draft,previous);
      if(deck){$('deckBuilderDialog').close();status('');}else status('Could not save the deck. Check the message and try again.');
    }finally{saving=false;$('deckBuilderSave').disabled=false;}
  });

  return {
    // open(deck) edits a deck; open(null, prefill) starts a new one from {name, description, cover, entries} (a copy of a published deck).
    open(deck=null,prefill=null){
      if(!catalogue())return;
      previous=deck;
      const source=deck||prefill;
      draft=source?{name:source.name,description:source.description||'',owned:deck?deck.owned!==false:true,cover:[...(source.cover||[])],entries:source.entries.map(entry=>({externalId:entry.externalId,finish:entry.finish,quantity:entry.quantity}))}
        :{name:'',description:'',owned:true,cover:[],entries:[]};
      $('deckBuilderImport').value='';$('deckBuilderImportStatus').textContent='';
      $('deckBuilderTitle').textContent=deck?'Edit deck':'New deck';
      $('deckBuilderName').value=draft.name;$('deckBuilderDescription').value=draft.description;$('deckBuilderOwned').checked=draft.owned;
      $('deckBuilderSearch').value='';status('');render();
      $('deckBuilderDialog').showModal();
    }
  };
}
