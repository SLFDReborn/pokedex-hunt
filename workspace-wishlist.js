import {fetchWorkspace, fetchLinkedHunt, setCompleted, setWantConstraints, workspaceUnsupported} from './workspace-api.js?v=0.27.0';
import {RARITY_POLICIES, wantState, friendlyError, isConflict} from './workspace-core.js?v=0.27.0';
import {esc, image, bar, makeDialog, closeButton, wireClose} from './workspace-ui.js?v=0.27.0';

const MODE_TEXT = {need: 'Need', upgrade: 'Upgrade', collect: 'Collect'};
const PAGE = 100;

// The Wishlist view of the Collection tab: what the open collection's wishlist still asks for, with what the collection already covers.
// Standalone Needs, the unfilled slots of active decks and binders, and what was marked complete. Adding wants stays in the Lists tab.
// host: {game, rpc, notify, online(), views, collection(), features(), blocked(), languages(), panelId}
export function setupWishlist(host) {
  const root = () => document.getElementById(host.panelId);
  const view = () => host.views.view();
  let state = {key: '', data: null, loading: false, error: '', unsupported: false, more: false, busy: false};
  let hunt = {open: false, loading: false, total: 0, slots: [], error: ''};
  let dialog = null, bound = false;
  let editing = null;
  const listId = () => host.collection()?.wishlistId || '';
  const owner = () => host.collection()?.permission === 'owner' && host.online() && !state.busy;

  async function load(append = false) {
    const key = listId(); if (!key || state.loading) return;
    state = {...state, key, loading: true, error: ''}; render();
    try {
      const offset = append ? state.data.linked.length : 0, data = await fetchWorkspace(host.rpc, key, offset, PAGE);
      if (key !== listId()) return;
      if (append) data.linked = [...state.data.linked, ...data.linked];
      state = {...state, data, loading: false, unsupported: false};
    } catch (error) { state = {...state, loading: false, data: append ? state.data : null, unsupported: workspaceUnsupported(error), error: workspaceUnsupported(error) ? '' : friendlyError(error)}; }
    render();
  }
  async function loadHunt(more = false) {
    hunt = {...hunt, open: true, loading: true, error: ''}; render();
    try {
      const result = await fetchLinkedHunt(host.rpc, listId(), null, more ? hunt.slots.length : 0, 20);
      hunt = {open: true, loading: false, error: '', total: Number(result.total) || 0, slots: more ? [...hunt.slots, ...(result.slots || [])] : result.slots || []};
    } catch (error) { hunt = {...hunt, loading: false, error: friendlyError(error)}; }
    render();
  }

  const wantCard = row => `<article class="want-row state-${esc(row.state)}"><span class="slot-art">${image(row.image)}</span><div class="want-text"><strong>${esc(row.label)}</strong><small class="muted">${esc(row.detail || '')}${row.language ? ' · ' + esc(String(row.language).toUpperCase()) : ''}${row.rarityPolicy && row.rarityPolicy !== 'any' ? ' · ' + esc(RARITY_POLICIES.find(([code]) => code === row.rarityPolicy)?.[1] || '') : ''}${row.finish ? ' · ' + esc(row.finish) : ''}</small>
<small>${esc(MODE_TEXT[row.mode] || row.mode)} ×${row.quantity}${row.mode === 'need' ? ` · ${row.covered} covered · ${row.missing} to find` : ''}${row.ambiguous ? ' · the same copies could serve another want' : ''}</small><small class="muted">${esc(wantState(row))}</small></div>
<div class="want-actions">${row.completedAt ? `<button class="secondary" type="button" data-w-reopen="want" data-id="${esc(row.id)}" data-version="${row.version}"${owner() ? '' : ' disabled'}>Reopen</button>`
    : `${row.mode === 'need' || row.mode === 'collect' ? `<button class="${row.state === 'ready_to_complete' ? 'primary' : 'secondary'}" type="button" data-w-complete="want" data-id="${esc(row.id)}" data-version="${row.version}"${owner() ? '' : ' disabled'}>Mark complete</button>` : ''}<button class="secondary" type="button" data-w-settings="${esc(row.id)}"${owner() ? '' : ' disabled'}>Settings</button>`}</div></article>`;
  const linkedCard = row => `<article class="want-row state-${esc(row.state)}"><span class="slot-art">${image(row.image)}</span><div class="want-text"><strong>${esc(row.label)}</strong><small class="muted">${esc(row.containerName)}${row.language ? ' · ' + esc(String(row.language).toUpperCase()) : ''}</small>
<small>${row.assigned} of ${row.required} placed${row.missing ? ` · ${row.availableToFill} available to place · ${row.mustAcquire} to find` : ''}${row.ambiguous ? ' · the same copies could serve another slot' : ''}</small><small class="muted">${esc(wantState(row))}</small></div>
<div class="want-actions">${row.completedAt ? `<button class="secondary" type="button" data-w-reopen="requirement" data-id="${esc(row.id)}" data-version="${row.containerRevision}"${owner() ? '' : ' disabled'}>Reopen</button>`
    : `<button class="secondary" type="button" data-w-complete="requirement" data-id="${esc(row.id)}" data-version="${row.containerRevision}"${owner() ? '' : ' disabled'}>Mark complete</button>`}</div></article>`;

  function render() {
    if (view().sub !== 'wishlist') return;
    bind();
    const blocked = host.blocked();
    if (blocked) { root().innerHTML = `<p class="empty">${esc(blocked)}</p>`; return; }
    if (!listId()) { root().innerHTML = '<p class="empty">This collection has no wishlist yet. It gets one when the per-game collections update is applied.</p>'; return; }
    if (state.key !== listId() && !state.loading && !state.error && !state.unsupported) { load(); }
    const d = state.data;
    if (!d) { root().innerHTML = `<p class="muted browse-status" role="status">${state.loading ? 'Loading the wishlist…' : state.unsupported ? 'The wishlist needs the latest database update.' : esc(state.error)}</p>`; return; }
    const t = d.totals, linkedOpen = d.linked.filter(row => row.state !== 'filled');
    root().innerHTML = `<section class="workspace-summary"><h2>Wishlist of ${esc(host.collection().name)}</h2>
<p class="meta">${t.standaloneMissing} to find for Needs · ${t.linkedMustAcquire} to find for decks and binders · ${t.linkedAvailableToFill} slots can be filled from what you own${t.readyToComplete ? ` · ${t.readyToComplete} ready to mark complete` : ''}${t.completedWithWarning ? ` · ${t.completedWithWarning} completed items lost their copies` : ''}</p>
${d.reservationsEnabled ? '' : '<p class="meta">Reservations are not switched on, so each want counts every copy you own; nothing is shared between decks, binders and Needs yet.</p>'}
<p class="muted browse-status" role="status" aria-live="polite">${state.loading ? 'Refreshing…' : esc(state.error)}</p>
<div class="button-row"><button class="secondary" type="button" data-w-refresh>Refresh</button><button class="secondary" type="button" data-w-hunt>${hunt.open ? 'Refresh what to look for' : 'What to look for in decks and binders'}</button></div></section>
${d.containers.length ? `<section><h3>Active decks and binders</h3><div class="deck-grid">${d.containers.map(c => { const percent = c.slots ? Math.floor(c.filled * 100 / c.slots) : 0;
    return `<article class="deck-tile"><div class="deck-body"><h3>${esc(c.name)}</h3><p class="meta">${esc(c.kind)} · ${c.slots} slots</p>${bar(percent, `${percent}% filled`)}<p class="meta">${c.filled} filled · ${c.availableToFill} can be filled now · ${c.mustAcquire} to find</p></div></article>`; }).join('')}</div></section>` : ''}
<section><h3>Needs and collections</h3>${d.standalone.map(wantCard).join('') || '<p class="muted">Nothing standalone is wanted. Add wants in the Lists tab.</p>'}</section>
${d.linkedTotal ? `<section><h3>Slots of active decks and binders</h3><p class="muted">${linkedOpen.length} unfilled shown first · ${d.linkedTotal} slots in all</p>${d.linked.map(linkedCard).join('')}${d.linked.length < d.linkedTotal ? '<button class="secondary" type="button" data-w-more>Show more slots</button>' : ''}</section>` : ''}
${hunt.open ? `<section><h3>What to look for</h3><p class="muted browse-status" role="status">${hunt.loading ? 'Loading…' : esc(hunt.error)}</p>${hunt.slots.map(slot => `<article class="want-row"><div class="want-text"><strong>${esc(slot.requirement.label)}</strong><small class="muted">${esc(slot.containerName)} · ${slot.mustAcquire} to find</small>
<div class="hunt-candidates">${(slot.candidates || []).map(card => `<span class="hunt-candidate" title="${esc(card.name)} · ${esc(card.setName)} ${esc(card.collectorNumber)}">${image(card.imageUrl)}<small>${esc(card.setCode)} ${esc(card.collectorNumber)}</small></span>`).join('')}</div></div></article>`).join('') || (hunt.loading ? '' : '<p class="muted">Every unfilled slot can be filled from what you own.</p>')}${hunt.slots.length < hunt.total ? '<button class="secondary" type="button" data-w-hunt-more>Show more</button>' : ''}</section>` : ''}
${d.completed.length ? `<section><h3>Completed</h3>${d.completed.map(row => row.source === 'requirement' ? linkedCard(row) : wantCard(row)).join('')}</section>` : ''}`;
  }

  async function run(task, success) {
    state = {...state, busy: true}; render();
    try { await task(); state = {...state, busy: false}; host.notify(success); }
    catch (error) { state = {...state, busy: false}; host.notify(friendlyError(error), true); if (!isConflict(error)) { render(); return; } }
    state = {...state, key: ''}; await load();
  }
  function bind() {
  if (bound) return; bound = true;
  root().addEventListener('click', event => {
    const t = event.target.closest?.('button'); if (!t) return;
    if (t.hasAttribute('data-w-refresh')) { state = {...state, key: ''}; load(); }
    else if (t.hasAttribute('data-w-more')) load(true);
    else if (t.hasAttribute('data-w-hunt')) loadHunt(false);
    else if (t.hasAttribute('data-w-hunt-more')) loadHunt(true);
    else if (t.dataset.wComplete) run(() => setCompleted(host.rpc, t.dataset.wComplete, t.dataset.id, true, Number(t.dataset.version)), 'Marked complete. Losing copies later will not reopen it.');
    else if (t.dataset.wReopen) run(() => setCompleted(host.rpc, t.dataset.wReopen, t.dataset.id, false, Number(t.dataset.version)), 'Reopened.');
    else if (t.dataset.wSettings) {
      const row = state.data.standalone.find(item => item.id === t.dataset.wSettings); if (!row) return;
      editing = row; dialogs();
      dialog.innerHTML = `<div class="dialog-heading"><div><p class="eyebrow">${esc(MODE_TEXT[row.mode] || row.mode)}</p><h2>${esc(row.label)}</h2></div>${closeButton}</div><form class="inline-form" data-w-form>
${row.kind === 'card' ? '' : `<label for="wLanguage">Language</label><select id="wLanguage"><option value="">Any language</option>${host.languages().map(code => `<option value="${esc(code)}"${code === row.language ? ' selected' : ''}>${esc(code.toUpperCase())}</option>`).join('')}</select>`}
<label for="wPolicy">Rarity</label><select id="wPolicy">${RARITY_POLICIES.map(([code, label]) => `<option value="${code}"${code === row.rarityPolicy ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>
${row.mode === 'collect' ? `<label><input type="checkbox" id="wAvailable"${row.useAvailable ? ' checked' : ''}> Only count copies not reserved by a deck or binder</label>` : ''}
<p class="dialog-notice muted" role="status"></p><div class="button-row"><button class="primary" type="submit">Save</button></div></form>`;
      dialog.showModal();
    }
  });
  }
  function dialogs() {
  if (dialog) return;
  dialog = makeDialog('wishlist-dialog', 'Want settings'); wireClose(dialog);
  dialog.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.target, row = editing; if (!row) return;
    const notice = form.querySelector('.dialog-notice'); notice.textContent = 'Saving…';
    try {
      await setWantConstraints(host.rpc, listId(), row.id, row.version, {language: form.querySelector('#wLanguage')?.value || null, rarityPolicy: form.querySelector('#wPolicy').value, useAvailable: !!form.querySelector('#wAvailable')?.checked});
      dialog.close(); host.notify('Saved.'); state = {...state, key: ''}; await load();
    } catch (error) { notice.textContent = friendlyError(error); if (isConflict(error)) { state = {...state, key: ''}; load(); } }
  });
  }
  return {render, reset() { state = {key: '', data: null, loading: false, error: '', unsupported: false, more: false, busy: false}; hunt = {open: false, loading: false, total: 0, slots: [], error: ''}; },
    invalidate() { state = {...state, key: ''}; if (view().sub === 'wishlist') load(); }};
}
