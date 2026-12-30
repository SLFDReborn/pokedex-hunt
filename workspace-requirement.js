import {assignCopy, releaseCopies, fetchCandidates} from './workspace-api.js?v=0.27.0';
import {requirementFacts, requirementTitle, slotState, STATE_TEXT, friendlyError, isConflict, dexText} from './workspace-core.js?v=0.27.0';
import {esc, finishText, image, makeDialog} from './workspace-ui.js?v=0.27.0';

// The dialog of one deck or binder slot: what it asks for, the copies placed on it (release them) and the printings that could fill it (place one).
// host: {rpc, notify, online(), changed()}; open({container, requirement, editable}) with the container as the database returned it.
export function createRequirementDialog(host) {
  let dialog = null;
  let current = null, token = 0, candidates = {cards: [], total: 0}, ownedOnly = true, busy = false, status = '';

  const find = () => current?.container.requirements.find(item => item.id === current.requirementId) || null;
  function render() {
    const requirement = find();
    if (!requirement) { dialog.innerHTML = '<p class="muted">This slot no longer exists.</p><button class="secondary" type="button" data-req-close>Close</button>'; return; }
    const state = slotState(requirement), editable = current.editable && host.online() && !busy, facts = requirementFacts(requirement);
    const missing = Math.max(0, requirement.quantity - (Number(requirement.assigned) || 0));
    dialog.innerHTML = `<div class="dialog-heading"><div><p class="eyebrow">${esc(current.container.name)}</p><h2 id="requirementDialogTitle">${esc(dexText(requirement))} ${esc(requirementTitle(requirement))}</h2>
<p class="muted">${esc(requirement.detail || '')}${facts.length ? ' · ' + esc(facts.join(' · ')) : ''}</p></div><button class="secondary" type="button" data-req-close aria-label="Close">✕</button></div>
<p class="meta"><strong>${esc(STATE_TEXT[state])}</strong> · ${Math.min(requirement.assigned, requirement.quantity)} of ${requirement.quantity} placed${requirement.suggestion ? ' · a copy that was placed here is no longer available' : ''}</p>
<p class="dialog-notice muted" role="status" aria-live="polite">${esc(status)}</p>
<h3>Placed here</h3><ul class="assignment-list">${(requirement.assignments || []).map(a => `<li><span class="assignment-art">${image(a.image)}</span><span><strong>${esc(a.name)}</strong><br><small class="muted">${esc(a.setCode)} · ${esc(a.number)} · ${esc(finishText(a.finish))}${a.language ? ' · ' + esc(String(a.language).toUpperCase()) : ''} · ×${a.quantity}</small></span><button class="secondary" type="button" data-req-release="${esc(a.id)}"${editable ? '' : ' disabled'}>Release</button></li>`).join('') || '<li class="muted">Nothing placed yet.</li>'}</ul>
${missing > 0 ? `<h3>Choose a copy</h3><label class="group-toggle"><input type="checkbox" data-req-owned${ownedOnly ? ' checked' : ''}> Only printings I own</label>
<div class="candidate-grid">${candidates.cards.map(card => `<article class="candidate"><div class="candidate-art">${image(card.imageUrl)}</div><h4>${esc(card.name)}</h4><p class="meta">${esc(card.setCode)} · ${esc(card.collectorNumber)}${card.rarity ? ' · ' + esc(card.rarity.label) : ''}${card.language ? ' · ' + esc(String(card.language).toUpperCase()) : ''}</p>
${(card.copies || []).map(copy => `<div class="candidate-copy"><span>${esc(finishText(copy.finish))}: ${copy.owned} owned${copy.reserved ? `, ${copy.reserved} reserved` : ''}</span><button class="primary" type="button" data-req-assign="${esc(card.id)}" data-finish="${esc(copy.finish)}"${editable && copy.owned > 0 && (copy.available > 0 || !current.container.active) ? '' : ' disabled'}>Use</button></div>`).join('') || '<p class="muted">No finish.</p>'}</article>`).join('') || `<p class="muted">${ownedOnly ? 'You own no printing that fits. Untick the box to see every printing.' : 'No printing fits this slot.'}</p>`}</div>
${candidates.cards.length < candidates.total ? '<button class="secondary" type="button" data-req-more>Show more</button>' : ''}` : ''}`;
  }
  async function loadCandidates(reset = true) {
    const mine = ++token, requirement = find();
    if (!requirement || !host.online()) return;
    try {
      const result = await fetchCandidates(host.rpc, requirement.id, ownedOnly, reset ? 0 : candidates.cards.length, 24);
      if (mine !== token || !current) return;
      candidates = {cards: reset ? result.cards || [] : [...candidates.cards, ...(result.cards || [])], total: Number(result.total) || 0};
    } catch (error) { if (mine === token) status = friendlyError(error); }
    if (mine === token) render();
  }
  async function act(task) {
    busy = true; status = 'Saving…'; render();
    try { await task(); status = ''; await host.changed(); current.container = await host.reload(current.container.id) || current.container; await loadCandidates(true); }
    catch (error) {
      status = friendlyError(error);
      if (isConflict(error)) { current.container = await host.reload(current.container.id) || current.container; await host.changed(); }
    } finally { busy = false; render(); }
  }
  // Built when first opened, so a screen that never shows a slot adds nothing to the page.
  function build() {
    if (dialog) return dialog;
    dialog = makeDialog('requirement-dialog', 'Slot');
    dialog.addEventListener('click', event => {
      const target = event.target.closest?.('button, input');
      if (!target) return;
      if (target.hasAttribute('data-req-close')) { dialog.close(); return; }
      if (target.hasAttribute('data-req-more')) { loadCandidates(false); return; }
      if (target.dataset.reqRelease) { act(() => releaseCopies(host.rpc, [target.dataset.reqRelease])); return; }
      if (target.dataset.reqAssign) act(() => assignCopy(host.rpc, current.requirementId, target.dataset.reqAssign, target.dataset.finish, 1));
    });
    dialog.addEventListener('change', event => { if (event.target.matches?.('[data-req-owned]')) { ownedOnly = event.target.checked; loadCandidates(true); } });
    dialog.addEventListener('close', () => { current = null; token++; });
    return dialog;
  }

  return {
    // host.reload(containerId) returns the container again; the dialog never keeps a stale revision.
    open({container, requirementId, editable}) {
      build();
      current = {container, requirementId, editable}; candidates = {cards: [], total: 0}; ownedOnly = true; busy = false; status = '';
      render(); if (!dialog.open) dialog.showModal();
      loadCandidates(true);
    },
    close() { if (dialog?.open) dialog.close(); }
  };
}
