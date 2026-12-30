import {fetchContainers, fetchContainer, createBinder, saveBinder, workspaceUnsupported} from './workspace-api.js?v=0.28.0';
import {PAGE_SIZES, DEFAULT_PAGE_SIZE, POKEDEX_TEMPLATE, FINISHES, RARITY_POLICIES, layoutPages, positionAfterPage, slotState, slotImage, progress, containerProgress, dexText,
  requirementFacts, STATE_TEXT, friendlyError, isConflict, isReleaseWarning, errorDetail} from './workspace-core.js?v=0.28.0';
import {esc, image, bar, makeDialog, closeButton, wireClose} from './workspace-ui.js?v=0.28.0';
import {createContainerActions} from './workspace-container.js?v=0.28.0';

const COLUMNS = {4: 2, 6: 3, 9: 3, 12: 4, 16: 4, 18: 6};

// The Binders view of the Collection tab: the binders of the open collection (this game), and a page-by-page view of one binder where each pocket is a slot.
// host: {game, rpc, notify, online(), views, collection(), features(), blocked(), languages(), panelId, requirementDialog, actions}
export function setupBinders(host) {
  const root = () => document.getElementById(host.panelId);
  const view = () => host.views.view();
  let list = {key: '', containers: [], loading: false, error: '', unsupported: false};
  let open = {id: '', container: null, loading: false, error: '', page: 0, edit: false, busy: false};
  let addDialog = null, formDialog = null, bound = false;
  let adding = {tab: 'subject', at: 0, results: [], query: '', language: 'en', policy: 'normal', finish: '', status: '', token: 0};
  let slotEdit = null;
  const editable = () => host.collection()?.permission === 'owner' && host.online() && !open.busy;
  const collectionId = () => host.collection()?.id || '';

  async function loadList() {
    const key = collectionId(); if (!key || list.loading) return;
    list = {...list, key, loading: true, error: ''}; render();
    try { const result = await fetchContainers(host.rpc, key); if (key !== collectionId()) return; list = {key, containers: (result.containers || []).filter(c => c.kind === 'binder' && c.game === host.game), loading: false, error: '', unsupported: false}; }
    catch (error) { list = {key, containers: [], loading: false, error: workspaceUnsupported(error) ? '' : friendlyError(error), unsupported: workspaceUnsupported(error)}; }
    render();
  }
  async function loadBinder(id, keepPage = false) {
    const key = id; open = {...open, id, loading: true, error: '', page: keepPage ? open.page : 0, container: keepPage ? open.container : null}; render();
    try { const container = await fetchContainer(host.rpc, id); if (open.id !== key) return; open = {...open, container, loading: false}; }
    catch (error) { if (open.id === key) open = {...open, loading: false, error: friendlyError(error)}; }
    render();
  }
  const reload = async () => { const container = await fetchContainer(host.rpc, open.id); open = {...open, container}; list = {...list, key: ''}; render(); return container; };

  async function save(ops, extra = {}, success = 'Saved.') {
    if (!editable() || !open.container) return false;
    open = {...open, busy: true}; render();
    try {
      await saveBinder(host.rpc, open.id, open.container.revision, {ops, ...extra});
      // Stay busy until the new revision is loaded: a click in between would send the old one and conflict with our own save.
      await reload(); open = {...open, busy: false}; render(); list = {...list, key: ''}; if (success) host.notify(success); return true;
    } catch (error) {
      open = {...open, busy: false};
      if (isReleaseWarning(error) && !extra.confirmRelease) {
        const copies = Number(errorDetail(error)?.copies) || 0;
        render();
        if (confirm(`This releases ${copies || 'some'} copies that are reserved for this binder. They become free again. Continue?`)) return save(ops, {...extra, confirmRelease: true}, success);
        return false;
      }
      host.notify(friendlyError(error), true);
      if (isConflict(error)) await loadBinder(open.id, true); else render();
      return false;
    }
  }

  // ---- list
  function renderList() {
    if (list.key !== collectionId() && !list.loading && !list.error && !list.unsupported) { loadList(); }
    const can = host.collection()?.permission === 'owner' && host.online();
    const tiles = list.containers.map(c => { const p = containerProgress(c), summary = c.summary || {};
      return `<article class="deck-tile${c.active ? ' owned' : ''}" data-b-open="${esc(c.id)}" role="button" tabindex="0" aria-label="${esc(c.name)}, ${p.filled} of ${p.total} filled${c.active ? ', active' : ''}">
<div class="deck-body"><h3>${esc(c.name)}</h3><p class="meta">${p.total} slots · ${summary.pages || 0} pages of ${summary.pageSize || c.pageSize}</p>${bar(p.percent, `${p.percent}% of the binder is filled`)}
<div class="card-foot"><span class="owned-line">${p.filled} of ${p.total} filled</span>${host.features().reservations ? (c.active ? '<span class="deck-owned">Active</span>' : '<span class="meta">Not active</span>') : ''}</div></div></article>`; }).join('');
    root().innerHTML = `<div class="controls"><button class="primary" type="button" data-b-new${can ? '' : ' disabled'}>＋ New binder</button></div>
<p class="muted browse-status" role="status" aria-live="polite">${list.loading ? 'Loading the binders…' : list.unsupported ? 'Binders need the latest database update.' : esc(list.error)}</p>
<p class="muted">${list.containers.length} ${list.containers.length === 1 ? 'binder' : 'binders'}</p><div class="deck-grid">${tiles || (list.loading ? '' : '<div class="empty">No binders yet. Create one to plan which cards go where.</div>')}</div>`;
  }

  // ---- one binder
  function slotTile(entry, requirement, edit) {
    const tools = edit ? `<span class="slot-tools"><button type="button" data-b-move="-1" data-entry="${esc(entry.id)}" data-pos="${entry.position}" aria-label="Move earlier">◀</button><button type="button" data-b-move="1" data-entry="${esc(entry.id)}" data-pos="${entry.position}" aria-label="Move later">▶</button>${requirement ? `<button type="button" data-b-config="${esc(entry.id)}" aria-label="Slot settings">⚙</button>` : ''}<button type="button" data-b-remove="${esc(entry.id)}" aria-label="Remove">✕</button></span>` : '';
    if (!requirement) return `<div class="slot blank"><span class="slot-name">Blank pocket</span>${tools}</div>`;
    const state = slotState(requirement), facts = requirementFacts(requirement).join(' · ');
    return `<div class="slot state-${state}"><button type="button" class="slot-main" data-b-slot="${esc(requirement.id)}" aria-label="${esc(dexText(requirement))} ${esc(requirement.label)}: ${STATE_TEXT[state]}${facts ? ', ' + esc(facts) : ''}"><span class="slot-art">${image(slotImage(requirement))}</span><span class="slot-dex">${esc(dexText(requirement))}</span><span class="slot-name">${esc(requirement.label)}</span>${requirement.quantity > 1 ? `<span class="slot-qty">${Math.min(requirement.assigned, requirement.quantity)}/${requirement.quantity}</span>` : ''}<span class="slot-state">${state === 'filled' || state === 'completed' ? '✓' : ''}</span></button>${tools}</div>`;
  }
  function renderBinder() {
    if (open.id !== view().slug) { open = {id: view().slug, container: null, loading: false, error: '', page: 0, edit: false, busy: false}; }
    if (!open.container && !open.loading && !open.error) { loadBinder(open.id); }
    if (!open.container) { root().innerHTML = `<div class="deck-detail-head"><button class="secondary" type="button" data-b-back>← All binders</button></div><p class="muted browse-status" role="status">${open.loading ? 'Loading the binder…' : esc(open.error) || 'This binder is unavailable.'}</p>`; return; }
    const c = open.container, size = c.pageSize || DEFAULT_PAGE_SIZE, layout = layoutPages(c.layout, size), byId = new Map(c.requirements.map(r => [r.id, r]));
    const pageCount = Math.max(1, layout.pages.length); open.page = Math.min(open.page, pageCount - 1);
    const p = progress(c.requirements), can = editable(), edit = open.edit && can, features = host.features();
    const pockets = layout.pages[open.page] || [];
    root().innerHTML = `<div class="deck-detail-head"><button class="secondary" type="button" data-b-back>← All binders</button></div>
<section class="deck-hero binder-hero"><div class="deck-hero-text"><h2>${esc(c.name)}</h2><p class="meta">${p.total} slots · ${pageCount} ${pageCount === 1 ? 'page' : 'pages'} of ${size}${features.reservations ? (c.active ? ' · active (copies reserved)' : ' · not active') : ''}</p>${c.description ? `<p>${esc(c.description)}</p>` : ''}
${bar(p.percent, `${p.percent}% filled`)}<p class="deck-completion"><strong>${p.filled}</strong> of ${p.total} slots filled</p>
<div class="button-row">${features.reservations ? `<button class="${c.active ? 'secondary' : 'primary'}" type="button" data-b-active aria-pressed="${c.active}"${can ? '' : ' disabled'}>${c.active ? '✓ Active · tap to deactivate' : 'Activate (reserve copies)'}</button>` : ''}<button class="secondary" type="button" data-b-suggest${can ? '' : ' disabled'}>Suggest a fill</button><button class="secondary" type="button" data-b-edit aria-pressed="${edit}"${can ? '' : ' disabled'}>${edit ? 'Done editing' : 'Edit layout'}</button><button class="secondary" type="button" data-b-settings${can ? '' : ' disabled'}>Settings</button></div>
${host.collection()?.permission === 'owner' ? '' : '<p class="meta">View only · the owners of this collection edit its binders.</p>'}${open.error ? `<p class="meta" role="alert">${esc(open.error)}</p>` : ''}</div></section>
<nav class="binder-pager" aria-label="Binder pages"><button class="secondary" type="button" data-b-page="${open.page - 1}"${open.page ? '' : ' disabled'}>‹ Previous</button><label>Page <select data-b-pick aria-label="Page">${Array.from({length: pageCount}, (_, i) => `<option value="${i}"${i === open.page ? ' selected' : ''}>${i + 1}${pageLabel(c, layout, i)}</option>`).join('')}</select> of ${pageCount}</label><button class="secondary" type="button" data-b-page="${open.page + 1}"${open.page < pageCount - 1 ? '' : ' disabled'}>Next ›</button></nav>
<div class="binder-page" style="--cols:${COLUMNS[size] || 3}">${pockets.map(pocket => pocket.kind === 'padding' ? '<div class="slot padding" aria-hidden="true"></div>' : slotTile(pocket.entry, pocket.kind === 'slot' ? byId.get(pocket.entry.requirementId) : null, edit)).join('') || '<p class="empty">This binder has no pockets yet.</p>'}</div>
${edit ? `<div class="button-row binder-add"><button class="primary" type="button" data-b-add>＋ Add a slot</button><button class="secondary" type="button" data-b-blank>＋ Blank pocket</button><button class="secondary" type="button" data-b-break>＋ Page break after this page</button></div><p class="muted">Edits are saved as you make them. Removing a slot releases its copies.</p>` : ''}`;
  }
  // A short label for pages that start a generation or hold a species range.
  function pageLabel(container, layout, index) {
    const dexes = (layout.pages[index] || []).filter(p => p.kind === 'slot').map(p => container.requirements.find(r => r.id === p.entry.requirementId)?.dex).filter(Boolean);
    return dexes.length ? ` · #${dexes[0]}–${dexes[dexes.length - 1]}` : '';
  }

  // ---- dialogs
  function openCreate() {
    dialogs();
    const pokemon = host.game === 'pokemon';
    formDialog.innerHTML = `<div class="dialog-heading"><h2>New binder</h2>${closeButton}</div><form class="inline-form" data-b-create-form><label for="bName">Name</label><input id="bName" maxlength="80" required placeholder="e.g. Pokédex binder">
<label for="bSize">Pockets per page</label><select id="bSize">${PAGE_SIZES.map(n => `<option value="${n}"${n === DEFAULT_PAGE_SIZE ? ' selected' : ''}>${n}</option>`).join('')}</select>
${pokemon ? `<label for="bTemplate">Start from</label><select id="bTemplate"><option value="">An empty binder</option><option value="${POKEDEX_TEMPLATE.id}">${esc(POKEDEX_TEMPLATE.label)}</option></select><small class="muted">The Pokédex template adds one slot per species in order, starting every generation on a new page. Regional forms and multi-species cards never count.</small>` : ''}
<label for="bDescription">Description (optional)</label><input id="bDescription" maxlength="500"><p class="dialog-notice muted" role="status" aria-live="polite"></p><div class="button-row"><button class="primary" type="submit">Create binder</button></div></form>`;
    formDialog.showModal(); formDialog.querySelector('#bName').focus();
  }
  async function submitCreate(form) {
    const notice = form.querySelector('.dialog-notice'), button = form.querySelector('button[type=submit]');
    button.disabled = true; notice.textContent = 'Creating…';
    try {
      const created = await createBinder(host.rpc, {collectionId: collectionId(), name: form.querySelector('#bName').value.trim(), description: form.querySelector('#bDescription').value.trim(),
        pageSize: Number(form.querySelector('#bSize').value), game: host.game, template: form.querySelector('#bTemplate')?.value || null});
      formDialog.close(); list = {...list, key: ''}; host.notify(`Created “${created.name}”.`); host.views.navigate('binders', created.id);
    } catch (error) { notice.textContent = friendlyError(error); button.disabled = false; }
  }
  function openSettings() {
    dialogs();
    const c = open.container;
    formDialog.innerHTML = `<div class="dialog-heading"><h2>Binder settings</h2>${closeButton}</div><form class="inline-form" data-b-settings-form><label for="bName">Name</label><input id="bName" maxlength="80" required value="${esc(c.name)}">
<label for="bSize">Pockets per page</label><select id="bSize">${PAGE_SIZES.map(n => `<option value="${n}"${n === c.pageSize ? ' selected' : ''}>${n}</option>`).join('')}</select><label for="bDescription">Description</label><input id="bDescription" maxlength="500" value="${esc(c.description || '')}">
<p class="dialog-notice muted" role="status"></p><div class="button-row"><button class="primary" type="submit">Save</button></div></form>`;
    formDialog.showModal();
  }
  function openSlotSettings(entryId) {
    dialogs();
    const entry = open.container.layout.find(e => e.id === entryId), r = open.container.requirements.find(item => item.id === entry?.requirementId);
    if (!r) return;
    slotEdit = {entry: entryId, subject: r.targetKind === 'subject', variants: r.targetKind === 'card'};
    const languages = host.languages();
    formDialog.innerHTML = `<div class="dialog-heading"><div><p class="eyebrow">Slot settings</p><h2>${esc(r.label)}</h2></div>${closeButton}</div><form class="inline-form" data-b-slot-form>
${slotEdit.subject ? `<label for="sLanguage">Language</label><select id="sLanguage">${languages.map(code => `<option value="${esc(code)}"${code === r.language ? ' selected' : ''}>${esc(code.toUpperCase())}</option>`).join('')}</select>` : ''}
<label for="sFinish">Finish</label><select id="sFinish"><option value="">Any finish</option>${(FINISHES[host.game] || []).map(([code, label]) => `<option value="${code}"${code === r.finish ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>
<label for="sPolicy">Rarity</label><select id="sPolicy">${RARITY_POLICIES.map(([code, label]) => `<option value="${code}"${code === r.rarityPolicy ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>
${slotEdit.variants ? `<label><input type="checkbox" id="sFamily"${r.variants === 'family' ? ' checked' : ''}> Accept any printing of this card with the same art</label>` : ''}
<p class="muted">Copies placed here that no longer fit are released.</p><div class="button-row"><button class="primary" type="submit">Save slot</button></div></form>`;
    formDialog.showModal();
  }

  // ---- adding slots
  function renderAdd() {
    const languages = host.languages(), pokemon = host.game === 'pokemon';
    addDialog.innerHTML = `<div class="dialog-heading"><h2>Add a slot</h2>${closeButton}</div>
<div class="catalog-tabs" role="tablist"><button type="button" role="tab" data-add-tab="subject" aria-selected="${adding.tab === 'subject'}">${pokemon ? 'Any card of a Pokémon' : 'Any card of a character'}</button><button type="button" role="tab" data-add-tab="card" aria-selected="${adding.tab === 'card'}">A specific card</button></div>
<div class="controls"><input type="search" data-add-query value="${esc(adding.query)}" placeholder="${adding.tab === 'subject' ? (pokemon ? 'Name or Pokédex number' : 'Character name') : 'Card name or number'}" aria-label="Search">
<select data-add-language aria-label="Language">${languages.map(code => `<option value="${esc(code)}"${code === adding.language ? ' selected' : ''}>${esc(code.toUpperCase())}</option>`).join('')}</select>
${adding.tab === 'subject' ? `<select data-add-policy aria-label="Rarity">${RARITY_POLICIES.map(([code, label]) => `<option value="${code}"${code === adding.policy ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>` : ''}</div>
<p class="dialog-notice muted" role="status" aria-live="polite">${esc(adding.status)}</p>
<ul class="add-results">${adding.results.map(row => adding.tab === 'subject'
    ? `<li><span class="assignment-art">${image(row.image)}</span><span><strong>${esc(row.name)}</strong><br><small class="muted">${row.sortKey ? '#' + String(row.sortKey).padStart(4, '0') + ' · ' : ''}${row.cardCount} cards</small></span><button class="primary" type="button" data-add-pick="${esc(row.id)}">Add</button></li>`
    : `<li><span class="assignment-art">${image(row.imageUrl)}</span><span><strong>${esc(row.name)}</strong><br><small class="muted">${esc(row.setCode)} · ${esc(row.collectorNumber)}${row.rarity ? ' · ' + esc(row.rarity.label) : ''}</small></span><button class="primary" type="button" data-add-pick="${esc(row.id)}">Add</button></li>`).join('')}</ul>`;
  }
  async function runAddSearch() {
    const mine = ++adding.token, query = adding.query.trim();
    if (adding.tab === 'card' && query.length < 2) { adding.results = []; adding.status = 'Type at least two characters.'; renderAdd(); return; }
    adding.status = 'Searching…'; renderAddKeepFocus();
    try {
      const result = adding.tab === 'subject'
        ? await host.rpc('catalog_subjects', {p_game: host.game, p_language: adding.language, p_kind: host.game === 'pokemon' ? 'species' : 'character', p_query: query, p_limit: 30, p_offset: 0})
        : await host.rpc('catalog_search', {p_game: host.game, p_language: adding.language, p_query: query, p_set_ids: null, p_number: '', p_subject_id: null, p_trait_ids: null, p_rarity_tiers: null, p_include_retired: false, p_limit: 24, p_offset: 0});
      if (mine !== adding.token) return;
      adding.results = (adding.tab === 'subject' ? result.subjects : result.cards) || []; adding.status = adding.results.length ? '' : 'Nothing found.';
    } catch (error) { if (mine === adding.token) adding.status = friendlyError(error); }
    if (mine === adding.token) renderAddKeepFocus();
  }
  function renderAddKeepFocus() { const had = document.activeElement === addDialog.querySelector('[data-add-query]'), at = addDialog.querySelector('[data-add-query]')?.selectionStart; renderAdd(); if (had) { const input = addDialog.querySelector('[data-add-query]'); input.focus(); input.setSelectionRange(at, at); } }
  async function pick(id) {
    const op = adding.tab === 'subject' ? {op: 'add_slot', at: adding.at, target: {kind: 'subject', id}, language: adding.language, rarityPolicy: adding.policy}
      : {op: 'add_slot', at: adding.at, target: {kind: 'card', id}};
    if (await save([op], {}, '')) { adding.at += 1; adding.status = 'Added. Add another, or close this window.'; renderAdd(); }
  }

  // ---- events (attached when the view is first drawn, and the dialogs when first needed)
  const pageEnd = () => positionAfterPage(open.container.layout, open.container.pageSize, open.page);
  function bind() {
  if (bound) return; bound = true;
  root().addEventListener('click', async event => {
    const t = event.target.closest?.('button, [data-b-open]'); if (!t) return;
    if (t.dataset.bOpen) { host.views.navigate('binders', t.dataset.bOpen); return; }
    if (t.hasAttribute('data-b-new')) { openCreate(); return; }
    if (t.hasAttribute('data-b-back')) { host.views.navigate('binders', ''); return; }
    if (!open.container) return;
    const c = open.container;
    if (t.dataset.bPage !== undefined) { open.page = Math.max(0, Number(t.dataset.bPage)); render(); }
    else if (t.hasAttribute('data-b-edit')) { open.edit = !open.edit; render(); }
    else if (t.hasAttribute('data-b-settings')) openSettings();
    else if (t.hasAttribute('data-b-active')) { await host.actions.toggleActive(c, async () => { await reload(); }); }
    else if (t.hasAttribute('data-b-suggest')) host.actions.suggest(c, c.requirements, async () => { await reload(); });
    else if (t.dataset.bSlot) host.requirementDialog.open({container: c, requirementId: t.dataset.bSlot, editable: editable()});
    else if (t.dataset.bMove) { const to = Number(t.dataset.pos) + Number(t.dataset.bMove); if (to >= 0 && to < c.total) save([{op: 'move', entry: t.dataset.entry, to}], {}, ''); }
    else if (t.dataset.bRemove) { const entry = c.layout.find(e => e.id === t.dataset.bRemove), r = c.requirements.find(item => item.id === entry?.requirementId);
      if (!r || !r.assigned || confirm(`Remove “${r.label}” from this binder? The copies placed on it are released.`)) save([{op: 'remove', entry: t.dataset.bRemove}], {}, ''); }
    else if (t.dataset.bConfig) openSlotSettings(t.dataset.bConfig);
    else if (t.hasAttribute('data-b-add')) { dialogs(); adding = {...adding, at: pageEnd(), results: [], status: '', query: ''}; renderAdd(); addDialog.showModal(); addDialog.querySelector('[data-add-query]')?.focus(); runAddSearch(); }
    else if (t.hasAttribute('data-b-blank')) save([{op: 'add_blank', at: pageEnd()}], {}, '');
    else if (t.hasAttribute('data-b-break')) save([{op: 'add_break', at: pageEnd()}], {}, '');
  });
  root().addEventListener('keydown', event => { const tile = event.target.closest?.('[data-b-open]'); if (tile && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); host.views.navigate('binders', tile.dataset.bOpen); } });
  root().addEventListener('change', event => { if (event.target.matches?.('[data-b-pick]')) { open.page = Number(event.target.value); render(); } });
  }
  let addTimer = null;
  function dialogs() {
  if (formDialog) return;
  addDialog = makeDialog('binder-add-dialog', 'Add a slot'); wireClose(addDialog);
  formDialog = makeDialog('binder-form-dialog', 'Binder'); wireClose(formDialog);
  formDialog.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.target;
    if (form.matches('[data-b-create-form]')) { await submitCreate(form); return; }
    const notice = form.querySelector('.dialog-notice');
    if (form.matches('[data-b-settings-form]')) {
      const patch = {name: form.querySelector('#bName').value.trim(), description: form.querySelector('#bDescription').value.trim(), pageSize: Number(form.querySelector('#bSize').value)};
      if (await save([], patch, 'Settings saved.')) formDialog.close();
    } else if (form.matches('[data-b-slot-form]')) {
      const op = {op: 'update_slot', entry: slotEdit.entry, finish: form.querySelector('#sFinish').value, rarityPolicy: form.querySelector('#sPolicy').value};
      if (slotEdit.subject) op.language = form.querySelector('#sLanguage').value;
      if (slotEdit.variants) op.variants = form.querySelector('#sFamily').checked ? 'family' : 'exact';
      if (await save([op], {}, 'Slot saved.')) formDialog.close(); else notice.textContent = 'Not saved.';
    }
  });
  addDialog.addEventListener('click', event => {
    const t = event.target.closest?.('button'); if (!t) return;
    if (t.dataset.addTab) { adding = {...adding, tab: t.dataset.addTab, results: [], query: '', status: ''}; renderAdd(); runAddSearch(); }
    else if (t.dataset.addPick) pick(t.dataset.addPick);
  });
  addDialog.addEventListener('input', event => { if (event.target.matches?.('[data-add-query]')) { adding.query = event.target.value; clearTimeout(addTimer); addTimer = setTimeout(runAddSearch, 300); } });
  addDialog.addEventListener('change', event => {
    if (event.target.matches?.('[data-add-language]')) { adding.language = event.target.value; runAddSearch(); }
    if (event.target.matches?.('[data-add-policy]')) adding.policy = event.target.value;
  });
  }

  function render() {
    if (view().sub !== 'binders') return;
    bind();
    const blocked = host.blocked();
    if (blocked) { root().innerHTML = `<p class="empty">${esc(blocked)}</p>`; return; }
    if (view().slug) renderBinder(); else renderList();
  }
  return {render, reload, reset() { list = {key: '', containers: [], loading: false, error: '', unsupported: false}; open = {id: '', container: null, loading: false, error: '', page: 0, edit: false, busy: false}; },
    // Another part of the screen changed the open binder (a copy placed from the card popup or a deck); the lists are reread when next shown.
    invalidate() { list = {...list, key: ''}; if (open.id && view().sub === 'binders') loadBinder(open.id, true); }};
}
