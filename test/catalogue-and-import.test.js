import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDexCsv, resolveDexRows, planDexImport} from '../dextcg-core.js';
import {decodeCollectionBackup, cardTargetKey, exactKey} from '../collection.js';
import {normalizeCard} from '../model.js';
import {createCatalogueIndexCache, refreshSavedCards, mergeCatalogueMetadata} from '../catalogue-cache.js';
import {imageMetadataKey, imageDisplayUrl, preferredImageCandidates} from '../image-policy.js';

const header = 'Locale;Set;ID;Number;Name;Quantity;Folder Quantity;Variant;Note';
const row = 'International;Example Set;sample-1;001;Pikachu;1;3;Reverse Holo;';
const catalogueCard = {id: 'sample-1', setId: 'sample', localId: '1', name: 'Pikachu'};
const catalogue = {sets: [{id: 'sample', name: 'Example Set'}]};
const file = text => ({name: 'sample.csv', size: Buffer.byteLength(text), arrayBuffer: async () => Uint8Array.from(Buffer.from(text)).buffer});

test('CSV parses BOM, quoted delimiters/newlines and escaped quotes without evaluation', () => {
  const [parsed] = parseDexCsv('\ufeff' + header + '\n' + row + '"A; B\n""quoted"""');
  assert.equal(parsed.values.note, 'A; B\n"quoted"');
  assert.throws(() => parseDexCsv(header + '\n' + row + '"unterminated'), /quoted/);
});
test('CSV resolves only unique English set/name/number matches and reports unsupported locales', async () => {
  const rows = await resolveDexRows([file(header + '\n' + row + '\n' + row.replace('International', 'Japanese'))], {catalogue, loadSet: async () => [catalogueCard]});
  assert.equal(rows[0].card.quantity, 2); assert.equal(rows[0].card.variant, 'reverse holo');
  assert.equal(rows[1].status, 'skipped'); assert.match(rows[1].reason, /Unsupported locale/);
  const ambiguous = await resolveDexRows([file(header + '\n' + row)], {catalogue, loadSet: async () => [catalogueCard, {...catalogueCard, id: 'other'}]});
  assert.equal(ambiguous[0].status, 'skipped');
});
test('CSV variants use maximum quantities and preserve existing priority without merging languages', () => {
  const target = {cardId: 'sample-1', setId: 'sample', collectorNumber: '1', cardName: 'Pikachu', language: 'en', variant: 'normal', quantity: 2};
  const rows = [target, {...target, variant: 'holo', quantity: 3}, {...target, language: 'ja', quantity: 4}].map(card => ({status: 'matched', card}));
  const existing = {[cardTargetKey('sample-1')]: {...target, variant: 'standard', priority: 'orange', quantity: 5}};
  const plan = planDexImport(rows, existing, 'red', {ignoreVariants: true});
  assert.equal(plan.cards.length, 2); assert.equal(plan.cards[0].quantity, 3); assert.equal(plan.cards[0].priority, 'orange');
  assert.equal(plan.cards[1].language, 'ja'); assert.equal(plan.cards[1].quantity, 4);
  assert.equal(planDexImport(rows, {}, 'red', {ignoreVariants: false}).cards.length, 3);
});
test('backup validation rejects malformed identities before any edit is queued', () => {
  const exact = {cardId: 'sample-1', setId: 'sample', collectorNumber: '1', cardName: 'Pikachu', language: 'en', variant: 'normal', quantity: 2, priority: 'red'};
  const backup = {format: 'pokedex-hunt-wants', version: 2, species: [], exactCards: [exact]};
  assert.equal(decodeCollectionBackup(backup).cards[exactKey(exact)].quantity, 2);
  for (const invalid of [{...exact, cardId: 'x'.repeat(121)}, {...exact, variant: 'a\u001fb'}, {...exact, quantity: 0}]) {
    assert.throws(() => decodeCollectionBackup({...backup, exactCards: [invalid]}), /invalid exact/);
  }
});
test('normalization preserves source, language, category and image revision', () => {
  const card = normalizeCard({...catalogueCard, source: 'other-provider', language: 'ja', category: 'Trainer', variants: {holo: true}, imageRevision: 'rev2'});
  assert.equal(card.language, 'ja'); assert.equal(card.source, 'other-provider'); assert.equal(card.category, 'Trainer'); assert.equal(card.imageRevision, 'rev2'); assert.deepEqual(card.variants, {holo: true});
});
test('catalogue index expiry, explicit clear and stale rejected promise are isolated', async () => {
  let time = 0, calls = 0, rejectFirst;
  const cache = createCatalogueIndexCache(() => ++calls === 1 ? new Promise((_, reject) => { rejectFirst = reject; }) : Promise.resolve({revision: calls}), () => time);
  const old = cache.get(); await Promise.resolve();
  cache.clear(); const current = cache.get(); assert.equal((await current).revision, 2);
  rejectFirst(Error('Old account request failed')); await assert.rejects(old);
  assert.equal(cache.get(), current); time = 60001; assert.equal((await cache.get()).revision, 3);
});
test('revision refresh batches saved IDs, merges corrections and cancels changed account', async () => {
  const cards = Array.from({length: 1001}, (_, id) => ({id: String(id), image: 'old'})), batches = [];
  const updates = await refreshSavedCards(cards, async ids => { batches.push(ids.length); return ids.map(id => ({id, image: 'new'})); });
  assert.deepEqual(batches, [500, 500, 1]);
  const next = mergeCatalogueMetadata({cards, sets: [], species: {}}, {sets: [], species: {}, revision: 3}, updates);
  assert.equal(next.cards[1000].image, 'new'); assert.equal(next.catalogueRevision, 3);
  let current = true;
  assert.equal(await refreshSavedCards(cards, async () => { current = false; return []; }, () => current), null);
});
test('image candidates and cache keys distinguish revisions, languages and providers', () => {
  const card = {id: 'same', image: 'https://example.test/scan.png', source: 'tcgdex', language: 'en', imageRevision: 'one'};
  for (const changed of [{...card, imageRevision: 'two'}, {...card, language: 'ja'}, {...card, source: 'other'}]) assert.notEqual(imageMetadataKey(card), imageMetadataKey(changed));
  const corrected = {...card, image: 'https://example.test/correct.png', imageRevision: 'two'};
  assert.equal(preferredImageCandidates(corrected, 'https://example.test/old-fallback.png')[0], imageDisplayUrl(corrected));
  assert.match(imageDisplayUrl(corrected), /dex-hunt-revision=two/);
});
