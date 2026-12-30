// Lorcana wishlists on the database: thin, testable helpers over the wishlist_* RPCs. Lists belong to one game; wants say what to look
// for (a card, a character, a set, an ink or card type) and in which mode (need, upgrade or collect).
export const GAME = 'lorcana';
export const MODE_LABEL = {need: 'Need', upgrade: 'Upgrade', collect: 'Collect'};
export const FINISH_LABEL = {normal: 'Regular', foil: 'Foil'};
const MODES_BY_KIND = {card: ['need', 'upgrade'], subject: ['need', 'upgrade', 'collect'], trait: ['collect'], set: ['collect']};

// After the per-game update Upgrade no longer exists; the screens switch it off once the database says so.
let upgradeOffered = true;
export const setLegacyUpgrade = offered => { upgradeOffered = !!offered; };
export const modesFor = kind => (MODES_BY_KIND[kind] || []).filter(mode => upgradeOffered || mode !== 'upgrade');
export const newOperationId = () => globalThis.crypto.randomUUID();

// Up to three capital letters taken from the name's words; used as the list's short code.
export function markerFor(name) {
  const letters = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^A-Za-z]+/).filter(Boolean).map(word => word[0].toUpperCase());
  return letters.slice(0, 3).join('') || 'LST';
}

export const normalizeList = row => ({id: row.id, name: row.name, marker: row.marker, permission: row.permission, ownerId: row.ownerId ?? null,
  collectionId: row.collectionId ?? null, gameId: row.gameId || GAME, variants: row.variants === 'all' ? 'all' : 'grouped'});

export function normalizeWant(want) {
  const id = want.cardId || want.subjectId || (want.traitId != null ? String(want.traitId) : want.setId);
  return {id: want.id, kind: want.kind, mode: want.mode ?? null, targetId: id, finish: want.finish ?? null, quantity: Number(want.quantity) || 0,
    version: Number(want.version) || 0, label: want.label || 'Unknown', detail: want.detail || '', image: want.image || null};
}
export const wantTarget = want => ({kind: want.kind, id: want.targetId, finish: want.finish});
export const wantKey = (kind, targetId, finish) => `${kind}|${targetId}|${finish || ''}`;

// Cleared wants stay on the server so queued edits keep their versions; only active ones are shown.
export function groupWants(wants) {
  return ['need', 'upgrade', 'collect'].map(mode => ({mode, title: MODE_LABEL[mode], wants: wants.filter(want => want.mode === mode)
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label) || String(a.finish).localeCompare(String(b.finish)))})).filter(group => group.wants.length);
}

export async function loadLists(rpc) {
  // Accept pending invitations first so a freshly shared list shows up immediately.
  try { await rpc('accounts_claim_invites', {}); } catch { /* the lists below still load */ }
  return (await rpc('wishlist_list_mine', {p_game: GAME})).map(normalizeList);
}

export async function loadList(rpc, listId) {
  const value = await rpc('wishlist_get', {p_list_id: listId});
  return {...normalizeList(value), wants: (value.wants || []).map(normalizeWant)};
}

export const createList = (rpc, {name, collectionId = null}) => rpc('wishlist_create', {p_name: name, p_marker: markerFor(name), p_game: GAME, p_collection_id: collectionId}).then(normalizeList);
export const renameList = (rpc, list, name) => rpc('wishlist_rename', {p_list_id: list.id, p_name: name, p_marker: markerFor(name)});
export const setListCollection = (rpc, listId, collectionId) => rpc('wishlist_set_collection', {p_list_id: listId, p_collection_id: collectionId || null});
// 'grouped': printings with the same art count as one card; 'all': a master set, every printing is wanted separately.
export const setListVariants = (rpc, listId, variants) => rpc('wishlist_set_variants', {p_list_id: listId, p_variants: variants});
export const deleteList = (rpc, listId) => rpc('wishlist_delete', {p_list_id: listId});

export const setWant = (rpc, listId, target, mode, expectedVersion, operationId = newOperationId()) =>
  rpc('wishlist_set_want', {p_list_id: listId, p_target: target, p_mode: mode, p_expected_version: expectedVersion, p_operation_id: operationId}).then(normalizeWant);
export const adjustWant = (rpc, listId, target, delta, reviveMode, operationId = newOperationId()) =>
  rpc('wishlist_adjust_want', {p_list_id: listId, p_target: target, p_quantity_delta: delta, p_revive_mode: reviveMode, p_operation_id: operationId}).then(normalizeWant);

// Adds or changes one want. quantity only applies to need and upgrade; the server starts a new want at one.
export async function saveWant(rpc, list, target, mode, quantity = 1) {
  const existing = list.wants.find(want => wantKey(want.kind, want.targetId, want.finish) === wantKey(target.kind, target.id, target.finish));
  let saved = await setWant(rpc, list.id, target, mode, existing ? existing.version : 0);
  if (mode !== 'collect' && quantity > 1 && saved.quantity !== quantity) saved = await adjustWant(rpc, list.id, target, quantity - saved.quantity, mode);
  return saved;
}

// Local search over the downloaded catalogue: name, number, set or ink.
export function matchCards(catalogue, query, limit = 30) {
  const terms = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const rows = [];
  for (const card of catalogue.cards) {
    if (!card.sourceListed) continue;
    const text = [card.name, card.number, card.identifier, card.setName, card.setCode, card.color].join(' ').toLowerCase();
    if (terms.every(term => text.includes(term))) { rows.push(card); if (rows.length >= limit) break; }
  }
  return rows;
}

export const flattenTraits = types => (types || []).flatMap(type => (type.traits || []).map(trait => ({id: String(trait.id), label: `${type.label}: ${trait.label}`, type: type.type, image: trait.image || null})))
  .filter(trait => ['ink', 'card_kind', 'subtype', 'franchise'].includes(trait.type));

// One card image per set, taken from the downloaded catalogue, so a set can be shown with artwork too.
export function setImages(catalogue) {
  const images = new Map();
  for (const card of catalogue.cards) if (card.image && !images.has(card.setCode)) images.set(card.setCode, card.image);
  return images;
}

// ---- Hunt: the cards the selected wishlists still look for
export const normalizeHuntCard = raw => ({id: raw.id, externalId: raw.externalId ? String(raw.externalId) : null, familyId: raw.familyId || null, name: raw.name, identifier: String(raw.attributes?.identifier || ''), setCode: String(raw.setCode || ''), setName: String(raw.setName || raw.setCode || ''),
  number: String(raw.collectorNumber ?? ''), image: raw.imageUrl || null, rarity: raw.rarity?.label || '', tier: raw.rarity?.tier || '',
  finishes: Array.isArray(raw.finishes) ? raw.finishes : [], ink: (raw.traits || []).filter(trait => trait.type === 'ink').map(trait => trait.label)});

// Pages through wishlist_hunt (cards plus which wants ask for them) until the server has no more, up to a safety limit.
export async function loadHunt(rpc, listIds, {pages = 15} = {}) {
  const cards = new Map(), matches = [];
  let after = null;
  for (let page = 0; page < pages; page++) {
    const result = await rpc('wishlist_hunt', {p_list_ids: listIds, p_language: 'en', p_after: after, p_limit: 200});
    for (const raw of result.cards || []) cards.set(raw.id, normalizeHuntCard(raw));
    matches.push(...(result.matches || []));
    if (!result.next) return {cards, matches, complete: true};
    after = result.next;
  }
  return {cards, matches, complete: false};
}

// Cards with their matches, filtered by set, mode, text, inks and rarities (a card passes when it has any selected ink or rarity), ordered by set and card number.
export function huntRows(hunt, {set = '', mode = '', query = '', inks = null, rarities = null} = {}) {
  const terms = String(query || '').toLowerCase().split(/\s+/).filter(Boolean), byCard = new Map();
  for (const match of hunt.matches) {
    if (mode && match.mode !== mode) continue;
    byCard.set(match.cardId, [...(byCard.get(match.cardId) || []), match]);
  }
  const rows = [];
  for (const [cardId, matches] of byCard) {
    const card = hunt.cards.get(cardId);
    if (!card || (set && card.setCode !== set)) continue;
    if (inks?.size && !card.ink.some(ink => inks.has(ink))) continue;
    if (rarities?.size && !rarities.has(card.rarity)) continue;
    const text = [card.name, card.number, card.setName, card.setCode, card.ink.join(' ')].join(' ').toLowerCase();
    if (terms.every(term => text.includes(term))) rows.push({card, matches});
  }
  return rows.sort((a, b) => a.card.setCode.localeCompare(b.card.setCode, undefined, {numeric: true}) || a.card.number.localeCompare(b.card.number, undefined, {numeric: true}));
}

export const foundOperation = (rpc, match, cardId, finish) => rpc('wishlist_found', {p_list_id: match.listId, p_want_id: match.wantId, p_card_id: cardId, p_finish: finish || null, p_operation_id: newOperationId()});
export const reportFind = (rpc, match, cardId) => rpc('wishlist_submit_find', {p_id: newOperationId(), p_list_id: match.listId, p_card_id: cardId, p_want_id: match.wantId, p_note: ''});

// Hunt rows of printings with the same art become one entry with a block per printing; the first printing in set order stands for the group.
export function groupHuntRows(rows) {
  const groups = [], byFamily = new Map();
  for (const row of rows) {
    const family = row.card.familyId, group = family ? byFamily.get(family) : null;
    if (group) { group.blocks.push(row); continue; }
    const created = {key: family || row.card.id, card: row.card, blocks: [row]};
    groups.push(created);
    if (family) byFamily.set(family, created);
  }
  return groups;
}
