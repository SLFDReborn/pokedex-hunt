import {SyncStore} from './sync-storage.js?v=0.13.11';
import {cardTargetKey, exactIdentity, cleanCard, validDex, validPriority, mergeCollection} from './collection.js?v=0.13.11';
import {emptyRemote, rowsToRemote, rowsToExactRemote, applyPendingCollection, diffWants, mergePreview, saveRecoveryBackup} from './sync-state.js?v=0.13.11';

const OFFLINE_ACCESS_MS = 7 * 24 * 60 * 60 * 1000;
const clone = value => JSON.parse(JSON.stringify(value));
const denied = error => error?.unauthorized || error?.status === 401 || error?.code === '42501' || /jwt|sign in|not authenticated|cannot edit/i.test(error?.message || '');
const sameTarget = (a, b) => a.userId === b.userId && a.listId === b.listId &&
  (a.dexNumber ? a.dexNumber === b.dexNumber : !b.dexNumber && cardTargetKey(a.card.cardId, a.card.language, a.card.variant) === cardTargetKey(b.card.cardId, b.card.language, b.card.variant));

// Reconcile retained receipts with snapshots. A late retry result cannot replace
// a higher priority/quantity version obtained from a newer server read.
export function mergeOperationResult(remote, op, result) {
  if (!result) return;
  if (!op.kind || op.kind.startsWith('species-')) {
    const dex = op.dexNumber, version = Number(result.version), quantityVersion = Number(result.quantity_version || 0);
    if (version >= (remote.versions[dex] || 0)) {
      remote.versions[dex] = version;
      if (result.priority) remote.wants[dex] = result.priority; else delete remote.wants[dex];
      if (result.quantity == null) {
        if (!result.priority) remote.quantities[dex] = 0;
        else if (!remote.quantities[dex]) remote.quantities[dex] = 1;
      }
    }
    if (result.quantity != null && quantityVersion >= (remote.quantityVersions[dex] || 0)) {
      remote.quantities[dex] = Number(result.quantity); remote.quantityVersions[dex] = quantityVersion;
    }
  } else {
    const key = cardTargetKey(op.card.cardId, op.card.language, op.card.variant), old = remote.cards[key];
    if (!old || Number(result.version) > old.version ||
      (Number(result.version) === old.version && Number(result.quantity_version) >= old.quantityVersion)) {
      remote.cards[key] = {...op.card, priority: result.priority, quantity: Number(result.quantity),
        version: Number(result.version), quantityVersion: Number(result.quantity_version)};
    }
  }
}

export class SyncEngine {
  constructor({adapter, storage, getLocalWants, writeLocalWants, getLocalQuantities = () => ({}),
    getLocalExactWants = () => ({}), writeLocalExactWants = () => {}, onState = () => {},
    onFirstConnect = () => {}, onContextChange = () => {}, onOverview = () => {},
    online = () => true, uuid = () => crypto.randomUUID(), now = () => Date.now(),
    lock = (job) => globalThis.navigator?.locks ? navigator.locks.request('dex-hunt-sync-flush-v2', job) : job()}) {
    Object.assign(this, {adapter, storage, getLocalWants, writeLocalWants, getLocalQuantities, getLocalExactWants,
      writeLocalExactWants, onState, onFirstConnect, onContextChange, onOverview, online, uuid, now, lock});
    this.store = new SyncStore(storage); this.store.migrate();
    this.session = null; this.memberships = []; this.membership = null; this.remote = emptyRemote();
    this.overview = {lists: [], byList: {}}; this.generation = 0; this.flushing = false; this.flushPromise = null;
    this.snapshot = {mode: 'signed-out', pending: 0, online: online()}; this.cached = false;
  }
  get saved() { return this.store.read(); }
  setOverview(overview) { this.overview = overview; this.onOverview(clone(overview)); }
  emit(extra = {}) {
    this.snapshot = {...this.snapshot, online: this.online(), ...extra};
    this.snapshot.canManageList = this.canManageList();
    this.onState({...this.snapshot});
  }
  fail(error, prefix = 'Changes could not be saved.') {
    this.emit({mode: 'error', message: `${prefix} ${error.message}`, error}); return false;
  }
  async start() {
    this.adapter.onAuthStateChange((session, event) => setTimeout(() => {
      if (event === 'INITIAL_SESSION') return;
      if (event === 'TOKEN_REFRESHED' && session?.user?.id === this.session?.user?.id) { this.session = session; this.flush(); return; }
      this.useSession(session).catch(error => this.fail(error));
    }, 0));
    await this.useSession(await this.adapter.getSession()); return this;
  }
  clearContext(session) {
    this.session = session; this.membership = null; this.memberships = []; this.remote = emptyRemote();
    this.setOverview({lists: [], byList: {}}); this.onContextChange(session?.user ? {user: session.user, list: null} : null);
  }
  async useSession(session) {
    const generation = ++this.generation, sameAccount = session?.user?.id === this.session?.user?.id;
    if (!sameAccount || !session?.user) this.clearContext(session || null); else this.session = session;
    if (!session?.user) { this.emit({mode: 'signed-out', user: null, list: null, memberships: [], pending: 0, message: 'Sign in with Google to open your private lists.'}); return; }
    this.emit({mode: 'connecting', user: session.user, list: this.membership, memberships: this.memberships, message: 'Loading your private lists…'});
    try {
      if (!this.online()) { this.restoreOffline(); return; }
      await this.adapter.claimInvites?.();
      const memberships = await this.adapter.listMemberships(session.user.id);
      if (generation !== this.generation) return;
      this.memberships = memberships; this.cached = false;
      this.store.saveAccount(session.user.id, {memberships, verifiedAt: this.now()});
      if (!memberships.length) {
        this.clearContext(session);
        this.emit({mode: 'no-lists', user: session.user, list: null, memberships: [], pending: 0, message: 'Create a private list, or ask an owner to invite this account.'}); return;
      }
      const selected = this.store.selected(session.user.id);
      await this.selectList((memberships.find(item => item.listId === selected) || memberships[0]).listId, generation);
    } catch (error) {
      if (generation !== this.generation) return;
      if (!denied(error)) {
        try { this.restoreOffline(); this.emit({message: `Using saved lists; reconnect to verify access. ${error.message}`}); return; } catch {}
      } else {
        this.store.saveAccount(session.user.id, {memberships: [], verifiedAt: this.now()});
      }
      this.clearContext(session);
      this.emit({mode: 'error', user: session.user, list: null, memberships: [], pending: 0, message: `Could not load private lists: ${error.message}`, error});
    }
  }
  restoreOffline() {
    const user = this.session?.user, account = user && this.store.account(user.id);
    if (!account || !account.memberships?.length || this.now() - account.verifiedAt > OFFLINE_ACCESS_MS) throw Error('Connect to verify list access before using saved lists. Offline access lasts seven days after verification.');
    this.memberships = account.memberships; this.cached = true;
    const selected = this.store.selected(user.id), list = this.memberships.find(item => item.listId === selected) || this.memberships[0];
    this.restoreList(list); this.restoreOverview(); this.writeVisible(); this.emitReady();
  }
  restoreList(list) {
    const remote = this.store.snapshot(this.session.user.id, list.listId);
    if (!remote || !this.store.linked(this.session.user.id, list.listId)) throw Error('Open this list online once before using it offline.');
    this.membership = list; this.remote = remote;
    this.store.select(this.session.user.id, list.listId);
    this.onContextChange({user: this.session.user, list});
  }
  restoreOverview() {
    const byList = {};
    for (const list of this.memberships) {
      const remote = this.store.snapshot(this.session.user.id, list.listId);
      if (remote) byList[list.listId] = this.visible(remote, list.listId);
    }
    this.setOverview({lists: [...this.memberships], byList});
  }
  async selectList(listId, generation = ++this.generation) {
    const membership = this.memberships.find(item => item.listId === listId);
    if (!membership) throw Error('This private list is not available.');
    if (!this.online() || this.cached) {
      this.restoreList(membership); this.restoreOverview(); this.writeVisible(); this.emitReady(); return;
    }
    this.membership = membership; this.remote = emptyRemote();
    this.store.select(this.session.user.id, listId);
    this.onContextChange({user: this.session.user, list: membership});
    this.emit({mode: 'connecting', user: this.session.user, list: membership, memberships: this.memberships, message: 'Loading private wants…'});
    const remote = await this.fetchRemote(listId);
    if (generation !== this.generation) return;
    this.remote = remote; this.persistRemote();
    await this.refreshOverview(generation); if (generation !== this.generation) return;
    if (!this.store.linked(this.session.user.id, listId)) {
      const local = this.localCollection();
      saveRecoveryBackup(this.storage, local.wants, 'before-first-sync', this.session.user.id, listId, new Date(this.now()), local.quantities, local.cards);
      if (!this.canEdit() || (!Object.keys(local.wants).length && !Object.keys(local.cards).length)) this.store.link(this.session.user.id, listId);
      else {
        const merged = mergeCollection(this.visible(remote, listId), local);
        const preview = {...mergePreview(local.wants, remote.wants), localExactCount: Object.keys(local.cards).length,
          sharedExactCount: Object.values(remote.cards).filter(card => card.quantity > 0).length,
          mergedSpeciesCopies: Object.values(merged.quantities).reduce((sum, quantity) => sum + quantity, 0)};
        this.emit({mode: 'needs-import', preview, pending: this.pendingForCurrent().length, message: 'Choose how to connect this device to the shared list.'});
        this.onFirstConnect(preview); return;
      }
    }
    this.writeVisible(); this.emitReady(); await this.flush();
    if (this.pendingForCurrent().length && !this.flushing && this.snapshot.mode !== 'error') await this.flush();
  }
  async fetchRemote(listId) {
    const [rows, exact] = await Promise.all([this.adapter.fetchWants(listId), this.adapter.fetchExactWants?.(listId) || []]);
    return {...emptyRemote(), ...rowsToRemote(rows), cards: rowsToExactRemote(exact)};
  }
  persistRemote() { this.store.saveSnapshot(this.session.user.id, this.membership.listId, this.remote); }
  localCollection() { return clone({wants: this.getLocalWants(), quantities: this.getLocalQuantities(), cards: this.getLocalExactWants()}); }
  linkKey() { return `${this.session?.user?.id || ''}:${this.membership?.listId || ''}`; }
  pendingForCurrent() { return this.saved.pending.filter(op => op.userId === this.session?.user?.id && op.listId === this.membership?.listId); }
  isReady() { return !!this.membership && ['ready', 'offline', 'syncing', 'error'].includes(this.snapshot.mode); }
  canEdit() {
    if ((!this.online() || this.cached) && this.session?.user) {
      const verified = this.store.account(this.session.user.id)?.verifiedAt;
      if (!verified || this.now() - verified > OFFLINE_ACCESS_MS) return false;
    }
    return !!this.membership && ['owner', 'editor'].includes(this.membership.permission);
  }
  reconciled(remote, listId, state = this.saved) {
    const result = clone(remote), userId = this.session.user.id;
    const receipts = state.receipts.filter(receipt => !receipt.compacted && receipt.userId === userId && receipt.listId === listId);
    // Species priority responses omit quantities. Apply earlier full quantity
    // receipts before later restore/remove results, regardless of UUID order.
    receipts.sort((a, b) => Number(a.result?.version || 0) - Number(b.result?.version || 0) || Number(a.result?.quantity_version || 0) - Number(b.result?.quantity_version || 0));
    for (const receipt of receipts) mergeOperationResult(result, receipt.operation, receipt.result);
    return result;
  }
  visible(remote, listId) {
    const state = this.saved;
    return applyPendingCollection(this.reconciled(remote, listId, state), state.pending.filter(op => !op.problem), this.session.user.id, listId);
  }
  writeVisible() {
    if (!this.session?.user || !this.membership) return;
    const visible = this.visible(this.remote, this.membership.listId);
    this.writeLocalWants(visible.wants, visible.quantities); this.writeLocalExactWants(visible.cards);
    this.setOverview({lists: [...this.memberships], byList: {...this.overview.byList, [this.membership.listId]: visible}});
  }
  async refreshOverview(generation = this.generation) {
    if (!this.adapter.fetchAllWants) { this.restoreOverview(); return; }
    const [rows, exact] = await Promise.all([this.adapter.fetchAllWants(), this.adapter.fetchAllExactWants?.() || []]);
    if (generation !== this.generation) return;
    for (const membership of this.memberships) {
      const listId = membership.listId;
      this.store.saveSnapshot(this.session.user.id, listId, {...emptyRemote(),
        ...rowsToRemote(rows.filter(row => row.list_id === listId)), cards: rowsToExactRemote(exact.filter(row => row.list_id === listId))});
      // Other lists have no legacy local context to merge until opened; the
      // snapshot permits read-only Hunt offline without silently claiming it.
    }
    this.restoreOverview();
  }
  emitReady(message = 'Shared list is up to date.') {
    const operations = this.pendingForCurrent(), pending = operations.length, blocked = operations.filter(op => op.problem).length;
    const offline = !this.online() || this.cached;
    this.emit({mode: offline ? 'offline' : blocked ? 'error' : pending ? 'syncing' : 'ready', user: this.session.user,
      list: this.membership, memberships: this.memberships, pending, blocked,
      message: blocked ? `${blocked} saved edit${blocked === 1 ? '' : 's'} need review. Export them before discarding.` :
        offline ? `${pending} change${pending === 1 ? '' : 's'} saved locally. Reconnect to verify access and sync.` : message});
  }
  makeOperation(fields, pending, remote = this.reconciled(this.remote, this.membership.listId)) {
    const op = {operationId: this.uuid(), userId: this.session.user.id, listId: this.membership.listId,
      createdAt: new Date(this.now()).toISOString(), ...fields};
    const previous = [...pending].reverse().find(item => !item.problem && sameTarget(item, op));
    const remoteVersion = op.dexNumber ? remote.versions[op.dexNumber] || 0 : remote.cards[cardTargetKey(op.card.cardId, op.card.language, op.card.variant)]?.version || 0;
    op.dependsOn = previous?.operationId || null;
    op.baseVersion = previous ? null : remoteVersion;
    pending.push(op); return op;
  }
  commit(operations) {
    try { this.store.append(operations); this.writeVisible(); this.emitReady(); this.flush(); return true; }
    catch (error) { return this.fail(error, 'Could not save this edit. Your previous saved changes are intact.'); }
  }
  enqueueDiff(before, after) {
    if (!this.canEdit()) return false;
    const state = this.saved, pending = state.pending, remote = this.reconciled(this.remote, this.membership.listId, state);
    return this.commit(diffWants(before, after).map(change => this.makeOperation({kind: 'species-priority', ...change}, pending, remote)));
  }
  localChanged(before, after) { return this.isReady() && this.enqueueDiff(before, after); }
  adjustSpeciesQuantity(dexNumber, quantityDelta, revivePriority) {
    if (!this.canEdit() || !this.isReady() || !validDex(Number(dexNumber)) || !Number.isInteger(quantityDelta) || !quantityDelta || Math.abs(quantityDelta) > 999 || !validPriority(revivePriority)) return false;
    return this.commit([this.makeOperation({kind: 'species-quantity', dexNumber: Number(dexNumber), quantityDelta, revivePriority}, this.saved.pending)]);
  }
  setExactCard(raw, priority) {
    const card = {...raw, ...exactIdentity(raw)};
    if (!this.canEdit() || !this.isReady() || !cleanCard({...card, priority, quantity: 1})) return false;
    return this.commit([this.makeOperation({kind: 'exact-set', card, priority}, this.saved.pending)]);
  }
  adjustExactQuantity(raw, quantityDelta, revivePriority) {
    const card = {...raw, ...exactIdentity(raw)};
    if (!this.canEdit() || !this.isReady() || !cleanCard({...card, priority: revivePriority, quantity: 1}) || !Number.isInteger(quantityDelta) || !quantityDelta || Math.abs(quantityDelta) > 999) return false;
    return this.commit([this.makeOperation({kind: 'exact-quantity', card, quantityDelta, revivePriority}, this.saved.pending)]);
  }
  collectionOperations(before, next) {
    const state = this.saved, pending = state.pending, remote = this.reconciled(this.remote, this.membership.listId, state);
    const operations = [], add = fields => operations.push(this.makeOperation(fields, pending, remote));
    for (const change of diffWants(before.wants, next.wants)) add({kind: 'species-priority', ...change});
    for (const [dex, priority] of Object.entries(next.wants)) {
      const delta = (next.quantities[dex] || 1) - (before.wants[dex] ? before.quantities[dex] || 1 : 1);
      if (delta) add({kind: 'species-quantity', dexNumber: Number(dex), quantityDelta: delta, revivePriority: priority});
    }
    for (const key of new Set([...Object.keys(before.cards), ...Object.keys(next.cards)])) {
      const old = before.cards[key], card = next.cards[key];
      if (!card) { add({kind: 'exact-quantity', card: old, quantityDelta: -old.quantity, revivePriority: old.priority}); continue; }
      if (!old || old.priority !== card.priority) add({kind: 'exact-set', card, priority: card.priority});
      const delta = card.quantity - (old?.quantity || 1);
      if (delta) add({kind: 'exact-quantity', card, quantityDelta: delta, revivePriority: card.priority});
    }
    return operations;
  }
  replaceCollection(next) {
    if (!this.canEdit() || !this.isReady()) return false;
    return this.commit(this.collectionOperations(this.localCollection(), next));
  }
  async resolveFirstConnect(choice) {
    if (this.snapshot.mode !== 'needs-import') return;
    if (!['merge', 'shared'].includes(choice)) throw Error('Unknown first-sync choice.');
    const shared = this.visible(this.remote, this.membership.listId), local = this.localCollection();
    const operations = choice === 'merge' ? this.collectionOperations(shared, mergeCollection(shared, local)) : [];
    if (operations.length) { operations[0].firstConnect = true; this.store.append(operations); }
    else this.store.link(this.session.user.id, this.membership.listId);
    this.writeVisible(); this.emitReady(); await this.flush();
  }
  async refresh() {
    if (!this.session?.user) return;
    if (!this.online()) { if (this.membership) { this.writeVisible(); this.emitReady(); } return; }
    return this.retry();
  }
  flush() {
    if (this.flushPromise) return this.flushPromise;
    if (!this.session?.user || !this.membership || !this.online() || this.cached || !this.canEdit() || this.snapshot.mode === 'needs-import') return Promise.resolve();
    const generation = this.generation, userId = this.session.user.id, listId = this.membership.listId;
    this.flushing = true;
    this.flushPromise = Promise.resolve().then(() => this.lock(() => this.runFlush(generation, userId, listId)))
      .catch(error => { if (this.contextMatches(generation, userId, listId)) this.fail(error, 'Sync paused; saved changes remain on this device.'); })
      .finally(() => { this.flushing = false; this.flushPromise = null; });
    return this.flushPromise;
  }
  async runFlush(generation, userId, listId) {
    if (!this.contextMatches(generation, userId, listId) || !this.pendingForCurrent().length) return;
    // Revalidate after acquiring the cross-tab lock, before any mutation.
    const session = await this.adapter.getSession();
    if (!this.contextMatches(generation, userId, listId) || session?.user?.id !== userId) return;
    const memberships = await this.adapter.listMemberships(userId);
    if (!this.contextMatches(generation, userId, listId)) return;
    this.memberships = memberships;
    this.store.saveAccount(userId, {memberships, verifiedAt: this.now()});
    const membership = memberships.find(item => item.listId === listId);
    if (!membership) { this.clearContext(session); this.emit({mode: 'error', user: session.user, list: null, memberships, pending: 0, message: 'Access to this list was removed. Its queued changes were retained but not sent.'}); return; }
    this.membership = membership;
    if (!this.canEdit()) { this.emitReady('This list is now view only; queued changes were not sent.'); return; }
    let conflictMessage = '';
    while (this.contextMatches(generation, userId, listId) && this.online()) {
      const op = this.pendingForCurrent().find(item => !item.problem && !item.dependsOn && item.baseVersion !== null);
      if (!op) break;
      this.emit({mode: 'syncing', user: session.user, list: membership, pending: this.pendingForCurrent().length, message: 'Syncing saved changes…'});
      try {
        const result = await this.adapter.applyOperation(op);
        // A receipt is safe to persist after a context change: it is explicitly
        // bound to the operation's original user/list, never the active context.
        this.store.acknowledge(op, result);
        if (!this.contextMatches(generation, userId, listId)) return;
        mergeOperationResult(this.remote, op, result); this.persistRemote(); this.writeVisible();
      } catch (error) {
        if (!this.contextMatches(generation, userId, listId)) return;
        if (error.conflict || error.code === '40001') {
          // Descendants are explicitly blocked by the discarded parent receipt.
          this.store.acknowledge(op);
          conflictMessage = 'A newer shared priority won. Review the target before editing again.';
          continue;
        }
        if (denied(error)) {
          // A server denial is not an offline outage. Retire cached access so
          // neither editing nor recovery can continue under a revoked role.
          this.store.saveAccount(userId, {memberships: [], verifiedAt: this.now()});
          this.clearContext(session);
          this.emit({mode: 'error', user: session.user, list: null, memberships: [], pending: 0,
            message: `Access must be verified again. Saved edits were retained. ${error.message}`});
          return;
        }
        if (/^(?:22|23)/.test(error.code || '')) { this.store.block(op, error.message); continue; }
        throw error;
      }
    }
    if (!this.contextMatches(generation, userId, listId)) return;
    if (this.online()) {
      const remote = await this.fetchRemote(listId);
      if (!this.contextMatches(generation, userId, listId)) return;
      this.remote = remote; this.persistRemote();
    }
    this.store.compact(); this.writeVisible(); this.emitReady();
    if (conflictMessage) this.emit({mode: 'error', message: conflictMessage});
  }
  contextMatches(generation, userId, listId) { return generation === this.generation && this.session?.user?.id === userId && this.membership?.listId === listId; }
  async retry() { return this.useSession(await this.adapter.getSession()); }
  async storageChanged() { if (this.isReady()) { this.writeVisible(); this.emitReady(); await this.flush(); } }
  pendingExport() { return {format: 'pokedex-hunt-pending', version: 2, userId: this.session?.user?.id, listId: this.membership?.listId, operations: this.pendingForCurrent()}; }
  discardPending() {
    if (this.flushing) throw Error('Wait for synchronization to finish before discarding saved edits.');
    for (const op of this.pendingForCurrent()) this.store.acknowledge(op);
    this.writeVisible(); this.emitReady();
  }
  async signIn() { return this.adapter.signIn(); }
  async signOut() {
    try { if (this.membership) this.backup('before-sign-out'); }
    catch (error) { this.fail(error, 'A new recovery copy could not be saved. Signing out will still proceed.'); }
    await this.adapter.signOut(); await this.useSession(null);
  }
  async createList(name, marker) {
    if (!this.session?.user) throw Error('Sign in before creating a list.');
    const membership = await this.adapter.createList(name, marker);
    this.store.select(this.session.user.id, membership.listId); await this.retry(); return membership;
  }
  canManageList() {
    return !!this.session?.user && this.membership?.permission === 'owner' && !this.cached && this.online()
      && ['ready', 'syncing', 'needs-import', 'error'].includes(this.snapshot.mode);
  }
  requireOwner() { if (!this.canManageList()) throw Error('Connect as a list owner to manage this list.'); }
  async renameList(name, marker) { this.requireOwner(); await this.adapter.renameList(this.membership.listId, name, marker); await this.retry(); }
  async inviteMember(email, permission = 'owner') { this.requireOwner(); return this.adapter.inviteMember(this.membership.listId, email, permission); }
  async listSharing() { this.requireOwner(); return this.adapter.listSharing(this.membership.listId); }
  async removeMember(id) { this.requireOwner(); await this.adapter.removeMember(this.membership.listId, id); }
  async setMemberPermission(id, permission) { this.requireOwner(); await this.adapter.setMemberPermission(this.membership.listId, id, permission); }
  async cancelInvite(id) { this.requireOwner(); await this.adapter.cancelInvite(this.membership.listId, id); }
  backup(reason = 'manual-backup') {
    if (!this.session?.user || !this.membership) return null;
    return saveRecoveryBackup(this.storage, this.getLocalWants(), reason, this.session.user.id, this.membership.listId,
      new Date(this.now()), this.getLocalQuantities(), this.getLocalExactWants());
  }
  latestBackup() {
    const userId = this.session?.user?.id, listId = this.membership?.listId;
    if (!userId || !listId || !this.memberships.some(item => item.listId === listId)) return null;
    return this.store.backups(userId, listId)[0] || null;
  }
}
