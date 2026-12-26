import test from 'node:test';
import assert from 'node:assert/strict';
import {buildLorcanaVariantGroups, buildLorcanaCatalogueImport} from '../catalog-lorcana.js';
import {comparePlan, publishBatches, linksForDatabase, applyVariantFile} from '../catalog-admin.js';
import {splitByArt, correlation, validateVariantGroups, VARIANT_GROUPS_FORMAT} from '../catalog-variants.js';

const images = {thumbnail: 'https://example.test/t.jpg', full: 'https://example.test/f.jpg'};
const card = (id, extra = {}) => ({id, name: 'Mickey Mouse', version: 'True Friend', fullName: 'Mickey Mouse - True Friend', setCode: '1', number: id, rarity: 'Rare', type: 'Character',
  color: 'Amber-Steel', colors: ['Amber', 'Steel'], subtypes: ['Storyborn', 'Hero'], story: 'Mickey & Friends', foilTypes: ['None', 'Silver'], images, cost: 3,
  fullIdentifier: `${id}/204 • EN • 1`, artistsText: 'A. Artist', ...extra});
const upstream = (cards, sets = {1: {name: 'The First Chapter', releaseDate: '2023-09-01', type: 'expansion', cardCounts: {base: 204, total: 245}}, Q1: {name: 'Quest', type: 'quest'}}) =>
  ({metadata: {language: 'en', generatedOn: '2026-11-08T00:00:00'}, sets, cards});

test('cards become per-set records with finishes, traits, character subjects, Dreamborn refs and legacy aliases', () => {
  const plan = buildLorcanaCatalogueImport(upstream([
    card(1),
    card(2, {fullName: 'Let It Go', name: 'Let It Go', version: undefined, type: 'Action', subtypes: ['Song'], color: 'Ruby', colors: undefined, story: undefined, foilTypes: ['Silver']}),
    card(3, {setCode: 'Q1', number: null, code: 'Vh', color: '', colors: undefined, subtypes: [], story: undefined, fullIdentifier: 'EN • Q1', rarity: 'Special'})]));
  assert.deepEqual([plan.game, plan.provider, plan.language, plan.totals], ['lorcana', 'lorcanajson', 'en', {sets: 2, cards: 3, retired: 0, variantGroups: 0, variantCards: 0}]);
  const [first, quest] = plan.sets;
  assert.deepEqual(first.set, {externalId: '1', code: '1', name: 'The First Chapter', releaseDate: '2023-09-01', printedTotal: 204,
    attributes: {type: 'expansion', cardCounts: {base: 204, total: 245}}});
  assert.deepEqual(first.expectedIds, ['1', '2']);
  const [mickey, song] = first.cards;
  assert.deepEqual(mickey.finishes, ['normal', 'foil']); assert.deepEqual(song.finishes, ['foil']);
  assert.deepEqual(mickey.traits.map(t => `${t.type}:${t.code}`), ['card_kind:character', 'subtype:storyborn', 'subtype:hero', 'ink:amber', 'ink:steel', 'franchise:mickey-friends']);
  assert.deepEqual(mickey.subjects, [{kind: 'character', code: 'mickey-mouse', name: 'Mickey Mouse'}]);
  assert.deepEqual(mickey.refs, [{system: 'dreamborn', ref: '1/1'}]); assert.deepEqual(mickey.aliases, ['lorcana:lorcanajson:en:1']);
  assert.deepEqual([song.subjects, song.traits.map(t => t.code)], [[], ['action', 'song', 'ruby']]);
  assert.equal(mickey.attributes.version, 'True Friend'); assert.equal(mickey.imageUrl, images.thumbnail); assert.equal(mickey.sourceListed, true);
  assert.equal(quest.cards[0].collectorNumber, 'Vh'); assert.deepEqual(quest.cards[0].traits.map(t => t.type), ['card_kind']); assert.deepEqual(quest.cards[0].refs, []);
});

test('promotions are not mapped to Dreamborn and a shared coordinate is mapped once with a note', () => {
  const plan = buildLorcanaCatalogueImport(upstream([card(1), card(2, {number: 1, fullIdentifier: '1/204 • EN • 1'}), card(3, {number: 1, promoGrouping: 'P1'})]));
  const refs = plan.sets[0].cards.map(c => c.refs.length);
  assert.deepEqual(refs, [1, 0, 0]); assert.equal(plan.warnings.length, 1); assert.match(plan.warnings[0], /1\/1/);
});

test('printings missing upstream are carried over as retired and stay addressable', () => {
  const previous = {cards: [{id: 'lorcana:lorcanajson:en:9', externalId: '9', name: 'Gone', setCode: '1', setName: 'The First Chapter', number: '9', rarity: 'Common',
    color: 'Ruby', variants: ['normal'], image: 'https://example.test/g.jpg', dreamborn: {setNumber: '1', cardNumber: '9'}},
    {id: 'lorcana:lorcanajson:en:1', externalId: '1', name: 'Present'}]};
  const plan = buildLorcanaCatalogueImport(upstream([card(1)]), previous);
  assert.equal(plan.totals.retired, 1);
  const gone = plan.sets[0].cards.find(c => c.externalId === '9');
  assert.deepEqual([gone.sourceListed, gone.finishes, gone.aliases, gone.refs, gone.traits.map(t => t.code)], [false, ['normal'], ['lorcana:lorcanajson:en:9'], [{system: 'dreamborn', ref: '1/9'}], ['ruby']]);
  assert.deepEqual(plan.sets[0].expectedIds, ['1', '9']);
});

test('invalid upstream data fails before anything is published', () => {
  const bad = [
    [{...upstream([card(1)]), metadata: {language: 'fr'}}, /English/],
    [upstream([card(1), card(1)]), /duplicate/],
    [upstream([card(1, {setCode: 'ZZ'})]), /Invalid upstream card/],
    [upstream([card(1, {foilTypes: []})]), /Invalid upstream card/],
    [upstream([card(1, {fullName: ''})]), /Invalid upstream card/],
    [upstream([card(1, {id: 0})]), /Invalid or duplicate/],
    [upstream([card(1, {number: null, code: undefined})]), /collector number/]
  ];
  for (const [data, pattern] of bad) assert.throws(() => buildLorcanaCatalogueImport(data), pattern);
});

test('plan comparison distinguishes new, changed and unchanged sets', () => {
  const plan = buildLorcanaCatalogueImport(upstream([card(1), card(2), card(3, {setCode: 'Q1'})]));
  const info = {sets: [{game: 'lorcana', provider: 'lorcanajson', language: 'en', externalId: '1', cardCount: 1}, {game: 'pokemon', provider: 'tcgdex', language: 'en', externalId: 'Q1', cardCount: 1}]};
  assert.deepEqual(comparePlan(plan, info).map(entry => entry.state), ['changed', 'new']);
  assert.deepEqual(comparePlan(plan, {sets: [{...info.sets[0], cardCount: 2}]}).map(entry => entry.state), ['same', 'new']);
});

test('publishing is per set: failures do not stop later sets, results are tallied and stop is honored', async () => {
  const plan = buildLorcanaCatalogueImport(upstream([card(1), card(2, {setCode: 'Q1'}), card(3, {setCode: 'Q1', number: 3})]));
  const calls = [], reports = [];
  const rpc = async (name, args) => {
    calls.push([name, args.p_game, args.p_provider, args.p_language, args.p_set.externalId, args.p_expected_ids]);
    if (args.p_set.externalId === '1') throw Error('boom');
    return {added: 2, updated: 0, retired: 0, warnings: ['New rarity "Mythic" needs a tier.']};
  };
  const result = await publishBatches(plan, plan.sets, {rpc, report: message => reports.push(message)});
  assert.deepEqual(calls.map(call => call.slice(0, 5)), [['catalog_import_set', 'lorcana', 'lorcanajson', 'en', '1'], ['catalog_import_set', 'lorcana', 'lorcanajson', 'en', 'Q1']]);
  assert.deepEqual(calls[1][5], ['2', '3']);
  assert.deepEqual([result.published, result.failures, result.counts, result.warnings], [1, [{name: 'The First Chapter', message: 'boom'}], {added: 2, updated: 0, retired: 0}, ['New rarity "Mythic" needs a tier.']]);
  assert.equal(reports.length, 2);
  let stopped = false;
  const stoppedResult = await publishBatches(plan, plan.sets, {rpc: async () => { stopped = true; return {added: 1, updated: 0, retired: 0}; }, stopped: () => stopped});
  assert.deepEqual([stoppedResult.published, stoppedResult.stopped], [1, true]);
});

const lorcanaCard=(id,extra={})=>({id,fullName:'Card '+id,artistsText:'Artist A',setCode:'1',number:id,foilTypes:['None'],...extra});

test('printings with exactly the same art are linked; other art stays apart',()=>{
 const data={cards:[
  lorcanaCard(1,{promoIds:[2],enchantedId:3,reprintedAsIds:[5]}),
  lorcanaCard(2,{baseId:1}),
  lorcanaCard(3,{baseId:1,artistsText:'Artist B'}),
  lorcanaCard(4,{baseId:1,artistsText:'Artist C',promoIds:[]}),
  lorcanaCard(5,{reprintOfId:1}),
  lorcanaCard(6,{promoIds:[7]}),
  lorcanaCard(7,{baseId:6,artistsText:'Another Artist'}),
  lorcanaCard(8),lorcanaCard(9,{promoIds:[10]}),lorcanaCard(10,{baseId:9,epicId:11}),lorcanaCard(11,{baseId:10,artistsText:'Artist E'})]};
 const {groups,cards}=buildLorcanaVariantGroups(data);
 assert.deepEqual(groups,[['1','2','5'],['9','10']]);
 assert.equal(cards,5);
 assert.deepEqual(buildLorcanaVariantGroups({cards:[lorcanaCard(1,{promoIds:[99]})]}).groups,[]);
});

test('variant links are limited to printings whose sets are in the database',()=>{
 const plan={game:'lorcana',provider:'lorcanajson',language:'en',variantGroups:[['1','2'],['3','4'],['5','6']],
  sets:[{set:{externalId:'1'},expectedIds:['1','2','3']},{set:{externalId:'2'},expectedIds:['4','5','6']}]};
 const info={sets:[{game:'lorcana',provider:'lorcanajson',language:'en',externalId:'1'}]};
 assert.deepEqual(linksForDatabase(plan,info),[['1','2']]);
});
const pairSimilarity=table=>(a,b)=>table[[a,b].sort().join('|')]??0;

test('candidate groups are split by art: similar printings stay together, dissimilar ones apart, the doubtful ones go to review',()=>{
 // Buzz Lightyear - Providing Cover: the rare and the PD1 promo share the art, the DIS promo does not.
 const sim=pairSimilarity({'1|2':0.98,'1|3':0.13,'2|3':0.13});
 const result=splitByArt(['1','2','3'],sim);
 assert.deepEqual(result.clusters.map(c=>c.join()).sort(),['1,2','3']);
 assert.deepEqual(result.review,[]);
 // Resembling but not alike enough: the pair is listed once, with its best similarity, and stays apart.
 const doubtful=splitByArt(['1','2','3'],pairSimilarity({'1|2':0.95,'1|3':0.7,'2|3':0.65}));
 assert.deepEqual(doubtful.clusters.map(c=>c.join()).sort(),['1,2','3']);
 assert.deepEqual(doubtful.review,[{a:'1',b:'3',similarity:0.7}]);
 // Decisions by a person win over the images, in both directions, and "different" blocks a join through a third printing.
 assert.deepEqual(splitByArt(['1','3'],pairSimilarity({'1|3':0.7}),{overrides:{same:[['3','1']]}}).clusters.map(c=>c.join()),['1,3']);
 const forced=splitByArt(['1','2','3'],pairSimilarity({'1|2':0.99,'1|3':0.99,'2|3':0.99}),{overrides:{different:[['1','2']]}});
 assert.equal(forced.clusters.some(c=>c.includes('1')&&c.includes('2')),false);
 assert.deepEqual(splitByArt(['1','3'],pairSimilarity({'1|3':0.7}),{overrides:{different:[['1','3']]}}).review,[]);
 // A printing without an image (similarity below 0) never joins and is not listed.
 assert.deepEqual(splitByArt(['1','2'],()=>-1).clusters.length,2);
});

test('fingerprints correlate, and the checked groups file replaces the link-based groups',()=>{
 assert.equal(correlation([1,-1,1,-1],[1,-1,1,-1]),1);assert.equal(correlation([1,-1,1,-1],[-1,1,-1,1]),-1);assert.equal(correlation([1],[1,2]),0);
 const file=(groups)=>({format:VARIANT_GROUPS_FORMAT,version:1,groups});
 assert.deepEqual(validateVariantGroups(file([['1','2'],['3'],[4,5]]),new Set(['1','2','4','5','9'])),[['1','2'],['4','5']]);
 assert.throws(()=>validateVariantGroups(file([['1','2'],['2','3']])),/two variant groups/);
 assert.throws(()=>validateVariantGroups({format:'x'}),/not a TCG Hunt/);
 const plan={variantGroups:[['1','2','3']],sets:[{expectedIds:['1','2','3']}]};
 applyVariantFile(plan,file([['1','2']]));
 assert.deepEqual([plan.variantGroups,plan.variantSource],[[['1','2']],'checked']);
});