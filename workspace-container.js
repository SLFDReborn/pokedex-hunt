import {setActive, suggestFill, confirmFill} from './workspace-api.js?v=0.27.0';
import {friendlyError, isConflict, errorDetail, reservationText} from './workspace-core.js?v=0.27.0';
import {esc, finishText, makeDialog, closeButton, wireClose, cardNames} from './workspace-ui.js?v=0.27.0';

// Activating a deck or binder (reserving its copies) and "suggest a fill" (previewed, then confirmed), shared by decks and binders.
// host: {rpc, notify, online()}; every method takes the container as the database returned it and calls done() after a change.
export function createContainerActions(host) {
  let dialog = null;
  const names = new Map();
  let pending = null;
  function build() {
    if (dialog) return dialog;
    dialog = makeDialog('fill-dialog', 'Suggested fill');
    wireClose(dialog);
    dialog.addEventListener('click', confirmClick);
    dialog.addEventListener('close', () => { pending = null; });
    return dialog;
  }

  async function toggleActive(container, done) {
    const next = !container.active;
    try {
      try { await setActive(host.rpc, container.id, next, container.revision, false); }
      catch (error) {
        const detail = errorDetail(error);
        if (!next || !(Number(detail?.conflicts) > 0)) throw error;
        const lines = (detail.placements || []).filter(p => p.conflict).slice(0, 8).map(p => `• ${p.grantable} of ${p.quantity} still available${p.reservedElsewhere?.length ? ' · ' + reservationText(p.reservedElsewhere) : ''}`).join('\n');
        if (!confirm(`${detail.conflicts} placed copies are no longer free:\n${lines}\n\nActivate anyway? Those slots become empty and keep a note of what was there.`)) return false;
        await setActive(host.rpc, container.id, true, container.revision, true);
      }
      host.notify(next ? `“${container.name}” is active: its copies are reserved.` : `“${container.name}” is inactive: its copies are free again.`);
      await done();
      return true;
    } catch (error) {
      host.notify(friendlyError(error), true);
      if (isConflict(error)) await done();
      return false;
    }
  }

  function renderFill(container, result, byRequirement) {
    const placements = result.suggestions || [], total = placements.reduce((sum, p) => sum + p.quantity, 0), missing = (result.unfilled || []).reduce((sum, p) => sum + p.missing, 0);
    const rows = placements.slice(0, 150).map(p => {
      const card = names.get(p.cardId), requirement = byRequirement.get(p.requirementId);
      return `<li><span><strong>${esc(requirement?.label || 'Slot')}</strong> ← ${esc(card?.name || 'card')} <small class="muted">${esc(card?.setCode || '')} · ${esc(card?.collectorNumber || '')} · ${esc(finishText(p.finish))}${p.quantity > 1 ? ' · ×' + p.quantity : ''}${p.ambiguous ? ' · other copies could also fit' : ''}</small></span></li>`;
    }).join('');
    dialog.innerHTML = `<div class="dialog-heading"><div><p class="eyebrow">${esc(container.name)}</p><h2>Suggested fill</h2></div>${closeButton}</div>
<p>${placements.length ? `${total} ${total === 1 ? 'copy' : 'copies'} from your collection can fill ${placements.length} ${placements.length === 1 ? 'slot' : 'slots'}.` : 'Nothing available fits an empty slot.'}${missing ? ` ${missing} still need a card you do not have free.` : ''}</p>
<p class="muted">Nothing changes until you confirm. Copies reserved by another active deck or binder are never taken.</p>
<ul class="fill-list">${rows}${placements.length > 150 ? `<li class="muted">…and ${placements.length - 150} more</li>` : ''}</ul>
<p class="dialog-notice muted" role="status" aria-live="polite"></p>
<div class="button-row"><button class="primary" type="button" data-fill-confirm${placements.length ? '' : ' disabled'}>Place ${total} ${total === 1 ? 'copy' : 'copies'}</button><button class="secondary" type="button" data-ws-close>Cancel</button></div>`;
  }

  async function suggest(container, requirements, done) {
    if (!host.online()) { host.notify('Connect to suggest a fill.', true); return; }
    try {
      const result = await suggestFill(host.rpc, container.id);
      await cardNames(host.rpc, (result.suggestions || []).map(p => p.cardId), names);
      pending = {container, result, done};
      build();
      renderFill(container, result, new Map(requirements.map(r => [r.id, r])));
      if (!dialog.open) dialog.showModal();
    } catch (error) { host.notify(friendlyError(error), true); }
  }
  async function confirmClick(event) {
    if (!event.target.closest?.('[data-fill-confirm]') || !pending) return;
    const {container, result, done} = pending, notice = dialog.querySelector('.dialog-notice'), button = event.target.closest('[data-fill-confirm]');
    button.disabled = true; notice.textContent = 'Placing…';
    try {
      for (let at = 0; at < result.suggestions.length; at += 1000) await confirmFill(host.rpc, container.id, result.suggestions.slice(at, at + 1000));
      dialog.close(); pending = null;
      host.notify(`Placed ${result.suggestions.reduce((sum, p) => sum + p.quantity, 0)} copies in “${container.name}”.`);
      await done();
    } catch (error) {
      notice.textContent = isConflict(error) || /availability changed/i.test(String(error?.message)) ? 'Availability changed since the preview. Close this and ask for a new suggestion.' : friendlyError(error);
      button.disabled = false;
    }
  }
  return {toggleActive, suggest};
}
