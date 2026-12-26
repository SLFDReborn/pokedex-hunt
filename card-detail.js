// The card popup shared by the Database and Collection tabs of both games: the card in colour with its details, the copies owned per
// finish (editable by collection owners), and an "Add to list" action. Controllers describe a card as a plain `view` object and call
// open() / update(); everything else (saving, wishlists) stays in the callbacks they supply.
//
// view: {key, title, subtitle, image, facts: [[label, value]], finishes: [{code, label, quantity}], editable, saving, note,
//        versions: [{key, label, copies, current}] (printings with the same art) + openVersion(key),
//        adjust(code, delta), remove(), wishlist: {load() → {lists: [{id, name, detail}], selectedId, modes: [{code, label}], note}, add(listId, mode) → message} | null, onClose()}
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

export const totalCopies = view => (view?.finishes || []).reduce((sum, finish) => sum + (Number(finish.quantity) || 0), 0);
export const copiesText = count => count > 0 ? `${count} ${count === 1 ? 'copy' : 'copies'} owned` : 'No copies owned';

export function versionsHtml(versions) {
  if (!versions || versions.length < 2) return '';
  return '<h3>' + versions.length + ' versions with this art</h3><div class="version-list">' + versions.map(version => '<button type="button" class="version' + (version.current ? ' current' : '') + '" data-version="' + esc(version.key) + '"' + (version.current ? ' aria-current="true"' : '') + '><strong>' + esc(version.label) + '</strong><small>' + esc(copiesText(version.copies)) + '</small></button>').join('') + '</div>';
}

export function factsHtml(facts) {
  const rows = (facts || []).filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== '');
  return rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('');
}

export function ownedHtml(view) {
  const finishes = view?.finishes || [];
  if (!finishes.length) return '';
  const off = view.editable && !view.saving ? '' : ' disabled';
  return `<h3>${esc(copiesText(totalCopies(view)))}</h3>` + finishes.map(finish => {
    const quantity = Number(finish.quantity) || 0, label = esc(finish.label);
    return `<div class="detail-finish" data-finish="${esc(finish.code)}"><span>${label}</span><button class="secondary" type="button" data-delta="-1" aria-label="One fewer ${label}"${quantity > 0 ? off : ' disabled'}>−</button><input type="number" min="0" max="9999" step="1" value="${quantity}" aria-label="${label} copies owned"${off}><button class="secondary" type="button" data-delta="1" aria-label="One more ${label}"${off}>＋</button></div>`;
  }).join('');
}

export function listPanelHtml(panel) {
  if (!panel) return '';
  if (panel.loading) return '<p class="muted">Loading your lists…</p>';
  if (!panel.lists?.length) return `<p class="muted">${esc(panel.note || 'Create a list under Lists first.')}</p>`;
  return `<label for="cardDetailListSelect">Add to</label><select id="cardDetailListSelect">${panel.lists.map(list => `<option value="${esc(list.id)}"${list.id === panel.selectedId ? ' selected' : ''}>${esc(list.name)}${list.detail ? ' · ' + esc(list.detail) : ''}</option>`).join('')}</select>`
    + `<div class="button-row">${panel.modes.map((mode, index) => `<button class="${index === 0 ? 'primary' : 'secondary'}" type="button" data-mode="${esc(mode.code)}"${panel.busy ? ' disabled' : ''}>${esc(mode.label)}</button>`).join('')}</div>`
    + (panel.message ? `<p class="muted" role="status">${esc(panel.message)}</p>` : '');
}

export function setupCardDetail({confirmRemove = message => globalThis.confirm(message)} = {}) {
  const $ = id => document.getElementById(id);
  let view = null, panel = null, token = 0;

  function render() {
    if (!view) return;
    $('cardDetailTitle').textContent = view.title || '';
    $('cardDetailSub').textContent = view.subtitle || '';
    $('cardDetailImage').innerHTML = view.image ? `<img src="${esc(view.image)}" data-fallback="${esc(view.imageFallback || '')}" alt="${esc(view.title)}" decoding="async">` : '<div class="card-preview">No image available</div>';
    $('cardDetailVersions').innerHTML = versionsHtml(view.versions);
    $('cardDetailVersions').hidden = !view.versions || view.versions.length < 2;
    $('cardDetailFacts').innerHTML = factsHtml(view.facts);
    $('cardDetailOwned').innerHTML = ownedHtml(view);
    $('cardDetailRemove').hidden = !(view.editable && totalCopies(view) > 0 && view.remove);
    $('cardDetailRemove').disabled = !!view.saving;
    $('cardDetailStatus').textContent = view.note || '';
    $('cardDetailAdd').hidden = !view.wishlist;
    $('cardDetailAdd').setAttribute('aria-expanded', String(!!panel));
    $('cardDetailLists').hidden = !panel;
    $('cardDetailLists').innerHTML = listPanelHtml(panel);
  }

  function open(next) {
    view = next; panel = null; token++;
    render();
    if (!$('cardDetailDialog').open) $('cardDetailDialog').showModal();
  }
  // Re-renders for the same card (after a save); a different card or a closed popup is left alone.
  function update(next) {
    if (!view || !$('cardDetailDialog').open || next.key !== view.key) return;
    view = next; render();
  }
  function close() { if ($('cardDetailDialog').open) $('cardDetailDialog').close(); }
  const isOpen = () => !!view && !!$('cardDetailDialog').open;
  const current = () => view;

  $('cardDetailClose').onclick = close;
  // The large version of an image may not exist for every source; fall back to the grid image once.
  $('cardDetailImage').addEventListener('error', event => {
    const image = event.target;
    if (image?.dataset?.fallback && image.getAttribute('src') !== image.dataset.fallback) image.src = image.dataset.fallback;
  }, true);
  $('cardDetailDialog').addEventListener('close', () => { const closed = view; view = null; panel = null; token++; closed?.onClose?.(); });
  $('cardDetailDialog').addEventListener('click', event => { if (event.target === $('cardDetailDialog')) close(); });

  $('cardDetailVersions').addEventListener('click', event => {
    const button = event.target.closest?.('[data-version]');
    if (button && view?.openVersion && button.dataset.version !== view.key) view.openVersion(button.dataset.version);
  });
  $('cardDetailOwned').addEventListener('click', event => {
    const button = event.target.closest('[data-delta]'), row = button?.closest('[data-finish]');
    if (button && row && view?.editable && !view.saving) view.adjust(row.dataset.finish, Number(button.dataset.delta));
  });
  $('cardDetailOwned').addEventListener('change', event => {
    const input = event.target.closest?.('input'), row = input?.closest('[data-finish]');
    if (!input || !row || !view) return;
    const finish = view.finishes.find(candidate => candidate.code === row.dataset.finish), target = Number(input.value), now = Number(finish?.quantity) || 0;
    if (!Number.isInteger(target) || target < 0 || target > 9999) { render(); $('cardDetailStatus').textContent = 'Enter a whole number of copies from 0 to 9999.'; return; }
    if (target !== now && view.editable && !view.saving) view.adjust(row.dataset.finish, target - now);
  });
  $('cardDetailRemove').onclick = () => {
    if (!view?.remove || !view.editable || view.saving) return;
    if (confirmRemove(`Remove all ${totalCopies(view)} owned ${totalCopies(view) === 1 ? 'copy' : 'copies'} of ${view.title} from this collection?`)) view.remove();
  };

  $('cardDetailAdd').onclick = async () => {
    if (!view?.wishlist) return;
    if (panel) { panel = null; render(); return; }
    const mine = ++token, shown = view;
    panel = {loading: true}; render();
    try {
      const loaded = await shown.wishlist.load();
      if (mine !== token || view !== shown) return;
      panel = {...loaded, modes: loaded.modes || [], message: ''};
    } catch (error) {
      if (mine !== token || view !== shown) return;
      panel = {lists: [], note: error.message};
    }
    render();
  };
  $('cardDetailLists').addEventListener('change', event => {
    if (panel && event.target.closest?.('select')) panel.selectedId = event.target.value;
  });
  $('cardDetailLists').addEventListener('click', async event => {
    const button = event.target.closest?.('[data-mode]');
    if (!button || !panel?.lists?.length || panel.busy || !view?.wishlist) return;
    const shown = view, mine = token, mode = button.dataset.mode;
    panel.busy = true; panel.message = 'Adding…'; render();
    try {
      const message = await shown.wishlist.add(panel.selectedId, mode);
      if (mine !== token || view !== shown || !panel) return;
      panel.message = message || 'Added.';
    } catch (error) {
      if (mine !== token || view !== shown || !panel) return;
      panel.message = error.message;
    }
    panel.busy = false; render();
  });

  return {open, update, close, isOpen, current};
}
