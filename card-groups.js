import {sortLorcanaCards, splitCardName} from './lorcana-catalogue.js?v=0.28.0';
import {RARITY_RANK} from './product-decks.js?v=0.28.0';

// A card group is a named set of catalogue cards: everything a wishlist can "collect" (a character, a franchise, a set, an ink, a card type,
// a subtype). Groups are resolved from the downloaded catalogue, and progress uses the rule Hunt uses for Collect: a card counts as owned when
// the collection holds any copy in any finish, and (unless every printing is wanted separately) printings with the same art count once.
export const GROUP_KINDS = [
  {kind: 'character', sub: 'characters', label: 'Characters', one: 'Character', tab: true},
  {kind: 'franchise', sub: 'franchises', label: 'Franchises', one: 'Franchise', tab: true},
  {kind: 'set', sub: 'sets', label: 'Sets', one: 'Set', tab: true},
  {kind: 'ink', sub: 'inks', label: 'Inks', one: 'Ink', tab: false},
  {kind: 'cardType', sub: 'types', label: 'Card types', one: 'Card type', tab: false},
  {kind: 'subtype', sub: 'subtypes', label: 'Subtypes', one: 'Subtype', tab: false}
];
export const kindOfSub = sub => GROUP_KINDS.find(item => item.sub === sub)?.kind || null;
export const kindInfo = kind => GROUP_KINDS.find(item => item.kind === kind) || null;

const fold = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const slug = text => fold(text).replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// The groups of the given kind a card belongs to. Characters are the Character-type cards grouped by the name before " - ", as the
// server's character targets are; the bundled offline file has no card types or franchises, so those kinds are empty there.
function memberships(card, kind) {
  switch (kind) {
    case 'character': return String(card.kind || '').toLowerCase() === 'character' ? [{key: slug(splitCardName(card.name).title), label: splitCardName(card.name).title}] : [];
    case 'franchise': return (card.franchise || []).map(label => ({key: slug(label), label}));
    case 'set': return card.setCode ? [{key: String(card.setCode), label: card.setName || card.setCode}] : [];
    case 'ink': return String(card.color || '').split('-').filter(Boolean).map(label => ({key: slug(label), label}));
    case 'cardType': return card.kind ? [{key: slug(card.kind), label: card.kind}] : [];
    case 'subtype': return (card.subtypes || []).map(label => ({key: slug(label), label}));
    default: return [];
  }
}

export function hasGroupData(catalogue, kind) {
  if (kind === 'set' || kind === 'ink') return true;
  return catalogue.cards.some(card => kind === 'franchise' ? card.franchise?.length : kind === 'subtype' ? card.subtypes?.length : card.kind);
}

const cache = new WeakMap();
// Map key -> {kind, key, label, cards (in browsing order), releaseDate}; only cards the source lists. Cached per catalogue.
export function groupsOf(catalogue, kind) {
  let byKind = cache.get(catalogue);
  if (!byKind) { byKind = new Map(); cache.set(catalogue, byKind); }
  if (byKind.has(kind)) return byKind.get(kind);
  const groups = new Map(), dates = new Map((catalogue.sets || []).map(set => [set.code, set.releaseDate || null]));
  for (const card of sortLorcanaCards(catalogue.cards.filter(item => item.sourceListed !== false), catalogue.sets)) {
    for (const {key, label} of memberships(card, kind)) {
      if (!key) continue;
      let group = groups.get(key);
      if (!group) { group = {kind, key, label, cards: [], releaseDate: kind === 'set' ? dates.get(key) || null : null}; groups.set(key, group); }
      group.cards.push(card);
    }
  }
  byKind.set(kind, groups);
  return groups;
}

// Units are what counts as one card: an art family when printings are grouped, else every printing.
export function groupProgress(group, ownedOf, variants = 'grouped') {
  const units = new Map();
  for (const card of group.cards) {
    const key = variants === 'all' ? card.id : card.family || card.id;
    let unit = units.get(key);
    if (!unit) { unit = {key, cards: [], copies: 0}; units.set(key, unit); }
    unit.cards.push(card);
    unit.copies += ownedOf(card);
  }
  const list = [...units.values()].map(unit => ({...unit, owned: unit.copies > 0, card: unit.cards.find(card => ownedOf(card) > 0) || unit.cards[0]}));
  const owned = list.filter(unit => unit.owned).length, total = list.length;
  return {units: list, total, owned, missing: total - owned, percent: total ? Math.floor(owned * 100 / total) : 0, complete: total > 0 && owned === total};
}

// The two cards that picture a group: the rarest ones with different art that have an image.
export function groupCover(group, count = 2) {
  const ranked = group.cards.map((card, index) => ({card, index})).filter(row => row.card.image)
    .sort((a, b) => (RARITY_RANK[b.card.rarity] || 0) - (RARITY_RANK[a.card.rarity] || 0) || a.index - b.index);
  const picked = [], seen = new Set();
  for (const {card} of ranked) {
    const art = card.family || card.id;
    if (picked.length < count && !seen.has(art)) { seen.add(art); picked.push(card); }
  }
  return picked;
}

// The group a wishlist want asks for, or null when it is not a group (a card) or the catalogue does not hold it. Wants carry their label and
// "detail" (the trait type, "Character", or the set): that is enough to find the group without ids.
export function groupRefOfWant(want, catalogue) {
  let ref = null;
  if (want.kind === 'subject' && fold(want.detail) === 'character') ref = {kind: 'character', key: slug(want.label)};
  else if (want.kind === 'set') {
    const set = (catalogue.sets || []).find(item => item.id === want.targetId) || (catalogue.sets || []).find(item => item.name === want.label);
    ref = set ? {kind: 'set', key: String(set.code)} : null;
  } else if (want.kind === 'trait') {
    const kind = {franchise: 'franchise', ink: 'ink', 'card kind': 'cardType', subtype: 'subtype'}[fold(want.detail)];
    ref = kind ? {kind, key: slug(want.label)} : null;
  }
  return ref && groupsOf(catalogue, ref.kind).has(ref.key) ? ref : null;
}
