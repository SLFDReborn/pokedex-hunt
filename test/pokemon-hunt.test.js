import test from 'node:test';
import assert from 'node:assert/strict';
import {setupPokemonHunt} from '../pokemon-hunt.js';

const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)); };
test('Pok\u00e9mon Hunt selects multiple sets by era before showing cards and keeps selection on refresh', async t => {
  const nodes = new Map(), originals = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, {value: '', innerHTML: '', textContent: '', hidden: false, disabled: false,
      addEventListener(name, fn) { this[name] = fn; }, querySelectorAll() { return []; },
      setAttribute() {}, focus() {}, showModal() {}, close() {}});
    return nodes.get(id);
  };
  const install = (key, value) => { originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key)); Object.defineProperty(globalThis, key, {configurable: true, value}); };
  t.after(() => { for (const [key, descriptor] of originals) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  install('document', {getElementById: node, createElement: () => node('dialog'), body: {append() {}}});
  install('window', {addEventListener() {}});
  install('navigator', {onLine: true});
  install('localStorage', {getItem() { return null; }, setItem() {}});
  const sets = [{id: 'sv01', code: 'SVI', name: 'Scarlet & Violet'}, {id: 'sv02', code: 'PAL', name: 'Paldea Evolved'}, {id: 'me01', code: 'MEG', name: 'Mega Evolution'}];
  const cards = sets.map((set, index) => ({id: String(index), externalId: `${set.id}-1`, name: `Card ${index}`, setCode: set.code, setName: set.name, collectorNumber: '1', finishes: ['normal']}));
  let account = {userId: 'owner'};
  const controller = setupPokemonHunt({getAccount: () => account, notify() {}, loadCatalogue: async () => ({sets}), rpc: async name => {
    if (name === 'accounts_claim_invites') return 0;
    if (name === 'wishlist_list_mine') return [{id: 'list', name: 'Wishlist', permission: 'owner'}];
    if (name === 'wishlist_find_inbox') return {items: []};
    if (name === 'wishlist_hunt') return {cards, matches: cards.map(card => ({cardId: card.id, listId: 'list', wantId: card.id, mode: 'need', remaining: 1})), next: null};
    throw Error(name);
  }});
  controller.setActive(true); await flush();
  assert.equal(node('pokemonHuntSetsPanel').hidden, false);
  assert.equal(node('pokemonHuntCardsPanel').hidden, true);
  assert.equal(node('pokemonHuntViewCards').disabled, true);
  assert.match(node('pokemonHuntSetList').innerHTML, /data-era="sv"/);
  assert.match(node('pokemonHuntSetList').innerHTML, /data-era="me"/);
  const clickSet = code => node('pokemonHuntSetList').click({target: {closest: () => ({dataset: {set: code}})}});
  clickSet('SVI'); clickSet('MEG');
  node('pokemonHuntViewCards').onclick();
  assert.equal(node('pokemonHuntCardsPanel').hidden, false);
  assert.match(node('pokemonHuntGrid').innerHTML, /Card 0/);
  assert.match(node('pokemonHuntGrid').innerHTML, /Card 2/);
  assert.doesNotMatch(node('pokemonHuntGrid').innerHTML, /Card 1/);
  await node('pokemonHuntRefresh').onclick();
  assert.equal(node('pokemonHuntCardsPanel').hidden, false);
  assert.match(node('pokemonHuntResultSets').textContent, /2 sets/);
  node('pokemonHuntBackToSets').onclick();
  node('pokemonHuntSetList').change({target: {closest: () => ({dataset: {series: 'sv'}, checked: true})}});
  assert.match(node('pokemonHuntSetSummary').textContent, /3 sets selected/);
  node('pokemonHuntSetSearch').value = 'mega'; node('pokemonHuntSetSearch').input();
  assert.doesNotMatch(node('pokemonHuntSetList').innerHTML, /data-era="sv"/);
  assert.match(node('pokemonHuntSetSummary').textContent, /3 sets selected/);
  node('pokemonHuntClearSets').onclick();
  assert.equal(node('pokemonHuntViewCards').disabled, true);
  account = null; controller.contextChanged();
  assert.equal(node('pokemonHuntCardsPanel').hidden, true);
});
