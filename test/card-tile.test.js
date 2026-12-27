import test from 'node:test';
import assert from 'node:assert/strict';
import {cardNumber, setLine, cardInfo} from '../card-tile.js';
import {activeFilters} from '../filter-fold.js';

test('the set line says Set N for numbered Lorcana sets and keeps other codes; the card number loses the language', () => {
  assert.equal(setLine({setName: 'The First Chapter', setCode: '1'}), 'The First Chapter (Set 1)');
  assert.equal(setLine({setName: 'Illumineer\'s Quest: Deep Trouble', setCode: 'Q1'}), 'Illumineer\'s Quest: Deep Trouble (Q1)');
  assert.equal(setLine({setName: 'Promos', setCode: 'Promos'}), 'Promos');
  assert.equal(cardNumber({identifier: '41/204 • EN • 1', number: '41'}), '41/204');
  assert.equal(cardNumber({identifier: '', number: '7'}), '7');
  assert.match(cardInfo({setName: 'A & B', setCode: '2', number: '5'}), /A &amp; B \(Set 2\)<\/p><p class="meta card-number">5</);
});

test('the Filters button counts the dropdowns, pickers and switches that are not at their default', () => {
  const box = (selectedIndex) => ({selectedIndex});
  const container = {querySelectorAll: selector => selector === 'select' ? [box(0), box(2), box(1)] : selector === '.multiselect-value' ? [{textContent: 'Any'}, {textContent: '2 selected'}]
    : [{checked: false, dataset: {defaultChecked: 'true'}}, {checked: true, dataset: {defaultChecked: 'true'}}]};
  assert.equal(activeFilters(container), 2 + 1 + 1);
});