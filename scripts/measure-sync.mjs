// Synthetic in-memory storage measurement, not a browser or production benchmark.
import {performance} from 'node:perf_hooks';
import {SyncStore} from '../sync-storage.js';
import {MemoryStorage} from '../test/sync-fixture.js';
const storage = new MemoryStorage(), store = new SyncStore(storage);
const operations = Array.from({length: 5000}, (_, index) => ({
  operationId: `measure-${String(index).padStart(6, '0')}`, userId: 'sample', listId: 'sample',
  kind: 'species-quantity', dexNumber: index % 100 + 1, quantityDelta: 1, revivePriority: 'red', baseVersion: 1
}));
store.append(operations);
const startPending = performance.now(); const pending = store.read().pending.length; const pendingReadMs = performance.now() - startPending;
for (const [index, op] of operations.entries()) store.acknowledge(op, {priority: 'red', quantity: Math.floor(index / 100) + 1, version: 1, quantity_version: Math.floor(index / 100) + 1});
const bytes = () => [...storage.values].reduce((sum, [key, value]) => sum + 2 * (key.length + value.length), 0);
const beforeBytes = bytes(), start = performance.now(); store.compact(); const compactMs = performance.now() - start;
const readStart = performance.now(); const state = store.read(); const readMs = performance.now() - readStart;
console.log(JSON.stringify({operations: operations.length, targets: 100, pending, pendingReadMs: +pendingReadMs.toFixed(2),
  beforeBytes, afterBytes: bytes(), compactMs: +compactMs.toFixed(2), receiptReadMs: +readMs.toFixed(2),
  remainingPending: state.pending.length, fullReceipts: state.receipts.filter(record => !record.compacted).length}, null, 2));
