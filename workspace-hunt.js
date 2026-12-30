import {fetchLinkedHunt} from './workspace-api.js?v=0.28.0';
import {friendlyError, newOperationId} from './workspace-core.js?v=0.28.0';
import {esc, image, finishText} from './workspace-ui.js?v=0.28.0';

const PAGE = 20;

// "Deck and binder slots" in Hunt: the empty slots of the active decks and binders of the selected wishlists' collections that the collection cannot fill, with the
// printings that would fit. "Got it" adds the copy to the collection and places it in the slot, so one tap finishes the find.
// host: {rpc, notify, online(), panelId, changed()}; show(lists) takes [{id, name, collectionId, permission}] (only lists with a collection count).
export function setupLinkedHunt(host) {
  const root = () => document.getElementById(host.panelId);
  let lists = [], data = new Map(), busy = false, token = 0, bound = false;
  const find = id => lists.find(list => list.id === id);

  async function load(more = false, onlyId = null) {
    const mine = ++token;
    for (const list of lists) {
      if (onlyId && list.id !== onlyId) continue;
      const have = data.get(list.id) || {slots: [], total: 0};
      data.set(list.id, {...have, loading: true, error: ''}); render();
      try {
        const result = await fetchLinkedHunt(host.rpc, list.id, null, more ? have.slots.length : 0, PAGE);
        if (mine !== token) return;
        data.set(list.id, {loading: false, error: '', total: Number(result.total) || 0, slots: more ? [...have.slots, ...(result.slots || [])] : result.slots || []});
      } catch (error) { if (mine === token) data.set(list.id, {...have, loading: false, error: friendlyError(error)}); }
    }
    if (mine === token) render();
  }
  function slotHtml(list, slot) {
    const requirement = slot.requirement, can = list.permission === 'owner' && host.online() && !busy;
    return `<article class="want-row" data-slot="${esc(requirement.id)}" data-list="${esc(list.id)}"><div class="want-text"><strong>${esc(requirement.label)}</strong><small class="muted">${esc(slot.containerName)}${requirement.language ? ' · ' + esc(String(requirement.language).toUpperCase()) : ''} · ${slot.mustAcquire} to find</small>
<div class="hunt-candidates">${(slot.candidates || []).map(card => { const finishes = card.finishes?.length ? card.finishes : ['normal'];
      return `<div class="linked-candidate" data-card="${esc(card.id)}" title="${esc(card.name)} · ${esc(card.setName)} ${esc(card.collectorNumber)}">${image(card.imageUrl)}<small>${esc(card.setCode)} ${esc(card.collectorNumber)}${card.rarity ? ' · ' + esc(card.rarity.label) : ''}</small>
${finishes.length > 1 ? `<select aria-label="Finish of ${esc(card.name)}">${finishes.map(code => `<option value="${esc(code)}">${esc(finishText(code))}</option>`).join('')}</select>` : `<input type="hidden" value="${esc(finishes[0])}">`}
<button class="primary" type="button" data-linked-found${can ? '' : ' disabled'}>Got it</button></div>`; }).join('') || '<small class="muted">No printing in the catalogue fits this slot.</small>'}</div></div></article>`;
  }
  function render() {
    const holder = root(); if (!holder) return;
    const shown = lists.filter(list => data.has(list.id));
    const total = shown.reduce((sum, list) => sum + (data.get(list.id).total || 0), 0), loading = shown.some(list => data.get(list.id).loading);
    holder.hidden = !lists.length;
    if (!lists.length) { holder.innerHTML = ''; return; }
    holder.innerHTML = `<details class="linked-hunt" open><summary><strong>Deck and binder slots</strong> · ${loading && !total ? 'loading…' : `${total} to find`}</summary>
${shown.map(list => { const entry = data.get(list.id);
      return `<div class="linked-list">${lists.length > 1 ? `<h4>${esc(list.name)}</h4>` : ''}${entry.error ? `<p class="muted" role="alert">${esc(entry.error)}</p>` : ''}${entry.slots.map(slot => slotHtml(list, slot)).join('') || (entry.loading ? '' : '<p class="muted">Every empty slot can be filled from what you own, or nothing is active.</p>')}${entry.slots.length < entry.total ? `<button class="secondary" type="button" data-linked-more="${esc(list.id)}">Show more slots</button>` : ''}</div>`; }).join('')}</details>`;
  }
  function bind() {
    if (bound) return; bound = true;
    root().addEventListener('click', async event => {
      const more = event.target.closest?.('[data-linked-more]');
      if (more) { load(true, more.dataset.linkedMore); return; }
      const button = event.target.closest?.('[data-linked-found]'); if (!button || busy) return;
      const tile = button.closest('[data-card]'), slotEl = button.closest('[data-slot]'), list = find(slotEl.dataset.list);
      const finish = tile.querySelector('select, input')?.value || 'normal', label = slotEl.querySelector('strong').textContent;
      busy = true; render();
      try {
        await host.rpc('collection_adjust_item', {p_collection_id: list.collectionId, p_card_id: tile.dataset.card, p_finish: finish, p_quantity_delta: 1, p_operation_id: newOperationId()});
        try {
          await host.rpc('collection_assign', {p_requirement_id: slotEl.dataset.slot, p_card_id: tile.dataset.card, p_finish: finish, p_quantity: 1, p_operation_id: newOperationId()});
          host.notify(`Added to ${list.name} and placed in ${label}.`);
        } catch (error) { host.notify(`Added to ${list.name}, but it could not be placed in ${label}. ${friendlyError(error)}`, true); }
      } catch (error) { host.notify(friendlyError(error), true); }
      busy = false; if (host.changed) await host.changed(); else await load();
    });
  }
  return {
    show(next) {
      const seen = new Set();
      lists = (next || []).filter(list => list.collectionId && !seen.has(list.collectionId) && seen.add(list.collectionId));
      for (const id of [...data.keys()]) if (!find(id)) data.delete(id);
      if (!root()) return;
      bind(); if (!lists.length) { render(); return; }
      if (host.online()) load(); else render();
    },
    reset() { lists = []; data = new Map(); token++; if (root()) render(); }
  };
}
