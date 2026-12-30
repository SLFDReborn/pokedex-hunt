// Collection list cache and inventory adapters for the Lorcana screen. Inventory snapshots keep the shape
// {revision, entries:[{cardId, variant, quantity}]} so offline snapshots, previews and exports work unchanged.
import {validSnapshot} from './lorcana-storage.js?v=0.28.0';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WEEK = 7 * 86400000;
export const collectionsKey = userId => `dex-hunt-lorcana-collections-v1:${userId}`;
export const selectedCollectionKey = userId => `dex-hunt-lorcana-selected-v1:${userId}`;

export function validCollections(value) {
  if (!Array.isArray(value) || value.length > 200) throw Error('Invalid collection list.');
  return value.map(row => {
    if (!UUID.test(row?.id) || typeof row.name !== 'string' || !['owner', 'viewer'].includes(row.permission)) throw Error('Invalid collection.');
    return {id: row.id, name: row.name, permission: row.permission, revision: Number(row.revision) || 0, gameId: typeof row.gameId === 'string' ? row.gameId : null, wishlistId: UUID.test(row.wishlistId) ? row.wishlistId : null};
  });
}
// A collection belongs to one game once the per-game update is applied; before that (no game yet) every game screen lists it.
export const collectionsOfGame = (collections, game) => collections.filter(c => !c.gameId || c.gameId === game);
export function storeCollections(storage, userId, list, now = Date.now()) {
  const collections = validCollections(list);
  storage.setItem(collectionsKey(userId), JSON.stringify({collections, verifiedAt: now}));
  return collections;
}
export function readCollections(storage, userId, now = Date.now()) {
  const raw = storage.getItem(collectionsKey(userId));
  if (!raw) return null;
  const value = JSON.parse(raw);
  if (!Number.isFinite(value.verifiedAt) || value.verifiedAt > now || now - value.verifiedAt > WEEK) return null;
  return validCollections(value.collections);
}
// The remembered collection wins; otherwise the first one the person owns, then the first one they can view.
export const chooseCollection = (collections, preferredId) =>
  collections.find(c => c.id === preferredId) || collections.find(c => c.permission === 'owner') || collections[0] || null;

export async function fetchCollectionSnapshot(rpc, collectionId, game = 'lorcana') {
  const value = await rpc('collection_get', {p_collection_id: collectionId});
  if (!Array.isArray(value?.items)) throw Error('Invalid collection from the database.');
  // A collection holds cards of every game; each screen works with its own game's cards only (older servers send no game).
  return validSnapshot({revision: Number(value.revision), entries: value.items.filter(item => !item.game || item.game === game)
    .map(item => ({cardId: item.cardId, variant: item.finish, quantity: item.quantity}))});
}
// Only the changed finishes are sent (no replace), so other games' cards and unrelated edits are never overwritten.
// `next` is the whole inventory the screen shows afterwards; `changed` is what the person edited or imported.
export async function saveCollectionSnapshot(rpc, collectionId, revision, next, changed = next, operationId = crypto.randomUUID()) {
  const result = await rpc('collection_set_items', {p_collection_id: collectionId, p_expected_revision: revision, p_operation_id: operationId,
    p_items: changed.map(entry => ({cardId: entry.cardId, finish: entry.variant, quantity: entry.quantity})), p_replace: false});
  return validSnapshot({revision: Number(result?.revision), entries: next});
}
