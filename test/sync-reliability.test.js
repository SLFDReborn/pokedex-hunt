import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, card, MemoryStorage} from './sync-fixture.js';
import {SyncStore, SYNC_STATE_KEY, SYNC_BACKUP_KEY} from '../sync-storage.js';
import {cardTargetKey} from '../collection.js';
const key = cardTargetKey(card.cardId);

test('A01 recovery requires the originating account and accessible selected list', async () => {
  const f = fixture(); await f.engine.start();
  f.engine.backup(); assert.equal(f.engine.latestBackup().userId, 'alice');
  await f.engine.selectList('two'); assert.equal(f.engine.latestBackup().listId, 'two');
  await f.engine.useSession(null); assert.equal(f.engine.latestBackup(), null);
  f.adapter.session = {user: {id: 'bob'}}; f.adapter.memberships = [];
  await f.engine.retry(); assert.equal(f.engine.latestBackup(), null);
  f.adapter.session = {user: {id: 'alice'}}; await f.engine.retry(); assert.equal(f.engine.latestBackup(), null);
});
test('A01 recovery retention preserves other scopes and legacy records', () => {
  const storage = new MemoryStorage(), store = new SyncStore(storage);
  storage.setItem(SYNC_BACKUP_KEY, JSON.stringify([{userId: 'alice', listId: 'one', createdAt: '2020-01-01', wants: {}}]));
  for (let i = 0; i < 8; i++) store.backup({userId: 'bob', listId: 'two', createdAt: '2026-01-0' + i, wants: {}});
  assert.equal(store.backups('alice', 'one').length, 1);
  assert.equal(store.backups('bob', 'two').length, 5);
});
test('A02 collected exact target retains its version through reload and re-add', async () => {
  const f = fixture(); await f.engine.start();
  f.engine.setExactCard(card, 'red'); await f.engine.flush();
  f.engine.adjustExactQuantity(card, -1, 'red'); await f.engine.flush();
  assert.equal(f.visible.cards[key], undefined);
  const reload = fixture({adapter: f.adapter, storage: f.storage}); await reload.engine.start();
  assert.equal(reload.engine.remote.cards[key].version, 2);
  reload.engine.setExactCard(card, 'orange'); await reload.engine.flush();
  assert.equal(reload.visible.cards[key].quantity, 1); assert.equal(reload.visible.cards[key].priority, 'orange');
});
test('A02 offline collect then re-add chains behind the quantity operation', async () => {
  const f = fixture(); await f.engine.start(); f.engine.setExactCard(card, 'red'); await f.engine.flush(); f.offline();
  f.engine.adjustExactQuantity(card, -1, 'red'); f.engine.setExactCard(card, 'orange');
  assert.equal(f.visible.cards[key].quantity, 1);
  f.online(); await f.engine.retry();
  assert.equal(f.engine.pendingForCurrent().length, 0); assert.equal(f.visible.cards[key].priority, 'orange');
});
test('A03 offline reload and foreground preserve account/list snapshots and queue', async () => {
  const f = fixture(); await f.engine.start(); f.engine.localChanged({}, {25: 'red'}); await f.engine.flush();
  await f.engine.selectList('two'); await f.engine.selectList('one'); f.offline();
  f.engine.adjustSpeciesQuantity(25, 1, 'red'); await f.engine.retry(); assert.equal(f.visible.quantities[25], 2);
  const reload = fixture({adapter: f.adapter, storage: f.storage}); reload.offline(); await reload.engine.start();
  assert.equal(reload.engine.snapshot.mode, 'offline'); assert.equal(reload.visible.quantities[25], 2);
  await reload.engine.selectList('two'); assert.deepEqual(reload.visible.wants, {});
  await reload.engine.selectList('one'); reload.online(); await reload.engine.retry();
  assert.equal(reload.visible.quantities[25], 2); assert.equal(reload.engine.pendingForCurrent().length, 0);
});
test('A03 revoked and expired cached access never flushes queued edits', async () => {
  let time = Date.now(); const f = fixture({now: () => time}); await f.engine.start(); f.offline();
  f.engine.localChanged({}, {25: 'red'}); f.adapter.memberships = [];
  f.online(); await f.engine.retry(); assert.equal(f.adapter.calls.length, 0); assert.equal(f.engine.membership, null);
  f.offline(); await f.engine.retry(); assert.equal(f.engine.membership, null);
  const other = fixture({now: () => time}); await other.engine.start(); other.offline(); time += 8 * 86400000;
  await other.engine.retry(); assert.equal(other.engine.membership, null);
});
test('A04 first merge preserves maximum species/exact quantities in one durable batch', async () => {
  const local = {wants: {25: 'red'}, quantities: {25: 3}, cards: {[key]: {...card, priority: 'orange', quantity: 4}}};
  const f = fixture({local}); await f.engine.start(); assert.equal(f.engine.snapshot.mode, 'needs-import');
  assert.equal(f.engine.snapshot.preview.mergedSpeciesCopies, 3);
  f.offline(); await f.engine.resolveFirstConnect('merge');
  assert.equal(f.visible.quantities[25], 3); assert.equal(f.visible.cards[key].quantity, 4);
  f.online(); await f.engine.retry();
  assert.equal(f.visible.quantities[25], 3); assert.equal(f.visible.cards[key].quantity, 4);
  await f.engine.retry(); assert.equal(f.visible.quantities[25], 3);
});
test('A04 quota failure leaves merge unlinked and original local quantity intact', async () => {
  const f = fixture({local: {wants: {25: 'red'}, quantities: {25: 3}, cards: {}}}); await f.engine.start(); f.storage.fail = true;
  await assert.rejects(f.engine.resolveFirstConnect('merge'), /Quota/);
  assert.equal(f.visible.quantities[25], 3); assert.equal(f.engine.snapshot.mode, 'needs-import');
  f.storage.fail = false; assert.equal(f.engine.store.linked('alice', 'one'), undefined);
});
test('A05 two tabs retain both queues across selection, restart and parallel retries', async () => {
  const a = fixture(); await a.engine.start(); const b = fixture({adapter: a.adapter, storage: a.storage}); await b.engine.start();
  a.offline(); b.offline(); a.engine.localChanged({}, {25: 'red'}); b.engine.localChanged({}, {100: 'orange'});
  await a.engine.selectList('two').catch(() => {});
  assert.equal(new SyncStore(a.storage).read().pending.length, 2);
  a.online(); b.online(); await Promise.all([a.engine.retry(), b.engine.retry()]);
  await a.engine.selectList('one'); await b.engine.selectList('one');
  assert.deepEqual(a.visible.wants, {25: 'red', 100: 'orange'}); assert.equal(new SyncStore(a.storage).read().pending.length, 0);
});
test('quota failure rejects an edit before changing visible wants or prior journal', async () => {
  const f = fixture(); await f.engine.start(); f.offline(); f.engine.localChanged({}, {25: 'red'});
  f.storage.fail = true; assert.equal(f.engine.localChanged(f.visible.wants, {25: 'red', 100: 'red'}), false);
  assert.deepEqual(f.visible.wants, {25: 'red'}); f.storage.fail = false; assert.equal(f.engine.pendingForCurrent().length, 1);
});
test('legacy migration is repeatable and corruption is retained rather than erased', () => {
  const storage = new MemoryStorage(); storage.setItem(SYNC_STATE_KEY, '{bad');
  assert.throws(() => new SyncStore(storage).read(), /preserved/); assert.equal(storage.getItem(SYNC_STATE_KEY), '{bad');
  const op = {operationId: 'legacy', userId: 'alice', listId: 'one', dexNumber: 25, priority: 'red', baseVersion: 0};
  storage.setItem(SYNC_STATE_KEY, JSON.stringify({version: 1, pending: [op]}));
  assert.equal(new SyncStore(storage).read().pending.length, 1); assert.equal(new SyncStore(storage).read().pending.length, 1);
});
test('invalid queued payload is recoverable and does not prevent independent edits', async () => {
  const storage = new MemoryStorage(); storage.setItem(SYNC_STATE_KEY, JSON.stringify({version: 1, pending: [
    {operationId: 'bad', userId: 'alice', listId: 'one', kind: 'exact-set', card: {cardId: 'bad'}, priority: 'red', baseVersion: 0}
  ], linked: {'alice:one': {}}}));
  const f = fixture({storage}); await f.engine.start(); f.engine.localChanged({}, {25: 'red'}); await f.engine.flush();
  assert.equal(f.visible.wants[25], 'red'); assert.equal(f.engine.pendingExport().operations[0].operationId, 'bad');
  f.engine.discardPending(); assert.equal(f.engine.pendingForCurrent().length, 0);
});
test('lost response and simultaneous receipts never decrement twice', async () => {
  const f = fixture(); await f.engine.start(); f.engine.localChanged({}, {25: 'red'}); await f.engine.flush();
  f.engine.adjustSpeciesQuantity(25, 2, 'red'); await f.engine.flush(); f.adapter.loseResponse = true;
  f.engine.adjustSpeciesQuantity(25, -1, 'red'); await f.engine.flush(); assert.equal(f.engine.pendingForCurrent().length, 1);
  await f.engine.flush(); assert.equal(f.visible.quantities[25], 2); assert.equal(f.engine.pendingForCurrent().length, 0);
});
test('completed journal compaction retains dependency versions and first-link state', () => {
  const storage = new MemoryStorage(), store = new SyncStore(storage);
  const a = {operationId: 'a', userId: 'alice', listId: 'one', kind: 'species-priority', dexNumber: 25, priority: 'red', baseVersion: 0, firstConnect: true};
  const b = {...a, operationId: 'b', baseVersion: null, dependsOn: 'a', priority: 'orange', firstConnect: false};
  const c = {...b, operationId: 'c', dependsOn: 'b', priority: 'red'};
  store.append([a, b]); store.acknowledge(a, {priority: 'red', version: 1}); store.acknowledge(b, {priority: 'orange', version: 2});
  store.append([c]); store.compact();
  const state = store.read(); assert.equal(state.pending.length, 1); assert.equal(state.pending[0].baseVersion, 2);
  assert.equal(state.receipts.find(receipt => receipt.operationId === 'a').compacted, true);
  assert(store.linked('alice', 'one'));
  // An old tab replaying the completed batch cannot resurrect its operations.
  store.append([a, b]); assert.equal(store.read().pending.length, 1);
});
test('new edits written by a legacy tab after migration remain discoverable', () => {
  const storage = new MemoryStorage(), store = new SyncStore(storage); store.migrate();
  const op = {operationId: 'late', userId: 'alice', listId: 'one', dexNumber: 25, priority: 'red', baseVersion: 0};
  storage.setItem(SYNC_STATE_KEY, JSON.stringify({version: 1, pending: [op]}));
  assert.equal(store.read().pending[0].operationId, 'late');
  store.acknowledge(op, {priority: 'red', version: 1}); assert.equal(store.read().pending.length, 0);
});
test('quota exhaustion cannot prevent sign-out or expose recovery afterward', async () => {
  const f = fixture(); await f.engine.start(); let signedOut = false;
  f.adapter.signOut = async () => { signedOut = true; }; f.storage.fail = true;
  await f.engine.signOut(); assert(signedOut); assert.equal(f.engine.latestBackup(), null);
});

test('blocked and cyclic dependencies are all reviewable while independent edits continue', () => {
  const storage = new MemoryStorage(), store = new SyncStore(storage);
  const base = {userId: 'alice', listId: 'one', dexNumber: 25, priority: 'red', baseVersion: 0};
  store.append([
    {...base, operationId: 'a', dependsOn: 'b'}, {...base, operationId: 'b', dependsOn: 'a'},
    {...base, operationId: 'c', dependsOn: 'b'}, {...base, operationId: 'd', dependsOn: 'missing'},
    {...base, operationId: 'e', dependsOn: 'd'}, {...base, operationId: 'ok'}
  ]);
  const state = store.read();
  assert.equal(state.issues.length, 5);
  assert.deepEqual(state.pending.filter(op => !op.problem).map(op => op.operationId), ['ok']);
});

test('authorization lost during a write retires cached access and preserves the queue', async () => {
  const f = fixture(); await f.engine.start(); f.engine.backup();
  f.adapter.applyOperation = async () => { throw Object.assign(Error('Access removed'), {code: '42501'}); };
  f.engine.localChanged({}, {25: 'red'}); await f.engine.flush();
  assert.equal(f.engine.membership, null); assert.equal(f.engine.latestBackup(), null);
  assert.equal(new SyncStore(f.storage).read().pending.length, 1);
  f.offline(); await f.engine.retry(); assert.equal(f.engine.membership, null);
});

test('a second tab uses acknowledged versions when editing the same target', async () => {
  const a = fixture(); await a.engine.start();
  const b = fixture({adapter: a.adapter, storage: a.storage}); await b.engine.start();
  a.engine.localChanged({}, {25: 'red'}); await a.engine.flush();
  await b.engine.storageChanged();
  b.engine.localChanged(b.visible.wants, {25: 'orange'}); await b.engine.flush();
  assert.equal(b.visible.wants[25], 'orange'); assert.equal(b.engine.snapshot.mode, 'ready');
  a.engine.setExactCard(card, 'red'); await a.engine.flush();
  a.engine.adjustExactQuantity(card, -1, 'red'); await a.engine.flush();
  await b.engine.storageChanged();
  b.engine.setExactCard(card, 'orange'); await b.engine.flush();
  assert.equal(b.visible.cards[key].priority, 'orange'); assert.equal(b.engine.snapshot.mode, 'ready');
});

test('receipt UUID order cannot undo a later species restoration or quantity', async () => {
  const f = fixture(); await f.engine.start();
  const base = {userId: 'alice', listId: 'one', dexNumber: 25, baseVersion: 0};
  f.engine.store.acknowledge({...base, operationId: 'a', kind: 'species-priority', priority: 'red'}, {priority: 'red', version: 4});
  f.engine.store.acknowledge({...base, operationId: 'z', kind: 'species-quantity', quantityDelta: -1}, {priority: null, quantity: 0, version: 3, quantity_version: 3});
  f.engine.writeVisible(); assert.equal(f.visible.quantities[25], 1); assert.equal(f.visible.wants[25], 'red');
  f.engine.store.acknowledge({...base, operationId: 'b', kind: 'species-priority', priority: 'orange'}, {priority: 'orange', version: 5});
  f.engine.store.acknowledge({...base, operationId: 'y', kind: 'species-quantity', quantityDelta: 2}, {priority: 'red', quantity: 3, version: 4, quantity_version: 5});
  f.engine.writeVisible(); assert.equal(f.visible.quantities[25], 3); assert.equal(f.visible.wants[25], 'orange');
});
