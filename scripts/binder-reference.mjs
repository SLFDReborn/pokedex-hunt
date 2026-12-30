// Executable reference for docs/BINDER_CONTRACTS.md (sections 4-7). Pure: no network, no database, not shipped to the browser.
// It is the oracle the database functions of phases 2-4 are tested against, so every rule here must match the contract.

export const PAGE_SIZES = [4, 6, 9, 12, 16, 18];
export const DEFAULT_PAGE_SIZE = 9;
export const NORMAL_POKEMON_FINISHES = ['normal', 'reverse', 'holo'];

// ---------------------------------------------------------------- availability
export function availability(owned, reserved) {
  if (![owned, reserved].every(Number.isInteger) || owned < 0 || reserved < 0) throw new RangeError('Counts must be non-negative integers.');
  if (reserved > owned) throw new RangeError(`Reserved ${reserved} exceeds owned ${owned}.`);
  return {owned, reserved, available: owned - reserved};
}

// Quantity changes may not drop below what active containers reserve; the caller lists the containers instead of clamping.
export function canSetOwned(newOwned, reservations) {
  const reserved = reservations.reduce((sum, r) => sum + r.quantity, 0);
  return newOwned >= reserved ? {ok: true} : {ok: false, reserved, containers: reservations.filter(r => r.quantity > 0).map(r => r.container)};
}

// ---------------------------------------------------------------- the one shared matcher
// card:        {id, game, language, species: [dex...], finishes: [code...], suitability, familyId}
//              suitability is the reviewed classification: 'suitable' | 'special' | 'needs_classification' | 'review_promo'.
// requirement: {game, language, rarityPolicy: 'any'|'normal'|'special', finish?: code|null,
//               target: {kind: 'card', cardId, variants?: 'exact'|'family'} | {kind: 'species', dex}}
// copy:        {cardId, finish}
export function copyMatches(copy, card, requirement, allowedFinishes = NORMAL_POKEMON_FINISHES) {
  if (copy.cardId !== card.id || card.game !== requirement.game || card.language !== requirement.language) return false;
  if (!card.finishes.includes(copy.finish)) return false;
  if (requirement.finish && requirement.finish !== copy.finish) return false;
  const {target} = requirement;
  if (target.kind === 'card' && card.id !== target.cardId) return false;
  if (target.kind === 'species' && !card.species.includes(target.dex)) return false;
  if (requirement.rarityPolicy === 'normal') {
    // A card with several species never fills a species slot, and unreviewed cards never count as normal.
    if (card.suitability !== 'suitable' || card.species.length !== 1 || !allowedFinishes.includes(copy.finish)) return false;
  }
  if (requirement.rarityPolicy === 'special' && card.suitability !== 'special') return false;
  return true;
}

// Same-art alternatives are opt-in for an exact-card requirement; an exact card never silently becomes another printing.
export function exactAlternatives(card, others, variants = 'exact') {
  return variants === 'family' && card.familyId ? others.filter(o => o.familyId === card.familyId).map(o => o.id) : [card.id];
}

// ---------------------------------------------------------------- shared-pool coverage preview
// pool:    Map of 'cardId|finish' -> available copies (owned - reserved), the only copies a preview may use.
// demands: [{id, source: 'container'|'standalone', quantity, assigned?, keys: ['cardId|finish', ...]}]
//          keys are every available copy key that satisfies the demand; an exact demand has exactly one.
// Order (decision): exact demands first, then container requirements, then standalone Needs. Within a class demands keep their
// given order. Wider demands take from the key with the most copies left (ties by key). A demand that could draw on several keys is
// flagged ambiguous: the preview is a suggestion for the owner, never an optimal or final assignment.
export function planCoverage(pool, demands) {
  const left = new Map([...pool].map(([key, n]) => [key, Math.max(0, n)]));
  const rank = d => (d.keys.length === 1 ? 0 : 1) * 2 + (d.source === 'container' ? 0 : 1);
  const order = demands.map((d, index) => ({d, index})).sort((a, b) => rank(a.d) - rank(b.d) || a.index - b.index);
  const result = new Map();
  for (const {d} of order) {
    const outstanding = Math.max(0, d.quantity - (d.assigned ?? 0));
    const taken = [];
    let need = outstanding;
    const usable = () => d.keys.filter(key => (left.get(key) ?? 0) > 0);
    const ambiguous = usable().length > 1 && outstanding > 0;
    while (need > 0 && usable().length) {
      const key = usable().sort((a, b) => left.get(b) - left.get(a) || (a < b ? -1 : 1))[0];
      const take = Math.min(need, left.get(key));
      left.set(key, left.get(key) - take); need -= take; taken.push({key, quantity: take});
    }
    result.set(d.id, {id: d.id, source: d.source, outstanding, covered: outstanding - need, missing: need, ambiguous, suggestion: taken});
  }
  return demands.map(d => result.get(d.id));
}

// ---------------------------------------------------------------- Need, Collect, completion
export function linkedCounts({quantity, assigned, covered}) {
  const missing = Math.max(0, quantity - assigned);
  return {required: quantity, assigned, missing, availableToFill: Math.min(missing, covered), mustAcquire: missing - Math.min(missing, covered)};
}

export function needState({quantity, covered, completedAt = null}) {
  if (completedAt) return covered >= quantity ? 'completed' : 'completed_coverage_lost';
  return covered >= quantity ? 'ready_to_complete' : 'open';
}

export function collectSatisfied({owned, available, useAvailable = false}) {
  return (useAvailable ? available : owned) > 0;
}

// Upgrade asked for additional copies and Need asks for a stock target. Without a collection there is no stock to build on: review.
export function upgradeToNeedTarget({upgradeQuantity, matchingCovered}) {
  return matchingCovered == null ? null : matchingCovered + upgradeQuantity;
}

// ---------------------------------------------------------------- binder layout
// entries: [{type: 'slot', id} | {type: 'blank'} | {type: 'break'}]. Slots and blanks occupy pockets. A break pads the rest of a
// partly filled page and does nothing on an empty page or when nothing follows. The last page is always completed with padding.
export function layoutPages(entries, pageSize = DEFAULT_PAGE_SIZE) {
  if (!PAGE_SIZES.includes(pageSize)) throw new RangeError(`Page size must be one of ${PAGE_SIZES.join(', ')}.`);
  const pockets = [];
  let pendingBreak = false;
  for (const entry of entries) {
    if (entry.type === 'break') { pendingBreak = true; continue; }
    if (pendingBreak) {
      while (pockets.length % pageSize) pockets.push({kind: 'padding'});
      pendingBreak = false;
    }
    pockets.push(entry.type === 'slot' ? {kind: 'slot', id: entry.id} : {kind: 'blank'});
  }
  while (pockets.length % pageSize) pockets.push({kind: 'padding'});
  const pages = Array.from({length: pockets.length / pageSize}, (_, page) => pockets.slice(page * pageSize, (page + 1) * pageSize));
  return {pageSize, pages, pageCount: pages.length, padding: pockets.filter(p => p.kind === 'padding').length,
    slots: pockets.filter(p => p.kind === 'slot').length, blanks: pockets.filter(p => p.kind === 'blank').length};
}

export const GENERATIONS = [['I', 1, 151], ['II', 152, 251], ['III', 252, 386], ['IV', 387, 493], ['V', 494, 649], ['VI', 650, 721], ['VII', 722, 809], ['VIII', 810, 905], ['IX', 906, 1025]];

// The proposed (not yet approved) species template: one slot per species, a page break before every generation after the first.
export function pokedexTemplate() {
  const entries = [];
  for (const [index, [, low, high]] of GENERATIONS.entries()) {
    if (index) entries.push({type: 'break'});
    for (let dex = low; dex <= high; dex++) entries.push({type: 'slot', id: `species:${dex}`});
  }
  return entries;
}
