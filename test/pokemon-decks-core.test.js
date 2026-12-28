import test from 'node:test';
import assert from 'node:assert/strict';
import {copyWarnings, deckCompletion, deckCover, deckListText, deckCardIds, deckSize, isBasicEnergy} from '../pokemon-deck-core.js';
import {speciesItems, speciesProgress, filterSpecies, dexLabel} from '../pokemon-species-core.js';
import {validDeck, validDeckState, draftToDeck, upsertDeck, removeDeck, stateOfGame, fetchHuntDecks, emptyDeckState, deckEntryKey} from '../lorcana-deck-state.js';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ID1 = '11111111-1111-4111-8111-111111111111', ID2 = '22222222-2222-4222-8222-222222222222';
const NOW = '2026-12-28T10:00:00.000Z';
const card = (uuid, name, owned = {}, extra = {}) => ({uuid, name, owned, setName: 'Scarlet & Violet', setCode: 'SVI', number: '7', subjects: [], traits: [], ...extra});
const cards = new Map([[A, card(A, 'Pikachu', {normal: 2, holo: 1}, {subjects: [{kind: 'species', id: 's25'}]})], [B, card(B, 'Basic Fire Energy', {normal: 9})], [C, card(C, 'Professor’s Research')]]);

test('a deck is complete only for the copies the collection holds: chosen finishes take theirs first, any-finish entries share the rest', () => {
  const deck = {entries: [{cardId: A, finish: 'any', quantity: 3}, {cardId: A, finish: 'holo', quantity: 1}, {cardId: B, finish: 'any', quantity: 12}, {cardId: C, finish: 'normal', quantity: 2}], cover: []};
  const result = deckCompletion(deck, cards);
  // Pikachu: holo takes its 1, so 'any' can use 2 normal; 3 wanted, 2 held. Energy: 9 of 12. The Trainer: none.
  assert.deepEqual(result.rows.map(row => [row.owned, row.missing]), [[2, 1], [1, 0], [9, 3], [0, 2]]);
  assert.deepEqual([result.total, result.covered, result.missing, result.percent, result.complete], [18, 12, 6, 66, false]);
  const done = deckCompletion({entries: [{cardId: B, finish: 'any', quantity: 9}], cover: []}, cards);
  assert.deepEqual([done.percent, done.complete], [100, true]);
  assert.deepEqual([deckCompletion({entries: [], cover: []}, cards).percent, deckCompletion({entries: [{cardId: 'x'.repeat(36), finish: 'any', quantity: 2}], cover: []}, cards).covered], [0, 0]);
});

test('more than four copies of a name are flagged, basic Energy is not, and the picture prefers the Pokémon with most copies', () => {
  const entries = [{cardId: A, finish: 'any', quantity: 3}, {cardId: A, finish: 'holo', quantity: 2}, {cardId: B, finish: 'any', quantity: 20}, {cardId: C, finish: 'any', quantity: 4}];
  assert.deepEqual(copyWarnings(entries, cards), [{name: 'Pikachu', copies: 5}]);
  assert.equal(isBasicEnergy(cards.get(B)) && !isBasicEnergy(cards.get(A)), true);
  const deck = {entries, cover: []};
  assert.deepEqual(deckCover(deck, cards).map(item => item.uuid), [A, B]);
  assert.deepEqual(deckCover({...deck, cover: [C]}, cards).map(item => item.uuid), [C]);
  assert.equal(deckSize(deck), 29);
  assert.equal(deckListText({entries: entries.slice(0, 1)}, cards), '3 Pikachu SVI 7');
  assert.deepEqual(deckCardIds([{cover: [C], entries: [{cardId: A}, {cardId: C}]}]), [C, A]);
});

test('Pokémon decks name their cards by UUID, share the document with Lorcana decks and keep each game\'s decks apart', () => {
  const draft = {game: 'pokemon', name: ' Rush ', description: '', owned: true, cover: [A], entries: [{cardId: A, finish: 'any', quantity: 2}, {cardId: A, finish: 'any', quantity: 1}, {cardId: B, finish: 'holo', quantity: 0}]};
  const deck = draftToDeck(draft, null, NOW, ID1);
  assert.deepEqual([deck.game, deck.name, deck.entries, deck.cover], ['pokemon', 'Rush', [{cardId: A, finish: 'any', quantity: 3}], [A]]);
  assert.equal(deckEntryKey('pokemon'), 'cardId');
  assert.deepEqual(validDeck(deck), deck);
  for (const bad of [{entries: [{externalId: '1', finish: 'any', quantity: 1}]}, {entries: [{cardId: 'x', finish: 'any', quantity: 1}]}, {entries: [{cardId: A, finish: 'Holo!', quantity: 1}]}, {cover: ['1']}, {game: 'dragons'}])
    assert.throws(() => validDeck({...deck, ...bad}), undefined, JSON.stringify(bad));
  assert.throws(() => draftToDeck({...draft, entries: [{cardId: A, finish: 'any', quantity: 30}, {cardId: B, finish: 'any', quantity: 31}]}, null, NOW, ID1), /at most 60/);
  const lorcana = draftToDeck({name: 'Elsa', entries: [{externalId: '1', finish: 'foil', quantity: 4}], cover: ['1']}, null, NOW, ID2);
  assert.equal(lorcana.game, 'lorcana');
  const state = upsertDeck(upsertDeck(emptyDeckState(), lorcana), deck);
  assert.deepEqual(validDeckState(state).decks.map(item => item.game), ['lorcana', 'pokemon']);
  assert.deepEqual(stateOfGame(state, 'lorcana').decks.map(item => item.id), [ID2]);
  assert.deepEqual(stateOfGame(state, 'pokemon').decks.map(item => item.id), [ID1]);
  assert.deepEqual(removeDeck(state, ID2).decks.map(item => item.id), [ID1]);
});

test('Hunt offers only the Lorcana decks of a collection that also holds Pokémon decks', async () => {
  const lorcana = draftToDeck({name: 'Elsa', entries: [{externalId: '1', finish: 'any', quantity: 4}]}, null, NOW, ID2);
  const pokemon = draftToDeck({game: 'pokemon', name: 'Rush', entries: [{cardId: A, finish: 'any', quantity: 4}]}, null, NOW, ID1);
  const result = await fetchHuntDecks(async () => ({revision: 1, state: {ownedProducts: {}, decks: [lorcana, pokemon]}}), ['c']);
  assert.deepEqual(result.customDecks.map(deck => deck.id), [ID2]);
});

test('the species list is read strictly, searched by name or Pokédex number, sorted and limited to owned species in the Collection tab', () => {
  const items = speciesItems([{id: 's25', code: '25', sortKey: 25, name: 'Pikachu', cardCount: 200, ownedCount: 50, image: 'https://img.test/p.png'},
    {id: 's1', code: '1', sortKey: 1, name: 'Bulbasaur', cardCount: 40, ownedCount: 0, image: 'http://insecure.test/b.png'}, {id: 's150', code: '150', sortKey: 150, name: 'Mewtwo', cardCount: 80, ownedCount: 80}]);
  assert.deepEqual(items.map(item => item.image), ['https://img.test/p.png', null, null]);
  assert.throws(() => speciesItems({}), /Invalid species/);assert.throws(() => speciesItems([{id: 1}]), /Invalid species/);
  assert.deepEqual(speciesProgress(items[0]), {owned: 50, total: 200, percent: 25, complete: false});
  assert.equal(speciesProgress(items[2]).complete, true);
  assert.equal(dexLabel(items[0]), '#0025');
  const names = options => filterSpecies(items, options).map(item => item.name);
  assert.deepEqual(names({}), ['Bulbasaur', 'Pikachu', 'Mewtwo']);
  assert.deepEqual(names({sort: 'name'}), ['Bulbasaur', 'Mewtwo', 'Pikachu']);
  assert.deepEqual(names({sort: 'cards'}), ['Pikachu', 'Mewtwo', 'Bulbasaur']);
  assert.deepEqual(names({sort: 'complete'}), ['Mewtwo', 'Pikachu', 'Bulbasaur']);
  assert.deepEqual(names({ownedOnly: true}), ['Pikachu', 'Mewtwo']);
  assert.deepEqual([names({query: 'PIKA'}), names({query: '025'}), names({query: '1'})], [['Pikachu'], ['Pikachu'], ['Bulbasaur']]);
});
