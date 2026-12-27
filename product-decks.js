import {PRODUCT_DECKS} from './deck-data.js?v=0.21.1';
import {DECK_META} from './deck-meta.js?v=0.21.1';

// Published products carry curated extras (release date, optional cover cards) from deck-meta.js; decks people build themselves
// have kind 'custom' and are stored with the collection (lorcana-deck-state.js).
const PRODUCTS = PRODUCT_DECKS.map(deck => ({...deck, kind: 'product', releaseDate: DECK_META[deck.code]?.releaseDate || null, cover: DECK_META[deck.code]?.cover || null}));
export const decksFor = game => PRODUCTS.filter(deck => deck.game === game);
export const isProductDeck = deck => deck.kind !== 'custom';
export const allDecks = (game, state) => [...decksFor(game), ...(state?.decks || []).filter(deck => deck.game === game).map(deck => ({...deck, kind: 'custom'}))];
// Published decks are found by their code (stable and readable in the address), decks people build by their id.
export const deckSlug = deck => isProductDeck(deck) ? deck.code : deck.id;
export const findDeck = (decks, slug) => decks.find(deck => deckSlug(deck) === slug) || null;
export const deckSize = deck => deck.entries.reduce((sum, entry) => sum + entry.quantity, 0);
export const deckTypeLabel = deck => !isProductDeck(deck) ? 'Custom' : deck.type === 'Starter Deck' ? 'Starter' : deck.type;
export const deckIsOwned = (deck, state) => isProductDeck(deck) ? Boolean(state?.ownedProducts?.[deck.code]) : deck.owned !== false;
// Database shows every deck, Collection only the owned ones of the selected collection. Hunt shows the published decks that are not owned
// yet and the decks people built that still have cards on the selected wishlists (stillWanted(deck)).
export const collectionDecks = (decks, state) => decks.filter(deck => deckIsOwned(deck, state));
export const huntDecks = (decks, ownedCodes, stillWanted = () => false) => decks.filter(deck => isProductDeck(deck) ? !ownedCodes.has(deck.code) : stillWanted(deck));
// Lorcana allows four copies of a card name in a deck, whatever its printing or finish. Returns the names that go over.
export function copyWarnings(deck, byExternal, limit = 4) {
  const copies = new Map();
  for (const entry of deck.entries) {
    const name = byExternal.get(entry.externalId)?.name;
    if (name) copies.set(name, (copies.get(name) || 0) + entry.quantity);
  }
  return [...copies].filter(([, count]) => count > limit).map(([name, count]) => ({name, copies: count}));
}
// Newest first; decks without a date keep their order after the dated ones.
export const deckDate = deck => (isProductDeck(deck) ? deck.releaseDate : String(deck.addedAt || '').slice(0, 10)) || null;
export const sortDecks = decks => decks.map((deck, index) => ({deck, index})).sort((a, b) => (deckDate(b.deck) || '').localeCompare(deckDate(a.deck) || '') || a.index - b.index).map(row => row.deck);

const indexes = new WeakMap();
export function externalIndex(catalogue) {
  if (!catalogue) return new Map();
  let index = indexes.get(catalogue);
  if (!index) { index = new Map(catalogue.cards.map(card => [String(card.externalId), card])); indexes.set(catalogue, index); }
  return index;
}

const INK_ORDER = ['Amber', 'Amethyst', 'Emerald', 'Ruby', 'Sapphire', 'Steel'];
export const RARITY_RANK = {Common: 1, Special: 2, Uncommon: 2, Rare: 3, 'Super Rare': 4, Legendary: 5, Epic: 6, Enchanted: 7, Iconic: 7};
const regexEscape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const character = card => String(card.name || '').split(' - ')[0];
const mentions = (text, word) => new RegExp(`(^|[^\\p{L}\\p{N}])${regexEscape(word)}($|[^\\p{L}\\p{N}])`, 'iu').test(text);
// Scenario decks have no inks of their own; they take those of their cards.
export function deckInks(deck, byExternal) {
  if (deck.colors?.length) return deck.colors;
  const inks = new Set(deck.entries.flatMap(entry => String(byExternal.get(entry.externalId)?.color || '').split('-')).filter(Boolean));
  return INK_ORDER.filter(ink => inks.has(ink));
}

// The two cards shown as the deck's picture. A chosen cover wins. Otherwise the foils (the featured cards of the products) and the
// characters the deck is named after come first, then the rarest cards; two different characters where possible.
export function deckCover(deck, byExternal, count = 2) {
  if (deck.cover?.length) {
    const chosen = deck.cover.map(id => byExternal.get(String(id))).filter(Boolean).slice(0, count);
    if (chosen.length) return chosen;
  }
  const ranked = deck.entries.map((entry, index) => ({entry, index, card: byExternal.get(entry.externalId)})).filter(row => row.card)
    .map(row => ({...row, score: (row.entry.finish === 'foil' ? 4 : 0) + (mentions(deck.name || '', character(row.card)) ? 8 : 0) + (RARITY_RANK[row.card.rarity] || 0) / 10}))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const picked = [];
  for (const row of ranked) if (picked.length < count && !picked.some(card => character(card) === character(row.card))) picked.push(row.card);
  for (const row of ranked) if (picked.length < count && !picked.includes(row.card)) picked.push(row.card);
  return picked;
}

// How much of the deck the collection covers. `ownedOf(card, finish)` gives the copies held. Exact entries need their own finish;
// "any" entries (custom decks) are filled from either finish, after the exact entries have taken theirs. Each deck is measured
// against the whole collection: copies shared by two decks count in both.
export function deckCompletion(deck, ownedOf, byExternal) {
  const buckets = new Map();
  for (const entry of deck.entries) {
    const card = byExternal.get(entry.externalId);
    if (!card) continue;
    let bucket = buckets.get(card.id);
    if (!bucket) { bucket = {card, normal: 0, foil: 0, any: 0}; buckets.set(card.id, bucket); }
    bucket[entry.finish === 'foil' ? 'foil' : entry.finish === 'any' ? 'any' : 'normal'] += entry.quantity;
  }
  for (const bucket of buckets.values()) {
    const haveNormal = ownedOf(bucket.card, 'normal'), haveFoil = ownedOf(bucket.card, 'foil');
    bucket.coveredNormal = Math.min(haveNormal, bucket.normal);
    bucket.coveredFoil = Math.min(haveFoil, bucket.foil);
    bucket.coveredAny = Math.min(haveNormal - bucket.coveredNormal + haveFoil - bucket.coveredFoil, bucket.any);
  }
  const rows = deck.entries.map(entry => {
    const card = byExternal.get(entry.externalId) || null, bucket = card && buckets.get(card.id);
    const key = entry.finish === 'foil' ? 'coveredFoil' : entry.finish === 'any' ? 'coveredAny' : 'coveredNormal';
    const covered = bucket ? Math.min(entry.quantity, bucket[key]) : 0;
    if (bucket) bucket[key] -= covered;
    return {entry, card, needed: entry.quantity, covered, missing: entry.quantity - covered};
  });
  const total = deckSize(deck), covered = rows.reduce((sum, row) => sum + row.covered, 0);
  return {rows, total, covered, missing: total - covered, percent: total ? Math.floor(covered * 100 / total) : 0, complete: total > 0 && covered === total};
}
// What "add the missing cards to a wishlist" asks for: one Need per card and finish (null = any finish), with the copies the deck needs
// and the copies still missing. Cards that are not in the catalogue cannot be wanted and are left out.
export function wishlistNeeds(completion) {
  const wanted = new Map();
  for (const row of completion.rows) {
    if (!row.card || !row.missing) continue;
    const finish = row.entry.finish === 'any' ? null : row.entry.finish, key = `${row.card.id}|${finish || ''}`, current = wanted.get(key);
    if (current) { current.needed += row.needed; current.missing += row.missing; }
    else wanted.set(key, {card: row.card, finish, needed: row.needed, missing: row.missing});
  }
  return [...wanted.values()];
}
// What adding "the missing cards" puts into the collection: any-finish entries are added as regular copies.
export function missingCopies(completion) {
  const wanted = new Map();
  for (const row of completion.rows) {
    if (!row.card || !row.missing) continue;
    const variants = row.card.variants;
    let finish = row.entry.finish === 'any' ? 'normal' : row.entry.finish;
    if (variants?.length && !variants.includes(finish)) finish = variants[0];
    const key = `${row.card.id}|${finish}`, current = wanted.get(key);
    if (current) current.quantity += row.missing; else wanted.set(key, {card: row.card, finish, quantity: row.missing});
  }
  return [...wanted.values()];
}
export const entryMatchesCard = (entry, card) => card.externalId
  ? String(card.externalId) === entry.externalId
  : String(card.setCode) === entry.setCode && String(card.number) === entry.number;
export const deckContains = (deck, card) => !deck || deck.entries.some(entry => entryMatchesCard(entry, card));
export const deckCopies = (deck, card) => deck?.entries.filter(entry => entryMatchesCard(entry, card)).reduce((sum, entry) => sum + entry.quantity, 0) || 0;
export const deckMatchesWant = (deck, card, match) => !deck || deck.entries.some(entry => entryMatchesCard(entry, card) && (!match.finish || entry.finish === 'any' || entry.finish === match.finish));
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
      if (match.listId !== listId || !card || !entryMatchesCard(entry, card) || (match.finish && entry.finish !== 'any' && match.finish !== entry.finish)) continue;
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
export function deckOptions(decks, selected = '') {
  return '<option value="">All decks / all cards</option>' + decks.map(deck => `<option value="${esc(deck.id)}"${deck.id === selected ? ' selected' : ''}>${deck.code ? esc(deck.code) + ' · ' : ''}${esc(deck.name)}${deck.colors?.length ? ` (${esc(deck.colors.join(' / '))})` : ''}</option>`).join('');
}
export function deckBrowser(decks, hunt, lists, selected = '') {
  return '<p class="meta">Published product contents; retailer stock is not tracked. Random booster cards are excluded. Useful copies are counted separately for each wishlist, after its linked collection.</p>' +
    (!hunt ? '<p class="meta">Wishlist relevance unavailable. Sign in and connect to load your wishlists.</p>' : !hunt.complete ? '<p class="meta">Partial wishlist results: counts are lower bounds. Narrow the selected wishlists in Hunt.</p>' : '') +
    decks.map(deck => {
      const counts = hunt ? lists.map(list => `${esc(list.name)}: ${deckRelevance(deck, hunt, list.id, list.variants).copies} useful copies`).join(' · ') : '';
      return `<article class="product-deck${selected === deck.id ? ' selected' : ''}"><strong>${esc(deck.name)}</strong><p class="meta">${[deck.code, deckTypeLabel(deck), (deck.colors || []).join(' / '), deckSize(deck) + ' cards'].filter(Boolean).map(esc).join(' · ')}</p><p>${counts}</p><button type="button" class="secondary" data-deck="${esc(deck.id)}">Show cards</button>${deck.source ? ` <a href="${esc(deck.source)}" target="_blank" rel="noopener">Deck list source</a>` : ''}</article>`;
    }).join('');
}

export function wishlistMatches(hunt, cards, deck = null) {
  const ids = new Set(cards.map(card => card.id));
  return hunt?.matches.filter(match => ids.has(match.cardId) && deckMatchesWant(deck, hunt.cards.get(match.cardId), match)) || [];
}
