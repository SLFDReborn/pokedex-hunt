import {speciesItems, speciesProgress, filterSpecies, dexLabel, SPECIES_SORTS} from './pokemon-species-core.js?v=0.27.0';
import {collectionCard, ownedCopies} from './pokemon-collection-core.js?v=0.27.0';
import {pokemonCardTile} from './pokemon-tile.js?v=0.27.0';
import {autoLoadMore} from './auto-more.js?v=0.27.0';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const PAGE = 60, CARD_PAGE = 48;
const OWNERSHIP = {all: 'All cards', owned: 'Owned', missing: 'Missing'};

// The Characters view of the Pokémon Database and Collection tabs: every species with how many of its cards the collection holds, and the page of
// one species with its cards. The Pokémon screen supplies the collection and the card popup; this module draws and loads.
//   host.views (lorcana-views, Pokémon tabs)  host.rpc  host.ready() -> bool  host.message()  host.collectionId()  host.language()  host.multiLanguage()
//   host.register(card) -> the shared card object   host.openCard(uuid)   host.online()   host.collectionName()
export function setupPokemonSpecies(host) {
  const $ = id => document.getElementById(id);
  let list = null, listKey = '', listError = '', loadingList = false, limit = PAGE, detail = null, token = 0;
  const current = () => host.views.view();
  const ownedOnly = () => host.views.mode() === 'collection';
  const keyNow = () => `${host.collectionId()}|${host.language()}`;
  const bar = progress => `<div class="deck-progress" role="img" aria-label="${progress.percent}% owned"><span style="width:${progress.percent}%"></span></div>`;
  const cover = item => `<div class="deck-cover single">${item.image ? `<img src="${esc(item.image)}" alt="" loading="lazy" decoding="async">` : '<span class="deck-cover-blank"></span>'}</div>`;

  async function loadList() {
    const key = keyNow(), mine = ++token;
    loadingList = true; listError = ''; render();
    try {
      const items = speciesItems(await host.rpc('collection_species', {p_collection_id: host.collectionId(), p_language: host.language() || null}));
      if (mine !== token) return;
      list = items; listKey = key;
    } catch (error) { if (mine === token) listError = `Could not load the characters. ${error.message}`; }
    finally { if (mine === token) { loadingList = false; render(); } }
  }

  function renderList() {
    const rows = filterSpecies(list, {query: $('pspeciesSearch').value, sort: $('pspeciesSort').value, ownedOnly: ownedOnly()});
    $('pspeciesResults').textContent = `${rows.length} ${rows.length === 1 ? 'character' : 'characters'} · counting ${host.collectionName()}`;
    $('pspeciesGrid').innerHTML = rows.slice(0, limit).map(item => {
      const progress = speciesProgress(item);
      return `<article class="deck-tile group-tile${progress.complete ? ' owned' : ''}" data-open-species="${esc(item.code)}" role="button" tabindex="0" aria-label="${esc(item.name)}, ${item.cardCount} cards, ${progress.owned} owned, ${progress.percent}%">${cover(item)}<div class="deck-body"><h3>${esc(item.name)}</h3><p class="meta">${esc(dexLabel(item))} · ${item.cardCount} ${item.cardCount === 1 ? 'card' : 'cards'}</p>${bar(progress)}<div class="card-foot"><span class="owned-line">${progress.owned} / ${progress.total} · ${progress.percent}%</span>${progress.complete ? '<span class="deck-owned">Complete</span>' : ''}</div></div></article>`;
    }).join('') || '<div class="empty">Nothing matches.</div>';
    $('pspeciesMore').hidden = rows.length <= limit;
  }

  async function loadDetail(item, more = false) {
    const mine = ++token, shown = detail;
    shown.loading = true; renderDetail(item);
    try {
      const result = await host.rpc('collection_species_cards', {p_collection_id: host.collectionId(), p_subject_id: item.id, p_language: host.language() || null,
        p_ownership: ownedOnly() ? 'owned' : shown.filter, p_limit: CARD_PAGE, p_offset: more ? shown.cards.length : 0});
      if (mine !== token || detail !== shown) return;
      const cards = (result.cards || []).map(raw => host.register(collectionCard(raw)));
      shown.cards = more ? [...shown.cards, ...cards] : cards; shown.total = Number(result.total) || 0; shown.error = '';
    } catch (error) { if (mine === token && detail === shown) shown.error = `Could not load the cards. ${error.message}`; }
    finally { if (detail === shown) { shown.loading = false; renderDetail(item); } }
  }

  function renderDetail(item) {
    const progress = speciesProgress(item), busy = detail.loading;
    const filter = ownedOnly() ? '' : `<div class="button-row"><label class="group-toggle">Show <select data-species-filter aria-label="Which cards to show">${Object.entries(OWNERSHIP).map(([value, label]) => `<option value="${value}"${value === detail.filter ? ' selected' : ''}>${label}</option>`).join('')}</select></label></div>`;
    const cards = detail.cards.map(card => pokemonCardTile(card, {multiLanguage: host.multiLanguage()})).join('') || (busy ? '' : '<div class="empty">Nothing to show here.</div>');
    $('pspeciesDetail').innerHTML = `<div class="deck-detail-head"><button class="secondary" type="button" data-species-action="back">← Characters</button></div>
<section class="deck-hero">${cover(item)}<div class="deck-hero-text"><h2>${esc(item.name)}</h2><p class="meta">Pokémon ${esc(dexLabel(item))} · ${item.cardCount} ${item.cardCount === 1 ? 'card' : 'cards'}</p>${bar(progress)}<p class="deck-completion"><strong>${progress.percent}%</strong> · ${progress.owned} of ${progress.total} in ${esc(host.collectionName())}${progress.complete ? ' · complete' : ''}</p><p class="meta">Every printing counts as its own card.</p>${filter}${ownedOnly() ? '<p class="meta">Showing the cards you own.</p>' : ''}</div></section>
${detail.error ? `<p class="muted" role="status">${esc(detail.error)}</p>` : ''}<div class="cardgrid deck-cards">${cards}</div>${busy ? '<p class="muted" role="status">Loading…</p>' : ''}${detail.cards.length < detail.total ? '<button class="secondary" type="button" data-species-action="more">Show more cards</button>' : ''}`;
  }

  function render() {
    if (current().sub !== 'characters') return;
    const show = (listShown, detailShown) => { $('pspeciesList').hidden = !listShown; $('pspeciesDetail').hidden = !detailShown; };
    const blank = message => { $('pspeciesStatus').textContent = message; show(true, false); $('pspeciesGrid').innerHTML = ''; $('pspeciesResults').textContent = ''; $('pspeciesMore').hidden = true; };
    if (!host.ready()) { detail = null; return blank(host.message() || 'Loading…'); }
    if (listKey !== keyNow() && !loadingList && !listError) { list = null; loadList(); return blank('Loading the characters…'); }
    if (listError) return blank(listError);
    if (!list) return blank('Loading the characters…');
    $('pspeciesStatus').textContent = '';
    const code = current().slug, item = code ? list.find(other => other.code === code) : null;
    if (code && !item) current().slug = '';
    show(!item, !!item);
    if (!item) { detail = null; return renderList(); }
    if (!detail || detail.code !== item.code || detail.owned !== ownedOnly()) { detail = {code: item.code, owned: ownedOnly(), filter: 'all', cards: [], total: 0, loading: false, error: ''}; loadDetail(item); return; }
    renderDetail(item);
  }

  const openTile = event => { const tile = event.target.closest?.('[data-open-species]'); if (tile) host.views.navigate('characters', tile.dataset.openSpecies); };
  $('pspeciesGrid').addEventListener('click', openTile);
  $('pspeciesGrid').addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openTile(event); } });
  $('pspeciesSort').innerHTML = SPECIES_SORTS.map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
  $('pspeciesSearch').addEventListener('input', () => { limit = PAGE; render(); });
  $('pspeciesSort').addEventListener('change', () => { limit = PAGE; render(); });
  $('pspeciesMore').onclick = () => { limit += PAGE; render(); };
  autoLoadMore($('pspeciesMore'), () => { limit += PAGE; render(); });
  const detailElement = $('pspeciesDetail'), selectedItem = () => list?.find(other => other.code === current().slug);
  const openCard = event => { const tile = event.target.closest?.('[data-card]'); if (tile) host.openCard(tile.dataset.card); };
  detailElement.addEventListener('click', event => {
    if (event.target.closest?.('[data-species-action="back"]')) { host.views.navigate('characters', ''); return; }
    if (event.target.closest?.('[data-species-action="more"]')) { const item = selectedItem(); if (item && detail && !detail.loading) loadDetail(item, true); return; }
    openCard(event);
  });
  detailElement.addEventListener('change', event => {
    const select = event.target.closest?.('[data-species-filter]'), item = selectedItem();
    if (select && item && detail) { detail.filter = select.value; detail.cards = []; detail.total = 0; loadDetail(item); }
  });
  detailElement.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target.closest?.('[data-card]')) { event.preventDefault(); openCard(event); } });

  return {
    render,
    // Another collection, language or account: nothing loaded applies any more.
    reset() { token++; list = null; listKey = ''; listError = ''; loadingList = false; detail = null; limit = PAGE; },
    // A card gained its first copy or lost its last: the counts of its species follow without asking the database again.
    ownershipChanged(card, wasOwned, isOwned) {
      if (!list || wasOwned === isOwned) return;
      const delta = isOwned ? 1 : -1;
      for (const subject of card.subjects || []) { const item = list.find(other => other.id === subject.id); if (item) item.ownedCount = Math.max(0, Math.min(item.cardCount, item.ownedCount + delta)); }
    },
    cardsChanged() { if (current().sub === 'characters' && list) render(); }
  };
}
