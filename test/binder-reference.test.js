import test from 'node:test';
import assert from 'node:assert/strict';
import {availability, canSetOwned, copyMatches, planCoverage, linkedCounts, needState, collectSatisfied, upgradeToNeedTarget, layoutPages, pokedexTemplate, PAGE_SIZES} from '../scripts/binder-reference.mjs';

const card = (over = {}) => ({id: 'c1', game: 'pokemon', language: 'en', species: [25], finishes: ['normal', 'reverse', 'holo'], suitability: 'suitable', familyId: null, ...over});
const slot = (over = {}) => ({game: 'pokemon', language: 'en', rarityPolicy: 'normal', finish: null, target: {kind: 'species', dex: 25}, ...over});

test('available is owned minus reserved and reservations can never exceed ownership', () => {
  assert.deepEqual(availability(3, 2), {owned: 3, reserved: 2, available: 1});
  assert.throws(() => availability(1, 2), RangeError);
  assert.deepEqual(canSetOwned(1, [{container: 'Deck A', quantity: 1}, {container: 'Binder', quantity: 1}]), {ok: false, reserved: 2, containers: ['Deck A', 'Binder']});
  assert.deepEqual(canSetOwned(2, [{container: 'Deck A', quantity: 2}]), {ok: true});
});

test('a species slot accepts only reviewed single-species normal cards in an allowed finish and language', () => {
  assert.equal(copyMatches({cardId: 'c1', finish: 'holo'}, card(), slot()), true, 'holo is allowed');
  assert.equal(copyMatches({cardId: 'c1', finish: 'first_edition'}, card({finishes: ['first_edition']}), slot()), false);
  assert.equal(copyMatches({cardId: 'c1', finish: 'normal'}, card({suitability: 'special'}), slot()), false, 'Pikachu ex');
  assert.equal(copyMatches({cardId: 'c1', finish: 'normal'}, card({language: 'ja'}), slot()), false, 'Japanese Pikachu');
  assert.equal(copyMatches({cardId: 'c1', finish: 'normal'}, card({suitability: 'needs_classification'}), slot()), false);
  assert.equal(copyMatches({cardId: 'c1', finish: 'normal'}, card({species: [25, 644]}), slot()), false, 'several species never fill a slot');
  assert.equal(copyMatches({cardId: 'c1', finish: 'normal'}, card({species: [25, 644]}), slot({rarityPolicy: 'any'})), true, 'a general want keeps matching any card of the subject');
  assert.equal(copyMatches({cardId: 'c1', finish: 'reverse'}, card(), slot({finish: 'holo'})), false);
  assert.equal(copyMatches({cardId: 'c1', finish: 'normal'}, card({suitability: 'special'}), slot({rarityPolicy: 'special'})), true);
});

test('a binder Need plus a standalone Need with one free copy leaves one to acquire, and never double counts the copy', () => {
  const pool = new Map([['pika|normal', 1]]);
  const [binder, standalone] = planCoverage(pool, [
    {id: 'standalone', source: 'standalone', quantity: 1, keys: ['pika|normal']}, {id: 'binder', source: 'container', quantity: 1, assigned: 0, keys: ['pika|normal']}]).sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual([binder.covered, binder.missing, standalone.covered, standalone.missing], [1, 0, 0, 1]);
  assert.deepEqual(linkedCounts({quantity: 1, assigned: 0, covered: binder.covered}), {required: 1, assigned: 0, missing: 1, availableToFill: 1, mustAcquire: 0});
  const assigned = planCoverage(new Map([['pika|normal', 0]]), [{id: 'standalone', source: 'standalone', quantity: 1, keys: ['pika|normal']}]);
  assert.equal(assigned[0].missing, 1, 'once the copy is assigned the standalone Need still asks for one');
});

test('exact demands are served before broader ones, containers before standalone, and wide demands are flagged for review', () => {
  const pool = new Map([['a|normal', 1], ['b|normal', 1]]);
  const result = planCoverage(pool, [
    {id: 'wide-standalone', source: 'standalone', quantity: 1, keys: ['a|normal', 'b|normal']},
    {id: 'wide-container', source: 'container', quantity: 1, keys: ['a|normal', 'b|normal']},
    {id: 'exact', source: 'standalone', quantity: 1, keys: ['a|normal']}]);
  const by = Object.fromEntries(result.map(r => [r.id, r]));
  assert.deepEqual([by.exact.covered, by['wide-container'].covered, by['wide-standalone'].covered], [1, 1, 0]);
  assert.deepEqual(by['wide-container'].suggestion, [{key: 'b|normal', quantity: 1}], 'the exact demand already took the only copy of a');
  assert.equal(by['wide-container'].ambiguous, false, 'only one copy is still usable, so there is no choice left');
  assert.equal(by.exact.ambiguous, false);
  const open = planCoverage(pool, [{id: 'wide', source: 'container', quantity: 1, keys: ['a|normal', 'b|normal']}])[0];
  assert.deepEqual([open.covered, open.ambiguous], [1, true]);
});

test('Need completion is sticky, Collect can use owned or available copies, and Upgrade converts to a stock target', () => {
  assert.equal(needState({quantity: 1, covered: 1}), 'ready_to_complete');
  assert.equal(needState({quantity: 1, covered: 0}), 'open');
  assert.equal(needState({quantity: 1, covered: 0, completedAt: '2026-12-28T10:00:00Z'}), 'completed_coverage_lost');
  assert.equal(collectSatisfied({owned: 1, available: 0}), true);
  assert.equal(collectSatisfied({owned: 1, available: 0, useAvailable: true}), false);
  assert.equal(upgradeToNeedTarget({upgradeQuantity: 2, matchingCovered: 1}), 3);
  assert.equal(upgradeToNeedTarget({upgradeQuantity: 2, matchingCovered: null}), null);
});

test('page breaks pad partly filled pages only, blanks keep their pockets and page size changes only recompute padding', () => {
  const slots = n => Array.from({length: n}, (_, i) => ({type: 'slot', id: `s${i}`}));
  const a = layoutPages([...slots(4), {type: 'break'}, ...slots(2)], 6);
  assert.deepEqual([a.pageCount, a.padding], [2, 2 + 4]);
  assert.equal(layoutPages([...slots(6), {type: 'break'}, ...slots(1)], 6).pageCount, 2, 'a break on a full page adds no empty page');
  assert.equal(layoutPages([...slots(3), {type: 'break'}, {type: 'break'}, ...slots(1)], 4).pageCount, 2, 'repeated breaks count once');
  assert.equal(layoutPages([...slots(4), {type: 'break'}], 4).pageCount, 1, 'a break with nothing after it adds nothing');
  const withBlank = layoutPages([...slots(2), {type: 'blank'}, ...slots(2)], 4);
  assert.deepEqual([withBlank.slots, withBlank.blanks, withBlank.pageCount], [4, 1, 2]);
  const ids = size => layoutPages(slots(10), size).pages.flat().filter(p => p.kind === 'slot').map(p => p.id);
  assert.deepEqual(ids(4), ids(18));
  assert.throws(() => layoutPages([], 10), RangeError);
  assert.deepEqual(PAGE_SIZES, [4, 6, 9, 12, 16, 18]);
});

test('the proposed nine-pocket Pokédex template has 1,025 species, 117 pages and 28 padding pockets, with each generation starting a page', () => {
  const layout = layoutPages(pokedexTemplate(), 9);
  assert.deepEqual([layout.slots, layout.pageCount, layout.padding, layout.blanks], [1025, 117, 28, 0]);
  const firstOfGeneration = [1, 152, 252, 387, 494, 650, 722, 810, 906].map(dex => layout.pages.findIndex(page => page.some(p => p.id === `species:${dex}`)));
  for (const page of firstOfGeneration) assert.equal(layout.pages[page][0].kind, 'slot');
  assert.deepEqual(firstOfGeneration.slice(0, 3), [0, 17, 29]);
});
