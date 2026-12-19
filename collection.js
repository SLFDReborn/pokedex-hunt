// Shared target/backup contract. Catalogue IDs remain unchanged in this release.
export const MAX_QUANTITY = 999;
export const validPriority = value => value === 'red' || value === 'orange';
export const validDex = value => Number.isInteger(value) && value >= 1 && value <= 1025;
export const validQuantity = value => Number.isInteger(value) && value >= 1 && value <= MAX_QUANTITY;
const text = (value, min, max) => typeof value === 'string' && value === value.trim()
  && value.length >= min && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
export const cardTargetKey = (id, language = 'en', variant = 'standard') => `${id}\u001f${language}\u001f${variant}`;
export function exactIdentity(card) {
  return {cardId: card.cardId ?? card.id, setId: card.setId,
    collectorNumber: String(card.collectorNumber ?? card.localId ?? ''), cardName: card.cardName ?? card.name,
    language: String(card.language || 'en').trim().toLowerCase(), variant: String(card.variant || 'standard').trim().toLowerCase()};
}
export const exactKey = card => cardTargetKey(card.cardId ?? card.id, card.language || 'en', card.variant || 'standard');
export function validIdentity(card) {
  return !!card && text(card.cardId, 1, 120) && text(card.setId, 1, 80)
    && text(card.collectorNumber, 1, 40) && text(card.cardName, 1, 160)
    && text(card.language || 'en', 2, 12) && text(card.variant || 'standard', 1, 40)
    && (card.language || 'en') === (card.language || 'en').toLowerCase()
    && (card.variant || 'standard') === (card.variant || 'standard').toLowerCase();
}
export function cleanCard(card) {
  if (!validIdentity(card) || !validPriority(card.priority) || !validQuantity(card.quantity)) return null;
  return {...card, ...exactIdentity(card)};
}
export const mergePriority = (a, b) => a === 'red' || b === 'red' ? 'red' : a || b;
export const mergeQuantity = (a, b) => Math.max(a || 0, b || 0);
export function mergeCollection(current, incoming) {
  const wants = {...current.wants}, quantities = {...current.quantities}, cards = {...current.cards};
  for (const [dex, priority] of Object.entries(incoming.wants)) {
    wants[dex] = mergePriority(wants[dex], priority);
    quantities[dex] = mergeQuantity(quantities[dex], incoming.quantities[dex]);
  }
  for (const [key, card] of Object.entries(incoming.cards)) {
    const old = cards[key];
    cards[key] = old ? {...old, priority: mergePriority(old.priority, card.priority), quantity: mergeQuantity(old.quantity, card.quantity)} : {...card};
  }
  return {wants, quantities, cards};
}
export function decodeCollectionBackup(value) {
  if (value?.format !== 'pokedex-hunt-wants') throw Error('Not a Pokédex Hunt backup.');
  const result = {wants: {}, quantities: {}, cards: {}};
  if (value.version === 1 && Array.isArray(value.red) && Array.isArray(value.orange)) {
    for (const priority of ['orange', 'red']) for (const dex of value[priority]) {
      if (!validDex(dex)) throw Error('Backup contains an invalid Pokédex number.');
      result.wants[dex] = priority; result.quantities[dex] = 1;
    }
    return result;
  }
  if (value.version !== 2 || !Array.isArray(value.species) || !Array.isArray(value.exactCards)) throw Error('Not a Pokédex Hunt v1 or v2 backup.');
  for (const row of value.species) {
    if (!validDex(row.dexNumber) || !validPriority(row.priority) || !validQuantity(row.quantity)) throw Error('Backup contains an invalid Pokémon want.');
    result.wants[row.dexNumber] = mergePriority(result.wants[row.dexNumber], row.priority);
    result.quantities[row.dexNumber] = mergeQuantity(result.quantities[row.dexNumber], row.quantity);
  }
  for (const raw of value.exactCards) {
    const card = cleanCard({...raw, ...exactIdentity(raw)});
    if (!card) throw Error('Backup contains an invalid exact card want.');
    const key = exactKey(card), old = result.cards[key];
    result.cards[key] = old ? {...card, priority: mergePriority(old.priority, card.priority), quantity: mergeQuantity(old.quantity, card.quantity)} : card;
  }
  return result;
}
