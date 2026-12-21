import test from 'node:test';
import assert from 'node:assert/strict';
import {pokemonCardFromCatalog, pokemonIndexFromCatalog, pokemonSearchArguments} from '../catalog-pokemon-read.js';

const SET_A = '11111111-1111-4111-8111-111111111111', SET_B = '22222222-2222-4222-8222-222222222222';
const raw = {admin: true, game: 'pokemon', language: 'en', revision: 7, cardCount: 3,
  sets: [{id: SET_A, externalId: 'sv03.5', code: 'MEW', name: '151', releaseDate: '2023-09-22', printedTotal: 165, seriesExternalId: 'sv', seriesName: 'Scarlet & Violet',
    attributes: {symbol: 'https://assets.tcgdex.net/univ/sv/sv03.5/symbol.png', total: 207}, sourceTotal: 207, cardCount: 207, importedAt: '2026-12-21T10:00:00Z'},
   {id: SET_B, externalId: 'base1', code: 'BS', name: 'Base Set', releaseDate: '1999-01-09', printedTotal: 102, seriesExternalId: 'base', seriesName: 'Base', attributes: {}, sourceTotal: 102, cardCount: 102, importedAt: '2026-12-21T10:00:00Z'}],
  subjects: {species: {6: 'Charizard', 25: 'Pikachu'}},
  traits: [{type: 'card_kind', label: 'Card kind', traits: [{id: 1, code: 'energy', label: 'Energy'}, {id: 2, code: 'pokemon', label: 'Pokémon'}]}, {type: 'stage', label: 'Stage', traits: []}],
  rarities: [{id: 1, code: 'rare', label: 'Rare', tier: 'rare', rank: 6}, {id: 2, code: 'common', label: 'Common', tier: 'common', rank: 2}, {id: 3, code: 'holo', label: 'Rare Holo', tier: 'rare', rank: 7}]};

test('catalogue index keeps TCGdex set IDs for existing screens and lists rarity groups and card types from the data', () => {
  const index = pokemonIndexFromCatalog(structuredClone(raw));
  assert.deepEqual([index.admin, index.revision, index.cardCount, index.species[25]], [true, 7, 3, 'Pikachu']);
  assert.deepEqual(index.sets[0], {id: 'sv03.5', uuid: SET_A, name: '151', code: 'MEW', language: 'en', date: '2023-09-22', serieId: 'sv', serieName: 'Scarlet & Violet', official: 165,
    total: 207, symbol: 'https://assets.tcgdex.net/univ/sv/sv03.5/symbol.png', logo: null, importedAt: '2026-12-21T10:00:00Z', sourceCount: 207, cardCount: 207});
  assert.equal(index.sets[1].total, 102);
  assert.deepEqual(index.rarityTiers.map(tier => tier.code), ['common', 'rare']);
  assert.deepEqual(index.cardKinds.map(kind => kind.code), ['energy', 'pokemon']);
});

test('catalogue cards become the card shape used for wants: TCGdex ID, species numbers, variant flags and category', () => {
  const card = pokemonCardFromCatalog({id: 'c-1', externalId: 'sv03.5-006', language: 'en', setExternalId: 'sv03.5', collectorNumber: '006', name: 'Charizard ex', illustrator: 'PLANETA Mochizuki',
    imageUrl: 'https://assets.tcgdex.net/en/sv/sv03.5/006/low.webp', imageRevision: 'r2', sourceListed: true, rarity: {label: 'Double rare', tier: 'premium'}, finishes: ['holo', 'first_edition', 'mystery'],
    traits: [{type: 'card_kind', code: 'pokemon', label: 'Pokémon'}, {type: 'rule_box', code: 'ex', label: 'ex'}],
    subjects: [{kind: 'species', code: '6'}, {kind: 'species', code: '6'}, {kind: 'species', code: '9999'}, {kind: 'character', code: 'x'}]});
  assert.deepEqual(card, {id: 'sv03.5-006', uuid: 'c-1', name: 'Charizard ex', localId: '006', setId: 'sv03.5', dexIds: [6], rarity: 'Double rare', rarityTier: 'premium',
    image: 'https://assets.tcgdex.net/en/sv/sv03.5/006/low.webp', source: 'tcgdex', language: 'en', category: 'Pokemon', variants: {holo: true, firstEdition: true},
    illustrator: 'PLANETA Mochizuki', imageRevision: 'r2', sourceListed: true});
  const trainer = pokemonCardFromCatalog({id: 'c-2', externalId: 'x-1', setExternalId: 'x', collectorNumber: 1, name: 'Potion', rarity: null, finishes: [], traits: [{type: 'card_kind', code: 'trainer', label: 'Trainer'}], subjects: [], imageUrl: null, sourceListed: false});
  assert.deepEqual([trainer.category, trainer.rarity, trainer.rarityTier, trainer.localId, trainer.image, trainer.sourceListed, trainer.dexIds], ['Trainer', 'Unknown', 'unknown', '1', null, false, []]);
});

test('searches translate TCGdex set IDs and filters, and report impossible filters as empty instead of matching everything', () => {
  const index = pokemonIndexFromCatalog(structuredClone(raw));
  const {args, empty} = pokemonSearchArguments({p_pokemon: '25', p_set_ids: ['base1', 'sv03.5', 'nope'], p_number: '025', rarityTiers: ['rare'], cardKind: 'pokemon'}, index, 24, 12);
  assert.deepEqual(args, {p_game: 'pokemon', p_language: 'en', p_query: '25', p_set_ids: [SET_B, SET_A], p_number: '025', p_trait_ids: [2], p_rarity_tiers: ['rare'], p_include_retired: true, p_limit: 12, p_offset: 24});
  assert.equal(empty, false);
  const open = pokemonSearchArguments({p_pokemon: '', p_set_ids: null, p_number: ''}, index).args;
  assert.deepEqual([open.p_set_ids, open.p_trait_ids, open.p_rarity_tiers], [null, null, null]);
  assert.equal(pokemonSearchArguments({p_set_ids: ['nope']}, index).empty, true);
  assert.equal(pokemonSearchArguments({p_set_ids: []}, index).empty, true);
  assert.equal(pokemonSearchArguments({cardKind: 'planet'}, index).empty, true);
});
