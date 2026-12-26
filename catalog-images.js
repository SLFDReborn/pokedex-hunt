// Second source of card images for cards the primary catalogue has no artwork for (most Japanese sets, some English promos).
// Pure helpers: no network and no DOM, so the supplement builder (scripts/build-image-supplement.mjs) and the admin upload share them and tests cover them.
// Sources: TCGplayer product photos from the TCGCSV dump (set abbreviation + card number) and, for English, images.pokemontcg.io (set + number).
export const SUPPLEMENT_FORMAT = 'tcg-hunt-image-supplement';
export const ALLOWED_IMAGE_HOSTS = ['tcgplayer-cdn.tcgplayer.com', 'images.pokemontcg.io'];
export const MAX_IMAGES_PER_CALL = 1000;

export const fold = value => String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

// "001/078", "001" and "1" are the same card number; promo numbers such as "SWSH001" or "TG01" stay as written (lower-cased).
export function numberKey(value) {
  const head = String(value ?? '').split('/')[0].trim().toLowerCase();
  return /^\d+$/.test(head) ? String(Number(head)) : head;
}
const printedTotal = value => { const tail = String(value ?? '').split('/')[1]; return /^\d+$/.test((tail || '').trim()) ? Number(tail) : null; };

// ---- TCGplayer (TCGCSV): groups are sets, products are cards with extendedData Number "001/078"
export const TCGCSV_CATEGORY = {en: 3, ja: 85};
const extended = (product, name) => (product.extendedData || []).find(entry => entry.name === name)?.value;

// Number key → image URL of the card's base product; variants (Mirror Holo, stamps…) have longer names, so the shortest name wins.
export function tcgplayerCards(products) {
  const byNumber = new Map(), totals = new Map(), candidates = new Map(), all = [];
  for (const product of products || []) {
    const number = extended(product, 'Number');
    if (!number || !/^https:\/\//.test(product.imageUrl || '')) continue;
    const key = numberKey(number), known = byNumber.get(key);
    if (!known || String(product.name).length < known.name.length) byNumber.set(key, {name: String(product.name), url: product.imageUrl});
    if (!candidates.has(key)) candidates.set(key, []);
    candidates.get(key).push({name: String(product.name), url: product.imageUrl});
    all.push({name: String(product.name), url: product.imageUrl});
    const total = printedTotal(number);
    if (total) totals.set(total, (totals.get(total) || 0) + 1);
  }
  const total = [...totals].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? null;
  return {images: new Map([...byNumber].map(([key, card]) => [key, card.url])), candidates, products: all, printedTotal: total};
}

// A group is only trusted when its products are the set's cards, not merely when the numbers exist (a main set holds numbers 1-30 as well as
// its Classic Collection). Counts the cards whose product at the same number carries the card's English name.
export function nameAgreement(cards, found) {
  let checked = 0, agreed = 0;
  for (const card of cards) {
    const products = found.candidates.get(numberKey(card.localId)), needle = fold(card.name);
    if (!products || !needle) continue;
    checked++;
    if (products.some(product => fold(product.name).includes(needle))) agreed++;
  }
  return {checked, agreed};
}
export const agrees = ({checked, agreed}, ratio = 0.7) => checked > 0 && agreed / checked >= ratio;

// Sets whose products carry other numbers than TCGdex (a Classic Collection reprints cards under their original numbers): cards are matched by
// name alone. A name that fits several products only counts when exactly one product is named exactly that; two cards never share a product.
export function matchByName(cards, found) {
  const choice = new Map(), claims = new Map();
  for (const card of cards) {
    const needle = fold(card.name);
    if (!needle) continue;
    let fits = (found.products || []).filter(product => fold(product.name).includes(needle));
    if (fits.length > 1) fits = fits.filter(product => fold(product.name) === needle);
    if (fits.length !== 1) continue;
    choice.set(card.localId, fits[0].url);
    claims.set(fits[0].url, (claims.get(fits[0].url) || 0) + 1);
  }
  return new Map([...choice].filter(([, url]) => claims.get(url) === 1));
}
// For groups that hold several decks (trainer kits), one number belongs to several products: the product whose name contains the card's name wins.
// Nothing is returned when no name fits, so a card never gets another card's picture.
export function pickProductByName(found, number, cardName) {
  const needle = fold(cardName);
  if (!needle) return null;
  const fitting = (found.candidates.get(numberKey(number)) || []).filter(candidate => fold(candidate.name).includes(needle));
  return fitting.sort((a, b) => a.name.length - b.name.length)[0]?.url || null;
}

// A set matches a group when one of the set's codes (TCGdex ID or abbreviations) is the group's abbreviation. When both sides know the
// printed total they must agree, so a reused abbreviation never attaches another set's artwork. Some TCGdex totals are simply wrong, so a
// group that holds at least 90% of the wanted card numbers is accepted as well.
export function pickTcgplayerGroup(set, groups, cardsOfGroup = null, wanted = []) {
  const keys = [set.id, set.abbreviation?.official, set.abbreviation?.normal, set.code].map(fold).filter(Boolean);
  const candidates = (groups || []).filter(group => keys.includes(fold(group.abbreviation)));
  for (const group of candidates) {
    if (!cardsOfGroup) return group;
    const found = cardsOfGroup(group), official = set.cardCount?.official;
    const covered = wanted.length && wanted.filter(key => found.images.has(key)).length / wanted.length >= 0.9;
    if (found.printedTotal && official && found.printedTotal !== official && !covered) continue;
    return group;
  }
  return null;
}

// Sets whose code is not a TCGplayer abbreviation (old Japanese sets, some promos): the group published within two weeks of the set's release
// that holds most of the wanted card numbers. The printed totals must agree when both are known, and Latin set names must share a word.
const words = value => String(value ?? '').toLowerCase().match(/[a-z0-9]{4,}/g) || [];
export function pickGroupByDate(set, groups, cardsOfGroup, wanted) {
  const time = Date.parse(set.releaseDate);
  if (!Number.isFinite(time) || !wanted.length) return null;
  const latin = /^[\x00-\x7f]+$/.test(String(set.name ?? '')), setWords = new Set(words(set.name));
  let best = null;
  for (const group of groups || []) {
    const when = Date.parse(group.publishedOn);
    if (!Number.isFinite(when) || Math.abs(when - time) > 14 * 86400000) continue;
    if (latin && setWords.size && !words(group.name).some(word => setWords.has(word))) continue;
    const found = cardsOfGroup(group);
    if (!found.images.size || (found.printedTotal && set.cardCount?.official && found.printedTotal !== set.cardCount.official)) continue;
    const hits = wanted.filter(key => found.images.has(key)).length;
    if (hits / wanted.length >= 0.5 && (!best || hits > best.hits)) best = {group, hits};
  }
  return best?.group || null;
}

// The photo is stored small (fast grids); the popup asks for the large version of the same product or card.
export function largeImageUrl(url) {
  const value = String(url ?? '');
  if (/^https:\/\/tcgplayer-cdn\.tcgplayer\.com\/product\/\d+_\d+w\.jpg$/.test(value)) return value.replace(/_\d+w\.jpg$/, '_in_1000x1000.jpg');
  if (/^https:\/\/images\.pokemontcg\.io\/[^/]+\/[^/]+\.png$/.test(value) && !/_hires\.png$/.test(value)) return value.replace(/\.png$/, '_hires.png');
  return value;
}

// ---- vintage sets without printed card numbers: Pokémon cards are matched by species, HP, type and stage (and rarity when it narrows the choice)
export function tcgplayerCardProducts(products) {
  return (products || []).filter(product => extended(product, 'CardType') && /^https:\/\//.test(product.imageUrl || '')).map(product => ({
    name: String(product.name), url: product.imageUrl, hp: Number(extended(product, 'HP')) || null, type: fold(extended(product, 'CardType')),
    stage: fold(extended(product, 'Stage')), rarity: fold(extended(product, 'Rarity'))}));
}
const tokens = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z]+/).filter(Boolean);
const hasTokens = (haystack, needle) => { for (let i = 0; i + needle.length <= haystack.length; i++) if (needle.every((word, j) => haystack[i + j] === word)) return true; return false; };

// Groups published around the set's release date (within `days`) with about as many card products as the set has cards, best first. Dates at
// TCGplayer are sometimes a month or a year off, so callers widen the window and confirm a group by how many cards then match.
export function rankNumberlessGroups(set, groups, productsOfGroup, cardCount, days = 14) {
  const time = Date.parse(set.releaseDate);
  if (!Number.isFinite(time) || !cardCount) return [];
  const ranked = [];
  for (const group of groups || []) {
    const when = Date.parse(group.publishedOn), gap = Math.abs(when - time) / 86400000;
    if (!Number.isFinite(when) || gap > days) continue;
    const ratio = productsOfGroup(group).length / cardCount;
    if (ratio < 0.7 || ratio > 1.3) continue;
    ranked.push({group, score: Math.abs(1 - ratio) + gap / 1000 + (/no rarity/i.test(group.name) ? 0.5 : 0)});
  }
  return ranked.sort((a, b) => a.score - b.score).map(entry => entry.group);
}
export const pickNumberlessGroup = (set, groups, productsOfGroup, cardCount, days = 14) => rankNumberlessGroups(set, groups, productsOfGroup, cardCount, days)[0] || null;
// cards: [{localId, dexId: [n], hp, types: [], stage, rarity}]; speciesName(dex) → English name. Returns localId → image URL. A card is only
// matched when exactly one product fits and no other card fits that same product.
export function matchVintageCards(cards, products, speciesName) {
  const choice = new Map(), claims = new Map();
  for (const card of cards) {
    const species = tokens(speciesName(card.dexId?.[0]));
    if (!species.length || !card.hp) continue;
    let fits = products.filter(product => product.hp === card.hp && hasTokens(tokens(product.name), species)
      && (!card.types?.[0] || product.type === fold(card.types[0])) && (!card.stage || !product.stage || product.stage === fold(card.stage)));
    const sameRarity = fits.filter(product => product.rarity === fold(card.rarity));
    if (sameRarity.length) fits = sameRarity;
    if (fits.length !== 1) continue;
    choice.set(card.localId, fits[0].url);
    claims.set(fits[0].url, (claims.get(fits[0].url) || 0) + 1);
  }
  return new Map([...choice].filter(([, url]) => claims.get(url) === 1));
}

// ---- pokemontcg.io (English): set IDs differ from TCGdex's, so sets are matched by name and release date
const dateKey = value => String(value ?? '').replace(/[^0-9]/g, '').slice(0, 8);
export function pokemontcgSetFor(set, apiSets) {
  const named = (apiSets || []).filter(candidate => fold(candidate.name) === fold(set.name));
  if (named.length <= 1) return named[0] || null;
  return named.find(candidate => dateKey(candidate.releaseDate) === dateKey(set.releaseDate)) || null;
}
export const pokemontcgImageUrl = (apiSetId, number) => `https://images.pokemontcg.io/${encodeURIComponent(apiSetId)}/${encodeURIComponent(/^\d+$/.test(String(number)) ? String(Number(number)) : String(number))}.png`;

// ---- the supplement file
export function validateSupplement(value) {
  if (value?.format !== SUPPLEMENT_FORMAT || value.version !== 1) throw Error('This is not a TCG Hunt image supplement.');
  if (value.game !== 'pokemon' || typeof value.provider !== 'string' || typeof value.language !== 'string' || !Array.isArray(value.sets)) throw Error('The supplement is incomplete.');
  let images = 0;
  for (const set of value.sets) {
    if (typeof set?.externalId !== 'string' || !set.externalId || !Array.isArray(set.images)) throw Error('The supplement contains an invalid set.');
    for (const image of set.images) {
      let host = '';
      try { host = new URL(image.url).hostname; } catch { /* rejected below */ }
      if (typeof image?.number !== 'string' || !image.number || !ALLOWED_IMAGE_HOSTS.includes(host) || !/^https:/.test(image.url) || image.url.length > 500) throw Error(`Invalid image entry in set ${set.externalId}.`);
      images++;
    }
  }
  return {sets: value.sets.length, images, language: value.language};
}

// Sends the supplement one set at a time (up to 1,000 images per call). rpc(name, args) is the catalogue RPC caller.
export async function applySupplement(supplement, rpc, {report = () => {}, stopped = () => false} = {}) {
  validateSupplement(supplement);
  const total = {updated: 0, alreadyHadImage: 0, unmatched: 0}, failures = [];
  let done = 0;
  for (const set of supplement.sets) {
    if (stopped()) break;
    report(`${++done}/${supplement.sets.length}: ${set.externalId} (${set.images.length} images)…`);
    try {
      for (let start = 0; start < set.images.length; start += MAX_IMAGES_PER_CALL) {
        const result = await rpc('catalog_set_images', {p_game: supplement.game, p_provider: supplement.provider, p_language: supplement.language, p_set_external_id: set.externalId,
          p_images: set.images.slice(start, start + MAX_IMAGES_PER_CALL).map(({number, url}) => ({number, url}))});
        for (const key of Object.keys(total)) total[key] += Number(result?.[key]) || 0;
      }
    } catch (error) { failures.push({id: set.externalId, message: error.message}); }
  }
  return {...total, failures, stopped: stopped()};
}
