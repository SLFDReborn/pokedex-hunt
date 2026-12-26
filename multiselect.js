// A compact multiple-choice control shared by both Hunt screens: one button that summarises the choice and opens a panel of checkboxes.
// The markup is plain strings written into `root`, so the control needs no DOM beyond innerHTML and event delegation.
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

export function multiSelectSummary(options, selected, noun = 'lists', filter = false) {
  const total = options.length, chosen = options.filter(option => selected.has(option.id));
  if (filter) return !chosen.length ? 'Any' : chosen.length === 1 ? chosen[0].label : `${chosen.length} selected`;
  if (!total) return `No ${noun}`;
  if (chosen.length === total) return total === 1 ? options[0].label : `All ${total} ${noun}`;
  if (!chosen.length) return `No ${noun} selected`;
  return chosen.length === 1 ? chosen[0].label : `${chosen.length} of ${total} ${noun}`;
}

// options: [{id, label, detail?, badge?, icon?}] (icon is trusted markup). onChange receives a new Set of the selected ids.
// filter: true makes it a filter, where nothing selected means Any (no filtering) and the panel offers Clear instead of All / None.
export function createMultiSelect(root, {label = 'Lists', noun = 'lists', filter = false, onChange = () => {}, doc = globalThis.document} = {}) {
  let options = [], selected = new Set(), open = false, disabled = false;

  function render(focus = '') {
    const unavailable = disabled || !options.length;
    root.innerHTML = `<button type="button" class="multiselect-button" data-ms-toggle aria-haspopup="true" aria-expanded="${open && !unavailable}"${unavailable ? ' disabled' : ''}><span class="multiselect-label">${esc(label)}</span><span class="multiselect-value">${esc(multiSelectSummary(options, selected, noun, filter))}</span><span class="multiselect-caret" aria-hidden="true">▾</span></button>`
      + (open && !unavailable ? `<div class="multiselect-panel" role="group" aria-label="${esc(label)}"><div class="multiselect-actions">${filter ? `<button type="button" class="secondary" data-ms-none>Clear</button>` : `<button type="button" class="secondary" data-ms-all>All</button><button type="button" class="secondary" data-ms-none>None</button>`}</div>${options.map(option => `<label class="multiselect-option"><input type="checkbox" data-ms-id="${esc(option.id)}"${selected.has(option.id) ? ' checked' : ''}>${option.badge ? `<span class="list-abbreviation">${esc(option.badge)}</span>` : ''}${option.icon || ''}<span><strong>${esc(option.label)}</strong>${option.detail ? `<small>${esc(option.detail)}</small>` : ''}</span></label>`).join('')}</div>` : '');
    // Keep the open panel inside the window: right-aligned when it would run off the right edge, left-aligned when it would run off the left.
    const panel = open && !unavailable ? root.querySelector?.('.multiselect-panel') : null;
    if (panel?.getBoundingClientRect) {
      const box = panel.getBoundingClientRect(), width = globalThis.innerWidth || 0;
      if (width && box.right > width - 8) { panel.style.left = 'auto'; panel.style.right = '0'; }
      if (panel.getBoundingClientRect().left < 8) { panel.style.right = 'auto'; panel.style.left = '0'; }
    }
    if (focus) root.querySelector?.(focus === 'toggle' ? '[data-ms-toggle]' : `[data-ms-id="${focus}"]`)?.focus?.({preventScroll: true});
  }
  const emit = focus => { render(focus); onChange(new Set(selected)); };

  root.addEventListener('click', event => {
    const target = event.target;
    if (target.closest?.('[data-ms-toggle]')) { open = !open; render('toggle'); }
    else if (target.closest?.('[data-ms-all]')) { selected = new Set(options.map(option => option.id)); emit(''); }
    else if (target.closest?.('[data-ms-none]')) { selected = new Set(); emit(''); }
  });
  root.addEventListener('change', event => {
    const box = event.target.closest?.('[data-ms-id]');
    if (!box) return;
    const id = box.dataset.msId;
    if (box.checked) selected.add(id); else selected.delete(id);
    emit(id);
  });
  // The click that opens or edits the panel re-renders it, so the target may already be detached; the event path is still intact.
  doc?.addEventListener?.('click', event => { if (open && !(event.composedPath?.() || []).includes(root)) { open = false; render(); } });
  doc?.addEventListener?.('keydown', event => { if (open && event.key === 'Escape') { open = false; render('toggle'); } });

  render();
  return {
    setOptions(next, nextSelected) { options = next; selected = new Set(nextSelected); render(); },
    setDisabled(value) { if (disabled !== !!value) { disabled = !!value; render(); } },
    getSelected: () => new Set(selected)
  };
}
