import {MODE_LABEL, normalizeList, loadHunt, huntRows, groupHuntRows, foundOperation, reportFind} from './lorcana-wishlists.js?v=0.28.0';
import {createMultiSelect} from './multiselect.js?v=0.28.0';
import {autoLoadMore} from './auto-more.js?v=0.28.0';
import {setupLinkedHunt} from './workspace-hunt.js?v=0.28.0';
import {esc, image, finishText, makeDialog, closeButton, wireClose} from './workspace-ui.js?v=0.28.0';
import {friendlyError} from './workspace-core.js?v=0.28.0';
import {groupSets} from './model.js?v=0.28.0';

const SELECTION_KEY = userId => `dex-hunt-pokemon-hunt-lists-v2:${userId}`;

// Pokémon Hunt on the wishlist model: the cards the selected wishlists still look for (Need, Collect and, until the per-game update, Upgrade), the empty slots of the
// active decks and binders of their collections, and the finds other members reported. Owners say "Got it" (the copy goes into the collection and lowers the want),
// viewers say "I found one" (the owners are told). Everything is loaded on demand; Refresh fetches it again.
export function setupPokemonHunt({getAccount, rpc, notify, loadCatalogue = async () => ({sets: []})}) {
  const $ = id => document.getElementById(id);
  let account = null, lists = [], selected = new Set(), hunt = null, inbox = {items: []}, active = false, busy = false, loaded = false, generation = 0, limit = 60, groups = new Map(), found = null;
  const accountKey = value => value?.userId || '';
  let chosenSets = new Set(), catalogueSets = [], availableSets = [], step = 'sets';
  const eraOpen = new Map();
  const cloud = () => !!account && !!account.userId;
  const online = () => navigator.onLine !== false;
  const current = token => generation === token;
  const status = message => { $('pokemonHuntStatus').textContent = message; };
  const listOf = id => lists.find(list => list.id === id);
  const isOwner = match => listOf(match.listId)?.permission === 'owner';
  const matchKey = match => `${match.wantId}|${match.listId}`;
  const slots = setupLinkedHunt({rpc, notify, online, panelId: 'pokemonHuntSlots', changed: () => refresh(true)});
  const listSelect = createMultiSelect($('pokemonHuntLists'), {label: 'Hunting in', noun: 'wishlists', onChange: ids => {
    selected = ids; try { localStorage.setItem(SELECTION_KEY(account.userId), JSON.stringify([...selected])); } catch { /* not remembered */ }
    refresh(true);
  }});
  const dialog = makeDialog('hunt-found-dialog', 'Got it'); wireClose(dialog);

  function renderInbox() {
    const holder = $('pokemonHuntInbox'), items = inbox.items || [];
    holder.hidden = !items.length;
    holder.innerHTML = items.length ? `<h3>Found cards · ${items.length}</h3>` + items.map(item => item.kind === 'received'
      ? `<article class="lorcana-find" data-find="${esc(item.id)}"><span class="slot-art">${image(item.image)}</span><div class="lorcana-find-text"><strong>${esc(item.cardName)}</strong><small>${esc(item.setName)} · ${esc(item.number)}</small><p>${esc(item.finderName)} found this for ${esc(item.listName)} (${esc(item.targetLabel)}).${item.note ? ` “${esc(item.note)}”` : ''}</p></div><div class="button-row"><button class="primary" type="button" data-action="accept"${busy ? ' disabled' : ''}>Accept</button><button class="secondary" type="button" data-action="decline"${busy ? ' disabled' : ''}>Decline</button></div></article>`
      : `<article class="lorcana-find" data-find="${esc(item.id)}"><span class="slot-art">${image(item.image)}</span><div class="lorcana-find-text"><strong>${esc(item.cardName)}</strong><p>${item.status === 'accepted' ? 'Accepted' : 'Declined'} by ${esc(item.reviewerName || 'an owner')}${item.feedback ? ` — “${esc(item.feedback)}”` : ''}</p></div><div class="button-row"><button class="secondary" type="button" data-action="seen"${busy ? ' disabled' : ''}>Got it</button></div></article>`).join('') : '';
  }
  function fillSets() {
    const sets = new Map();
    for (const card of hunt?.cards.values() || []) {
      const metadata = catalogueSets.find(set => set.code === card.setCode || set.id === card.setCode);
      sets.set(card.setCode, {...metadata, id: metadata?.id || card.externalId?.replace(/-[^-]+$/, '') || card.setCode, code: card.setCode, name: card.setName});
    }
    availableSets = [...sets.values()];
    renderSets();
  }
  function selectedRows() {
    return hunt ? huntRows(hunt, {mode: $('pokemonHuntMode').value, query: $('pokemonHuntSearch').value}).filter(row => chosenSets.has(row.card.setCode)) : [];
  }
  function renderSets() {
    const query = $('pokemonHuntSetSearch').value;
    const series = groupSets(availableSets, query);
    $('pokemonHuntSetList').innerHTML = series.map((era, index) => {
      const all = groupSets(availableSets).find(item => item.id === era.id).sets;
      const count = all.filter(set => chosenSets.has(set.code)).length;
      return `<details class="era-group" data-era="${esc(era.id)}"${query || (eraOpen.get(era.id) ?? (index === 0 || count > 0)) ? ' open' : ''}><summary><span class="era-name">${esc(era.name)}</span><span class="era-summary">${count ? `${count} selected · ` : ''}${all.length} sets</span></summary><label class="series-selection"><input type="checkbox" data-series="${esc(era.id)}"${count === all.length ? ' checked' : ''}> Select entire ${esc(era.name)} series</label><div class="era-setgrid">${era.sets.map(set => `<button type="button" class="set" data-set="${esc(set.code)}" aria-pressed="${chosenSets.has(set.code)}">${set.symbol ? image(set.symbol) : '<span class="pill">TCG</span>'}<span class="set-text"><b>${esc(set.code)}</b>${esc(set.name)}</span></button>`).join('')}</div></details>`;
    }).join('') || `<div class="empty">${query ? 'No sets match your search.' : 'No sets to hunt in the selected wishlists.'}</div>`;
    const count = availableSets.filter(set => chosenSets.has(set.code)).length;
    $('pokemonHuntSelectedSets').innerHTML = availableSets.filter(set => chosenSets.has(set.code)).map(set => `<button type="button" class="chip" data-set="${esc(set.code)}" aria-label="Remove ${esc(set.name)}">${esc(set.name)} ×</button>`).join('');
    const cards = hunt ? groupHuntRows(huntRows(hunt).filter(row => chosenSets.has(row.card.setCode))).length : 0;
    $('pokemonHuntSetSummary').textContent = `${count} sets selected · ${cards} cards`;
    $('pokemonHuntViewCards').textContent = `View ${cards} cards →`;
    $('pokemonHuntViewCards').disabled = !count || busy;
    $('pokemonHuntSetsPanel').hidden = step !== 'sets';
    $('pokemonHuntCardsPanel').hidden = step !== 'cards';
    $('pokemonHuntResultSets').textContent = `${count} sets selected`;
  }
  const matchLine = match => `<div class="lorcana-hunt-match"><span class="lorcana-mode ${esc(match.mode)}">${esc(MODE_LABEL[match.mode] || match.mode)}${match.mode === 'collect' ? '' : ` ×${match.remaining}`}</span><span class="meta">${[selected.size > 1 ? (listOf(match.listId)?.name || 'Wishlist') : '', match.finish ? finishText(match.finish) : ''].filter(Boolean).join(' · ')}</span></div>`;
  const finishOptions = (card, match) => match.finish ? [match.finish] : (card.finishes?.length ? card.finishes : ['normal']);
  const groupAction = group => group.blocks.some(entry => entry.matches.some(isOwner)) ? 'found' : 'report';
  const actionLabel = action => action === 'found' ? 'Got it' : 'I found one';

  function renderGrid() {
    const grid = $('pokemonHuntGrid');
    if (!cloud()) { grid.innerHTML = '<div class="empty">Sign in under Profile to hunt for the cards on your Pokémon wishlists.</div>'; $('pokemonHuntMore').hidden = true; return; }
    if (!hunt) { grid.innerHTML = ''; $('pokemonHuntMore').hidden = true; return; }
    const rows = groupHuntRows(selectedRows());
    groups = new Map(rows.map(group => [group.key, group]));
    $('pokemonHuntResults').textContent = `${rows.length} cards to look for${hunt.complete ? '' : ' (showing the first batch; narrow the wishlists to see the rest)'}`;
    grid.innerHTML = rows.slice(0, limit).map(group => {
      const {card, blocks} = group, action = groupAction(group), seen = new Map();
      for (const entry of blocks) for (const match of entry.matches) if (!seen.has(matchKey(match))) seen.set(matchKey(match), match);
      return `<article class="card lorcana-hunt-card" data-group="${esc(group.key)}"><div class="card-art">${image(card.image)}${blocks.length > 1 ? `<span class="card-badges"><span class="version-badge" title="Printings with the same art">${blocks.length} versions</span></span>` : ''}</div>
<h3>${esc(card.name)}</h3><p class="meta">${esc(card.setCode)} · ${esc(card.number)}${card.rarity ? ' · ' + esc(card.rarity) : ''}</p>${[...seen.values()].map(matchLine).join('')}
<div class="lorcana-hunt-actions"><button class="${action === 'found' ? 'primary' : 'secondary'}" type="button" data-action="${action}"${busy || !online() ? ' disabled' : ''}>${actionLabel(action)}</button></div></article>`;
    }).join('') || `<div class="empty">${selected.size ? 'Nothing to look for right now. Add wants to your wishlists, or everything is already in your collections.' : 'Choose at least one wishlist.'}</div>`;
    $('pokemonHuntMore').hidden = rows.length <= limit;
  }
  function render() {
    $('pokemonHuntRefresh').disabled = !cloud() || !online() || busy;
    listSelect.setOptions(lists.map(list => ({id: list.id, label: list.name, detail: list.permission === 'owner' ? 'Owner' : 'View only'})), selected);
    renderInbox(); fillSets(); renderGrid();
  }

  async function refresh(keepSelection = false) {
    if (!active) return;
    const token = ++generation;
    if (!cloud()) { lists = []; hunt = null; inbox = {items: []}; loaded = false; slots.reset(); render(); status('Sign in under Profile to hunt.'); return; }
    if (!online()) { render(); status('Connect to hunt.'); return; }
    busy = true; render(); status('Searching your wishlists…');
    try {
      if (!keepSelection || !lists.length) {
        try { await rpc('accounts_claim_invites', {}); } catch { /* the lists below still load */ }
        lists = (await rpc('wishlist_list_mine', {p_game: 'pokemon'})).map(normalizeList); if (!current(token)) return;
        let saved = null; try { saved = JSON.parse(localStorage.getItem(SELECTION_KEY(account.userId)) || 'null'); } catch { /* all lists */ }
        selected = new Set(lists.filter(list => !Array.isArray(saved) || saved.includes(list.id)).map(list => list.id));
      }
      const ids = [...selected];
      const [result, finds, catalogue] = await Promise.all([ids.length ? loadHunt(rpc, ids) : {cards: new Map(), matches: [], complete: true}, rpc('wishlist_find_inbox', {p_game: 'pokemon'}), loadCatalogue().catch(() => ({sets: []}))]);
      if (!current(token)) return;
      hunt = result; catalogueSets = catalogue.sets || []; inbox = {items: finds.items || []};
      slots.show(lists.filter(list => selected.has(list.id)));
      loaded = true; status(lists.length ? '' : 'There is no Pokémon wishlist yet. Each collection gets one when the per-game update is applied.');
    } catch (error) { if (current(token)) { loaded = false; status(`Could not load Hunt. ${friendlyError(error)}`); } }
    finally { if (current(token)) { busy = false; limit = 60; render(); } }
  }
  async function act(work, done) {
    if (busy) return; busy = true; render();
    try { const message = await work(); busy = false; await refresh(true); status(typeof message === 'string' && message ? message : done); }
    catch (error) { busy = false; render(); status(friendlyError(error)); }
  }
  function record(match, card, finish) {
    if (isOwner(match)) act(async () => { const result = await foundOperation(rpc, match, card.id, finish); return result.addedToCollection ? `Added ${card.name} to your collection.` : `Recorded ${card.name}.`; }, `Recorded ${card.name}.`);
    else act(() => reportFind(rpc, match, card.id), `The owners were told you found ${card.name}.`);
  }

  // A card with several printings, wants or finishes asks which one was found; a clear case is recorded straight away.
  function foundChoice() {
    const block = found.group.blocks.find(entry => entry.card.id === found.cardId) || found.group.blocks[0];
    const match = block.matches.find(item => matchKey(item) === found.matchKey) || block.matches[0], options = finishOptions(block.card, match);
    return {block, match, options, finish: options.includes(found.finish) ? found.finish : options[0] || null};
  }
  function renderFound() {
    const {block, match, options, finish} = foundChoice(), {group} = found;
    dialog.innerHTML = `<div class="dialog-heading"><div><p class="eyebrow">Hunt</p><h2>${esc(group.card.name)}</h2></div>${closeButton}</div><form class="deck-wishlist" data-found-form>
${group.blocks.length > 1 ? `<label>Which version did you get?</label><div class="hunt-versions" role="radiogroup">${group.blocks.map(entry => `<label class="hunt-version"><input type="radio" name="foundVersion" value="${esc(entry.card.id)}"${entry.card.id === block.card.id ? ' checked' : ''}>${image(entry.card.image)}<span><strong>${esc(entry.card.setName)}</strong><small>${esc(entry.card.number)}${entry.card.rarity ? ' · ' + esc(entry.card.rarity) : ''}</small></span></label>`).join('')}</div>` : ''}
${options.length > 1 ? `<label for="foundFinish">Finish</label><select id="foundFinish">${options.map(option => `<option value="${esc(option)}"${option === finish ? ' selected' : ''}>${esc(finishText(option))}</option>`).join('')}</select>` : ''}
${block.matches.length > 1 ? `<label for="foundWant">Counts for</label><select id="foundWant">${block.matches.map(item => `<option value="${esc(matchKey(item))}"${matchKey(item) === matchKey(match) ? ' selected' : ''}>${esc(listOf(item.listId)?.name || 'Wishlist')} · ${esc(MODE_LABEL[item.mode] || item.mode)}${item.mode === 'collect' ? '' : ` ×${item.remaining}`}</option>`).join('')}</select>` : ''}
<div class="button-row"><button class="primary" type="submit"${busy || !online() ? ' disabled' : ''}>${actionLabel(isOwner(match) ? 'found' : 'report')}</button><button class="secondary" type="button" data-ws-close>Cancel</button></div></form>`;
  }
  dialog.addEventListener('change', event => {
    if (!found) return;
    if (event.target.name === 'foundVersion') { found.cardId = event.target.value; found.matchKey = null; found.finish = null; }
    else if (event.target.id === 'foundWant') { found.matchKey = event.target.value; found.finish = null; }
    else if (event.target.id === 'foundFinish') { found.finish = event.target.value; return; }
    renderFound();
  });
  dialog.addEventListener('submit', event => {
    event.preventDefault(); if (!found) return;
    const {block, match, options, finish} = foundChoice(); dialog.close(); found = null;
    record(match, block.card, options.length > 1 ? finish : match.finish || null);
  });
  dialog.addEventListener('close', () => { found = null; });

  $('pokemonHuntGrid').addEventListener('click', event => {
    const button = event.target.closest('[data-action]'); if (!button) return;
    const group = groups.get(button.closest('[data-group]')?.dataset.group); if (!group) return;
    const [only] = group.blocks;
    if (group.blocks.length === 1 && only.matches.length === 1 && finishOptions(only.card, only.matches[0]).length <= 1) { record(only.matches[0], only.card, only.matches[0].finish || null); return; }
    found = {group, cardId: only.card.id, matchKey: null, finish: null}; renderFound(); dialog.showModal();
  });
  $('pokemonHuntInbox').addEventListener('click', event => {
    const button = event.target.closest('[data-action]'), id = button?.closest('[data-find]')?.dataset.find; if (!id) return;
    const decide = decision => act(() => rpc('wishlist_review_find', {p_id: id, p_decision: decision, p_feedback: ''}), decision === 'accepted' ? 'Accepted. The card was added to the collection where possible.' : 'Declined.');
    if (button.dataset.action === 'accept') decide('accepted'); else if (button.dataset.action === 'decline') decide('declined');
    else if (button.dataset.action === 'seen') act(() => rpc('wishlist_read_find_feedback', {p_id: id}), '');
  });
  $('pokemonHuntRefresh').onclick = () => refresh();
  for (const id of ['pokemonHuntSearch', 'pokemonHuntMode']) $(id).addEventListener(id === 'pokemonHuntSearch' ? 'input' : 'change', () => { limit = 60; renderGrid(); });
  const rememberEras = () => { if (!$('pokemonHuntSetSearch').value) for (const element of $('pokemonHuntSetList').querySelectorAll('details[data-era]')) eraOpen.set(element.dataset.era, element.open); };
  const toggleSet = event => {
    const button = event.target.closest('[data-set]'); if (!button) return;
    rememberEras(); const code = button.dataset.set;
    if (chosenSets.has(code)) chosenSets.delete(code); else chosenSets.add(code);
    limit = 60; renderSets(); renderGrid();
  };
  $('pokemonHuntSetList').addEventListener('click', toggleSet);
  $('pokemonHuntSelectedSets').addEventListener('click', toggleSet);
  $('pokemonHuntSetList').addEventListener('change', event => {
    const box = event.target.closest('[data-series]'); if (!box) return;
    rememberEras();
    for (const set of groupSets(availableSets).find(era => era.id === box.dataset.series)?.sets || []) {
      if (box.checked) chosenSets.add(set.code); else chosenSets.delete(set.code);
    }
    limit = 60; renderSets(); renderGrid();
  });
  $('pokemonHuntSetSearch').addEventListener('input', renderSets);
  $('pokemonHuntClearSets').onclick = () => { chosenSets.clear(); limit = 60; renderSets(); renderGrid(); };
  $('pokemonHuntViewCards').onclick = () => { if ($('pokemonHuntViewCards').disabled) return; rememberEras(); step = 'cards'; renderSets(); renderGrid(); $('pokemonHuntBackToSets').focus(); };
  $('pokemonHuntBackToSets').onclick = () => { step = 'sets'; renderSets(); $('pokemonHuntSetSearch').focus(); };
  $('pokemonHuntMore').onclick = () => { limit += 60; renderGrid(); };
  autoLoadMore($('pokemonHuntMore'), () => { limit += 60; renderGrid(); });
  window.addEventListener('online', () => { if (active && !loaded) refresh(); });
  window.addEventListener('offline', () => { if (active) { render(); status('Offline. Connect to hunt.'); } });

  function contextChanged() {
    const next = getAccount();
    if (accountKey(next) === accountKey(account)) { account = next; return false; }
    account = next; lists = []; selected = new Set(); chosenSets = new Set(); step = 'sets'; eraOpen.clear(); hunt = null; inbox = {items: []}; loaded = false; generation++; busy = false; slots.reset(); render();
    if (active) { refresh(); return true; }
    return false;
  }
  function setActive(value) { active = value; const started = contextChanged(); if (active && !started) refresh(); }
  return {contextChanged, setActive};
}
