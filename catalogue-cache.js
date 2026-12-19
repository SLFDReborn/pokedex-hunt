export function createCatalogueIndexCache(fetchIndex, now = () => Date.now()) {
  let entry = null;
  return {
    clear() { entry = null; },
    get(force = false) {
      if (force || (entry && now() >= entry.expires)) entry = null;
      if (!entry) {
        const next = {expires: now() + 60000};
        next.promise = Promise.resolve().then(fetchIndex).catch(error => { if (entry === next) entry = null; throw error; });
        entry = next;
      }
      return entry.promise;
    }
  };
}
export async function refreshSavedCards(cards, loadBatch, current = () => true) {
  const ids = [...new Set(cards.map(card => card.id))], updated = [];
  for (let offset = 0; offset < ids.length; offset += 500) {
    if (!current()) return null;
    updated.push(...await loadBatch(ids.slice(offset, offset + 500)));
  }
  return current() ? updated : null;
}
export function mergeCatalogueMetadata(previous, index, records) {
  return {...previous, sets: [...new Map([...previous.sets, ...index.sets].map(set => [set.id, set])).values()],
    species: {...previous.species, ...index.species},
    cards: [...new Map([...previous.cards, ...records].map(card => [card.id, card])).values()], catalogueRevision: index.revision};
}
