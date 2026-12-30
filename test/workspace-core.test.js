import test from 'node:test';
import assert from 'node:assert/strict';
import {layoutPages, positionAfterPage, slotState, progress, containerProgress, errorDetail, friendlyError, isConflict, isReleaseWarning, availabilityText, requirementFacts, reservationText} from '../workspace-core.js';
import {layoutPages as referencePages, pokedexTemplate} from '../scripts/binder-reference.mjs';
import {createFeatures, fetchContainer, saveBinder, confirmFill, createCollection} from '../workspace-api.js';
import {saveDeckConfirmed} from '../lorcana-deck-state.js';
import {collectionsOfGame, validCollections} from '../lorcana-collections.js';
import {setLegacyUpgrade, modesFor} from '../lorcana-wishlists.js';

const entries = items => items.map((kind, index) => ({id: 'e' + index, kind, position: index, requirementId: kind === 'requirement' ? 'r' + index : null}));

test('pages match the reference model: breaks pad the page, repeated breaks and a trailing break do nothing', () => {
  const kinds = ['requirement', 'requirement', 'break', 'requirement', 'break', 'break', 'blank', 'requirement', 'requirement', 'requirement', 'break'];
  for (const size of [4, 6, 9]) {
    const mine = layoutPages(entries(kinds), size);
    const reference = referencePages(kinds.map((kind, index) => kind === 'break' ? {type: 'break'} : kind === 'blank' ? {type: 'blank'} : {type: 'slot', id: 'r' + index}), size);
    assert.deepEqual(mine.pages.map(page => page.map(pocket => pocket.kind)), reference.pages.map(page => page.map(pocket => pocket.kind)));
    assert.equal(mine.slots, reference.slots);
    assert.equal(mine.blanks, reference.blanks);
  }
});

test('the Pokédex layout fills 117 pages of nine, starting every generation on a new page', () => {
  const template = pokedexTemplate().map((entry, index) => ({id: 'e' + index, kind: entry.type === 'break' ? 'break' : 'requirement', position: index}));
  const result = layoutPages(template, 9);
  assert.equal(result.pages.length, 117);
  assert.equal(result.slots, 1025);
  assert.equal(result.pages.flat().filter(pocket => pocket.kind === 'padding').length, 28);
});

test('a slot added at the end of a page lands before the break that follows it', () => {
  const layout = entries(['requirement', 'requirement', 'break', 'requirement']);
  assert.equal(positionAfterPage(layout, 4, 0), 2);
  assert.equal(positionAfterPage(layout, 4, 1), 4);
  assert.equal(positionAfterPage([], 9, 0), 0);
  assert.throws(() => layoutPages([], 5), RangeError);
});

test('slot state and progress follow the copies placed', () => {
  assert.equal(slotState({quantity: 2, assigned: 0}), 'open');
  assert.equal(slotState({quantity: 2, assigned: 1}), 'partial');
  assert.equal(slotState({quantity: 2, assigned: 2}), 'filled');
  assert.equal(slotState({quantity: 2, assigned: 0, completedAt: '2026-01-01'}), 'completed');
  assert.deepEqual(progress([{quantity: 1, assigned: 1}, {quantity: 1, assigned: 0}, {quantity: 1, assigned: 0, completedAt: 'x'}]), {total: 3, filled: 2, percent: 66});
  assert.deepEqual(containerProgress({requirements: 0, filled: 0}), {total: 0, filled: 0, percent: 0});
  assert.deepEqual(requirementFacts({targetKind: 'subject', language: 'en', finish: 'holo', rarityPolicy: 'normal'}), ['EN', 'holo', 'Regular cards only']);
});

test('database errors become sentences and keep their JSON detail', () => {
  const stock = Object.assign(Error('Copies are reserved by active decks or binders'), {code: '23514', details: JSON.stringify({containers: [{name: 'Deck A', quantity: 2}, {name: 'Binder B', quantity: 1}]})});
  assert.deepEqual(errorDetail(stock).containers.length, 2);
  assert.match(friendlyError(stock), /Reserved by Deck A \(2\), Binder B\./);
  assert.equal(reservationText([]), '');
  const stale = Object.assign(Error('This binder changed elsewhere. Refresh and review your edit again'), {code: '40001'});
  assert.equal(isConflict(stale), true);
  assert.match(friendlyError(stale), /another device/);
  const release = Object.assign(Error('Saving would release copies reserved by an active deck'), {details: '[{"name":"Deck A","release":2}]'});
  assert.equal(isReleaseWarning(release), true);
  assert.equal(errorDetail(Error('plain')), null);
  assert.equal(errorDetail({details: 'not json'}), null);
  assert.equal(friendlyError(Error('Unknown language')), 'Unknown language');
});

test('availability text lists reserved finishes only', () => {
  assert.equal(availabilityText([{finish: 'foil', owned: 3, reserved: 2, available: 1, reservations: [{name: 'Deck A', quantity: 2}]}, {finish: 'normal', owned: 1, reserved: 0, available: 1, reservations: []}]), 'foil: 2 reserved (Deck A ×2), 1 available');
  assert.equal(availabilityText([]), '');
});

test('features are asked once per person and fall back to the old model when the database does not know them', async () => {
  const calls = [];
  const seen = [];
  const features = createFeatures({rpc: async name => { calls.push(name); return {reservations: true, perGameCollections: true}; }, onChange: value => seen.push(value)});
  assert.deepEqual(features.get(), {reservations: false, perGameCollections: false});
  await features.ensure('u1'); await features.ensure('u1');
  assert.equal(calls.length, 1);
  assert.deepEqual(features.get(), {reservations: true, perGameCollections: true});
  await features.ensure('u2');
  assert.equal(calls.length, 2);
  const old = createFeatures({rpc: async () => { throw Object.assign(Error('function not found'), {code: '42883'}); }});
  assert.deepEqual(await old.ensure('u1'), {reservations: false, perGameCollections: false});
});

test('a binder of more than 1,000 entries is read in windows and joined', async () => {
  const calls = [];
  const rpc = async (name, args) => {
    calls.push(args.p_offset);
    const start = args.p_offset, count = Math.min(1000, 1500 - start);
    return {id: 'b', total: 1500, layout: Array.from({length: count}, (_, i) => ({id: 'e' + (start + i)})), requirements: Array.from({length: count}, (_, i) => ({id: 'r' + (start + i)}))};
  };
  const binder = await fetchContainer(rpc, 'b');
  assert.deepEqual(calls, [0, 1000]);
  assert.equal(binder.layout.length, 1500);
  assert.equal(binder.requirements.at(-1).id, 'r1499');
});

test('writes carry an operation ID and the arguments the database expects', async () => {
  const sent = [];
  const rpc = async (name, args) => { sent.push([name, args]); return {}; };
  await saveBinder(rpc, 'c', 4, {ops: []});
  await confirmFill(rpc, 'c', [{requirementId: 'r', cardId: 'k', finish: 'normal', quantity: 1, ambiguous: true}]);
  await createCollection(rpc, 'Mine', 'pokemon', true);
  await createCollection(rpc, 'Mine', 'pokemon', false);
  assert.match(sent[0][1].p_operation_id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(sent[1][1].p_placements, [{requirementId: 'r', cardId: 'k', finish: 'normal', quantity: 1}]);
  assert.deepEqual(sent[2][1], {p_name: 'Mine', p_game: 'pokemon'});
  assert.deepEqual(sent[3][1], {p_name: 'Mine'});
});

test('a deck save that would release reserved copies asks first, then repeats the save with confirmation', async () => {
  const snapshot = {revision: 3, state: {ownedProducts: {}, decks: []}};
  const calls = [];
  const rpc = async (name, args) => {
    calls.push(args);
    if (!args.p_confirm_release) throw Object.assign(Error('Saving would release copies reserved by an active deck'), {details: JSON.stringify([{name: 'Deck A', release: 2}])});
    return snapshot;
  };
  const asked = [];
  const saved = await saveDeckConfirmed(rpc, 'c', 2, {ownedProducts: {}, decks: []}, text => { asked.push(text); return true; });
  assert.equal(saved.revision, 3);
  assert.match(asked[0], /releases 2 reserved copies from Deck A/);
  assert.equal(calls.length, 2);
  assert.notEqual(calls[0].p_operation_id, calls[1].p_operation_id);
  await assert.rejects(saveDeckConfirmed(rpc, 'c', 2, {ownedProducts: {}, decks: []}, () => false), error => error.cancelled === true);
});

test('collections belong to one game once the database says so, and Upgrade can be switched off', () => {
  const base = {id: '11111111-1111-4111-8111-111111111111', name: 'A', permission: 'owner'};
  const list = validCollections([{...base, gameId: 'pokemon', wishlistId: '22222222-2222-4222-8222-222222222222'}, {...base, id: '33333333-3333-4333-8333-333333333333', gameId: 'lorcana'}, {...base, id: '44444444-4444-4444-8444-444444444444'}]);
  assert.deepEqual(collectionsOfGame(list, 'pokemon').map(c => c.id.slice(0, 2)), ['11', '44']);
  assert.equal(list[0].wishlistId, '22222222-2222-4222-8222-222222222222');
  assert.deepEqual(modesFor('card'), ['need', 'upgrade']);
  setLegacyUpgrade(false);
  assert.deepEqual(modesFor('subject'), ['need', 'collect']);
  setLegacyUpgrade(true);
});
