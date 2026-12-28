// Pure logic of the Pokémon Characters view (species): reading collection_species, finding and sorting species, completion.
const fold = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const SPECIES_SORTS = [['dex', 'Pokédex number'], ['name', 'Name'], ['cards', 'Most cards'], ['complete', 'Most complete']];

export function speciesItems(raw) {
  if (!Array.isArray(raw)) throw Error('Invalid species list from the database.');
  return raw.map(item => {
    if (!item || typeof item.id !== 'string' || !item.name) throw Error('Invalid species from the database.');
    return {id: item.id, code: String(item.code ?? ''), sortKey: Number.isFinite(item.sortKey) ? item.sortKey : null, name: String(item.name), cardCount: Number(item.cardCount) || 0,
      ownedCount: Number(item.ownedCount) || 0, image: typeof item.image === 'string' && item.image.startsWith('https://') ? item.image : null};
  });
}
export const speciesProgress = item => ({owned: item.ownedCount, total: item.cardCount, percent: item.cardCount ? Math.floor(item.ownedCount / item.cardCount * 100) : 0, complete: item.cardCount > 0 && item.ownedCount >= item.cardCount});
export const speciesSlug = item => item.code;
export const dexLabel = item => item.sortKey ? `#${String(item.sortKey).padStart(4, '0')}` : '';

// Collection shows only species the collection holds a card of; the search finds a name or a Pokédex number.
export function filterSpecies(list, {query = '', sort = 'dex', ownedOnly = false} = {}) {
  const term = fold(query), number = /^\d+$/.test(query.trim()) ? String(Number(query.trim())) : null;
  const shown = list.filter(item => (!ownedOnly || item.ownedCount > 0) && (!term || fold(item.name).includes(term) || (number !== null && String(item.sortKey) === number)));
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, {sensitivity: 'base'});
  const byDex = (a, b) => (a.sortKey ?? 1e9) - (b.sortKey ?? 1e9) || byName(a, b);
  const order = {name: byName, cards: (a, b) => b.cardCount - a.cardCount || byDex(a, b),
    complete: (a, b) => speciesProgress(b).percent - speciesProgress(a).percent || b.ownedCount - a.ownedCount || byDex(a, b), dex: byDex}[sort] || byDex;
  return [...shown].sort(order);
}
