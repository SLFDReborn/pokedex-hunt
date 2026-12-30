import {fetchContainers, fetchContainer, workspaceUnsupported} from './workspace-api.js?v=0.27.0';
import {slotState, slotImage, progress, STATE_TEXT, friendlyError} from './workspace-core.js?v=0.27.0';
import {esc, image, bar} from './workspace-ui.js?v=0.27.0';

const STALE = 2500;

// The "Reservations" section of a deck page: whether the deck is active, which owned copies sit on which card of the deck, and a suggested fill.
// The deck page is drawn by the decks module; it calls mount() after every draw and invalidate() after every saved change.
// host: {rpc, notify, online(), collection(), features(), canEdit(), requirementDialog, actions}
export function setupDeckReservations(host) {
  const cache = new Map();
  let ids = {key: '', byDeck: new Map(), at: 0};
  const element = deckId => [...document.querySelectorAll('[data-deck-reserve]')].find(el => el.dataset.deckReserve === deckId) || null;

  async function containerOf(deckId) {
    const key = host.collection()?.id;
    if (ids.key !== key || Date.now() - ids.at > STALE) {
      const result = await fetchContainers(host.rpc, key);
      ids = {key, at: Date.now(), byDeck: new Map((result.containers || []).filter(c => c.kind === 'deck' && c.deckId).map(c => [c.deckId, c.id]))};
    }
    return ids.byDeck.get(deckId) || null;
  }
  function draw(deckId) {
    const el = element(deckId), entry = cache.get(deckId);
    if (!el) return;
    if (!host.features().reservations) { el.innerHTML = ''; return; }
    if (!entry || (!entry.container && !entry.error)) { el.innerHTML = '<p class="muted">Loading reservations…</p>'; return; }
    if (!entry.container) { el.innerHTML = `<p class="muted">${esc(entry.error || 'Reservations are not available for this deck yet.')}</p>`; return; }
    const c = entry.container, p = progress(c.requirements), can = host.canEdit() && host.online();
    el.innerHTML = `<section class="reservation-panel"><h3>Reservations</h3>
<p class="meta">${c.active ? 'Active: the copies placed on this deck are reserved and not available to other decks, binders or Needs.' : 'Not active: nothing is reserved. Activate it to set its copies aside.'}</p>
${bar(p.percent, `${p.percent}% of the deck has copies placed`)}<p class="deck-completion"><strong>${p.filled}</strong> of ${p.total} cards have their copies placed</p>
<div class="button-row"><button class="${c.active ? 'secondary' : 'primary'}" type="button" data-r-active${can ? '' : ' disabled'}>${c.active ? '✓ Active · tap to deactivate' : 'Activate (reserve copies)'}</button><button class="secondary" type="button" data-r-suggest${can ? '' : ' disabled'}>Suggest a fill</button></div>
<ul class="reservation-list">${c.requirements.map(r => { const state = slotState(r);
      return `<li class="state-${state}"><span class="assignment-art">${image(slotImage(r))}</span><span><strong>${esc(r.label)}</strong><br><small class="muted">${esc(r.detail || '')} · ${Math.min(r.assigned, r.quantity)} of ${r.quantity} placed${r.finish ? ' · ' + esc(r.finish) : ''}</small></span><button class="secondary" type="button" data-r-slot="${esc(r.id)}">${state === 'filled' ? 'View' : 'Choose copies'}</button></li>`; }).join('')}</ul></section>`;
  }
  async function fetchNow(deckId) {
    const entry = cache.get(deckId) || {}; cache.set(deckId, {...entry, loading: true});
    try {
      const id = await containerOf(deckId);
      if (!id) cache.set(deckId, {container: null, error: 'The deck is not synced yet. Reload in a moment.', at: Date.now()});
      else cache.set(deckId, {container: await fetchContainer(host.rpc, id), at: Date.now()});
    } catch (error) { cache.set(deckId, {...entry, loading: false, error: workspaceUnsupported(error) ? 'Reservations need the latest database update.' : friendlyError(error), at: Date.now()}); }
    draw(deckId);
  }
  const refresh = async deckId => { cache.delete(deckId); ids.at = 0; await fetchNow(deckId); };

  let bound = false;
  function bind() {
    if (bound) return; bound = true;
    document.addEventListener('click', async event => {
      const t = event.target.closest?.('[data-r-active], [data-r-suggest], [data-r-slot]'); if (!t) return;
      const el = t.closest('[data-deck-reserve]'); if (!el) return;
      const deckId = el.dataset.deckReserve, entry = cache.get(deckId); if (!entry?.container) return;
      if (t.hasAttribute('data-r-active')) await host.actions.toggleActive(entry.container, () => refresh(deckId));
      else if (t.hasAttribute('data-r-suggest')) host.actions.suggest(entry.container, entry.container.requirements, () => refresh(deckId));
      else host.requirementDialog.open({container: entry.container, requirementId: t.dataset.rSlot, editable: host.canEdit() && host.online()});
    });
  }
  return {
    mount(root, deckId) {
      const el = root?.querySelector?.('[data-deck-reserve]');
      if (!el) return;
      bind();
      el.dataset.deckReserve = deckId;
      if (!host.features().reservations || !host.online() || !host.collection()) { el.innerHTML = ''; return; }
      const entry = cache.get(deckId);
      draw(deckId);
      if (!entry || (!entry.loading && Date.now() - (entry.at || 0) > STALE)) fetchNow(deckId);
    },
    invalidate(deckId) { if (deckId) cache.delete(deckId); else cache.clear(); ids.at = 0; },
    refresh,
    // After a change elsewhere (a copy placed, a binder activated): every deck page that is on screen is read again.
    refreshMounted() { for (const el of document.querySelectorAll('[data-deck-reserve]')) if (el.dataset.deckReserve && el.isConnected) refresh(el.dataset.deckReserve); }
  };
}
