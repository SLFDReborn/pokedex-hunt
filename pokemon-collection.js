import {renderCollectionPicker,setupCollectionSharing} from './collection-sharing.js?v=0.27.0';
import {pokemonCardTile} from './pokemon-tile.js?v=0.27.0';
import {setupLorcanaViews} from './lorcana-views.js?v=0.27.0';
import {setupPokemonSpecies} from './pokemon-species.js?v=0.27.0';
import {setupPokemonDecks} from './pokemon-decks.js?v=0.27.0';
import {storeCollections,readCollections,chooseCollection,selectedCollectionKey,collectionsOfGame} from './lorcana-collections.js?v=0.27.0';
import {setupWorkspace} from './workspace.js?v=0.27.0';
import {friendlyError} from './workspace-core.js?v=0.27.0';
import {resolveDexRows} from './dextcg-core.js?v=0.27.0';
import {collectionCard,ownedCopies,finishLabel,planOwned,dexCandidates,backupCandidates,backupKey,decodeBackup,encodeBackup,exportCollectionCsv,exportImportReport,missingSets,missingLanguages,skipReasons,isIdleRow,cardFacts,mergeIndexes} from './pokemon-collection-core.js?v=0.27.0';
import {createMultiSelect} from './multiselect.js?v=0.27.0';
import {energyIcon} from './card-filters.js?v=0.27.0';
import {autoLoadMore} from './auto-more.js?v=0.27.0';
import {largeImageUrl} from './catalog-images.js?v=0.27.0';

const PAGE = 48, EXPORT_PAGE = 500, SAVE_CHUNK = 5000, ROWS_SHOWN = 1000, MAX_ROWS = 200000, MAX_JSON_BYTES = 40 * 1024 * 1024;
const OWNERSHIP_TEXT = {owned: 'owned', all: 'in the catalogue', missing: 'not owned yet'};
const LANGUAGE_KEY = 'dex-hunt-pokemon-collection-language-v2';

// getAccount() returns {local:true} without Supabase, {userId} when signed in, or null. Pokémon collections live in the database, so
// they need an account. `catalogue` supplies the shared Pokémon catalogue: {index(language), searchCards(query, offset, limit, language),
// cardsByExternalIds(ids, language), languages(), languageName(code)}. Collections hold cards of every language and the screen shows them all
// unless one language is chosen. The same screen serves the Database tab (every card, owned ones in colour) and the Collection tab (owned cards only).
// cardDetail opens the shared card popup; wishlist supplies the "Add to list" action: {load(), add(listId, mode, card)}.
// Unlike Lorcana, the Pokémon catalogue is too large to download whole: the database filters and pages the cards against the collection.
export function setupPokemonCollection({getAccount, rpc, notify, catalogue, cardDetail = null, wishlist = null, features = null, onRoute = () => {}}) {
  const $ = id => document.getElementById(id);
  const feature = () => features?.get() || {reservations: false, perGameCollections: false};
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  let account = null, collections = [], selectedId = null, context = null, index = null, generation = 0, searchToken = 0, loading = false, active = false, loaded = false, searchTimer = null, mode = 'database';
  let language = '', languages = ['en'];
  try { language = localStorage.getItem(LANGUAGE_KEY) || ''; } catch { /* all languages */ }
  let page = {cards: [], total: 0, summary: {copies: 0, cards: 0}, ownership: 'all'};
  let imp = null;
  let typeSelected = new Set(), raritySelected = new Set();
  const typeSelect = createMultiSelect($('pcolType'), {label: 'Energy', noun: 'energy types', filter: true, onChange: ids => { typeSelected = ids; research(); }});
  const raritySelect = createMultiSelect($('pcolRarity'), {label: 'Rarity', noun: 'rarities', filter: true, onChange: ids => { raritySelected = ids; research(); }});
  const languageName = code => catalogue.languageName?.(code) || code;
  const accountKey = value => value?.local ? 'local' : value?.userId || '';
  const cloud = () => !!account && !account.local;
  const online = () => navigator.onLine !== false;
  const selected = () => collections.find(c => c.id === selectedId) || null;
  const editable = () => !!context && context.permission === 'owner' && online() && !loading;
  const status = message => { $('pcolStatus').textContent = message; };
  const download = (value, name, type) => { const url = URL.createObjectURL(new Blob([value], {type})), a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
  const deriveContext = () => { const c = selected(); return cloud() && c ? {key: account.userId + ':' + c.id, collectionId: c.id, name: c.name, permission: c.permission} : null; };
  const rememberCollections = () => { try { storeCollections(localStorage, account.userId, collections); } catch { /* the list still works without an offline copy */ } };
  const renderPicker = () => renderCollectionPicker('pcol', {collections, selectedId, signedIn: cloud(), busy: loading || !!imp?.busy, online: online()});

  // Every card shown anywhere (the cards grid, a species page, a deck) is one shared object, so editing copies in the card popup updates them all.
  const known = new Map();
  function register(card) {
    const have = known.get(card.uuid);
    if (!have) { known.set(card.uuid, card); return card; }
    if (!have.saving) Object.assign(have, card);
    return have;
  }
  async function ensureCards(ids) {
    const wanted = [...new Set(ids)].filter(id => !known.has(id)), ctx = context;
    for (let at = 0; at < wanted.length; at += 120) {
      const result = await rpc('collection_cards', {p_collection_id: ctx.collectionId, p_card_ids: wanted.slice(at, at + 120)});
      if (ctx !== context) return;
      for (const raw of result.cards || []) register(collectionCard(raw));
    }
  }
  async function searchAll(query) {
    const result = await rpc('collection_search', {p_collection_id: context.collectionId, p_game: 'pokemon', p_language: language || null, p_ownership: 'all', p_query: query, p_set_ids: null,
      p_number: '', p_trait_ids: null, p_any_trait_ids: null, p_rarity_tiers: null, p_limit: 24, p_offset: 0});
    return (result.cards || []).map(raw => register(collectionCard(raw)));
  }
  const ready = () => cloud() && !!context && loaded && online();
  const subMessage = () => !account ? 'Sign in under Profile to browse and collect Pokémon cards.' : !cloud() ? 'Pokémon cards are stored in your account. Sign in under Profile to use them.'
    : !context ? (collections.length ? 'Choose a collection under Manage…' : 'Create your first collection under Manage… to get started.') : !online() ? 'Connect to open this view.' : loading || !loaded ? 'Loading…' : '';
  // The Cards, Decks and Characters views of both tabs: Database shows everything, Collection what the collection holds.
  const views = setupLorcanaViews({changed: () => { render(); onRoute(); }, attribute: 'data-pcol-sub', panels: {cards: 'pcolCardsPanel', decks: 'pcolDecksPanel', groups: 'pcolGroupsPanel', binders: 'pcolBindersPanel', wishlist: 'pcolWishlistPanel'},
    allowed: (viewMode, sub) => ['cards', 'decks', 'characters', ...(viewMode === 'collection' ? ['binders', 'wishlist'] : [])].includes(sub), groupSubs: ['characters']});
  const workspace = setupWorkspace({game: 'pokemon', rpc, notify, online, views, collection: selected, features: feature, languages: () => languages, canEditDecks: () => editable(),
    message: () => !account ? 'Sign in under Profile to open your collections.' : !cloud() ? 'Collections need an account. Sign in under Profile.' : !context ? (collections.length ? 'Choose a collection under Manage…' : 'Create your first collection under Manage… to get started.') : loading || !loaded ? 'Loading…' : '',
    panels: {binders: 'pcolBindersPanel', wishlist: 'pcolWishlistPanel'}});
  const resetViews = () => { known.clear(); species.reset(); decks.reset(); workspace.reset(); };
  const subHost = {views, rpc, ready, message: subMessage, collectionId: () => context?.collectionId, collectionName: () => context?.name || 'this collection', language: () => language,
    multiLanguage: () => languages.length > 1, register, ensureCards, online, openCard: uuid => openCard(uuid), reservations: workspace.reservations};
  const species = setupPokemonSpecies(subHost);
  const decks = setupPokemonDecks({...subHost, cards: known, canEdit: () => editable(), search: searchAll, notify, download: (text, name) => download(text, name, 'text/plain;charset=utf-8')});

  function fillLanguages() {
    $('pcolLanguage').innerHTML = '<option value="">All languages</option>' + languages.map(code => `<option value="${esc(code)}"${code === language ? ' selected' : ''}>${esc(languageName(code))}</option>`).join('');
    $('pcolLanguage').value = language;
    $('pcolLanguage').hidden = languages.length < 2;
  }
  async function loadLanguages() {
    try { languages = (await catalogue.languages()).filter(Boolean); } catch { /* the catalogue index below reports real problems */ }
    if (!languages.length) languages = ['en'];
    if (language && !languages.includes(language)) language = '';
    fillLanguages();
  }
  // The filters (sets, rarities, card and energy types) of one language, or of every language when none is chosen.
  async function loadIndex() {
    const codes = language ? [language] : languages;
    return mergeIndexes(await Promise.all(codes.map(async code => ({...(await catalogue.index(code)), language: code}))), languageName);
  }

  function fillFilters(data) {
    const keep = [$('pcolSet').value, $('pcolKind').value];
    $('pcolSet').innerHTML = '<option value="">All sets</option>' + data.sets.map(set => `<option value="${esc(set.uuid)}">${esc(set.label)}</option>`).join('');
    $('pcolKind').innerHTML = '<option value="">Any card type</option>' + data.cardKinds.map(kind => `<option value="${esc(kind.code)}">${esc(kind.label)}</option>`).join('');
    for (const [id, value] of [['pcolSet', keep[0]], ['pcolKind', keep[1]]]) if ([...$(id).innerHTML.matchAll(/value="([^"]*)"/g)].some(match => match[1] === value)) $(id).value = value;
    // Multiselects: the choice is kept when it is still on offer (other languages offer other rarities).
    const types = (data.cardTypes || []).map(type => ({id: String(type.id), label: type.label, icon: energyIcon(type.label)})), tiers = data.rarityTiers.map(tier => ({id: tier.code, label: tier.label}));
    typeSelected = new Set([...typeSelected].filter(id => types.some(type => type.id === id)));
    raritySelected = new Set([...raritySelected].filter(id => tiers.some(tier => tier.id === id)));
    typeSelect.setOptions(types, typeSelected); raritySelect.setOptions(tiers, raritySelected);
  }
  const ownershipFilter = () => mode === 'collection' ? 'owned' : ($('pcolFilter').value || 'all');
  const clearGrid = message => { $('pcolGrid').innerHTML = `<div class="empty">${message}</div>`; $('pcolResults').textContent = ''; $('pcolMore').hidden = true; };
  function renderCards() {
    const busy = loading || !!imp?.busy;
    $('pcolManage').disabled = !cloud();
    $('pcolRefresh').disabled = busy || !cloud();
    $('pcolImport').disabled = !editable() || !index;
    $('pcolExport').disabled = !context || !online() || busy;
    $('pcolBackup').disabled = !context || !online() || busy;
    $('pcolName').textContent = context?.name || 'No collection';
    $('pcolSummary').textContent = context && loaded ? `${page.summary.copies} copies · ${page.summary.cards} cards` : '';
    if (!account) { clearGrid('Sign in under Profile to browse and collect Pokémon cards.'); return; }
    if (!cloud()) { clearGrid('Pokémon cards are stored in your account. Sign in under Profile to use them.'); return; }
    if (!context) { clearGrid(collections.length ? 'Choose a collection under Manage…' : 'Create your first collection under Manage… to browse and collect cards.'); return; }
    if (!loaded) { clearGrid(loading ? 'Loading…' : 'Connect to browse the Pokémon cards.'); return; }
    const multiLanguage = languages.length > 1;
    $('pcolResults').textContent = `${page.total} cards ${OWNERSHIP_TEXT[page.ownership]}${page.total > page.cards.length ? ` · showing ${page.cards.length}` : ''}`;
    $('pcolGrid').innerHTML = page.cards.map(card => pokemonCardTile(card, {multiLanguage})).join('') || `<div class="empty">${mode === 'collection' ? 'No owned cards match these filters. Open a card in the Database tab to add copies.' : 'No cards match these filters.'}</div>`;
    $('pcolMore').hidden = page.cards.length >= page.total;
  }
  // The cards panel and the Characters and Decks views all follow the same collection; each draws only while its own view is open.
  function render() { renderCards(); views.render(); species.render(); decks.render(); workspace.render(); }

  async function loadCollections(acct) {
    let list;
    if (online()) {
      // Accept pending invitations first so a freshly shared collection shows up immediately.
      try { await rpc('collection_claim_invites', {}); } catch { /* the list below still loads */ }
      await features?.ensure(acct.userId);
      list = await rpc('collection_list_mine', {});
      try { list = storeCollections(localStorage, acct.userId, list); } catch { notify('Collections loaded, but this browser could not save an offline copy.', true); }
    } else list = readCollections(localStorage, acct.userId) || [];
    collections = collectionsOfGame(list, 'pokemon');
    let remembered = null; try { remembered = localStorage.getItem(selectedCollectionKey(acct.userId)); } catch { /* no remembered choice */ }
    selectedId = chooseCollection(collections, remembered)?.id || null;
  }

  function searchArguments(offset) {
    const setUuid = $('pcolSet').value, kindCode = $('pcolKind').value;
    const kind = kindCode ? index.cardKinds.find(candidate => candidate.code === kindCode) : null;
    return {p_collection_id: context.collectionId, p_game: 'pokemon', p_language: language || null, p_ownership: ownershipFilter(), p_query: $('pcolSearch').value.trim(),
      p_set_ids: setUuid ? [setUuid] : null, p_number: $('pcolNumber').value.trim(), p_trait_ids: kind ? [kind.id] : null, p_any_trait_ids: typeSelected.size ? [...typeSelected].map(Number) : null,
      p_rarity_tiers: raritySelected.size ? [...raritySelected] : null, p_limit: PAGE, p_offset: offset};
  }  // Each search replaces the page unless it asks for more; answers that arrive after a newer search or a collection change are dropped.
  async function runSearch(reset = true) {
    if (!context || !cloud() || !index) return;
    if (!online()) { loaded = false; render(); status('Offline. Connect to browse your Pokémon collection.'); return; }
    const token = ++searchToken, ctx = context, offset = reset ? 0 : page.cards.length, args = searchArguments(offset);
    try {
      const result = await rpc('collection_search', args);
      if (token !== searchToken || ctx !== context) return;
      const cards = (result.cards || []).map(raw => register(collectionCard(raw)));
      page = {cards: reset ? cards : [...page.cards, ...cards], total: Number(result.total) || 0, ownership: args.p_ownership,
        summary: {copies: Number(result.summary?.copies) || 0, cards: Number(result.summary?.cards) || 0}};
      loaded = true;
      status(ctx.permission === 'owner' ? '' : 'View only · the owners of this collection edit it.');
    } catch (error) { if (token === searchToken) { loaded = false; status(`Could not load cards. ${error.message}`); } }
    finally { if (token === searchToken) render(); }
  }

  async function refresh() {
    if (!active) return;
    const acct = account, token = ++generation;
    closeImport(); resetViews(); loading = true; render(); renderPicker();
    status('Loading your collection…');
    try {
      if (!acct) { context = null; status('Sign in under Profile to open your Pokémon collections.'); return; }
      if (acct.local) { context = null; status('Pokémon collections need an account. Sign in under Profile.'); return; }
      await loadCollections(acct); if (token !== generation) return;
      context = deriveContext(); renderPicker();
      if (!context) { page = {cards: [], total: 0, summary: {copies: 0, cards: 0}, ownership: 'all'}; loaded = false; status(''); return; }
      if (online()) { await loadLanguages(); if (token !== generation) return; index = await loadIndex(); if (token !== generation) return; fillFilters(index); }
      else if (!index) { status('Connect once to load the Pokémon catalogue.'); return; }
      await runSearch(true);
    } catch (error) { if (token === generation) { loaded = false; status(`Could not load your collection. ${error.message}`); } }
    finally { if (token === generation) { loading = false; render(); renderPicker(); } }
  }

  async function selectCollection(id) {
    if (!cloud() || !collections.some(c => c.id === id)) return;
    selectedId = id; try { localStorage.setItem(selectedCollectionKey(account.userId), id); } catch { /* the choice is just not remembered */ }
    closeImport(); resetViews(); context = deriveContext(); loaded = false; page = {cards: [], total: 0, summary: {copies: 0, cards: 0}, ownership: page.ownership};
    loading = true; render(); renderPicker(); status('Loading cards…');
    const token = ++generation;
    try { await runSearch(true); } finally { if (token === generation) { loading = false; render(); renderPicker(); } }
  }

  setupCollectionSharing('pcol', {rpc, host: {
    userId: () => account?.userId || null, selectedId: () => selectedId, selected, select: selectCollection,
    createArgs: name => feature().perGameCollections ? {p_name: name, p_game: 'pokemon'} : {p_name: name},
    created: async created => { collections = [...collections, {id: created.id, name: created.name, permission: 'owner', revision: 0, gameId: created.gameId || null, wishlistId: created.wishlistId || null}]; rememberCollections(); await selectCollection(created.id); },
    renamed: name => { const c = selected(); if (!c) return; c.name = name; rememberCollections(); context = deriveContext(); renderPicker(); render(); },
    accessChanged: async () => { if (online() && cloud()) { collections = collectionsOfGame(await rpc('collection_list_mine', {}), 'pokemon'); rememberCollections(); if (!selected()) selectedId = null; context = deriveContext(); render(); renderPicker(); } }
  }});

  // ---- filters
  const research = () => { clearTimeout(searchTimer); if (context && index) runSearch(true); };
  // Sets, rarities and card types differ per language, so switching language reloads the filters and starts a fresh search.
  $('pcolLanguage').addEventListener('change', async () => {
    const next = $('pcolLanguage').value || ''; if (next === language || !context) return;
    const token = ++generation; language = next; species.reset();
    try { localStorage.setItem(LANGUAGE_KEY, language); } catch { /* the choice is just not remembered */ }
    $('pcolSet').value = ''; loading = true; loaded = false; render(); status(`Loading ${language ? languageName(language) : 'all'} cards…`);
    try { index = await loadIndex(); if (token !== generation) return; fillFilters(index); await runSearch(true); }
    catch (error) { if (token === generation) status(`Could not load these cards. ${error.message}`); }
    finally { if (token === generation) { loading = false; render(); renderPicker(); } }
  });
  $('pcolSearch').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(research, 300); });
  $('pcolNumber').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(research, 300); });
  for (const id of ['pcolSet', 'pcolKind', 'pcolFilter']) $(id).addEventListener('change', research);
  $('pcolMore').onclick = () => runSearch(false);
  autoLoadMore($('pcolMore'), () => runSearch(false));
  $('pcolRefresh').onclick = refresh;
  $('pcolManage').onclick = () => $('pcolManageDialog').showModal();
  // The Database tab shows every card; the Collection tab only the owned ones. Switching between them searches again with the other filter.
  function setMode(next) {
    if (mode === next) return;
    mode = next; views.setMode(next);
    if (active && context && index) runSearch(true); else render();
  }

  // ---- the card popup: owners change copies there, never in the grid
  const detailView = card => {
    const can = editable() && !card.saving;
    return {key: card.uuid, title: card.name, subtitle: `${card.setName}${card.setCode ? ' (' + card.setCode + ')' : ''} · ${card.number}`, image: largeImageUrl(card.image), imageFallback: card.image, facts: [...cardFacts(card, languageName), ...(card.reservedText ? [['Reserved', card.reservedText]] : [])],
      finishes: [...new Set([...card.finishes, ...Object.keys(card.owned)])].map(code => ({code, label: finishLabel(code), quantity: card.owned[code] || 0})),
      editable: can, saving: !!card.saving, note: card.error || (!context ? '' : context.permission !== 'owner' ? 'View only · the owners of this collection edit it.' : !online() ? 'Offline · connect to change copies.' : ''),
      adjust: (finish, delta) => adjust(card.uuid, finish, delta), remove: () => removeCopies(card.uuid),
      wishlist: wishlist ? {load: () => wishlist.load(), add: (listId, listMode) => wishlist.add(listId, listMode, card)} : null, onClose: pruneUnowned};
  };
  const refreshDetail = card => cardDetail?.update(detailView(card));
  // A card whose last copy was removed stays visible while its popup is open, then leaves the Collection tab.
  function pruneUnowned() {
    if (mode !== 'collection' || !loaded) return;
    const before = page.cards.length;
    page = {...page, cards: page.cards.filter(card => ownedCopies(card) > 0)};
    page.total = Math.max(0, page.total - (before - page.cards.length));
    render();
  }
  function openCard(uuid) {
    const card = known.get(uuid);
    if (card && cardDetail) {
      cardDetail.open(detailView(card));
      if (feature().reservations && context) workspace.availability(card.uuid).then(text => { if (text !== (card.reservedText || '')) { card.reservedText = text; refreshDetail(card); } });
    }
  }
  $('pcolGrid').addEventListener('click', event => { const tile = event.target.closest?.('[data-card]'); if (tile) openCard(tile.dataset.card); });
  $('pcolGrid').addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const tile = event.target.closest?.('[data-card]'); if (!tile) return;
    event.preventDefault(); openCard(tile.dataset.card);
  });

  // ---- editing copies: every change is an additive adjustment, so two people editing never overwrite each other
  async function adjust(cardId, finish, delta) {
    const card = known.get(cardId), ctx = context;
    if (!card || card.saving || !editable()) return false;
    const before = card.owned[finish] || 0, after = Math.min(9999, Math.max(0, before + delta));
    if (after === before) { render(); refreshDetail(card); return true; }
    card.saving = true; render(); refreshDetail(card);
    let saved = false;
    try {
      const result = await rpc('collection_adjust_item', {p_collection_id: ctx.collectionId, p_card_id: card.uuid, p_finish: finish, p_quantity_delta: after - before, p_operation_id: crypto.randomUUID()});
      if (ctx !== context) return false;
      const wasOwned = ownedCopies(card) > 0, quantity = Number(result?.quantity);
      if (quantity > 0) card.owned[finish] = quantity; else delete card.owned[finish];
      page.summary = {copies: Math.max(0, page.summary.copies + quantity - before), cards: Math.max(0, page.summary.cards + (ownedCopies(card) > 0 ? 1 : 0) - (wasOwned ? 1 : 0))};
      species.ownershipChanged(card, wasOwned, ownedCopies(card) > 0);
      status('Saved.'); card.error = ''; saved = true; workspace.invalidate();
    } catch (error) { const message = `Could not save. ${friendlyError(error)}`; status(message); card.error = message; }
    finally { card.saving = false; if (ctx === context) { render(); refreshDetail(card); } }
    return saved;
  }
  async function removeCopies(cardId) {
    const card = known.get(cardId); if (!card) return;
    for (const [finish, quantity] of Object.entries({...card.owned})) if (!await adjust(cardId, finish, -quantity)) break;
  }

  // ---- import: DexTCG CSV exports (copies owned) and this app's own backups
  const importDialog = () => $('pcolImportDialog');
  function closeImport() { imp = null; if (importDialog().open) importDialog().close(); $('pcolImportFiles').value = ''; $('pcolImportRows').replaceChildren(); }
  const importValid = () => !!imp && !!context && imp.context.key === context.key && editable();
  const importMode = () => $('pcolImportMode').value === 'add' ? 'add' : 'set';
  const importFinishMode = () => ['ignore', 'strict'].includes($('pcolImportFinish').value) ? $('pcolImportFinish').value : 'match';
  function renderImport() {
    const plan = imp?.plan;
    $('pcolImportPreview').disabled = !imp || imp.busy;
    $('pcolImportFiles').disabled = !imp || imp.busy;
    $('pcolImportApply').disabled = !plan || imp.busy || imp.applied || !plan.entries.length || !importValid();
    $('pcolImportReport').disabled = !plan;
    $('pcolImportCancel').disabled = !!imp?.busy;
    if (!plan) { $('pcolImportSummary').textContent = ''; $('pcolImportRows').replaceChildren(); return; }
    const c = plan.counts, gaps = missingSets(plan.rows), noLanguage = missingLanguages(plan.rows);
    const gapText = (gaps.length ? ` ${gaps.length} set${gaps.length === 1 ? ' is' : 's are'} not in the catalogue yet (${gaps.slice(0, 8).map(set => `${set.name}: ${set.rows}`).join(', ')}${gaps.length > 8 ? ', …' : ''}). A catalogue administrator can add them under Profile → Shared catalogue administration; then preview again.` : '')
      + (noLanguage.length ? ` No catalogue yet for ${noLanguage.map(entry => `${entry.locale} (${entry.rows} rows)`).join(', ')}: an administrator can import those languages under Profile → Shared catalogue administration.` : '');
    const why = skipReasons(plan.rows), whyText = why.length ? ` Not imported because: ${why.map(item => `${item.reason.replace(/\.$/, '')} (${item.count})`).join('; ')}.` : '';
    $('pcolImportSummary').textContent = `${plan.entries.length} card finishes to update · ${c.unchanged} already owned in this quantity · ${c.duplicate} repeated rows · ${c.problems} owned rows could not be imported · ${c.idle} rows without copies owned (nothing to import).${c.approximated ? ` ${c.approximated} rows use an approximated finish (see Result).` : ''} ${importMode() === 'add' ? 'Counts are added to the copies you own, so importing the same file twice adds them twice.' : 'Counts replace the owned quantity of the cards in the file; other cards stay as they are, and repeating the import changes nothing.'}${whyText}${gapText}`;
    $('pcolImportRows').innerHTML = importRowsHtml(plan.rows);
    $('pcolImportApply').textContent = `Import ${plan.entries.length} card finishes`;
  }
  // Big files produce tens of thousands of rows; the table shows the rows that need attention first and the first changes, and the report has every row.
  function importRowsHtml(allRows) {
    const problem = row => row.status === 'skipped' && !isIdleRow(row), rank = row => problem(row) ? 0 : isIdleRow(row) ? 5 : {duplicate: 1, ready: 2, unchanged: 3}[row.status] ?? 4;
    const sorted = allRows.length > ROWS_SHOWN ? [...allRows].sort((a, b) => rank(a) - rank(b)) : allRows;
    const html = sorted.slice(0, ROWS_SHOWN).map(row => `<tr><td>${esc(row.file)}${row.line ? ' · ' + row.line : ''}</td><td>${esc(row.name || '—')}${row.number ? ' #' + esc(row.number) : ''}</td><td>${esc(row.set || '—')}${row.language && row.language !== 'en' ? ' [' + esc(row.language) + ']' : ''}</td><td>${esc(row.variant || (row.finish ? finishLabel(row.finish) : '—'))}</td><td>${row.status === 'skipped' || row.status === 'duplicate' ? '—' : esc(row.before)}</td><td>${esc(row.quantity ?? '—')}</td><td>${row.status === 'ready' ? esc(row.after) : '—'}</td><td>${esc(row.status === 'ready' ? (row.approx ? 'Approximated: ' + row.approx : 'Ready') : row.reason)}</td></tr>`).join('');
    return allRows.length > ROWS_SHOWN ? html + `<tr><td colspan="8">Showing ${ROWS_SHOWN.toLocaleString('en')} of ${allRows.length.toLocaleString('en')} rows (skipped rows first). Download the report for every row.</td></tr>` : html;
  }
  const replan = () => { if (imp?.candidates) imp.plan = planOwned(imp.candidates, {existing: imp.existing, mode: importMode(), finishMode: importFinishMode()}); renderImport(); };
  $('pcolImport').onclick = () => {
    if (!editable()) { notify('Select a collection you own before importing cards.', true); return; }
    imp = {context, busy: false, applied: false, candidates: null, plan: null};
    $('pcolImportFiles').value = ''; $('pcolImportMode').value = 'set'; $('pcolImportFinish').value = 'match';
    $('pcolImportStatus').textContent = 'Choose DexTCG CSV exports or a TCG Hunt backup (.json), then preview. Nothing changes until you import.';
    $('pcolImportName').textContent = 'Import into: ' + context.name; renderImport(); importDialog().showModal();
  };
  async function loadSetCards(id, lang, current) {
    const cards = [];
    for (let offset = 0; ; offset += 500) {
      if (!current()) return [];
      const result = await catalogue.searchCards({p_pokemon: '', p_set_ids: [id], p_number: ''}, offset, 500, lang);
      cards.push(...result.cards);
      if (offset + result.cards.length >= result.total) return cards;
      if (!result.cards.length) throw Error('The catalogue changed during matching; preview again.');
    }
  }
  $('pcolImportPreview').onclick = async () => {
    if (!imp || imp.busy || !importValid()) return;
    const files = [...$('pcolImportFiles').files];
    if (!files.length) { $('pcolImportStatus').textContent = 'Choose at least one file.'; return; }
    if (files.length > 30) { $('pcolImportStatus').textContent = 'Choose at most 30 files at a time.'; return; }
    const state = imp, ctx = context, current = () => imp === state && importValid();
    state.busy = true; state.applied = false; state.candidates = null; state.plan = null; renderImport(); renderPicker();
    try {
      if (!online()) throw Error('Connect to match cards against the catalogue.');
      $('pcolImportStatus').textContent = 'Reading files, the catalogue and your collection…';
      const knownIndex = await catalogue.index('en'), catalogues = {}, snapshot = await rpc('collection_get', {p_collection_id: ctx.collectionId});
      for (const code of languages.filter(code => code !== 'en')) { try { catalogues[code] = await catalogue.index(code); } catch { /* rows in that language are reported as having no catalogue */ } }
      if (!Array.isArray(snapshot?.items)) throw Error('Invalid collection from the database.');
      if (!current()) return;
      state.existing = new Map(snapshot.items.filter(item => !item.game || item.game === 'pokemon').map(item => [`${item.cardId}|${item.finish}`, item.quantity]));
      state.revision = Number(snapshot.revision);
      const candidates = [], csv = files.filter(file => !/\.json$/i.test(file.name)), json = files.filter(file => /\.json$/i.test(file.name));
      if (csv.length) {
        const rows = await resolveDexRows(csv, {catalogue: knownIndex, catalogues, owned: true, current, progress: message => { if (current()) $('pcolImportStatus').textContent = message; }, loadSet: (id, lang) => loadSetCards(id, lang, current)});
        if (!rows) return;
        candidates.push(...dexCandidates(rows));
      }
      for (const file of json) {
        if (file.size > MAX_JSON_BYTES) { candidates.push({file: file.name, line: 0, quantity: 0, card: null, reason: 'Choose a file smaller than 40 MB.'}); continue; }
        let entries;
        try { entries = decodeBackup(JSON.parse(await file.text())); } catch (error) { candidates.push({file: file.name, line: 0, quantity: 0, card: null, reason: error.message}); continue; }
        const found = new Map(), byLanguage = new Map();
        for (const entry of entries) byLanguage.set(entry.language, [...new Set([...(byLanguage.get(entry.language) || []), entry.cardId])]);
        let looked = 0;
        for (const [lang, ids] of byLanguage) for (let i = 0; i < ids.length; i += 500) {
          if (!current()) return;
          $('pcolImportStatus').textContent = `Looking up cards from ${file.name}: ${looked.toLocaleString('en')} of ${entries.length.toLocaleString('en')} rows…`;
          for (const card of await catalogue.cardsByExternalIds(ids.slice(i, i + 500), lang)) found.set(backupKey(lang, card.id), card);
          looked += Math.min(500, ids.length - i);
        }
        candidates.push(...backupCandidates(entries, found).map(row => ({...row, file: file.name})));
      }
      if (!current()) return;
      if (candidates.length > MAX_ROWS) throw Error(`Choose files with at most ${MAX_ROWS.toLocaleString('en')} rows in total.`);
      state.candidates = candidates; replan();
      $('pcolImportStatus').textContent = state.plan.entries.length ? 'Preview ready. Review the skipped rows, then import. Nothing has been changed yet.' : 'Nothing to import: no row matched a card that would change your collection.';
    } catch (error) { if (imp === state) $('pcolImportStatus').textContent = error.message; }
    finally { if (imp === state) { state.busy = false; renderImport(); renderPicker(); } }
  };
  $('pcolImportFiles').onchange = () => { if (!imp) return; imp.candidates = null; imp.plan = null; imp.applied = false; renderImport(); $('pcolImportStatus').textContent = 'Files changed. Preview them before importing.'; };
  $('pcolImportMode').onchange = replan;
  $('pcolImportFinish').onchange = replan;
  $('pcolImportApply').onclick = async () => {
    if (!imp || imp.busy || imp.applied || !importValid() || !imp.plan?.entries.length) return;
    const state = imp, ctx = context, entries = imp.plan.entries;
    state.busy = true; renderImport(); renderPicker(); $('pcolImportStatus').textContent = 'Saving to the collection…';
    let done = 0, revision = state.revision;
    try {
      for (let i = 0; i < entries.length; i += SAVE_CHUNK) {
        $('pcolImportStatus').textContent = `Saving to the collection: ${i.toLocaleString('en')} of ${entries.length.toLocaleString('en')} card finishes…`;
        const chunk = entries.slice(i, i + SAVE_CHUNK);
        const result = await rpc('collection_set_items', {p_collection_id: ctx.collectionId, p_expected_revision: revision, p_operation_id: crypto.randomUUID(),
          p_items: chunk.map(entry => ({cardId: entry.cardId, finish: entry.finish, quantity: entry.quantity})), p_replace: false});
        revision = Number(result?.revision); done += chunk.length;
      }
      state.applied = true; state.revision = revision;
      $('pcolImportStatus').textContent = `Imported ${entries.length.toLocaleString('en')} card finishes into ${ctx.name}. Skipped rows were not added.`;
      if (imp === state && ctx === context) runSearch(true);
    } catch (error) {
      // Each block of 5,000 is saved on its own, so a failure part-way leaves the earlier blocks in place; a fresh preview recomputes what is still to do.
      const partial = done ? ` ${done.toLocaleString('en')} of ${entries.length.toLocaleString('en')} card finishes were already saved. Preview the files again to see what is left${importMode() === 'add' ? ' (in “add” mode, do not re-import without previewing first)' : ''}.` : '';
      if (imp === state) $('pcolImportStatus').textContent = (error.code === '40001' ? 'The collection changed while you were importing.' : `Import could not finish: ${friendlyError(error).replace(/\.$/, '')}.`) + partial + (error.code === '40001' && !partial ? ' Preview the files again.' : '');
      if (done && ctx === context) runSearch(true);
    } finally { if (imp === state) { state.busy = false; renderImport(); renderPicker(); } }
  };
  $('pcolImportReport').onclick = () => { if (imp?.plan) download(exportImportReport(imp.plan.rows), 'pokemon-import-report.csv', 'text/csv;charset=utf-8'); };
  $('pcolImportCancel').onclick = closeImport;
  importDialog().addEventListener('cancel', event => { if (imp?.busy) event.preventDefault(); });
  importDialog().addEventListener('close', () => { imp = null; });

  // ---- export: every owned card in every language, read page by page
  async function ownedCards() {
    const cards = [], ctx = context;
    for (let offset = 0; ; offset += EXPORT_PAGE) {
      const result = await rpc('collection_search', {p_collection_id: ctx.collectionId, p_game: 'pokemon', p_language: null, p_ownership: 'owned', p_query: '', p_set_ids: null,
        p_number: '', p_trait_ids: null, p_rarity_tiers: null, p_limit: EXPORT_PAGE, p_offset: offset});
      cards.push(...(result.cards || []).map(collectionCard));
      if (offset + (result.cards || []).length >= Number(result.total) || !(result.cards || []).length) break;
    }
    return cards;
  }
  async function exportWith(build, name, type, done) {
    if (!context || !online()) return;
    status('Preparing the export…');
    try { const cards = await ownedCards(); download(build(cards), name, type); status(done); }
    catch (error) { status(`Could not export. ${error.message}`); }
  }
  $('pcolExport').onclick = () => exportWith(exportCollectionCsv, 'pokemon-collection.csv', 'text/csv;charset=utf-8', 'Collection exported as a spreadsheet file.');
  $('pcolBackup').onclick = () => exportWith(cards => JSON.stringify(encodeBackup(cards), null, 2), 'pokemon-collection.json', 'application/json', 'Backup downloaded. Import it here to restore these copies.');

  window.addEventListener('online', () => { if (active) refresh(); });
  window.addEventListener('offline', () => { if (active) { render(); renderPicker(); status('Offline. Connect to browse and edit your collection.'); } });
  function contextChanged() {
    const next = getAccount();
    if (accountKey(next) === accountKey(account)) { account = next; return false; }
    account = next; collections = []; selectedId = null; context = null; loaded = false; index = null; resetViews();
    page = {cards: [], total: 0, summary: {copies: 0, cards: 0}, ownership: 'owned'};
    generation++; searchToken++; loading = false; closeImport(); render(); renderPicker();
    if (active) { refresh(); return true; }
    return false;
  }
  // Leaving and returning keeps what was loaded; Refresh (or a different account) reloads.
  function setActive(value) {
    active = value;
    const started = contextChanged();
    if (!active) closeImport(); else if (!started && (!loaded || !context)) refresh();
  }
  // The address part after the tab, and showing a view the address asks for.
  return {contextChanged, setActive, setMode, route: () => views.route(), open: (sub, slug, forMode) => { views.open(sub, slug, forMode); render(); }};
}
