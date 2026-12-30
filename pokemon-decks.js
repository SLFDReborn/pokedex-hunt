import {fetchDeckState, saveDeckConfirmed, decksUnsupported, draftToDeck, upsertDeck, setDeckOwned, removeDeck, MAX_DECKS} from './lorcana-deck-state.js?v=0.28.0';
import {deckSize, deckCompletion, deckCover, deckListText, deckCardIds} from './pokemon-deck-core.js?v=0.28.0';
import {formatDeckDate} from './lorcana-decks.js?v=0.28.0';
import {finishLabel} from './pokemon-collection-core.js?v=0.28.0';
import {pokemonCardTile} from './pokemon-tile.js?v=0.28.0';
import {setupPokemonDeckBuilder} from './pokemon-deck-builder.js?v=0.28.0';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const FILTERS = {database: [['all', 'All decks'], ['owned', 'Owned'], ['missing', 'Not owned']], collection: [['all', 'All my decks']]};
const CHUNK = 120;

// The Decks view of the Pokémon Database and Collection tabs: the decks people built in this collection (there are no published Pokémon decks),
// a gallery and a page per deck. The deck document is shared with Lorcana and lives in the database, so decks need a connection.
//   host.views host.rpc host.ready() host.message() host.collectionId() host.canEdit() host.online() host.collectionName()
//   host.cards -> Map of card uuid -> shared card object   host.register(card)   host.openCard(uuid)   host.ensureCards(ids)
//   host.search(query) -> cards   host.multiLanguage() host.notify(message,isError) host.download(text,name)
export function setupPokemonDecks(host) {
  const $ = id => document.getElementById(id);
  let snapshot = null, snapshotKey = '', available = true, loading = false, busy = false, loadError = '', token = 0;
  const view = () => host.views.view(), mode = () => host.views.mode();
  const decks = () => (snapshot?.state.decks || []).filter(deck => deck.game === 'pokemon').sort((a, b) => b.addedAt.localeCompare(a.addedAt) || a.name.localeCompare(b.name));
  const visible = () => mode() === 'collection' ? decks().filter(deck => deck.owned) : decks();
  const completionOf = deck => deckCompletion(deck, host.cards);
  const bar = completion => `<div class="deck-progress" role="img" aria-label="${completion.percent}% of the deck is in the collection"><span style="width:${completion.percent}%"></span></div>`;
  const cover = deck => {
    const cards = deckCover(deck, host.cards);
    return `<div class="deck-cover${cards.length < 2 ? ' single' : ''}">${cards.map(card => card.image ? `<img src="${esc(card.image)}" alt="" loading="lazy" decoding="async">` : '<span class="deck-cover-blank"></span>').join('') || '<span class="deck-cover-blank"></span>'}</div>`;
  };
  const dateLine = deck => { const text = formatDeckDate(deck.addedAt); return text ? `Added ${esc(text)}` : ''; };
  const canEdit = () => host.canEdit() && available && !!snapshot && !busy;

  async function load() {
    const key = host.collectionId(), mine = ++token;
    loading = true; loadError = ''; render();
    try {
      let loaded;
      try { loaded = await fetchDeckState(host.rpc, key); }
      catch (error) { if (decksUnsupported(error)) { if (mine === token) { available = false; snapshot = null; } return; } throw error; }
      if (mine !== token) return;
      available = true; snapshot = loaded; snapshotKey = key;
      await host.ensureCards(deckCardIds(decks()));
    } catch (error) { if (mine === token) loadError = `Could not load the decks. ${error.message}`; }
    finally { if (mine === token) { loading = false; render(); } }
  }

  // Every change saves the whole document against the revision that was loaded; a change made on another device asks for a refresh.
  async function change(edit) {
    if (!canEdit()) return false;
    busy = true; render();
    try { snapshot = await saveDeckConfirmed(host.rpc, host.collectionId(), snapshot.revision, edit(snapshot.state)); host.reservations?.invalidate(); host.notify('Saved.'); return true; }
    catch (error) {
      if (error.cancelled) return false;
      host.notify(error.code === '40001' ? 'The decks changed on another device. They were reloaded; review your edit and try again.' : `Could not save the deck. ${error.message}`, true);
      if (error.code === '40001') load();
      return false;
    } finally { busy = false; render(); }
  }
  const builder = setupPokemonDeckBuilder({
    cards: host.cards, ensureCards: host.ensureCards, search: host.search, multiLanguage: host.multiLanguage,
    save: async (draft, previous) => {
      let deck;
      try { deck = draftToDeck({...draft, game: 'pokemon'}, previous); } catch (error) { host.notify(error.message, true); return null; }
      if (!previous && decks().length >= MAX_DECKS) { host.notify(`A collection holds at most ${MAX_DECKS} decks.`, true); return null; }
      if (!await change(state => upsertDeck(state, deck))) return null;
      host.views.navigate('decks', deck.id);
      return deck;
    }
  });

  function renderList() {
    const select = $('pdeckFilter'), keep = select.value, options = FILTERS[mode()];
    select.innerHTML = options.map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
    select.value = options.some(([value]) => value === keep) ? keep : 'all';
    const query = $('pdeckSearch').value.trim().toLowerCase(), filter = select.value;
    const shown = visible().filter(deck => (filter === 'all' || (filter === 'owned') === deck.owned) && (!query || deck.name.toLowerCase().includes(query)));
    $('pdeckResults').textContent = `${shown.length} ${shown.length === 1 ? 'deck' : 'decks'}`;
    $('pdeckGrid').innerHTML = shown.map(deck => {
      const completion = completionOf(deck), date = dateLine(deck);
      return `<article class="deck-tile${deck.owned ? ' owned' : ''}" data-open-deck="${esc(deck.id)}" role="button" tabindex="0" aria-label="${esc(deck.name)}, ${deckSize(deck)} cards${deck.owned ? ', owned' : ''}, ${completion.percent}% in the collection">${cover(deck)}<div class="deck-body"><h3>${esc(deck.name)}</h3><p class="meta">${deckSize(deck)} cards</p>${date ? `<p class="meta">${date}</p>` : ''}${bar(completion)}<div class="card-foot"><span class="owned-line">${completion.percent}% in collection</span>${deck.owned ? '<span class="deck-owned">Owned</span>' : ''}</div></div></article>`;
    }).join('') || `<div class="empty">${mode() === 'collection' ? 'No owned decks yet. Build one in the Database tab, or mark a deck as owned.' : 'No decks yet. Choose “New deck” to build one.'}</div>`;
  }

  function renderDetail(deck) {
    const completion = completionOf(deck), editable = canEdit(), date = dateLine(deck);
    const rows = [...completion.rows].sort((a, b) => String(a.card?.name || '').localeCompare(String(b.card?.name || '')) || String(a.card?.setName || '').localeCompare(String(b.card?.setName || '')) || String(a.card?.number || '').localeCompare(String(b.card?.number || ''), undefined, {numeric: true}));
    const tiles = rows.map(({entry, card, owned}) => card ? pokemonCardTile(card, {multiLanguage: host.multiLanguage(), ownedText: `${owned} of ${entry.quantity} owned${entry.finish === 'any' ? '' : ' · ' + finishLabel(entry.finish)}`, badges: `<span class="version-badge" title="Copies in the deck">×${entry.quantity}</span>`})
      : `<article class="card unowned"><div class="card-art"><div class="card-preview">Card no longer in the catalogue</div></div><h3>Unknown card</h3><div class="card-foot"><span class="owned-line">0 of ${entry.quantity} owned</span></div></article>`).join('');
    const note = !host.canEdit() ? '<p class="meta">View only · the owners of this collection edit its decks.</p>' : '';
    $('pdeckDetail').innerHTML = `<div class="deck-detail-head"><button class="secondary" type="button" data-deck-action="back">← All decks</button></div>
<section class="deck-hero">${cover(deck)}<div class="deck-hero-text"><h2>${esc(deck.name)}</h2><p class="meta">${deckSize(deck)} cards${date ? ' · ' + date : ''}</p>${deck.description ? `<p>${esc(deck.description)}</p>` : ''}${bar(completion)}<p class="deck-completion"><strong>${completion.percent}%</strong> in this collection · ${completion.covered} of ${completion.total} cards${completion.complete ? ' · complete' : ''}</p>
<div class="button-row"><button class="${deck.owned ? 'secondary' : 'primary'}" type="button" data-deck-action="owned"${editable ? '' : ' disabled'} aria-pressed="${deck.owned}">${deck.owned ? '✓ Owned · tap to remove' : 'I own this deck'}</button><button class="secondary" type="button" data-deck-action="edit"${editable ? '' : ' disabled'}>Edit</button><button class="secondary" type="button" data-deck-action="delete"${editable ? '' : ' disabled'}>Delete</button><button class="secondary" type="button" data-deck-action="export">Copy list</button></div>${note}</div></section>
<div class="reserve-host" data-deck-reserve></div>
<div class="cardgrid deck-cards">${tiles}</div>`;
    host.reservations?.mount($('pdeckDetail'), deck.id);
  }

  function render() {
    if (view().sub !== 'decks') return;
    const ready = host.ready(), unavailable = ready && !available;
    $('pdeckStatus').textContent = !ready ? host.message() || 'Loading…' : unavailable ? 'Decks need the latest database update.' : loadError || (loading && !snapshot ? 'Loading the decks…' : '');
    $('pdeckNew').disabled = !ready || !canEdit();
    const hide = () => { $('pdeckList').hidden = false; $('pdeckDetail').hidden = true; $('pdeckGrid').innerHTML = ''; $('pdeckResults').textContent = ''; };
    if (!ready || unavailable || loadError || !snapshot) { hide(); if (ready && available && !loading && !loadError && !snapshot) load(); return; }
    if (snapshotKey !== host.collectionId()) { hide(); if (!loading) load(); return; }
    const slug = view().slug, deck = slug ? visible().find(other => other.id === slug) : null;
    if (slug && !deck) view().slug = '';
    $('pdeckList').hidden = !!deck; $('pdeckDetail').hidden = !deck;
    if (deck) renderDetail(deck); else renderList();
  }

  const openTile = event => { const tile = event.target.closest?.('[data-open-deck]'); if (tile) host.views.navigate('decks', tile.dataset.openDeck); };
  $('pdeckGrid').addEventListener('click', openTile);
  $('pdeckGrid').addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openTile(event); } });
  $('pdeckNew').addEventListener('click', () => builder.open());
  for (const id of ['pdeckSearch', 'pdeckFilter']) $(id).addEventListener(id === 'pdeckSearch' ? 'input' : 'change', renderList);
  const detail = $('pdeckDetail');
  const openCard = event => { const tile = event.target.closest?.('[data-card]'); if (tile) host.openCard(tile.dataset.card); };
  async function copyList(deck) {
    const text = deckListText(deck, host.cards);
    try { await navigator.clipboard.writeText(text); host.notify('Deck list copied.'); }
    catch { host.download(text, `${deck.name.replace(/[^\w-]+/g, '-')}.txt`); host.notify('Deck list saved as a text file.'); }
  }
  detail.addEventListener('click', async event => {
    const button = event.target.closest?.('[data-deck-action]');
    if (!button) { openCard(event); return; }
    const deck = visible().find(other => other.id === view().slug), action = button.dataset.deckAction;
    if (action === 'back') host.views.navigate('decks', '');
    else if (!deck) return;
    else if (action === 'edit') { await host.ensureCards(deckCardIds([deck])); builder.open(deck); }
    else if (action === 'export') copyList(deck);
    else if (action === 'owned') change(state => setDeckOwned(state, deck.id, !deck.owned));
    else if (action === 'delete' && confirm(`Delete the deck “${deck.name}”? Its cards stay in your collection.`)) { if (await change(state => removeDeck(state, deck.id))) host.views.navigate('decks', ''); }
  });
  detail.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target.closest?.('[data-card]')) { event.preventDefault(); openCard(event); } });

  return {
    render,
    // Another collection or account: the loaded decks no longer apply.
    reset() { token++; snapshot = null; snapshotKey = ''; loading = false; loadError = ''; busy = false; available = true; },
    cardsChanged() { if (view().sub === 'decks' && snapshot) render(); }
  };
}
