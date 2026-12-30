// Deck state of one collection: which published decks are owned and the decks people build. It is a small document
// {ownedProducts:{<deck code>:<date>}, decks:[<custom deck>]} with its own revision, saved like the inventory: cloud collections through
// collection_decks_get/save, the local-only collection in this browser. Older databases lack the functions; the screen then
// treats ownership as unavailable instead of failing.
import {isReleaseWarning, errorDetail} from './workspace-core.js?v=0.27.0';
const CODE = /^[A-Za-z0-9._-]{1,40}$/;
const DATE = /^\d{4}-\d{2}-\d{2}(T[0-9:.]+Z)?$/;
const WEEK = 7 * 86400000;
export const MAX_DECKS = 100;
export const MAX_DECK_COPIES = 60;
export const MAX_NAME = 80;
export const MAX_DESCRIPTION = 500;
export const DECK_FINISHES = ['normal', 'foil', 'any'];
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T[0-9:.]+Z$/;
const EXTERNAL = /^[0-9]{1,9}$/;
const DECK_KEYS = ['id', 'game', 'name', 'description', 'addedAt', 'updatedAt', 'owned', 'cover', 'entries'];
// One collection can hold the cards of every game, so its deck document holds the decks of every game. Each game names its cards its own way:
// Lorcana by LorcanaJSON ID, Pokémon by the catalogue's card UUID (a printing in one language).
export const DECK_GAMES = {
  lorcana: {key: 'externalId', card: EXTERNAL, finish: value => DECK_FINISHES.includes(value)},
  pokemon: {key: 'cardId', card: ID, finish: value => value === 'any' || /^[a-z0-9_]{1,20}$/.test(value)}
};
export const deckEntryKey = game => (DECK_GAMES[game] || DECK_GAMES.lorcana).key;

// A deck people build: {id, game, name, description, addedAt, updatedAt, owned, cover:[<2 card ids>], entries:[{externalId|cardId, finish, quantity}]}.
// Lorcana entries name a card by its LorcanaJSON ID (the same in every collection and in the local catalogue), Pokémon entries by its UUID;
// finish is 'any' when either will do.
export function validDeck(value) {
  const fail = () => { throw Error('Invalid deck.'); };
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !DECK_KEYS.includes(key))) fail();
  const rules = DECK_GAMES[value.game];
  if (!rules) fail();
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  if (!ID.test(value.id) || !name || name.length > MAX_NAME || typeof value.description !== 'string' || value.description.length > MAX_DESCRIPTION
    || !STAMP.test(value.addedAt) || !STAMP.test(value.updatedAt) || typeof value.owned !== 'boolean' || !Array.isArray(value.cover) || value.cover.length > 2
    || value.cover.some(id => typeof id !== 'string' || !rules.card.test(id)) || new Set(value.cover).size !== value.cover.length
    || !Array.isArray(value.entries) || value.entries.length > MAX_DECK_COPIES) fail();
  const seen = new Set();
  let total = 0;
  const entries = value.entries.map(entry => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || Object.keys(entry).some(key => ![rules.key, 'finish', 'quantity'].includes(key))
      || typeof entry[rules.key] !== 'string' || !rules.card.test(entry[rules.key]) || !rules.finish(entry.finish)
      || !Number.isInteger(entry.quantity) || entry.quantity < 1 || entry.quantity > MAX_DECK_COPIES || seen.has(entry[rules.key] + '|' + entry.finish)) fail();
    seen.add(entry[rules.key] + '|' + entry.finish);
    total += entry.quantity;
    return {[rules.key]: entry[rules.key], finish: entry.finish, quantity: entry.quantity};
  });
  if (total > MAX_DECK_COPIES) throw Error('A deck holds at most 60 cards.');
  return {id: value.id, game: value.game, name, description: value.description, addedAt: value.addedAt, updatedAt: value.updatedAt, owned: value.owned, cover: [...value.cover], entries};
}
// The part of a collection's deck document that belongs to one game (a Lorcana backup holds no Pokémon decks).
export const stateOfGame = (state, game) => ({ownedProducts: game === 'lorcana' ? state.ownedProducts : {}, decks: state.decks.filter(deck => deck.game === game)});

export const emptyDeckState = () => ({ownedProducts: {}, decks: []});
export const deckStorageKey = context => `dex-hunt-lorcana-decks-v1:${context.key}`;

export function validDeckState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid deck state.');
  const owned = value.ownedProducts;
  if (!owned || typeof owned !== 'object' || Array.isArray(owned) || Object.keys(owned).length > 200) throw Error('Invalid owned decks.');
  const ownedProducts = {};
  for (const [code, date] of Object.entries(owned)) {
    if (!CODE.test(code) || typeof date !== 'string' || !DATE.test(date)) throw Error('Invalid owned deck.');
    ownedProducts[code] = date;
  }
  if (!Array.isArray(value.decks) || value.decks.length > MAX_DECKS) throw Error('Invalid decks.');
  const decks = value.decks.map(validDeck);
  if (new Set(decks.map(deck => deck.id)).size !== decks.length) throw Error('Duplicate deck.');
  return {ownedProducts, decks};
}
export function validDeckSnapshot(value) {
  if (!Number.isSafeInteger(value?.revision) || value.revision < 0) throw Error('Invalid deck revision.');
  return {revision: value.revision, state: validDeckState(value.state)};
}

// ---- immutable edits
export function setProductOwned(state, code, owned, now = new Date().toISOString()) {
  const ownedProducts = {...state.ownedProducts};
  if (owned) ownedProducts[code] = ownedProducts[code] || now; else delete ownedProducts[code];
  return {...state, ownedProducts};
}

// A deck from the builder's draft ({game, name, description, owned, cover, entries}); editing keeps the id and the date it was added.
export function draftToDeck(draft, previous = null, now = new Date().toISOString(), id = crypto.randomUUID()) {
  const game = draft.game || previous?.game || 'lorcana', key = deckEntryKey(game);
  const entries = new Map();
  for (const entry of draft.entries || []) {
    const mapKey = entry[key] + '|' + entry.finish, have = entries.get(mapKey);
    if (entry.quantity > 0) entries.set(mapKey, {[key]: entry[key], finish: entry.finish, quantity: (have?.quantity || 0) + entry.quantity});
  }
  const list = [...entries.values()];
  return validDeck({id: previous?.id || id, game, name: String(draft.name || ''), description: String(draft.description || ''), addedAt: previous?.addedAt || now, updatedAt: now,
    owned: draft.owned !== false, cover: (draft.cover || []).filter(card => list.some(entry => entry[key] === card)), entries: list});
}
export function upsertDeck(state, deck) {
  const next = validDeck(deck), decks = state.decks.some(other => other.id === next.id) ? state.decks.map(other => other.id === next.id ? next : other) : [...state.decks, next];
  if (decks.length > MAX_DECKS) throw Error('A collection holds at most ' + MAX_DECKS + ' decks.');
  return {...state, decks};
}
export function setDeckOwned(state, id, owned, now = new Date().toISOString()) {
  const deck = state.decks.find(other => other.id === id);
  if (!deck) throw Error('This deck no longer exists.');
  return upsertDeck(state, {...deck, owned, updatedAt: now});
}
export const removeDeck = (state, id) => ({...state, decks: state.decks.filter(deck => deck.id !== id)});
// Restoring a backup adds to the decks already there: its decks replace those with the same id, owned decks are united.
export function mergeDeckState(current, incoming) {
  const ownedProducts = {...incoming.ownedProducts, ...current.ownedProducts};
  const replaced = new Set(incoming.decks.map(deck => deck.id));
  const decks = [...current.decks.filter(deck => !replaced.has(deck.id)), ...incoming.decks];
  if (decks.length > MAX_DECKS) throw Error('A collection holds at most ' + MAX_DECKS + ' decks.');
  return {ownedProducts, decks};
}

// ---- this browser (local-only collection, and the offline copy of a cloud collection)
export function readDeckSnapshot(storage, context, now = Date.now()) {
  const raw = storage.getItem(deckStorageKey(context));
  if (!raw) return context.cloud ? null : {revision: 0, state: emptyDeckState()};
  const value = JSON.parse(raw);
  if (context.cloud && (!Number.isFinite(value.verifiedAt) || value.verifiedAt > now || now - value.verifiedAt > WEEK)) return null;
  return validDeckSnapshot(value);
}
export function storeDeckSnapshot(storage, context, value) {
  const snapshot = validDeckSnapshot(value);
  storage.setItem(deckStorageKey(context), JSON.stringify({...snapshot, verifiedAt: Date.now()}));
  return snapshot;
}
export function saveLocalDeckState(storage, context, expectedRevision, state) {
  const current = readDeckSnapshot(storage, context);
  if (current.revision !== expectedRevision) throw Error('Decks changed in another tab. Refresh and review your edit again.');
  return storeDeckSnapshot(storage, context, {revision: current.revision + 1, state});
}

// ---- database
export async function fetchDeckState(rpc, collectionId) {
  return validDeckSnapshot(await rpc('collection_decks_get', {p_collection_id: collectionId}));
}
export async function saveDeckState(rpc, collectionId, revision, state, operationId = crypto.randomUUID(), confirmRelease = false) {
  const args = {p_collection_id: collectionId, p_expected_revision: revision, p_operation_id: operationId, p_state: validDeckState(state)};
  if (confirmRelease) args.p_confirm_release = true;
  return validDeckSnapshot(await rpc('collection_decks_save', args));
}
// A save that would take cards away from an active deck (a removed deck or entry, a lower quantity) is refused until the person agrees; the copies
// are then released. Declining throws an error with `cancelled` set, which callers treat as "nothing happened".
export async function saveDeckConfirmed(rpc, collectionId, revision, state, confirm = text => globalThis.confirm?.(text)) {
  try { return await saveDeckState(rpc, collectionId, revision, state); }
  catch (error) {
    if (!isReleaseWarning(error)) throw error;
    const rows = [].concat(errorDetail(error) || []), total = rows.reduce((sum, row) => sum + (Number(row.release) || 0), 0), names = [...new Set(rows.map(row => row.name).filter(Boolean))];
    const agreed = await confirm(`This releases ${total || 'some'} reserved ${total === 1 ? 'copy' : 'copies'} from ${names.length ? names.join(', ') : 'an active deck'}. They become free again. Save anyway?`);
    if (!agreed) throw Object.assign(Error('Not saved.'), {cancelled: true});
    return saveDeckState(rpc, collectionId, revision, state, crypto.randomUUID(), true);
  }
}
// A database without the deck functions answers with "function not found"; that is not an error the person can act on.
export const decksUnsupported = error => ['42883', 'PGRST202', '42P01'].includes(error?.code) || /collection_decks_(get|save)/.test(String(error?.message || ''));

// Hunt hides published decks that are owned in any collection its wishlists compare with, and offers the decks people built in those
// collections. Collections that cannot be read are skipped.
export async function fetchHuntDecks(rpc, collectionIds) {
  const ownedProducts = new Set(), custom = new Map();
  await Promise.all([...new Set(collectionIds.filter(Boolean))].map(async id => {
    try {
      const {state} = await fetchDeckState(rpc, id);
      for (const code of Object.keys(state.ownedProducts)) ownedProducts.add(code);
      for (const deck of state.decks) if (deck.game === 'lorcana') custom.set(deck.id, {...deck, kind: 'custom'});
    } catch { /* shown as not owned */ }
  }));
  return {ownedProducts, customDecks: [...custom.values()]};
}
export const fetchOwnedProducts = async (rpc, collectionIds) => (await fetchHuntDecks(rpc, collectionIds)).ownedProducts;
