// Converts one raw TCGdex card and set into records for the catalog_import_set RPC. Pure: no network access.
import {MAX_DEX, normalizeImage} from './model.js?v=0.13.11';

export const POKEMON_GAME = 'pokemon';
export const POKEMON_PROVIDER = 'tcgdex';

const slug = value => String(value).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const FINISH_FLAGS = [['normal', 'normal'], ['reverse', 'reverse'], ['holo', 'holo'], ['firstEdition', 'first_edition'], ['wPromo', 'w_promo']];
const ENERGY_CLASS = {normal: 'basic', special: 'special'};
const TRAINER_KIND = {'pokemon-tool': 'tool'};
const clean = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null && value !== ''));
const trait = (type, label, code = slug(label)) => (label && code ? {type, code, label: String(label)} : null);

// names maps a National Pokédex number to its English species name (the same map used for the legacy catalogue).
export function pokemonCatalogRecord(raw, names = {}, language = 'en') {
  const dex = [...new Set((Array.isArray(raw.dexId) ? raw.dexId : []).map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= MAX_DEX))];
  const types = Array.isArray(raw.types) ? raw.types : raw.types ? [raw.types] : [];
  const flags = raw.variants || {};
  const finishes = FINISH_FLAGS.filter(([flag]) => flags[flag] === true).map(([, code]) => code);
  const trainerCode = raw.trainerType ? slug(raw.trainerType) : '';
  const energy = raw.energyType ? ENERGY_CLASS[String(raw.energyType).toLowerCase()] || slug(raw.energyType) : '';
  return {
    externalId: String(raw.id), collectorNumber: String(raw.localId), name: raw.name, rarity: raw.rarity || null, illustrator: raw.illustrator || null,
    imageUrl: normalizeImage(raw.image), sourceListed: true, finishes: finishes.length ? finishes : ['normal'],
    traits: [
      raw.category ? trait('card_kind', raw.category === 'Pokemon' ? 'Pokémon' : raw.category, slug(raw.category)) : null,
      ...types.map(type => trait('pokemon_type', type)),
      raw.stage ? trait('stage', raw.stage) : null,
      raw.suffix ? trait('rule_box', raw.suffix) : null,
      trainerCode ? trait('trainer_kind', raw.trainerType, TRAINER_KIND[trainerCode] || trainerCode) : null,
      energy ? trait('energy_class', energy === 'basic' ? 'Basic' : raw.energyType, energy) : null
    ].filter(Boolean),
    subjects: dex.map(number => ({kind: 'species', code: String(number), name: names[number] || `Pokémon #${number}`, sortKey: number})),
    // Aliases are unique across the whole catalogue; other languages could reuse an English ID, so they carry their language.
    refs: [], aliases: [language === 'en' ? String(raw.id) : `${language}:${raw.id}`],
    attributes: clean({hp: raw.hp, retreat: raw.retreat, regulationMark: raw.regulationMark, evolveFrom: raw.evolveFrom})
  };
}

export function pokemonCatalogSet(raw, code, ids) {
  const asset = value => (value ? value.replace(/(?:\.png)?$/i, '.png') : null);
  return {externalId: raw.id, code, name: raw.name, releaseDate: raw.releaseDate || null, printedTotal: raw.cardCount?.official ?? null,
    seriesExternalId: raw.serie?.id || null, seriesName: raw.serie?.name || null,
    attributes: clean({symbol: asset(raw.symbol), logo: asset(raw.logo), total: raw.cardCount?.total ?? ids?.length})};
}
