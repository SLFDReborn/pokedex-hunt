// Pure logic of Pokémon decks: copy limits, how much of a deck a collection covers, the picture and the text list. No DOM and no network.
// A deck's cards are looked up in `cards`, a Map of card UUID -> collection card ({uuid, name, owned:{finish:copies}, subjects, traits, ...}).
export const MAX_DECK_CARDS = 60;
export const MAX_COPIES_PER_NAME = 4;

export const deckSize = deck => deck.entries.reduce((sum, entry) => sum + entry.quantity, 0);
const nameKey = name => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
export const isBasicEnergy = card => /^basic\b.*\benergy\b/i.test(String(card?.name || ''));

// Names with more than four copies in total (any printing, any finish); basic Energy is not limited. The deck can still be saved.
export function copyWarnings(entries, cards) {
  const copies = new Map();
  for (const entry of entries) {
    const card = cards.get(entry.cardId);
    if (!card || isBasicEnergy(card)) continue;
    const key = nameKey(card.name), have = copies.get(key) || {name: card.name, copies: 0};
    have.copies += entry.quantity;
    copies.set(key, have);
  }
  return [...copies.values()].filter(item => item.copies > MAX_COPIES_PER_NAME);
}

// How much of the deck the collection holds. A copy counts for one slot: entries with a chosen finish take their copies first, entries that
// accept any finish share what is left of the card. Cards that could not be loaded count as not owned.
export function deckCompletion(deck, cards) {
  const pool = new Map();
  for (const entry of deck.entries) if (!pool.has(entry.cardId)) pool.set(entry.cardId, {...(cards.get(entry.cardId)?.owned || {})});
  const taken = new Map();
  const take = (entry, finish) => {
    const held = pool.get(entry.cardId), have = finish === 'any' ? Object.values(held).reduce((sum, quantity) => sum + quantity, 0) : held[finish] || 0, amount = Math.min(have, entry.quantity);
    if (finish === 'any') { let rest = amount; for (const code of Object.keys(held)) { const part = Math.min(held[code], rest); held[code] -= part; rest -= part; } } else held[finish] -= amount;
    taken.set(entry, amount);
  };
  for (const entry of deck.entries) if (entry.finish !== 'any') take(entry, entry.finish);
  for (const entry of deck.entries) if (entry.finish === 'any') take(entry, 'any');
  const rows = deck.entries.map(entry => ({entry, card: cards.get(entry.cardId) || null, owned: taken.get(entry), missing: entry.quantity - taken.get(entry)}));
  const total = deckSize(deck), covered = rows.reduce((sum, row) => sum + row.owned, 0);
  return {rows, total, covered, missing: total - covered, percent: total ? Math.floor(covered / total * 100) : 0, complete: total > 0 && covered === total};
}

// The two cards that make the picture: the ones the person chose, else the two Pokémon (most copies first), else the first two cards.
export function deckCover(deck, cards) {
  const chosen = deck.cover.map(id => cards.get(id)).filter(Boolean);
  if (chosen.length) return chosen;
  const entries = deck.entries.filter(entry => cards.has(entry.cardId)), isPokemon = entry => (cards.get(entry.cardId).subjects || []).some(subject => subject.kind === 'species');
  const ranked = [...entries.filter(isPokemon)].sort((a, b) => b.quantity - a.quantity);
  const picks = [...new Set([...ranked, ...entries].map(entry => entry.cardId))].slice(0, 2);
  return picks.map(id => cards.get(id));
}

// "4 Pikachu ex SVI 57": one line per entry, the format other Pokémon TCG tools paste.
export function deckListText(deck, cards) {
  return deck.entries.map(entry => {
    const card = cards.get(entry.cardId);
    return card ? `${entry.quantity} ${card.name} ${[card.setCode, card.number].filter(Boolean).join(' ')}`.trim() : `${entry.quantity} Unknown card`;
  }).join('\n');
}

// Every card a list of decks refers to (entries and pictures), once each.
export const deckCardIds = decks => [...new Set(decks.flatMap(deck => [...deck.cover, ...deck.entries.map(entry => entry.cardId)]))];
