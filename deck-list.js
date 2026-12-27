import {sortLorcanaCards} from './lorcana-catalogue.js?v=0.19.0';

// Deck lists as plain text, one card per line: "3 Elsa - Snow Queen", "1 Elsa - Snow Queen (foil)". The quantity is optional (1),
// "x" after it is allowed, "(regular)" and "(foil)" choose a finish (otherwise any finish), blank lines and lines starting with # or // are ignored.
const fold = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const LINE = /^(?:(\d{1,2})\s*[x×]?\s+)?(.+?)(?:\s*\((foil|regular|normal)\))?$/i;
const SPECIAL = new Set(['Special', 'Enchanted', 'Epic', 'Iconic']);

export function parseDeckList(text) {
  const rows = [];
  String(text ?? '').split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) return;
    const match = LINE.exec(line);
    if (!match || !match[2].trim()) return;
    const mark = (match[3] || '').toLowerCase();
    rows.push({line: index + 1, quantity: match[1] ? Number(match[1]) : 1, name: match[2].trim(), finish: mark === 'foil' ? 'foil' : mark ? 'normal' : null});
  });
  return rows.filter(row => row.quantity > 0);
}

// The list of a deck, sorted by card name. Regular and any-finish entries have no mark, foils say "(foil)".
export function formatDeckList(deck, byExternal) {
  return deck.entries.map(entry => ({entry, card: byExternal.get(entry.externalId)})).filter(row => row.card)
    .sort((a, b) => a.card.name.localeCompare(b.card.name) || a.entry.finish.localeCompare(b.entry.finish))
    .map(({entry, card}) => `${entry.quantity} ${card.name}${entry.finish === 'foil' ? ' (foil)' : ''}`).join('\n');
}

// Matches the names of a parsed list to catalogue cards. A name with several printings takes the regular one from the oldest set
// (never a promo or an Enchanted); the person can change the finish afterwards. Cards that are not found are reported, not guessed.
export function matchDeckList(rows, catalogue) {
  const byName = new Map();
  for (const card of catalogue.cards) {
    if (card.sourceListed === false) continue;
    const key = fold(card.name), list = byName.get(key);
    if (list) list.push(card); else byName.set(key, [card]);
  }
  const pick = cards => {
    const sorted = sortLorcanaCards(cards, catalogue.sets);
    return sorted.find(card => !SPECIAL.has(card.rarity)) || sorted[0];
  };
  const entries = new Map(), notFound = [];
  for (const row of rows) {
    const cards = byName.get(fold(row.name));
    if (!cards) { notFound.push(row); continue; }
    const card = pick(cards), variants = card.variants || ['normal'];
    const finish = row.finish && variants.includes(row.finish) ? row.finish : 'any';
    const key = `${card.externalId}|${finish}`, have = entries.get(key);
    if (have) have.quantity += row.quantity; else entries.set(key, {externalId: String(card.externalId), finish, quantity: row.quantity});
  }
  return {entries: [...entries.values()], notFound};
}
