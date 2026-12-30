// Pure helpers of the deck, binder and wishlist workspace screens: page layout, progress, labels and error reading. No DOM and no network.
export const PAGE_SIZES = [4, 6, 9, 12, 16, 18];
export const DEFAULT_PAGE_SIZE = 9;
export const RARITY_POLICIES = [['any', 'Any rarity'], ['normal', 'Regular cards only'], ['special', 'Special cards only']];
export const POKEDEX_TEMPLATE = {id: 'pokedex', label: 'Pokédex (1,025 species, one English card each)', game: 'pokemon'};

// Pockets of a binder from its layout entries ({kind: 'requirement'|'blank'|'break'}): a break pads the rest of a partly filled page, does nothing on an
// empty page or at the end, and the last page is completed. Mirrors collection.binder_pages in the database.
export function layoutPages(layout, pageSize = DEFAULT_PAGE_SIZE) {
  if (!PAGE_SIZES.includes(pageSize)) throw new RangeError(`A page holds ${PAGE_SIZES.join(', ')} pockets.`);
  const pockets = [];
  let pending = false;
  for (const entry of layout || []) {
    if (entry.kind === 'break') { pending = true; continue; }
    if (pending) { while (pockets.length % pageSize) pockets.push({kind: 'padding'}); pending = false; }
    pockets.push(entry.kind === 'requirement' ? {kind: 'slot', entry} : {kind: 'blank', entry});
  }
  while (pockets.length % pageSize) pockets.push({kind: 'padding'});
  const pages = Array.from({length: pockets.length / pageSize}, (_, page) => pockets.slice(page * pageSize, (page + 1) * pageSize));
  return {pageSize, pages, slots: pockets.filter(p => p.kind === 'slot').length, blanks: pockets.filter(p => p.kind === 'blank').length};
}

// Where a new slot lands when it is added "at the end of page N" (0-based). Layout positions count breaks, so the position is found on the layout.
export function positionAfterPage(layout, pageSize, page) {
  let pockets = 0, pending = false, last = -1;
  for (const [index, entry] of (layout || []).entries()) {
    if (entry.kind === 'break') { pending = true; continue; }
    if (pending) { pockets = Math.ceil(pockets / pageSize) * pageSize; pending = false; }
    if (Math.floor(pockets / pageSize) > page) return last + 1;
    pockets++; last = index;
  }
  return last + 1;
}

export const FINISHES = {
  pokemon: [['normal', 'Normal'], ['reverse', 'Reverse holo'], ['holo', 'Holo'], ['first_edition', 'First edition'], ['w_promo', 'W promo']],
  lorcana: [['normal', 'Regular'], ['foil', 'Foil']]
};

export const assignedCount = requirement => Math.min(Number(requirement?.assigned) || 0, Number(requirement?.quantity) || 0);
export function slotState(requirement) {
  if (!requirement) return 'open';
  const assigned = assignedCount(requirement), quantity = Number(requirement.quantity) || 1;
  if (requirement.completedAt) return 'completed';
  if (assigned >= quantity) return 'filled';
  return assigned > 0 ? 'partial' : 'open';
}
export const STATE_TEXT = {filled: 'Filled', partial: 'Partly filled', open: 'Empty', completed: 'Completed'};

export function progress(requirements) {
  const list = requirements || [];
  const total = list.length, filled = list.filter(r => ['filled', 'completed'].includes(slotState(r))).length;
  return {total, filled, percent: total ? Math.floor(filled * 100 / total) : 0};
}
export const containerProgress = container => {
  const total = Number(container?.requirements) || 0, filled = Number(container?.filled) || 0;
  return {total, filled, percent: total ? Math.floor(filled * 100 / total) : 0};
};

export const dexText = requirement => requirement?.dex ? `#${String(requirement.dex).padStart(4, '0')}` : '';
export const requirementTitle = requirement => requirement?.label || 'Unknown';
export function requirementFacts(requirement) {
  const facts = [];
  if (requirement.targetKind === 'subject') facts.push(requirement.language ? String(requirement.language).toUpperCase() : 'Any language');
  if (requirement.finish) facts.push(requirement.finish);
  const policy = RARITY_POLICIES.find(([value]) => value === requirement.rarityPolicy);
  if (policy && policy[0] !== 'any') facts.push(policy[1]);
  if (requirement.variants === 'family') facts.push('any printing of this card');
  return facts;
}
export const slotImage = requirement => requirement?.assignments?.[0]?.image || requirement?.image || null;

// "Also reserved by Deck A (2) and Binder B (1)" from the containers a reservation conflict reports.
export function reservationText(containers) {
  const rows = (containers || []).map(item => `${item.name || item.container || 'another deck or binder'}${Number(item.quantity) > 1 ? ` (${item.quantity})` : ''}`);
  return rows.length ? `Reserved by ${rows.join(', ')}.` : '';
}

// The JSON a Postgres error carries in its detail (a reservation conflict, the copies a save would release, the placements that changed).
export function errorDetail(error) {
  const raw = error?.details ?? error?.detail;
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try { const value = JSON.parse(raw); return value && typeof value === 'object' ? value : null; } catch { return null; }
}
export const isConflict = error => error?.code === '40001' || /changed (elsewhere|since)/i.test(String(error?.message || ''));
export const isReleaseWarning = error => /would release copies/i.test(String(error?.message || ''));
export const isStockConflict = error => /no available copy|are reserved by active|no longer available/i.test(String(error?.message || ''));

// One sentence for the person; the raw message stays for anything unknown.
export function friendlyError(error) {
  const message = String(error?.message || 'Something went wrong.'), detail = errorDetail(error);
  if (isConflict(error)) return 'This was out of date (changed in another tab or device, or by a quick second click). It was reloaded; try again.';
  if (isReleaseWarning(error)) return `This would release ${Number(detail?.copies) || 'some'} reserved copies.`;
  if (/copies are reserved by active/i.test(message)) return `Those copies are reserved. ${reservationText(detail?.containers)} Release them there first.`.trim();
  if (/no available copy/i.test(message)) return `No copy is available. ${reservationText(detail?.containers)}`.trim();
  if (/reservations are not enabled/i.test(message)) return 'Reservations are not switched on yet.';
  return message;
}

// A wishlist row's state as a short phrase.
export const WANT_STATE = {open: 'Missing', ready_to_complete: 'Covered · ready to complete', completed: 'Completed', completed_coverage_lost: 'Completed · copies no longer cover it',
  completed_assignment_missing: 'Completed · nothing placed on it now', filled: 'Placed', available_to_fill: 'Available to place', collect: 'Collect', upgrade: 'Upgrade', need: 'Need'};
export const wantState = row => WANT_STATE[row?.state] || row?.state || '';

export const newOperationId = () => globalThis.crypto.randomUUID();

// "Foil: 2 reserved (Deck A (2)), 1 available" per finish that has reservations, from collection_availability rows.
export function availabilityText(rows) {
  return (rows || []).filter(row => row.reserved > 0).map(row => `${String(row.finish).replace(/[-_]/g, ' ')}: ${row.reserved} reserved${row.reservations?.length ? ` (${row.reservations.map(item => `${item.name}${item.quantity > 1 ? ' ×' + item.quantity : ''}`).join(', ')})` : ''}, ${row.available} available`).join(' · ');
}
