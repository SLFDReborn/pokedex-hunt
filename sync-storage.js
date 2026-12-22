import {validDex, validPriority, validIdentity} from './collection.js?v=0.13.11';

export const SYNC_STATE_KEY = 'dex-hunt-sync-v1';
export const SYNC_BACKUP_KEY = 'dex-hunt-pre-sync-backups-v1';
const ROOT = 'dex-hunt-sync-v2:';
const encode = value => encodeURIComponent(value);
const scope = (user, list) => `${encode(user)}:${encode(list)}`;
export function storageKeys(storage) {
  return Array.from({length: storage.length}, (_, index) => storage.key(index)).filter(Boolean);
}
function read(storage, key, fallback = null) {
  const raw = storage.getItem(key);
  if (raw === null) return fallback;
  try { return JSON.parse(raw); } catch { throw Error(`Saved sync data is unreadable (${key}). It has been preserved; do not clear site data.`); }
}
export function operationProblem(op) {
  if (!op || !['operationId', 'userId', 'listId'].every(key => typeof op[key] === 'string' && op[key])) return 'Missing operation identity.';
  if (op.dependsOn != null && typeof op.dependsOn !== 'string') return 'Invalid operation dependency.';
  if (op.baseVersion !== null && (!Number.isSafeInteger(op.baseVersion) || op.baseVersion < 0)) return 'Invalid expected version.';
  const kind = op.kind || 'species-priority';
  if (!['species-priority', 'species-quantity', 'exact-set', 'exact-quantity'].includes(kind)) return 'Unknown operation type.';
  if (kind.startsWith('species-') ? !validDex(op.dexNumber) : !validIdentity(op.card)) return 'Invalid target identity.';
  if (kind.endsWith('quantity')) {
    if (!Number.isInteger(op.quantityDelta) || !op.quantityDelta || Math.abs(op.quantityDelta) > 999 || !validPriority(op.revivePriority)) return 'Invalid quantity adjustment.';
  } else if (!(validPriority(op.priority) || (kind === 'species-priority' && op.priority === null))) return 'Invalid priority.';
  return null;
}

// Immutable batches and receipts have independent keys. No shared queue document
// is rewritten, and a multi-operation edit is committed with one atomic setItem.
// Receipts are retained: old tabs can never resurrect acknowledged operations.
export class SyncStore {
  constructor(storage) { this.storage = storage; }
  migrate() {
    if (this.storage.getItem(ROOT + 'legacy') !== null) return;
    const legacy = read(this.storage, SYNC_STATE_KEY, {version: 1, pending: [], linked: {}, selected: {}});
    if (legacy.version !== 1 || !Array.isArray(legacy.pending)) throw Error('Unsupported saved sync state. The original data has been preserved.');
    // One deterministic key makes interrupted/concurrent migration repeatable.
    this.storage.setItem(ROOT + 'legacy', JSON.stringify(legacy));
  }
  read() {
    this.migrate();
    const legacy = read(this.storage, ROOT + 'legacy'), latestLegacy = read(this.storage, SYNC_STATE_KEY), operations = new Map(), receipts = new Map();
    const addOperation = op => {
      if (!op || typeof op.operationId !== 'string' || !op.operationId) throw Error('A saved operation has no usable identity. The original data has been preserved.');
      operations.set(op.operationId, op);
    };
    if (latestLegacy && (latestLegacy.version !== 1 || !Array.isArray(latestLegacy.pending))) throw Error('Unsupported legacy sync data has been preserved.');
    for (const op of [...legacy.pending, ...(latestLegacy?.pending || [])]) addOperation(op);
    const keys = storageKeys(this.storage).filter(key => key.startsWith(ROOT)).sort();
    for (const key of keys) {
      if (key.startsWith(ROOT + 'batch:')) {
        const batch = read(this.storage, key);
        if (!Array.isArray(batch)) throw Error('Invalid saved operation batch. Data has been preserved.');
        for (const op of batch) addOperation(op);
      } else if (key.startsWith(ROOT + 'receipt:')) {
        const receipt = read(this.storage, key); receipts.set(receipt.operationId, receipt);
      }
    }
    const pending = [], linked = {...legacy.linked, ...latestLegacy?.linked};
    for (const op of operations.values()) {
      if (op.firstConnect) linked[`${op.userId}:${op.listId}`] = {linkedAt: op.createdAt};
      if (receipts.has(op.operationId)) continue;
      const problem = operationProblem(op), blocked = read(this.storage, ROOT + 'blocked:' + encode(op.operationId));
      const parent = op.dependsOn && receipts.get(op.dependsOn);
      const next = {...op};
      if (parent?.result) { next.dependsOn = null; next.baseVersion = Number(parent.result.version); }
      if (problem || blocked || (parent && !parent.result)) next.problem = problem || blocked?.message || 'The preceding edit was discarded; review this dependent edit.';
      pending.push(next);
    }
    const ordered = [], visited = new Set(), visiting = new Set(), byId = new Map(pending.map(op => [op.operationId, op]));
    const visit = op => {
      if (visited.has(op.operationId)) return;
      if (visiting.has(op.operationId)) { op.problem = 'Cyclic operation dependency.'; return; }
      visiting.add(op.operationId);
      if (op.dependsOn && byId.has(op.dependsOn)) {
        const parent = byId.get(op.dependsOn);
        visit(parent);
        if (parent.problem) op.problem ||= 'The preceding edit needs review; export and review this dependent edit.';
      }
      else if (op.dependsOn && !receipts.has(op.dependsOn)) op.problem = 'Missing preceding edit; export and review this operation.';
      visiting.delete(op.operationId); visited.add(op.operationId); ordered.push(op);
    };
    pending.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.operationId).localeCompare(String(b.operationId))).forEach(visit);
    return {version: 2, pending: ordered, issues: ordered.filter(op => op.problem), receipts: [...receipts.values()],
      linked, selected: legacy.selected || {}};
  }
  append(operations) {
    if (!operations.length) return;
    for (const op of operations) { const problem = operationProblem(op); if (problem) throw Error(problem); }
    this.storage.setItem(ROOT + 'batch:' + encode(operations[0].operationId), JSON.stringify(operations));
  }
  acknowledge(op, result = null) {
    this.storage.setItem(ROOT + 'receipt:' + encode(op.operationId), JSON.stringify({
      operationId: op.operationId, userId: op.userId, listId: op.listId, operation: op, result, recordedAt: Date.now()
    }));
  }
  compact() {
    const state = this.read(), receipts = new Map(state.receipts.map(receipt => [receipt.operationId, receipt])), groups = new Map();
    for (const receipt of state.receipts) {
      if (receipt.compacted || !receipt.operation || !receipt.result) continue;
      const op = receipt.operation;
      const target = JSON.stringify([op.userId, op.listId, op.dexNumber || [op.card?.cardId, op.card?.language, op.card?.variant]]);
      if (!groups.has(target)) groups.set(target, []);
      groups.get(target).push(receipt);
    }
    const retain = new Set();
    for (const records of groups.values()) {
      records.sort((a, b) => Number(b.result.version) - Number(a.result.version) || Number(b.result.quantity_version || 0) - Number(a.result.quantity_version || 0));
      // Keep the latest full result and latest full quantity result. Older
      // receipts only need the resulting priority version for dependencies.
      retain.add(records[0].operationId);
      const quantity = records.find(record => record.result.quantity != null);
      if (quantity) retain.add(quantity.operationId);
    }
    for (const receipt of state.receipts) if (!receipt.compacted && !retain.has(receipt.operationId)) {
      this.storage.setItem(ROOT + 'receipt:' + encode(receipt.operationId), JSON.stringify({
        operationId: receipt.operationId, compacted: true,
        result: receipt.result ? {version: receipt.result.version} : null
      }));
    }
    for (const key of storageKeys(this.storage).filter(key => key.startsWith(ROOT + 'batch:'))) {
      const batch = read(this.storage, key);
      if (!batch.every(op => receipts.has(op.operationId))) continue;
      for (const op of batch) {
        if (op.firstConnect) this.link(op.userId, op.listId);
        this.storage.removeItem(ROOT + 'blocked:' + encode(op.operationId));
      }
      this.storage.removeItem(key);
    }
  }
  block(op, message) { this.storage.setItem(ROOT + 'blocked:' + encode(op.operationId), JSON.stringify({message})); }
  linked(user, list) { return read(this.storage, ROOT + 'linked:' + scope(user, list)) || this.read().linked[`${user}:${list}`]; }
  link(user, list) { this.storage.setItem(ROOT + 'linked:' + scope(user, list), JSON.stringify({linkedAt: new Date().toISOString()})); }
  selected(user) { return read(this.storage, ROOT + 'selected:' + encode(user)) || this.read().selected[user]; }
  select(user, list) { this.storage.setItem(ROOT + 'selected:' + encode(user), JSON.stringify(list)); }
  account(user) { return read(this.storage, ROOT + 'account:' + encode(user)); }
  saveAccount(user, data) { this.storage.setItem(ROOT + 'account:' + encode(user), JSON.stringify(data)); }
  snapshot(user, list) { return read(this.storage, ROOT + 'snapshot:' + scope(user, list)); }
  saveSnapshot(user, list, remote) { this.storage.setItem(ROOT + 'snapshot:' + scope(user, list), JSON.stringify(remote)); }
  backups(user, list) {
    const own = read(this.storage, ROOT + 'backups:' + scope(user, list), []);
    const legacy = read(this.storage, SYNC_BACKUP_KEY, []);
    if (!Array.isArray(own) || !Array.isArray(legacy)) throw Error('Saved recovery data is invalid and has been preserved.');
    return [...own, ...legacy.filter(item => item.userId === user && item.listId === list)]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  backup(record) {
    // Keep legacy storage untouched, including unclaimed recovery records.
    const records = this.backups(record.userId, record.listId);
    this.storage.setItem(ROOT + 'backups:' + scope(record.userId, record.listId), JSON.stringify([record, ...records].slice(0, 5)));
  }
}
