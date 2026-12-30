import {fetchWorkspace, fetchLinkedHunt, setCompleted, setWantConstraints, workspaceUnsupported} from './workspace-api.js?v=0.28.0';
import {RARITY_POLICIES, wantState, friendlyError, isConflict} from './workspace-core.js?v=0.28.0';
import {esc, image, bar, makeDialog, closeButton, wireClose} from './workspace-ui.js?v=0.28.0';
import {MODE_LABEL, modesFor, setWant, adjustWant, saveWant, wantTarget, normalizeWant, loadList} from './lorcana-wishlists.js?v=0.28.0';
import {parseNumbers} from './model.js?v=0.28.0';

const PAGE = 100;

// The wishlist screen of a collection (Collection tab) or of a chosen list (the Pokémon Lists tab): what it asks for next to what the collection covers,
// and adding, changing and removing wants. Standalone wants, the unfilled slots of active decks and binders, and what was marked complete.
// host: {game, rpc, notify, online(), views, collection() -> {id (collection or null), name, permission, wishlistId}|null, features(), blocked(), languages(),
//   panelId, active() (defaults to "the wishlist view is open")}
export function setupWishlist(host) {
  const root = () => document.getElementById(host.panelId);
  const isActive = () => host.active ? host.active() : host.views.view().sub === 'wishlist';
  let state = {key: '', data: null, loading: false, error: '', unsupported: false, busy: false};
  let hunt = {open: false, loading: false, total: 0, slots: [], error: ''};
  let editDialog = null, addDialog = null, bound = false, editing = null, species = null;
  let adding = {tab: 'subject', query: '', mode: 'need', quantity: 1, language: '', policy: 'any', results: [], status: '', token: 0, bulk: ''};
  const target = () => host.collection();
  const listId = () => target()?.wishlistId || '';
  const hasCollection = () => !!target()?.id;
  const owner = () => target()?.permission === 'owner' && host.online() && !state.busy;
  const subjectKind = () => host.game === 'pokemon' ? 'species' : 'character';
  const subjectNoun = () => host.game === 'pokemon' ? 'Pokémon' : 'character';

  async function load(append = false) {
    const key = listId(); if (!key || state.loading) return;
    state = {...state, key, loading: true, error: ''}; render();
    try {
      const offset = append ? state.data.linked.length : 0, data = await fetchWorkspace(host.rpc, key, offset, PAGE);
      if (key !== listId()) return;
      if (append) data.linked = [...state.data.linked, ...data.linked];
      state = {...state, data, loading: false, unsupported: false};
    } catch (error) { state = {...state, loading: false, data: append ? state.data : null, unsupported: workspaceUnsupported(error), error: workspaceUnsupported(error) ? '' : friendlyError(error)}; }
    render(); renderEdit();
  }
  async function loadHunt(more = false) {
    hunt = {...hunt, open: true, loading: true, error: ''}; render();
    try {
      const result = await fetchLinkedHunt(host.rpc, listId(), null, more ? hunt.slots.length : 0, 20);
      hunt = {open: true, loading: false, error: '', total: Number(result.total) || 0, slots: more ? [...hunt.slots, ...(result.slots || [])] : result.slots || []};
    } catch (error) { hunt = {...hunt, loading: false, error: friendlyError(error)}; }
    render();
  }
  const reread = () => { state = {...state, key: ''}; return load(); };
  const rows = () => [...(state.data?.standalone || []), ...(state.data?.completed || []).filter(row => row.source === 'want')];

  const wantCard = row => `<article class="want-row state-${esc(row.state)}"><span class="slot-art">${image(row.image)}</span><div class="want-text"><strong>${esc(row.label)}</strong><small class="muted">${esc(row.detail || '')}${row.language ? ' · ' + esc(String(row.language).toUpperCase()) : ''}${row.rarityPolicy && row.rarityPolicy !== 'any' ? ' · ' + esc(RARITY_POLICIES.find(([code]) => code === row.rarityPolicy)?.[1] || '') : ''}${row.finish ? ' · ' + esc(row.finish) : ''}</small>
<small>${esc(MODE_LABEL[row.mode] || row.mode)}${row.mode === 'collect' ? '' : ` ×${row.quantity}`}${row.mode === 'need' ? ` · ${row.covered} covered · ${row.missing} to find` : ''}${row.ambiguous ? ' · the same copies could serve another want' : ''}</small><small class="muted">${esc(wantState(row))}</small></div>
<div class="want-actions">${row.completedAt ? `<button class="secondary" type="button" data-w-reopen="want" data-id="${esc(row.id)}" data-version="${row.version}"${owner() ? '' : ' disabled'}>Reopen</button>`
    : `${row.mode === 'need' || row.mode === 'collect' ? `<button class="${row.state === 'ready_to_complete' ? 'primary' : 'secondary'}" type="button" data-w-complete="want" data-id="${esc(row.id)}" data-version="${row.version}"${owner() ? '' : ' disabled'}>Mark complete</button>` : ''}<button class="secondary" type="button" data-w-edit="${esc(row.id)}"${owner() ? '' : ' disabled'}>Edit</button>`}</div></article>`;
  const linkedCard = row => `<article class="want-row state-${esc(row.state)}"><span class="slot-art">${image(row.image)}</span><div class="want-text"><strong>${esc(row.label)}</strong><small class="muted">${esc(row.containerName)}${row.language ? ' · ' + esc(String(row.language).toUpperCase()) : ''}</small>
<small>${row.assigned} of ${row.required} placed${row.missing ? ` · ${row.availableToFill} available to place · ${row.mustAcquire} to find` : ''}${row.ambiguous ? ' · the same copies could serve another slot' : ''}</small><small class="muted">${esc(wantState(row))}</small></div>
<div class="want-actions">${row.completedAt ? `<button class="secondary" type="button" data-w-reopen="requirement" data-id="${esc(row.id)}" data-version="${row.containerRevision}"${owner() ? '' : ' disabled'}>Reopen</button>`
    : `<button class="secondary" type="button" data-w-complete="requirement" data-id="${esc(row.id)}" data-version="${row.containerRevision}"${owner() ? '' : ' disabled'}>Mark complete</button>`}</div></article>`;

  function render() {
    if (!isActive()) return;
    bind();
    const blocked = host.blocked();
    if (blocked) { root().innerHTML = `<p class="empty">${esc(blocked)}</p>`; return; }
    if (!listId()) { root().innerHTML = '<p class="empty">There is no wishlist here yet. A collection gets its wishlist when the per-game collections update is applied.</p>'; return; }
    if (state.key !== listId() && !state.loading && !state.error && !state.unsupported) { load(); }
    const d = state.data;
    if (!d) { root().innerHTML = `<p class="muted browse-status" role="status">${state.loading ? 'Loading the wishlist…' : state.unsupported ? 'The wishlist needs the latest database update.' : esc(state.error)}</p>`; return; }
    const t = d.totals, linkedOpen = d.linked.filter(row => row.state !== 'filled');
    root().innerHTML = `<section class="workspace-summary"><h2>Wishlist of ${esc(target().name)}</h2>
<p class="meta">${t.standaloneMissing} to find for Needs · ${t.linkedMustAcquire} to find for decks and binders · ${t.linkedAvailableToFill} slots can be filled from what you own${t.readyToComplete ? ` · ${t.readyToComplete} ready to mark complete` : ''}${t.completedWithWarning ? ` · ${t.completedWithWarning} completed items lost their copies` : ''}</p>
${d.reservationsEnabled ? '' : '<p class="meta">Reservations are not switched on, so each want counts every copy you own; nothing is shared between decks, binders and Needs yet.</p>'}
${target().permission === 'owner' ? '' : '<p class="meta">View only · the owners of this collection edit its wishlist.</p>'}
<p class="muted browse-status" role="status" aria-live="polite">${state.loading ? 'Refreshing…' : esc(state.error)}</p>
<div class="button-row"><button class="primary" type="button" data-w-add${owner() ? '' : ' disabled'}>＋ Add to wishlist</button><button class="secondary" type="button" data-w-refresh>Refresh</button><button class="secondary" type="button" data-w-hunt>${hunt.open ? 'Refresh what to look for' : 'What to look for in decks and binders'}</button></div></section>
${d.containers.length ? `<section><h3>Active decks and binders</h3><div class="deck-grid">${d.containers.map(c => { const percent = c.slots ? Math.floor(c.filled * 100 / c.slots) : 0;
    return `<article class="deck-tile"><div class="deck-body"><h3>${esc(c.name)}</h3><p class="meta">${esc(c.kind)} · ${c.slots} slots</p>${bar(percent, `${percent}% filled`)}<p class="meta">${c.filled} filled · ${c.availableToFill} can be filled now · ${c.mustAcquire} to find</p></div></article>`; }).join('')}</div></section>` : ''}
<section><h3>Needs and collections</h3>${d.standalone.map(wantCard).join('') || '<p class="muted">Nothing standalone is wanted yet. Use “Add to wishlist”.</p>'}</section>
${d.linkedTotal ? `<section><h3>Slots of active decks and binders</h3><p class="muted">${linkedOpen.length} unfilled shown first · ${d.linkedTotal} slots in all</p>${d.linked.map(linkedCard).join('')}${d.linked.length < d.linkedTotal ? '<button class="secondary" type="button" data-w-more>Show more slots</button>' : ''}</section>` : ''}
${hunt.open ? `<section><h3>What to look for</h3><p class="muted browse-status" role="status">${hunt.loading ? 'Loading…' : esc(hunt.error)}</p>${hunt.slots.map(slot => `<article class="want-row"><div class="want-text"><strong>${esc(slot.requirement.label)}</strong><small class="muted">${esc(slot.containerName)} · ${slot.mustAcquire} to find</small>
<div class="hunt-candidates">${(slot.candidates || []).map(card => `<span class="hunt-candidate" title="${esc(card.name)} · ${esc(card.setName)} ${esc(card.collectorNumber)}">${image(card.imageUrl)}<small>${esc(card.setCode)} ${esc(card.collectorNumber)}</small></span>`).join('')}</div></div></article>`).join('') || (hunt.loading ? '' : '<p class="muted">Every unfilled slot can be filled from what you own.</p>')}${hunt.slots.length < hunt.total ? '<button class="secondary" type="button" data-w-hunt-more>Show more</button>' : ''}</section>` : ''}
${d.completed.length ? `<section><h3>Completed</h3>${d.completed.map(row => row.source === 'requirement' ? linkedCard(row) : wantCard(row)).join('')}</section>` : ''}`;
  }

  async function run(task, success, {keepEditing = true} = {}) {
    state = {...state, busy: true}; render(); renderEdit();
    try { await task(); state = {...state, busy: false}; if (success) host.notify(success); }
    catch (error) { state = {...state, busy: false}; host.notify(friendlyError(error), true); if (!isConflict(error)) { render(); renderEdit(); return false; } }
    if (!keepEditing) editing = null;
    await reread();
    return true;
  }

  // ---- edit one want: how it counts, how many, its constraints, removing it
  const EDIT_HELP = {need: 'Need: it counts as found once the collection holds this many.', upgrade: 'Upgrade: you want another copy even if you own one.', collect: 'Collect: every matching card the collection does not hold yet.'};
  const wantOf = row => normalizeWant(row);
  function renderEdit() {
    if (!editDialog || !editing) return;
    const row = rows().find(item => item.id === editing && item.mode);
    if (!row) { editing = null; if (editDialog.open) editDialog.close(); return; }
    const can = owner(), modes = modesFor(row.kind), languages = host.languages();
    editDialog.innerHTML = `<div class="dialog-heading"><div><p class="eyebrow">${esc(row.detail || '')}</p><h2>${esc(row.label)}</h2></div>${closeButton}</div><form class="inline-form" data-w-form>
<label for="wMode">Kind of want</label><select id="wMode"${can ? '' : ' disabled'}>${modes.map(mode => `<option value="${mode}"${mode === row.mode ? ' selected' : ''}${mode === 'collect' && !hasCollection() ? ' disabled' : ''}>${MODE_LABEL[mode]}${mode === 'collect' && !hasCollection() ? ' (needs a linked collection)' : ''}</option>`).join('')}</select>
<p class="muted">${esc(EDIT_HELP[row.mode] || '')}</p>
${row.mode === 'collect' ? '' : `<div class="quantity-row"><span>Quantity</span><button type="button" class="secondary" data-w-less aria-label="One fewer"${can && row.quantity > 1 ? '' : ' disabled'}>−</button><strong>${row.quantity}</strong><button type="button" class="secondary" data-w-more-qty aria-label="One more"${can ? '' : ' disabled'}>＋</button></div>`}
${row.kind === 'card' ? '' : `<label for="wLanguage">Language</label><select id="wLanguage"${can ? '' : ' disabled'}><option value="">Any language</option>${languages.map(code => `<option value="${esc(code)}"${code === row.language ? ' selected' : ''}>${esc(code.toUpperCase())}</option>`).join('')}</select>`}
<label for="wPolicy">Rarity</label><select id="wPolicy"${can ? '' : ' disabled'}>${RARITY_POLICIES.map(([code, label]) => `<option value="${code}"${code === row.rarityPolicy ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>
${row.mode === 'collect' ? `<label><input type="checkbox" id="wAvailable"${row.useAvailable ? ' checked' : ''}${can ? '' : ' disabled'}> Only count copies not reserved by a deck or binder</label>` : ''}
<p class="dialog-notice muted" role="status" aria-live="polite"></p>
<div class="button-row"><button class="primary" type="submit"${can ? '' : ' disabled'}>Save settings</button><button class="secondary" type="button" data-w-remove${can ? '' : ' disabled'}>Remove from wishlist</button></div></form>`;
  }
  function openEdit(id) {
    dialogs(); editing = id; renderEdit();
    if (editing && !editDialog.open) editDialog.showModal();
  }
  const editRow = () => rows().find(item => item.id === editing);

  // ---- add to the wishlist
  async function allSpecies() {
    if (species) return species;
    const map = new Map();
    for (let offset = 0; ; offset += 500) {
      const result = await host.rpc('catalog_subjects', {p_game: host.game, p_language: 'en', p_kind: 'species', p_query: '', p_limit: 500, p_offset: offset});
      for (const subject of result.subjects || []) map.set(subject.sortKey, subject);
      if (offset + 500 >= (Number(result.total) || 0)) break;
    }
    species = map; return map;
  }
  function renderAdd() {
    const pokemon = host.game === 'pokemon', languages = host.languages(), modes = modesFor(adding.tab === 'card' ? 'card' : 'subject');
    if (!modes.includes(adding.mode)) adding.mode = modes[0];
    addDialog.innerHTML = `<div class="dialog-heading"><div><p class="eyebrow">${esc(target().name)}</p><h2>Add to the wishlist</h2></div>${closeButton}</div>
<div class="catalog-tabs" role="tablist"><button type="button" role="tab" data-add-tab="subject" aria-selected="${adding.tab === 'subject'}">A ${subjectNoun()}</button><button type="button" role="tab" data-add-tab="card" aria-selected="${adding.tab === 'card'}">A specific card</button></div>
<div class="controls"><label class="inline-field">Kind<select data-add-mode>${modes.map(mode => `<option value="${mode}"${mode === adding.mode ? ' selected' : ''}${mode === 'collect' && !hasCollection() ? ' disabled' : ''}>${MODE_LABEL[mode]}${mode === 'collect' && !hasCollection() ? ' (needs a linked collection)' : ''}</option>`).join('')}</select></label>
${adding.mode === 'collect' ? '' : `<label class="inline-field">Quantity<input type="number" min="1" max="99" value="${adding.quantity}" data-add-quantity></label>`}
${adding.tab === 'subject' ? `<label class="inline-field">Language<select data-add-language><option value="">Any</option>${languages.map(code => `<option value="${esc(code)}"${code === adding.language ? ' selected' : ''}>${esc(code.toUpperCase())}</option>`).join('')}</select></label>
<label class="inline-field">Rarity<select data-add-policy>${RARITY_POLICIES.map(([code, label]) => `<option value="${code}"${code === adding.policy ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select></label>` : ''}</div>
<p class="muted">${adding.mode === 'need' ? 'Need: found once the collection holds this many.' : adding.mode === 'collect' ? 'Collect: every matching card the collection does not hold yet.' : 'Upgrade: another copy even if you own one.'}</p>
<input type="search" data-add-query value="${esc(adding.query)}" placeholder="${adding.tab === 'subject' ? (pokemon ? 'Name or Pokédex number' : 'Character name') : 'Card name or number'}" aria-label="Search">
<p class="dialog-notice muted" role="status" aria-live="polite">${esc(adding.status)}</p>
<ul class="add-results">${adding.results.map(row => adding.tab === 'subject'
    ? `<li><span class="assignment-art">${image(row.image)}</span><span><strong>${esc(row.name)}</strong><br><small class="muted">${row.sortKey ? '#' + String(row.sortKey).padStart(4, '0') + ' · ' : ''}${row.cardCount} cards</small></span><button class="primary" type="button" data-add-pick="${esc(row.id)}" data-label="${esc(row.name)}">Add</button></li>`
    : `<li><span class="assignment-art">${image(row.imageUrl)}</span><span><strong>${esc(row.name)}</strong><br><small class="muted">${esc(row.setCode)} · ${esc(row.collectorNumber)}${row.rarity ? ' · ' + esc(row.rarity.label) : ''}${row.language && row.language !== 'en' ? ' · ' + esc(row.language.toUpperCase()) : ''}</small></span><button class="primary" type="button" data-add-pick="${esc(row.id)}" data-label="${esc(row.name)}">Add</button></li>`).join('')}</ul>
${pokemon && adding.tab === 'subject' ? `<details class="bulk-add"><summary>Add several Pokédex numbers</summary><textarea rows="3" data-add-bulk placeholder="e.g. 669, 774, 999" aria-label="Pokédex numbers">${esc(adding.bulk)}</textarea><div class="button-row"><button class="secondary" type="button" data-add-bulk-go>Add these with the kind, quantity, language and rarity chosen above</button></div></details>` : ''}`;
  }
  const keepFocus = () => { const input = addDialog.querySelector('[data-add-query]'), had = document.activeElement === input, at = input?.selectionStart; renderAdd(); if (had) { const next = addDialog.querySelector('[data-add-query]'); next.focus(); next.setSelectionRange(at, at); } };
  async function runSearch() {
    const mine = ++adding.token, query = adding.query.trim();
    if (adding.tab === 'card' && query.length < 2) { adding.results = []; adding.status = 'Type at least two characters.'; keepFocus(); return; }
    adding.status = 'Searching…'; keepFocus();
    try {
      const result = adding.tab === 'subject'
        ? await host.rpc('catalog_subjects', {p_game: host.game, p_language: 'en', p_kind: subjectKind(), p_query: query, p_limit: 30, p_offset: 0})
        : await host.rpc('catalog_search', {p_game: host.game, p_language: 'en', p_query: query, p_set_ids: null, p_number: '', p_subject_id: null, p_trait_ids: null, p_rarity_tiers: null, p_include_retired: false, p_limit: 24, p_offset: 0});
      if (mine !== adding.token) return;
      adding.results = (adding.tab === 'subject' ? result.subjects : result.cards) || []; adding.status = adding.results.length ? '' : 'Nothing found.';
    } catch (error) { if (mine === adding.token) adding.status = friendlyError(error); }
    if (mine === adding.token) keepFocus();
  }
  // A cleared want stays on the server with its version, so a new add reads the list again when the version it guessed was wrong.
  async function addWant(subjectOrCard, kind) {
    const known = rows().map(wantOf), list = {id: listId(), wants: known}, wanted = {kind, id: subjectOrCard, finish: null};
    let saved;
    try { saved = await saveWant(host.rpc, list, wanted, adding.mode, Number(adding.quantity) || 1); }
    catch (error) {
      if (!isConflict(error)) throw error;
      const fresh = await loadList(host.rpc, listId());
      saved = await saveWant(host.rpc, fresh, wanted, adding.mode, Number(adding.quantity) || 1);
    }
    if (kind === 'subject' && (adding.language || adding.policy !== 'any')) {
      saved = {...saved, ...await setWantConstraints(host.rpc, listId(), saved.id, saved.version, {language: adding.language || null, rarityPolicy: adding.policy, useAvailable: false})};
    }
    return saved;
  }
  async function pick(id, label) {
    adding.status = 'Saving…'; renderAdd();
    try { await addWant(id, adding.tab); adding.status = `${label} added.`; host.notify(`${label} added to the wishlist.`); state = {...state, key: ''}; load(); }
    catch (error) { adding.status = friendlyError(error); }
    renderAdd();
  }
  async function bulkAdd() {
    const {ids, invalid} = parseNumbers(adding.bulk);
    if (invalid.length) { adding.status = `Not valid Pokédex numbers: ${invalid.slice(0, 8).join(', ')}`; renderAdd(); return; }
    if (!ids.length) { adding.status = 'Enter at least one Pokédex number.'; renderAdd(); return; }
    adding.status = 'Looking up the Pokémon…'; renderAdd();
    let done = 0; const failed = [];
    try {
      const map = await allSpecies();
      for (const dex of ids) {
        const subject = map.get(dex);
        if (!subject) { failed.push(`#${dex} is not in the catalogue`); continue; }
        adding.status = `Adding ${++done} of ${ids.length}…`; renderAdd();
        try { await addWant(subject.id, 'subject'); } catch (error) { failed.push(`#${dex}: ${friendlyError(error)}`); }
      }
    } catch (error) { failed.push(friendlyError(error)); }
    adding.status = `Added ${ids.length - failed.length} of ${ids.length}.${failed.length ? ' ' + failed.slice(0, 3).join(' · ') : ''}`;
    if (!failed.length) adding.bulk = '';
    host.notify(adding.status, !!failed.length); state = {...state, key: ''}; load(); renderAdd();
  }

  function bind() {
    if (bound) return; bound = true;
    root().addEventListener('click', event => {
      const t = event.target.closest?.('button'); if (!t) return;
      if (t.hasAttribute('data-w-refresh')) reread();
      else if (t.hasAttribute('data-w-more')) load(true);
      else if (t.hasAttribute('data-w-hunt')) loadHunt(false);
      else if (t.hasAttribute('data-w-hunt-more')) loadHunt(true);
      else if (t.hasAttribute('data-w-add')) { dialogs(); adding = {...adding, results: [], status: '', query: ''}; renderAdd(); addDialog.showModal(); addDialog.querySelector('[data-add-query]')?.focus(); runSearch(); }
      else if (t.dataset.wComplete) run(() => setCompleted(host.rpc, t.dataset.wComplete, t.dataset.id, true, Number(t.dataset.version)), 'Marked complete. Losing copies later will not reopen it.');
      else if (t.dataset.wReopen) run(() => setCompleted(host.rpc, t.dataset.wReopen, t.dataset.id, false, Number(t.dataset.version)), 'Reopened.');
      else if (t.dataset.wEdit) openEdit(t.dataset.wEdit);
    });
  }
  let addTimer = null;
  function dialogs() {
    if (editDialog) return;
    editDialog = makeDialog('wishlist-dialog', 'Want settings'); wireClose(editDialog);
    addDialog = makeDialog('wishlist-add-dialog', 'Add to the wishlist'); wireClose(addDialog);
    editDialog.addEventListener('close', () => { editing = null; });
    editDialog.addEventListener('click', event => {
      const t = event.target.closest?.('button'); if (!t || !editing) return;
      const row = editRow(); if (!row) return;
      const wanted = wantTarget(wantOf(row));
      if (t.hasAttribute('data-w-less')) run(() => adjustWant(host.rpc, listId(), wanted, -1, row.mode), '');
      else if (t.hasAttribute('data-w-more-qty')) run(() => adjustWant(host.rpc, listId(), wanted, 1, row.mode), '');
      else if (t.hasAttribute('data-w-remove') && confirm(`Remove ${row.label} from this wishlist?`)) { run(() => setWant(host.rpc, listId(), wanted, null, row.version), 'Removed.', {keepEditing: false}); }
    });
    editDialog.addEventListener('change', event => {
      if (!event.target.matches?.('#wMode') || !editing) return;
      const row = editRow(); if (!row || event.target.value === row.mode) return;
      run(() => setWant(host.rpc, listId(), wantTarget(wantOf(row)), event.target.value, row.version), 'Saved.');
    });
    editDialog.addEventListener('submit', async event => {
      event.preventDefault();
      const row = editRow(), form = event.target; if (!row) return;
      const notice = form.querySelector('.dialog-notice'); notice.textContent = 'Saving…';
      try {
        await setWantConstraints(host.rpc, listId(), row.id, row.version, {language: form.querySelector('#wLanguage')?.value || null, rarityPolicy: form.querySelector('#wPolicy').value, useAvailable: !!form.querySelector('#wAvailable')?.checked});
        host.notify('Saved.'); await reread();
      } catch (error) { notice.textContent = friendlyError(error); if (isConflict(error)) reread(); }
    });
    addDialog.addEventListener('click', event => {
      const t = event.target.closest?.('button'); if (!t) return;
      if (t.dataset.addTab) { adding = {...adding, tab: t.dataset.addTab, results: [], query: '', status: ''}; renderAdd(); runSearch(); }
      else if (t.dataset.addPick) pick(t.dataset.addPick, t.dataset.label || 'It');
      else if (t.hasAttribute('data-add-bulk-go')) bulkAdd();
    });
    addDialog.addEventListener('input', event => {
      if (event.target.matches?.('[data-add-query]')) { adding.query = event.target.value; clearTimeout(addTimer); addTimer = setTimeout(runSearch, 300); }
      else if (event.target.matches?.('[data-add-quantity]')) adding.quantity = Math.min(99, Math.max(1, Number(event.target.value) || 1));
      else if (event.target.matches?.('[data-add-bulk]')) adding.bulk = event.target.value;
    });
    addDialog.addEventListener('change', event => {
      if (event.target.matches?.('[data-add-mode]')) { adding.mode = event.target.value; renderAdd(); }
      else if (event.target.matches?.('[data-add-language]')) adding.language = event.target.value;
      else if (event.target.matches?.('[data-add-policy]')) adding.policy = event.target.value;
    });
  }
  return {render, reset() { state = {key: '', data: null, loading: false, error: '', unsupported: false, busy: false}; hunt = {open: false, loading: false, total: 0, slots: [], error: ''}; editing = null; species = null; },
    invalidate() { state = {...state, key: ''}; if (isActive()) load(); }};
}
