import {setActive, suggestFill, confirmFill} from './workspace-api.js?v=0.28.0';
import {friendlyError, isConflict, errorDetail, reservationText} from './workspace-core.js?v=0.28.0';
import {esc, finishText, image, makeDialog, closeButton, wireClose, cardNames} from './workspace-ui.js?v=0.28.0';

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
    dialog.addEventListener('change', event => pick(event));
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

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const selectedPlacements = () => pending.result.suggestions.filter((_, index) => pending.selected.has(index));
  function updateConfirm() {
    const chosen = selectedPlacements(), copies = chosen.reduce((sum, p) => sum + p.quantity, 0), button = dialog.querySelector('[data-fill-confirm]');
    button.disabled = !chosen.length; button.textContent = chosen.length ? `Place ${plural(copies, 'copy', 'copies')}` : 'Nothing selected';
    dialog.querySelector('[data-fill-count]').textContent = `${chosen.length} of ${pending.result.suggestions.length} selected`;
  }
  function renderFill(container, result, byRequirement) {
    const placements = result.suggestions || [], total = placements.reduce((sum, p) => sum + p.quantity, 0), missing = (result.unfilled || []).reduce((sum, p) => sum + p.missing, 0);
    const rows = placements.map((p, index) => {
      const card = names.get(p.cardId), requirement = byRequirement.get(p.requirementId);
      return `<li><label class="fill-row"><input type="checkbox" data-fill-pick="${index}" checked aria-label="Place ${esc(card?.name || 'this card')} in ${esc(requirement?.label || 'this slot')}"><span class="assignment-art">${image(card?.imageUrl)}</span><span class="fill-text"><strong>${esc(requirement?.label || 'Slot')}</strong> ← ${esc(card?.name || 'card')}<br><small class="muted">${esc(card?.setCode || '')} · ${esc(card?.collectorNumber || '')}${card?.rarity?.label ? ' · ' + esc(card.rarity.label) : ''} · ${esc(finishText(p.finish))}${p.quantity > 1 ? ' · ×' + p.quantity : ''}${p.ambiguous ? ' · other copies could also fit' : ''}</small></span></label></li>`;
    }).join('');
    dialog.innerHTML = `<div class="dialog-heading"><div><p class="eyebrow">${esc(container.name)}</p><h2>Suggested fill</h2></div>${closeButton}</div>
<p>${placements.length ? `${plural(total, 'copy', 'copies')} from your collection can fill ${plural(placements.length, 'slot', 'slots')}.` : 'Nothing available fits an empty slot.'}${missing ? ` ${missing} still need a card you do not have free.` : ''}</p>
<p class="muted">Untick what you do not want. Nothing changes until you confirm, and copies reserved by another active deck or binder are never taken.</p>
${placements.length ? `<div class="button-row fill-select"><button class="secondary" type="button" data-fill-all>Select all</button><button class="secondary" type="button" data-fill-none>Select none</button><span class="muted" data-fill-count></span></div>` : ''}
<ul class="fill-list">${rows}</ul>
<p class="dialog-notice muted" role="status" aria-live="polite"></p>
<div class="button-row"><button class="primary" type="button" data-fill-confirm></button><button class="secondary" type="button" data-ws-close>Cancel</button></div>`;
    updateConfirm();
  }

  async function suggest(container, requirements, done) {
    if (!host.online()) { host.notify('Connect to suggest a fill.', true); return; }
    try {
      const result = await suggestFill(host.rpc, container.id);
      await cardNames(host.rpc, (result.suggestions || []).map(p => p.cardId), names);
      pending = {container, result, done, selected: new Set((result.suggestions || []).map((_, index) => index))};
      build();
      renderFill(container, result, new Map(requirements.map(r => [r.id, r])));
      if (!dialog.open) dialog.showModal();
    } catch (error) { host.notify(friendlyError(error), true); }
  }
  async function confirmClick(event) {
    if (!pending) return;
    if (event.target.closest?.('[data-fill-all], [data-fill-none]')) {
      const all = !!event.target.closest('[data-fill-all]');
      pending.selected = new Set(all ? pending.result.suggestions.map((_, index) => index) : []);
      for (const box of dialog.querySelectorAll('[data-fill-pick]')) box.checked = all;
      updateConfirm(); return;
    }
    if (!event.target.closest?.('[data-fill-confirm]')) return;
    const {container, done} = pending, chosen = selectedPlacements(), notice = dialog.querySelector('.dialog-notice'), button = event.target.closest('[data-fill-confirm]');
    if (!chosen.length) return;
    button.disabled = true; notice.textContent = 'Placing…';
    try {
      for (let at = 0; at < chosen.length; at += 1000) await confirmFill(host.rpc, container.id, chosen.slice(at, at + 1000));
      dialog.close(); pending = null;
      host.notify(`Placed ${plural(chosen.reduce((sum, p) => sum + p.quantity, 0), 'copy', 'copies')} in “${container.name}”.`);
      await done();
    } catch (error) {
      notice.textContent = isConflict(error) || /availability changed/i.test(String(error?.message)) ? 'Availability changed since the preview. Close this and ask for a new suggestion.' : friendlyError(error);
      button.disabled = false;
    }
  }
  function pick(event) {
    const box = event.target.closest?.('[data-fill-pick]');
    if (!box || !pending) return;
    const index = Number(box.dataset.fillPick);
    if (box.checked) pending.selected.add(index); else pending.selected.delete(index);
    updateConfirm();
  }
  return {toggleActive, suggest, pick};
}
