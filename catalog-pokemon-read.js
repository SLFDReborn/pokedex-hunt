// Adapts the multi-game catalogue read RPCs to the card, set and index shapes the Pokémon screens already use.
// Cards keep their TCGdex ID as `id` because wants, offline queues and backups still refer to that ID; the catalogue ID is kept as `uuid`.
import {MAX_DEX, normalizeImage} from './model.js?v=0.15.0';

export const CATALOG_LANGUAGE = 'en';
const CATEGORY = {pokemon: 'Pokemon', trainer: 'Trainer', energy: 'Energy'};
const VARIANT_FLAG = {normal: 'normal', reverse: 'reverse', holo: 'holo', first_edition: 'firstEdition', w_promo: 'wPromo'};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function pokemonSetFromCatalog(set, language = CATALOG_LANGUAGE) {
  const attributes = set.attributes || {};
  return {id: set.externalId, uuid: set.id, name: set.name, code: set.code, language, date: set.releaseDate || null,
    ...(set.providerId ? {providerId: set.providerId} : {}), ...(Array.isArray(attributes.aliases) && attributes.aliases.length ? {aliases: attributes.aliases.map(String)} : {}), ...(attributes.supplement ? {supplement: true} : {}),
    serieId: set.seriesExternalId || null, serieName: set.seriesName || null, official: set.printedTotal ?? null,
    total: attributes.total ?? set.sourceTotal ?? null, symbol: attributes.symbol || null, logo: attributes.logo || null,
    importedAt: set.importedAt, sourceCount: set.sourceTotal ?? 0, cardCount: set.cardCount ?? 0};
}

export function pokemonCardFromCatalog(card) {
  const kind = (card.traits || []).find(trait => trait.type === 'card_kind');
  const dexIds = [...new Set((card.subjects || []).filter(subject => subject.kind === 'species').map(subject => Number(subject.code)))]
    .filter(number => Number.isInteger(number) && number >= 1 && number <= MAX_DEX);
  const types = (card.traits || []).filter(trait => trait.type === 'pokemon_type').map(trait => trait.label);
  const variants = {};
  for (const finish of card.finishes || []) if (VARIANT_FLAG[finish]) variants[VARIANT_FLAG[finish]] = true;
  return {id: card.externalId, uuid: card.id, name: card.name, localId: String(card.collectorNumber), setId: card.setExternalId, dexIds,
    rarity: card.rarity?.label || 'Unknown', rarityTier: card.rarity?.tier || 'unknown', image: normalizeImage(card.imageUrl),
    source: 'tcgdex', language: card.language || CATALOG_LANGUAGE, category: CATEGORY[kind?.code] || kind?.label || 'Unknown',
    variants, illustrator: card.illustrator || null, ...(types.length ? {types} : {}), imageRevision: card.imageRevision || null, sourceListed: card.sourceListed !== false,
    ...(card.attributes?.setTotal ? {printedTotal: card.attributes.setTotal} : {})};
}

// Rarity groups and card kinds offered as search filters come from the catalogue itself, so new tiers or kinds appear without a release.
const TIER_LABEL = {common: 'Common', uncommon: 'Uncommon', rare: 'Rare', premium: 'Premium rare', secret: 'Secret rare', promo: 'Promo', unknown: 'Other'};
export function pokemonIndexFromCatalog(raw) {
  const language = raw.language || CATALOG_LANGUAGE;
  const rarities = raw.rarities || [];
  const tiers = [...new Set([...rarities].sort((a, b) => a.rank - b.rank).map(rarity => rarity.tier))].map(code => ({code, label: TIER_LABEL[code] || code}));
  const kinds = (raw.traits || []).find(type => type.type === 'card_kind')?.traits || [];
  const types = (raw.traits || []).find(type => type.type === 'pokemon_type')?.traits || [];
  return {admin: Boolean(raw.admin), language, revision: raw.revision, cardCount: Number(raw.cardCount) || 0,
    sets: (raw.sets || []).map(set => pokemonSetFromCatalog(set, language)), species: raw.subjects?.species || {},
    rarityTiers: tiers, cardKinds: kinds.map(kind => ({id: kind.id, code: kind.code, label: kind.label})),
    cardTypes: types.map(type => ({id: type.id, code: type.code, label: type.label}))};
}

// query uses the keys the Pokémon screens already send: p_pokemon, p_set_ids (TCGdex set IDs) and p_number, plus the new
// rarityTiers (tier codes) and cardKind (card_kind code). Unknown sets or kinds match nothing instead of everything.
export function pokemonSearchArguments(query, index, offset = 0, limit = 24) {
  const language = index.language || CATALOG_LANGUAGE;
  const sets = Array.isArray(query.p_set_ids) ? new Map(index.sets.map(set => [set.id, set.uuid])) : null;
  const setIds = sets ? query.p_set_ids.map(id => sets.get(id)).filter(id => UUID.test(id || '')) : null;
  let traitIds = null;
  if (query.cardKind) {
    const kind = index.cardKinds.find(candidate => candidate.code === query.cardKind);
    traitIds = kind ? [kind.id] : [];
  }
  const tiers = Array.isArray(query.rarityTiers) && query.rarityTiers.length ? query.rarityTiers : null;
  return {args: {p_game: 'pokemon', p_language: language, p_query: String(query.p_pokemon ?? ''), p_set_ids: setIds, p_number: String(query.p_number ?? ''),
    p_trait_ids: traitIds && traitIds.length ? traitIds : null, p_rarity_tiers: tiers, p_include_retired: true, p_limit: limit, p_offset: offset},
    empty: (sets && !setIds.length) || (traitIds && !traitIds.length)};
}
