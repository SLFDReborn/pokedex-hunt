import {setupWishlist} from './workspace-wishlist.js?v=0.28.0';
import {MODE_LABEL, modesFor, normalizeList, loadList, saveWant, wantTarget} from './lorcana-wishlists.js?v=0.28.0';
import {esc} from './workspace-ui.js?v=0.28.0';
import {friendlyError} from './workspace-core.js?v=0.28.0';

const SELECTED_KEY = userId => `dex-hunt-pokemon-wishlist-v2:${userId}`;

// The Lists tab for Pokémon, on the same model as Lorcana: a wishlist belongs to a collection; its wants are Need or Collect (and Upgrade only until the
// per-game update is applied). This module finds the person's Pokémon wishlists and mounts the shared wishlist screen on the chosen one; it also adds a card
// from the card popup.  getAccount() -> {userId}|null; languages() -> Promise of language codes.
export function setupPokemonLists({getAccount, rpc, notify, features, languages}) {
  const $ = id => document.getElementById(id);
  let account = null, lists = [], selectedId = null, active = false, loading = false, loaded = false, error = '', langs = ['en'], generation = 0;
  const accountKey=value=>value?.userId||'';
  const cloud=()=>!!account&&!!account.userId;
  const online = () => navigator.onLine !== false;
  const selected = () => lists.find(list => list.id === selectedId) || null;
  const collection = () => { const list = selected(); return list ? {id: list.collectionId, name: list.name, permission: list.permission, wishlistId: list.id, gameId: 'pokemon'} : null; };
  const blocked = () => !account ? 'Sign in under Profile to open your Pokémon wishlists.'
    : loading && !loaded ? 'Loading…' : error || (!lists.length ? 'There is no Pokémon wishlist yet. Each collection gets one when the per-game collections update is applied.' : !selected() ? 'Choose a wishlist.' : !online() ? 'Connect to open this view.' : '');
  const ui = setupWishlist({game: 'pokemon', rpc, notify, online, collection, features: () => features?.get() || {}, languages: () => langs, panelId: 'pokemonWishlistPanel', active: () => active, blocked});

  function renderPicker() {
    const picker = $('pokemonWishlistPicker');
    picker.hidden = !cloud() || lists.length < 2;
    $('pokemonWishlistSelect').innerHTML = lists.map(list => `<option value="${esc(list.id)}"${list.id === selectedId ? ' selected' : ''}>${esc(list.name)}${list.permission === 'owner' ? '' : ' (view only)'}</option>`).join('');
  }
  async function readLists() {
    try { await rpc('accounts_claim_invites', {}); } catch { /* the lists below still load */ }
    lists = (await rpc('wishlist_list_mine', {p_game: 'pokemon'})).map(normalizeList);
    let remembered = null; try { remembered = localStorage.getItem(SELECTED_KEY(account.userId)); } catch { /* none */ }
    if (!lists.some(list => list.id === selectedId)) selectedId = (lists.find(list => list.id === remembered) || lists.find(list => list.permission === 'owner') || lists[0])?.id || null;
  }
  async function refresh() {
    if (!active) return;
    const token = ++generation;
    if (!cloud() || !online()) { renderPicker(); ui.render(); return; }
    loading = true; error = ''; ui.render();
    try {
      await readLists(); if (token !== generation) return;
      try { const codes = (await languages?.())?.filter(Boolean); if (codes?.length) langs = codes; } catch { /* English only */ }
      loaded = true; ui.reset();
    } catch (failure) { if (token === generation) { error = `Could not load your wishlists. ${friendlyError(failure)}`; } }
    finally { if (token === generation) { loading = false; renderPicker(); ui.render(); } }
  }
  $('pokemonWishlistSelect').addEventListener('change', () => {
    selectedId = $('pokemonWishlistSelect').value || null;
    try { localStorage.setItem(SELECTED_KEY(account.userId), selectedId); } catch { /* not remembered */ }
    ui.reset(); renderPicker(); ui.render();
  });
  window.addEventListener('online', () => { if (active && !loaded) refresh(); });

  // ---- adding a card from the card popup
  async function addTargets() {
    if (!cloud()) throw Error('Sign in under Profile to use wishlists.');
    if (!online()) throw Error('Connect to add cards to a wishlist.');
    await readLists();
    const owned = lists.filter(list => list.permission === 'owner');
    return {lists: owned.map(list => ({id: list.id, name: list.name, detail: ''})), selectedId: owned.find(list => list.id === selectedId)?.id || owned[0]?.id || null,
      modes: modesFor('card').map(code => ({code, label: MODE_LABEL[code]})), note: 'There is no Pokémon wishlist you own yet.'};
  }
  async function addCard(listId, mode, card) {
    if (!cloud() || !online()) throw Error('Connect to add cards to a wishlist.');
    const full = await loadList(rpc, listId);
    if (full.permission !== 'owner') throw Error('Only the owners of a wishlist can add to it.');
    const id = card.uuid || card.id;
    const existing = full.wants.find(want => { const target = wantTarget(want); return target.kind === 'card' && target.id === id && !target.finish && want.mode === mode; });
    if (existing) return `${card.name} is already on ${full.name} as ${MODE_LABEL[mode]}. Change the amount under Lists.`;
    await saveWant(rpc, full, {kind: 'card', id, finish: null}, mode, 1);
    if (listId === selectedId) ui.invalidate();
    return `${card.name} added to ${full.name} as ${MODE_LABEL[mode]}.`;
  }

  function contextChanged() {
    const next = getAccount();
    if (accountKey(next) === accountKey(account)) { account = next; return false; }
    account = next; lists = []; selectedId = null; loaded = false; error = ''; generation++; loading = false; ui.reset(); renderPicker(); ui.render();
    if (active) { refresh(); return true; }
    return false;
  }
  function setActive(value) { active = value; const started = contextChanged(); if (active && !started && !loaded) refresh(); else if (active) { renderPicker(); ui.render(); } }
  return {contextChanged, setActive, addTargets, addCard, refresh, render() { renderPicker(); ui.render(); }};
}
