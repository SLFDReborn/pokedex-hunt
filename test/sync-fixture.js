import {SyncEngine} from '../sync-core.js';
import {cardTargetKey} from '../collection.js';
export class MemoryStorage {
  values = new Map(); fail = false; keys = null;
  get length() { return this.values.size; }
  key(index) { this.keys ||= [...this.values.keys()]; return this.keys[index] ?? null; }
  getItem(key) { return this.values.get(key) ?? null; }
  removeItem(key) { this.keys = null; this.values.delete(key); }
  setItem(key, value) { if (this.fail) throw Error('Quota exceeded'); this.keys = null; this.values.set(key, String(value)); }
}
export class Adapter {
  session = {user: {id: 'alice'}};
  memberships = [{listId: 'one', name: 'One', permission: 'owner'}, {listId: 'two', name: 'Two', permission: 'owner'}];
  species = new Map(); exact = new Map(); receipts = new Map(); calls = []; network = true; loseResponse = false;
  check() { if (!this.network) throw Error('Network unavailable'); }
  onAuthStateChange() {}
  async getSession() { return this.session; }
  async listMemberships() { this.check(); return this.memberships; }
  async fetchWants(list) { this.check(); return [...this.species.values()].filter(row => row.list_id === list).map(row => ({...row})); }
  async fetchExactWants(list) { this.check(); return [...this.exact.values()].filter(row => row.list_id === list).map(row => ({...row})); }
  async fetchAllWants() { this.check(); return [...this.species.values()].map(row => ({...row})); }
  async fetchAllExactWants() { this.check(); return [...this.exact.values()].map(row => ({...row})); }
  async applyOperation(op) {
    this.check(); this.calls.push(op);
    if (this.receipts.has(op.operationId)) return {...this.receipts.get(op.operationId)};
    if (!this.memberships.some(m => m.listId === op.listId && m.permission === 'owner')) throw Object.assign(Error('You cannot edit this list'), {code: '42501'});
    const species = !op.kind || op.kind.startsWith('species-'), map = species ? this.species : this.exact;
    const key = species ? `${op.listId}:${op.dexNumber}` : `${op.listId}:${cardTargetKey(op.card.cardId, op.card.language, op.card.variant)}`;
    const old = map.get(key), isDelta = op.kind?.endsWith('quantity');
    if (!isDelta && (old?.version || 0) !== op.baseVersion) throw Object.assign(Error('Version conflict'), {code: '40001'});
    const row = {...old, list_id: op.listId, ...(species ? {dex_number: op.dexNumber} : {
      card_id: op.card.cardId, set_id: op.card.setId, collector_number: op.card.collectorNumber,
      card_name: op.card.cardName, language: op.card.language, variant: op.card.variant})};
    row.quantity = isDelta ? Math.min(999, Math.max(0, (old?.quantity || 0) + op.quantityDelta)) : op.priority ? old?.quantity || 1 : 0;
    row.priority = row.quantity ? isDelta ? old?.priority || op.revivePriority : op.priority : null;
    row.version = (old?.version || 0) + (!isDelta || old?.priority !== row.priority ? 1 : 0);
    row.quantity_version = (old?.quantity_version || 0) + (isDelta || !old || old.quantity !== row.quantity ? 1 : 0);
    const result = species && !isDelta ? {dex_number: row.dex_number, priority: row.priority, version: row.version} : row;
    map.set(key, row); this.receipts.set(op.operationId, result);
    if (this.loseResponse) { this.loseResponse = false; throw Error('Response lost'); }
    return {...result};
  }
}
let sequence = 0;
export function fixture({adapter = new Adapter(), storage = new MemoryStorage(), local = {wants: {}, quantities: {}, cards: {}}, now} = {}) {
  let visible = structuredClone(local), online = true, activeContext = null;
  const contexts = new Map();
  const engine = new SyncEngine({adapter, storage, online: () => online, now,
    uuid: () => `op-${String(++sequence).padStart(6, '0')}`,
    getLocalWants: () => visible.wants, getLocalQuantities: () => visible.quantities, getLocalExactWants: () => visible.cards,
    onContextChange: context => {
      if (!context?.list) return;
      const next = `${context.user.id}:${context.list.listId}`;
      if (activeContext === next) return;
      if (activeContext) { contexts.set(activeContext, structuredClone(visible)); visible = contexts.get(next) || {wants: {}, quantities: {}, cards: {}}; }
      activeContext = next;
    },
    writeLocalWants: (wants, quantities) => { visible = {...visible, wants, quantities}; },
    writeLocalExactWants: cards => { visible = {...visible, cards}; }});
  return {engine, adapter, storage, get visible() { return visible; }, offline() { online = false; adapter.network = false; }, online() { online = true; adapter.network = true; }};
}
export const card = {cardId: 'set-1', setId: 'set', collectorNumber: '1', cardName: 'Example', language: 'en', variant: 'standard'};
