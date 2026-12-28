import {MAX_DECK_COPIES} from './lorcana-deck-state.js?v=0.26.0';
import {MAX_COPIES_PER_NAME, copyWarnings, deckCompletion, deckCover, deckSize} from './pokemon-deck-core.js?v=0.26.0';
import {finishLabel} from './pokemon-collection-core.js?v=0.26.0';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const thumb = card => card?.image ? `<img class="deck-thumb" src="${esc(card.image)}" alt="" loading="lazy" decoding="async">` : '<span class="deck-thumb"></span>';
const where = card => `${card.setName}${card.setCode ? ' (' + card.setCode + ')' : ''} ${card.number}`;
const finishName = code => code === 'any' ? 'Any finish' : finishLabel(code);

// The dialog to build or edit a Pokémon deck: a name, a description, up to 60 cards with their finish and count, and the two cards that make its
// picture. Cards you do not own can be added; they are marked as missing. The screen supplies the cards and does the saving:
//   host.cards (Map uuid -> card) host.ensureCards(ids) host.search(query) -> cards (the database search, every card in the catalogue)
//   host.multiLanguage() host.save(draft, previousDeck|null) -> the saved deck, or null when it could not be saved (the screen has told the person why)
export function setupPokemonDeckBuilder(host) {
  const $ = id => document.getElementById(id);
  let draft = null, previous = null, saving = false, searchTimer = null, searchToken = 0, results = [];
  const total = () => draft.entries.reduce((sum, entry) => sum + entry.quantity, 0);
  const asDeck = () => ({entries: draft.entries, cover: draft.cover});
  const status = message => { $('pdeckBuilderStatus').textContent = message; };
  const find = (cardId, finish) => draft.entries.find(entry => entry.cardId === cardId && entry.finish === finish);

  function renderCover() {
    const cards = draft.entries.length ? deckCover(asDeck(), host.cards) : [];
    $('pdeckBuilderCover').innerHTML = `<span class="muted">Picture${draft.cover.length ? '' : ' (chosen automatically · tap ★ on a card to pick two)'}</span><div class="deck-cover${cards.length < 2 ? ' single' : ''}">${cards.map(thumb).join('') || '<span class="deck-cover-blank"></span>'}</div>`;
  }
  function renderEntries() {
    $('pdeckBuilderCount').textContent = `${total()} / ${MAX_DECK_COPIES} cards`;
    const warnings = copyWarnings(draft.entries, host.cards);
    $('pdeckBuilderWarnings').textContent = warnings.length ? `More than ${MAX_COPIES_PER_NAME} copies of ${warnings.map(item => `${item.name} (${item.copies})`).join(', ')}. Basic Energy is unlimited; you can still save.` : '';
    const completion = deckCompletion(asDeck(), host.cards);
    const rows = completion.rows.map(row => ({...row, position: draft.entries.indexOf(row.entry)}))
      .sort((a, b) => String(a.card?.name || '').localeCompare(String(b.card?.name || '')) || String(a.card?.setName || '').localeCompare(String(b.card?.setName || '')) || a.entry.finish.localeCompare(b.entry.finish));
    $('pdeckBuilderCards').innerHTML = rows.map(({entry, card, missing}) => {
      const finishes = ['any', ...(card?.finishes || [])];
      if (!finishes.includes(entry.finish)) finishes.push(entry.finish);
      return `<li class="deck-row" data-card-id="${esc(entry.cardId)}" data-finish="${esc(entry.finish)}">${thumb(card)}<span class="deck-row-name"><strong>${esc(card?.name || 'Unknown card')}</strong><small>${card ? esc(where(card)) : 'Not in the catalogue'}</small>${missing ? `<small class="deck-missing">Not owned: ${missing} missing</small>` : ''}</span><select data-act="finish" aria-label="Finish of ${esc(card?.name || 'card')}">${finishes.map(finish => `<option value="${esc(finish)}"${finish === entry.finish ? ' selected' : ''}>${esc(finishName(finish))}</option>`).join('')}</select><span class="deck-stepper"><button type="button" data-act="less" aria-label="One less">−</button><span aria-live="polite">${entry.quantity}</span><button type="button" data-act="more" aria-label="One more">+</button></span><button type="button" class="deck-star${draft.cover.includes(entry.cardId) ? ' on' : ''}" data-act="cover" aria-pressed="${draft.cover.includes(entry.cardId)}" title="Use as the deck's picture" aria-label="Use ${esc(card?.name || 'this card')} as the deck's picture">★</button><button type="button" data-act="remove" aria-label="Remove">✕</button></li>`;
    }).join('') || '<li class="muted">No cards yet. Search above to add some.</li>';
    renderCover();
  }
  function renderResults(message = '') {
    $('pdeckBuilderResults').innerHTML = message ? `<p class="muted">${esc(message)}</p>` : results.map(card => `<div class="deck-result" data-card-id="${esc(card.uuid)}">${thumb(card)}<span class="deck-row-name"><strong>${esc(card.name)}</strong><small>${esc(where(card))}${card.rarity ? ' · ' + esc(card.rarity) : ''}${host.multiLanguage() ? ' · ' + esc(card.language.toUpperCase()) : ''}</small></span><select aria-label="Finish of ${esc(card.name)}">${['any', ...card.finishes].map(finish => `<option value="${esc(finish)}">${esc(finishName(finish))}</option>`).join('')}</select><button type="button" class="secondary" data-add>Add</button></div>`).join('');
  }
  async function runSearch() {
    const query = $('pdeckBuilderSearch').value.trim(), mine = ++searchToken;
    if (!query) { results = []; renderResults(); return; }
    renderResults('Searching…');
    try {
      const found = await host.search(query);
      if (mine !== searchToken) return;
      results = found; renderResults(found.length ? '' : 'No cards match.');
    } catch (error) { if (mine === searchToken) renderResults(`Could not search. ${error.message}`); }
  }
  const render = () => { renderEntries(); $('pdeckBuilderSave').disabled = saving; };

  function add(cardId, finish) {
    if (total() >= MAX_DECK_COPIES) { status(`A deck holds at most ${MAX_DECK_COPIES} cards.`); return; }
    const have = find(cardId, finish);
    if (have) have.quantity++; else draft.entries.push({cardId, finish, quantity: 1});
    status(''); renderEntries();
  }
  $('pdeckBuilderResults').addEventListener('click', event => {
    const button = event.target.closest?.('[data-add]'); if (!button) return;
    const row = button.closest('[data-card-id]');
    add(row.dataset.cardId, row.querySelector('select').value);
  });
  $('pdeckBuilderSearch').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 300); });
  $('pdeckBuilderCards').addEventListener('click', event => {
    const button = event.target.closest?.('[data-act]'); if (!button || button.tagName === 'SELECT') return;
    const row = button.closest('[data-card-id]'), entry = find(row.dataset.cardId, row.dataset.finish), act = button.dataset.act;
    if (!entry) return;
    if (act === 'more') { if (total() >= MAX_DECK_COPIES) return status(`A deck holds at most ${MAX_DECK_COPIES} cards.`); entry.quantity++; }
    else if (act === 'less') { entry.quantity--; if (entry.quantity < 1) draft.entries = draft.entries.filter(other => other !== entry); }
    else if (act === 'remove') draft.entries = draft.entries.filter(other => other !== entry);
    else if (act === 'cover') draft.cover = draft.cover.includes(entry.cardId) ? draft.cover.filter(id => id !== entry.cardId) : [...draft.cover, entry.cardId].slice(-2);
    if (!draft.entries.some(other => other.cardId === entry.cardId)) draft.cover = draft.cover.filter(id => id !== entry.cardId);
    status(''); renderEntries();
  });
  $('pdeckBuilderCards').addEventListener('change', event => {
    const select = event.target; if (select.dataset?.act !== 'finish') return;
    const row = select.closest('[data-card-id]'), entry = find(row.dataset.cardId, row.dataset.finish); if (!entry) return;
    const other = find(entry.cardId, select.value);
    if (other && other !== entry) { other.quantity += entry.quantity; draft.entries = draft.entries.filter(item => item !== entry); } else entry.finish = select.value;
    renderEntries();
  });
  $('pdeckBuilderForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (saving) return;
    draft.name = $('pdeckBuilderName').value.trim(); draft.description = $('pdeckBuilderDescription').value.trim(); draft.owned = $('pdeckBuilderOwned').checked;
    if (!draft.name) return status('Give the deck a name.');
    if (!draft.entries.length) return status('Add at least one card.');
    if (total() > MAX_DECK_COPIES) return status(`This deck has ${total()} cards; remove ${total() - MAX_DECK_COPIES} to save it (a deck holds at most ${MAX_DECK_COPIES}).`);
    saving = true; $('pdeckBuilderSave').disabled = true; status('Saving…');
    try {
      const deck = await host.save(draft, previous);
      if (deck) { $('pdeckBuilderDialog').close(); status(''); } else status('Could not save the deck. Check the message and try again.');
    } finally { saving = false; $('pdeckBuilderSave').disabled = false; }
  });

  return {
    // open(deck) edits a deck; open() starts a new one.
    open(deck = null) {
      previous = deck;
      draft = deck ? {name: deck.name, description: deck.description || '', owned: deck.owned !== false, cover: [...deck.cover], entries: deck.entries.map(entry => ({cardId: entry.cardId, finish: entry.finish, quantity: entry.quantity}))}
        : {name: '', description: '', owned: true, cover: [], entries: []};
      results = []; searchToken++;
      $('pdeckBuilderTitle').textContent = deck ? 'Edit deck' : 'New deck';
      $('pdeckBuilderName').value = draft.name; $('pdeckBuilderDescription').value = draft.description; $('pdeckBuilderOwned').checked = draft.owned;
      $('pdeckBuilderSearch').value = ''; renderResults(); status(''); render();
      $('pdeckBuilderDialog').showModal();
    }
  };
}
