// The lines under the name on a card tile (Database, Collection, groups, decks, Hunt): the set with its number in brackets, then the card
// number on its own row. Language and rarity are left out; the card popup has them.
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

// "41/204 • EN • 1" (Lorcana identifier) -> "41/204"; cards without an identifier use their collector number.
export function cardNumber(card) {
  const first = String(card.identifier || '').split(/\s*[•·]\s*/)[0].trim();
  return first || String(card.number ?? '');
}
// Lorcana sets are numbered: "The First Chapter (Set 1)". Other codes (Q1, D23, promos) are shown as they are.
export const setLine = card => {
  const code = String(card.setCode ?? '');
  if (!code || code === card.setName) return String(card.setName ?? '');
  return `${card.setName} (${/^\d+$/.test(code) ? 'Set ' + code : code})`;
};
export const cardInfo = card => `<div class="card-info"><p class="meta card-set">${esc(setLine(card))}</p><p class="meta card-number">${esc(cardNumber(card))}</p></div>`;
