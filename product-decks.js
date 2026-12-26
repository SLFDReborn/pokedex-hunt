import {PRODUCT_DECKS} from './deck-data.js?v=0.15.0';

export const decksFor = game => PRODUCT_DECKS.filter(deck => deck.game === game);
export const entryMatchesCard = (entry, card) => card.externalId
  ? String(card.externalId) === entry.externalId
  : String(card.setCode) === entry.setCode && String(card.number) === entry.number;
export const deckContains = (deck, card) => !deck || deck.entries.some(entry => entryMatchesCard(entry, card));
export const deckCopies = (deck, card) => deck?.entries.filter(entry => entryMatchesCard(entry, card)).reduce((sum, entry) => sum + entry.quantity, 0) || 0;
export const deckMatchesWant = (deck, card, match) => !deck || deck.entries.some(entry => entryMatchesCard(entry, card) && (!match.finish || entry.finish === match.finish));
const relevanceCache = new WeakMap();

// Hunt has already applied each wishlist's linked collection, variant policy and owned quantities.
// Allocate physical copies to wants using a maximum flow, so overlapping card/character/set
// wants cannot count the same copy twice, nor spend a character want on every matching card.
// Evaluate each wishlist separately: their collections and ownership can differ.
export function deckRelevance(deck, hunt, listId, variants = 'grouped') {
  if (!hunt) return null;
  let cache = relevanceCache.get(hunt);
  if (!cache) { cache = new Map(); relevanceCache.set(hunt, cache); }
  const cacheKey = `${deck.id}|${listId}|${variants}`;
  if (deck.id && cache.has(cacheKey)) return cache.get(cacheKey);
  const targets = new Map(), links = [];
  for (const [index, entry] of deck.entries.entries()) {
    for (const match of hunt.matches) {
      const card = hunt.cards.get(match.cardId);
      if (match.listId !== listId || !card || !entryMatchesCard(entry, card) || (match.finish && match.finish !== entry.finish)) continue;
      const target = match.mode === 'collect' ? `collect:${variants === 'all' ? card.id : card.familyId || card.id}:${match.finish || ''}` : match.wantId;
      targets.set(target, Math.max(targets.get(target) || 0, match.mode === 'collect' ? 1 : Math.max(0, Number(match.remaining) || 0)));
      links.push([index, target]);
    }
  }
  const source = 0, sink = 1, nodes = 2 + deck.entries.length + targets.size;
  const edges = Array.from({length: nodes}, () => []);
  const add = (a, b, capacity) => {
    const forward = {to:b, capacity, reverse:edges[b].length}, back = {to:a, capacity:0, reverse:edges[a].length};
    edges[a].push(forward); edges[b].push(back);
  };
  deck.entries.forEach((entry, index) => add(source, 2 + index, entry.quantity));
  const ids = new Map([...targets.keys()].map((key, index) => [key, 2 + deck.entries.length + index]));
  for (const [key, capacity] of targets) add(ids.get(key), sink, capacity);
  for (const [index, target] of links) add(2 + index, ids.get(target), deck.entries[index].quantity);
  let copies = 0;
  for (;;) {
    const seen = new Set();
    const visit = (node, available) => {
      if (node === sink) return available;
      seen.add(node);
      for (const edge of edges[node]) {
        if (edge.capacity <= 0 || seen.has(edge.to)) continue;
        const sent = visit(edge.to, Math.min(available, edge.capacity));
        if (sent) { edge.capacity -= sent; edges[edge.to][edge.reverse].capacity += sent; return sent; }
      }
      return 0;
    };
    const sent = visit(source, Infinity);
    if (!sent) break;
    copies += sent;
  }
  const result = {copies, complete: hunt.complete};
  if (deck.id) cache.set(cacheKey, result);
  return result;
}

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function deckOptions(decks) {
  return '<option value="">All decks / all cards</option>' + decks.map(deck => `<option value="${esc(deck.id)}">${esc(deck.code)} · ${esc(deck.name)} (${esc(deck.colors.join(' / '))})</option>`).join('');
}
export function deckBrowser(decks, hunt, lists, selected = '') {
  return '<p class="meta">Published product contents; retailer stock is not tracked. Random booster cards are excluded. Useful copies are counted separately for each wishlist, after its linked collection.</p>' +
    (!hunt ? '<p class="meta">Wishlist relevance unavailable. Sign in and connect to load your wishlists.</p>' : !hunt.complete ? '<p class="meta">Partial wishlist results: counts are lower bounds. Narrow the selected wishlists in Hunt.</p>' : '') +
    decks.map(deck => {
      const counts = hunt ? lists.map(list => `${esc(list.name)}: ${deckRelevance(deck, hunt, list.id, list.variants).copies} useful copies`).join(' · ') : '';
      return `<article class="product-deck${selected === deck.id ? ' selected' : ''}"><strong>${esc(deck.name)}</strong><p class="meta">${esc(deck.code)} · ${esc(deck.type)} · ${esc(deck.colors.join(' / '))} · ${deck.entries.reduce((n, e) => n + e.quantity, 0)} cards</p><p>${counts}</p><button type="button" class="secondary" data-deck="${esc(deck.id)}">Show cards</button> <a href="${esc(deck.source)}" target="_blank" rel="noopener">Deck list source</a></article>`;
    }).join('');
}

export function wishlistMatches(hunt, cards, deck = null) {
  const ids = new Set(cards.map(card => card.id));
  return hunt?.matches.filter(match => ids.has(match.cardId) && deckMatchesWant(deck, hunt.cards.get(match.cardId), match)) || [];
}
