import test from 'node:test';
import assert from 'node:assert/strict';
import {pokemonCatalogRecord, pokemonCatalogSet} from '../catalog-pokemon.js';
import {createCatalogApi} from '../catalog-api.js';

const names = {6: 'Charizard', 25: 'Pikachu'};

test('Pokémon cards map to finishes, traits, species subjects and the legacy ID alias', () => {
  const charizard = pokemonCatalogRecord({id: 'sv03.5-006', localId: '006', name: 'Charizard ex', category: 'Pokemon', rarity: 'Double rare', illustrator: 'PLANETA Mochizuki',
    image: 'https://assets.tcgdex.net/en/sv/sv03.5/006', types: ['Fire'], stage: 'Stage2', suffix: 'ex', dexId: [6], hp: 330, retreat: 2, regulationMark: 'G', evolveFrom: 'Charmeleon',
    variants: {firstEdition: false, holo: true, normal: false, reverse: false, wPromo: false}}, names);
  assert.deepEqual([charizard.externalId, charizard.collectorNumber, charizard.rarity, charizard.finishes, charizard.aliases], ['sv03.5-006', '006', 'Double rare', ['holo'], ['sv03.5-006']]);
  assert.deepEqual(charizard.traits.map(t => `${t.type}:${t.code}`), ['card_kind:pokemon', 'pokemon_type:fire', 'stage:stage2', 'rule_box:ex']);
  assert.deepEqual(charizard.subjects, [{kind: 'species', code: '6', name: 'Charizard', sortKey: 6}]);
  assert.deepEqual(charizard.attributes, {hp: 330, retreat: 2, regulationMark: 'G', evolveFrom: 'Charmeleon'});
  assert.equal(charizard.imageUrl, 'https://assets.tcgdex.net/en/sv/sv03.5/006/low.webp');
  const multi = pokemonCatalogRecord({id: 'x-1', localId: '1', name: 'Combo', category: 'Pokemon', dexId: [25, 6, 25, 9999, 0], variants: {normal: true, reverse: true, firstEdition: true}}, names);
  assert.deepEqual([multi.finishes, multi.subjects.map(s => [s.code, s.name])], [['normal', 'reverse', 'first_edition'], [['25', 'Pikachu'], ['6', 'Charizard']]]);
});

test('trainer and energy cards carry their kind and class, and missing data falls back safely', () => {
  const ball = pokemonCatalogRecord({id: 'sv01-185', localId: '185', name: 'Poké Ball', category: 'Trainer', trainerType: 'Item', variants: {normal: true, reverse: true}});
  assert.deepEqual(ball.traits.map(t => `${t.type}:${t.code}`), ['card_kind:trainer', 'trainer_kind:item']); assert.deepEqual(ball.subjects, []);
  const tool = pokemonCatalogRecord({id: 't-1', localId: '1', name: 'Tool', category: 'Trainer', trainerType: 'Pokémon Tool'});
  assert.deepEqual([tool.traits[1], tool.finishes], [{type: 'trainer_kind', code: 'tool', label: 'Pokémon Tool'}, ['normal']]);
  const basic = pokemonCatalogRecord({id: 'sv01-257', localId: '257', name: 'Basic Lightning Energy', category: 'Energy', types: ['Lightning'], energyType: 'Normal', variants: {holo: true}});
  assert.deepEqual(basic.traits.map(t => `${t.type}:${t.code}`), ['card_kind:energy', 'pokemon_type:lightning', 'energy_class:basic']);
  const special = pokemonCatalogRecord({id: 'e-2', localId: '2', name: 'Double Colorless', category: 'Energy', types: 'Colorless', energyType: 'Special'});
  assert.deepEqual(special.traits.map(t => `${t.type}:${t.code}`), ['card_kind:energy', 'pokemon_type:colorless', 'energy_class:special']);
  const bare = pokemonCatalogRecord({id: 'b-1', localId: 7, name: 'Bare'});
  assert.deepEqual([bare.collectorNumber, bare.rarity, bare.traits, bare.imageUrl, bare.attributes], ['7', null, [], null, {}]);
  assert.equal(pokemonCatalogRecord({id: 'n-1', localId: '1', name: 'Unnamed species', category: 'Pokemon', dexId: [150]}).subjects[0].name, 'Pokémon #150');
});

test('sets map series, release date and printed total', () => {
  const set = pokemonCatalogSet({id: 'sv03.5', name: '151', releaseDate: '2023-09-22', serie: {id: 'sv', name: 'Scarlet & Violet'}, cardCount: {official: 165, total: 207},
    symbol: 'https://assets.tcgdex.net/univ/sv/sv03.5/symbol', logo: 'https://assets.tcgdex.net/en/sv/sv03.5/logo.png'}, 'MEW', ['a', 'b']);
  assert.deepEqual(set, {externalId: 'sv03.5', code: 'MEW', name: '151', releaseDate: '2023-09-22', printedTotal: 165, seriesExternalId: 'sv', seriesName: 'Scarlet & Violet',
    attributes: {symbol: 'https://assets.tcgdex.net/univ/sv/sv03.5/symbol.png', logo: 'https://assets.tcgdex.net/en/sv/sv03.5/logo.png', total: 207}});
});

test('the catalogue API validates input, chunks large requests and keeps requested order', async () => {
  const calls = [];
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const api = createCatalogApi(async (name, args) => {
    calls.push([name, args]);
    if (name === 'catalog_cards_by_ids') return args.p_ids.slice().reverse().filter(x => x !== id(2)).map(x => ({id: x}));
    if (name === 'catalog_resolve_aliases') return Object.fromEntries(args.p_aliases.map(a => [a, a + '!']));
    return {ok: name};
  });
  const ids = Array.from({length: 1200}, (_, n) => id(n + 1));
  const cards = await api.cardsByIds([...ids, ids[0]]);
  assert.deepEqual(calls.filter(call => call[0] === 'catalog_cards_by_ids').map(call => call[1].p_ids.length), [500, 500, 200]);
  assert.deepEqual([cards.length, cards[0].id, cards[1].id, cards.at(-1).id], [1199, id(1), id(3), id(1200)]);
  const aliases = await api.resolveAliases(Array.from({length: 2500}, (_, n) => 'a' + (n % 2000)));
  assert.equal(Object.keys(aliases).length, 2000); assert.equal(calls.filter(call => call[0] === 'catalog_resolve_aliases').length, 2);
  await api.search('lorcana', {query: 'mickey', subjectId: id(1), setIds: [id(2)], traitIds: [1, 2], limit: 5});
  assert.deepEqual(calls.at(-1), ['catalog_search', {p_game: 'lorcana', p_language: 'en', p_query: 'mickey', p_set_ids: [id(2)], p_number: '', p_subject_id: id(1),
    p_trait_ids: [1, 2], p_rarity_tiers: null, p_include_retired: true, p_limit: 5, p_offset: 0}]);
  await api.info(); assert.deepEqual(calls.at(-1), ['catalog_info', {p_game: null}]);
  await api.subjects('pokemon', {kind: 'species', query: '25'}); await api.traits('lorcana', 'fr');
  assert.deepEqual(calls.slice(-2).map(call => call[0]), ['catalog_subjects', 'catalog_traits']);
  await assert.rejects(api.cardsByIds(['nope']), /Invalid card ID/);
  await assert.rejects(api.search('Bad Game'), /Choose a card game/);
  await assert.rejects(api.search('lorcana', {setIds: ['x']}), /Invalid card ID/);
});
