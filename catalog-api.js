// Thin client for the catalogue read RPCs: validates arguments, chunks large requests and returns plain objects.
import {catalogueRpc} from './supabase-sync.js?v=0.13.10';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CARD_CHUNK = 500, ALIAS_CHUNK = 1000;
const game = value => { if (typeof value !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/.test(value)) throw Error('Choose a card game.'); return value; };
const uuids = values => { const ids = [...new Set(values)]; if (!ids.every(id => typeof id === 'string' && UUID.test(id))) throw Error('Invalid card ID.'); return ids; };
const chunks = (values, size) => Array.from({length: Math.ceil(values.length / size)}, (_, i) => values.slice(i * size, (i + 1) * size));

export function createCatalogApi(rpc = catalogueRpc) {
  return {
    info: async gameId => rpc('catalog_info', {p_game: gameId == null ? null : game(gameId)}),
    async search(gameId, {language = 'en', query = '', setIds = null, number = '', subjectId = null, traitIds = null, rarityTiers = null, includeRetired = true, limit = 24, offset = 0} = {}) {
      return rpc('catalog_search', {p_game: game(gameId), p_language: language, p_query: String(query), p_set_ids: setIds && uuids(setIds), p_number: String(number),
        p_subject_id: subjectId && uuids([subjectId])[0], p_trait_ids: traitIds, p_rarity_tiers: rarityTiers, p_include_retired: Boolean(includeRetired), p_limit: limit, p_offset: offset});
    },
    async cardsByIds(ids) {
      const wanted = uuids(ids), byId = new Map();
      for (const part of chunks(wanted, CARD_CHUNK)) for (const card of await rpc('catalog_cards_by_ids', {p_ids: part})) byId.set(card.id, card);
      return wanted.map(id => byId.get(id)).filter(Boolean);
    },
    async resolveAliases(aliases) {
      const wanted = [...new Set(aliases.filter(alias => typeof alias === 'string' && alias))], resolved = {};
      for (const part of chunks(wanted, ALIAS_CHUNK)) Object.assign(resolved, await rpc('catalog_resolve_aliases', {p_aliases: part}));
      return resolved;
    },
    subjects: async (gameId, {language = 'en', kind = null, query = '', limit = 100, offset = 0} = {}) =>
      rpc('catalog_subjects', {p_game: game(gameId), p_language: language, p_kind: kind, p_query: String(query), p_limit: limit, p_offset: offset}),
    traits: async (gameId, language = 'en') => rpc('catalog_traits', {p_game: game(gameId), p_language: language})
  };
}
