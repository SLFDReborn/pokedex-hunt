// Lorcana wishlists on the database: thin, testable helpers over the wishlist_* RPCs. Lists belong to one game; wants say what to look
// for (a card, a character, a set, an ink or card type) and in which mode (need, upgrade or collect).
export const GAME = 'lorcana';
export const MODE_LABEL = {need: 'Need', upgrade: 'Upgrade', collect: 'Collect'};
export const FINISH_LABEL = {normal: 'Regular', foil: 'Foil'};
const MODES_BY_KIND = {card: ['need', 'upgrade'], subject: ['need', 'upgrade', 'collect'], trait: ['collect'], set: ['collect']};

export const modesFor = kind => MODES_BY_KIND[kind] || [];
export const newOperationId = () => globalThis.crypto.randomUUID();

// Up to three capital letters taken from the name's words; used as the list's short code.
export function markerFor(name) {
  const letters = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^A-Za-z]+/).filter(Boolean).map(word => word[0].toUpperCase());
  return letters.slice(0, 3).join('') || 'LST';
}

export const normalizeList = row => ({id: row.id, name: row.name, marker: row.marker, permission: row.permission, ownerId: row.ownerId ?? null,
  collectionId: row.collectionId ?? null, gameId: row.gameId || GAME});

export function normalizeWant(want) {
  const id = want.cardId || want.subjectId || (want.traitId != null ? String(want.traitId) : want.setId);
  return {id: want.id, kind: want.kind, mode: want.mode ?? null, targetId: id, finish: want.finish ?? null, quantity: Number(want.quantity) || 0,
    version: Number(want.version) || 0, label: want.label || 'Unknown', detail: want.detail || '', image: want.image || null};
}
export const wantTarget = want => ({kind: want.kind, id: want.targetId, finish: want.finish});
export const wantKey = (kind, targetId, finish) => `${kind}|${targetId}|${finish || ''}`;

// Cleared wants stay on the server so queued edits keep their versions; only active ones are shown.
export function groupWants(wants) {
  return ['need', 'upgrade', 'collect'].map(mode => ({mode, title: MODE_LABEL[mode], wants: wants.filter(want => want.mode === mode)
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label) || String(a.finish).localeCompare(String(b.finish)))})).filter(group => group.wants.length);
}

export async function loadLists(rpc) {
  // Accept pending invitations first so a freshly shared list shows up immediately.
  try { await rpc('accounts_claim_invites', {}); } catch { /* the lists below still load */ }
  return (await rpc('wishlist_list_mine', {p_game: GAME})).map(normalizeList);
}

export async function loadList(rpc, listId) {
  const value = await rpc('wishlist_get', {p_list_id: listId});
  return {...normalizeList(value), wants: (value.wants || []).map(normalizeWant)};
}

export const createList = (rpc, {name, collectionId = null}) => rpc('wishlist_create', {p_name: name, p_marker: markerFor(name), p_game: GAME, p_collection_id: collectionId}).then(normalizeList);
export const renameList = (rpc, list, name) => rpc('wishlist_rename', {p_list_id: list.id, p_name: name, p_marker: markerFor(name)});
export const setListCollection = (rpc, listId, collectionId) => rpc('wishlist_set_collection', {p_list_id: listId, p_collection_id: collectionId || null});
export const deleteList = (rpc, listId) => rpc('wishlist_delete', {p_list_id: listId});

export const setWant = (rpc, listId, target, mode, expectedVersion, operationId = newOperationId()) =>
  rpc('wishlist_set_want', {p_list_id: listId, p_target: target, p_mode: mode, p_expected_version: expectedVersion, p_operation_id: operationId}).then(normalizeWant);
export const adjustWant = (rpc, listId, target, delta, reviveMode, operationId = newOperationId()) =>
  rpc('wishlist_adjust_want', {p_list_id: listId, p_target: target, p_quantity_delta: delta, p_revive_mode: reviveMode, p_operation_id: operationId}).then(normalizeWant);

// Adds or changes one want. quantity only applies to need and upgrade; the server starts a new want at one.
export async function saveWant(rpc, list, target, mode, quantity = 1) {
  const existing = list.wants.find(want => wantKey(want.kind, want.targetId, want.finish) === wantKey(target.kind, target.id, target.finish));
  let saved = await setWant(rpc, list.id, target, mode, existing ? existing.version : 0);
  if (mode !== 'collect' && quantity > 1 && saved.quantity !== quantity) saved = await adjustWant(rpc, list.id, target, quantity - saved.quantity, mode);
  return saved;
}

// Local search over the downloaded catalogue: name, number, set or ink.
export function matchCards(catalogue, query, limit = 30) {
  const terms = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const rows = [];
  for (const card of catalogue.cards) {
    if (!card.sourceListed) continue;
    const text = [card.name, card.number, card.identifier, card.setName, card.setCode, card.color].join(' ').toLowerCase();
    if (terms.every(term => text.includes(term))) { rows.push(card); if (rows.length >= limit) break; }
  }
  return rows;
}

export const flattenTraits = types => (types || []).flatMap(type => (type.traits || []).map(trait => ({id: String(trait.id), label: `${type.label}: ${trait.label}`, type: type.type, image: trait.image || null})))
  .filter(trait => ['ink', 'card_kind', 'subtype', 'franchise'].includes(trait.type));

// One card image per set, taken from the downloaded catalogue, so a set can be shown with artwork too.
export function setImages(catalogue) {
  const images = new Map();
  for (const card of catalogue.cards) if (card.image && !images.has(card.setCode)) images.set(card.setCode, card.image);
  return images;
}
