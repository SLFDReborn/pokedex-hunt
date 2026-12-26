// Pure helpers for the Pokémon Collection tab: cards with their owned copies, finish handling, the import plan for DexTCG exports and
// backups, and the CSV/JSON exports. No DOM and no network, so everything here is unit tested directly.
import {normalizeImage} from './model.js?v=0.15.0';
import {importedQuantity, MAX_OWNED} from './lorcana-core.js?v=0.15.0';

export const FINISH_ORDER = ['normal', 'reverse', 'holo', 'first_edition', 'w_promo'];
export const FINISH_LABEL = {normal: 'Regular', reverse: 'Reverse holo', holo: 'Holo', first_edition: '1st edition', w_promo: 'W promo'};
const FLAG_FINISH = {normal: 'normal', reverse: 'reverse', holo: 'holo', firstEdition: 'first_edition', wPromo: 'w_promo'};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fold = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const orderFinishes = codes => [...codes].sort((a, b) => (FINISH_ORDER.indexOf(a) + 1 || 99) - (FINISH_ORDER.indexOf(b) + 1 || 99));
export const finishLabel = code => FINISH_LABEL[code] || String(code).replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());

// Finish codes of a card: from a collection_search payload, or from the variant flags the Pokémon screens already use.
export const cardFinishes = card => Array.isArray(card?.finishes) ? orderFinishes(card.finishes)
  : orderFinishes(Object.entries(FLAG_FINISH).filter(([flag]) => card?.variants?.[flag]).map(([, code]) => code));

// A collection_search card: the catalogue payload plus the copies owned per finish.
export function collectionCard(raw) {
  if (!UUID.test(raw?.id) || !raw.externalId || !raw.name) throw Error('Invalid Pokémon card from the database.');
  const owned = {};
  for (const [finish, quantity] of Object.entries(raw.owned || {})) if (Number.isInteger(quantity) && quantity > 0) owned[finish] = quantity;
  return {uuid: raw.id, id: String(raw.externalId), language: String(raw.language || 'en'), name: raw.name, number: String(raw.collectorNumber ?? ''), setUuid: raw.setId, setId: String(raw.setExternalId ?? ''),
    setCode: String(raw.setCode ?? ''), setName: String(raw.setName ?? ''), rarity: raw.rarity?.label || '', image: normalizeImage(raw.imageUrl), sourceListed: raw.sourceListed !== false,
    finishes: cardFinishes({finishes: raw.finishes || []}), owned, traits: Array.isArray(raw.traits) ? raw.traits : [], subjects: Array.isArray(raw.subjects) ? raw.subjects : [],
    attributes: raw.attributes && typeof raw.attributes === 'object' ? raw.attributes : {}, illustrator: raw.illustrator || ''};
}
export const ownedCopies = card => Object.values(card.owned).reduce((total, quantity) => total + quantity, 0);

// The details shown in the card popup, from what the catalogue already sent with the card.
export function cardFacts(card, languageName = code => code) {
  const labels = type => (card.traits || []).filter(trait => trait.type === type).map(trait => trait.label).join(', ');
  const species = (card.subjects || []).filter(subject => subject.kind === 'species').map(subject => `${subject.name} #${subject.code}`).join(', ');
  const attributes = card.attributes || {};
  return [['Set', card.setName + (card.setCode ? ` (${card.setCode})` : '')], ['Number', card.number], ['Language', languageName(card.language)], ['Rarity', card.rarity],
    ['Card type', labels('card_kind')], ['Energy type', labels('pokemon_type')], ['Stage', labels('stage')], ['Rule box', labels('rule_box')], ['Trainer type', labels('trainer_kind')],
    ['Pokémon', species], ['HP', attributes.hp], ['Evolves from', attributes.evolveFrom], ['Regulation', attributes.regulationMark], ['Illustrator', card.illustrator]]
    .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '');
}

// Filters for browsing every language at once: sets stay separate (each belongs to one language), while rarity tiers and trait IDs are shared.
// Set options carry their language when more than one is merged, so equally named sets can be told apart.
export function mergeIndexes(indexes, languageLabel = code => code) {
  const multi = indexes.length > 1, tiers = new Map(), kinds = new Map(), types = new Map(), sets = [];
  for (const index of indexes) {
    for (const set of index.sets || []) sets.push({...set, label: set.name + (set.code ? ' · ' + set.code : '') + (multi ? ` [${languageLabel(index.language || set.language)}]` : '')});
    for (const tier of index.rarityTiers || []) if (!tiers.has(tier.code)) tiers.set(tier.code, tier);
    for (const kind of index.cardKinds || []) if (!kinds.has(kind.code)) kinds.set(kind.code, kind);
    for (const type of index.cardTypes || []) if (!types.has(type.code)) types.set(type.code, type);
  }
  sets.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || a.name.localeCompare(b.name));
  return {sets, rarityTiers: [...tiers.values()], cardKinds: [...kinds.values()], cardTypes: [...types.values()], multi};
}

// DexTCG finish labels → catalogue finish codes. "standard" is the card's regular printing: normal, else holo for holo-only cards.
// Plain printings with a different name (Unlimited, Shadowless, stamps) count as the regular finish; special holo patterns (Cosmos Holo,
// Poké Ball Holo, …) are holo when the card has that finish, otherwise reverse holo, otherwise regular.
// finishMode: "match" (default) counts a copy as the card's regular finish when the catalogue does not list its finish or the label is a special
// edition (Gym stamp, 25th Anniversary…), and says so; "strict" skips such copies; "ignore" counts every copy as the regular finish.
export function finishFromLabel(label, card, finishMode = 'match') {
  const finishes = cardFinishes(card), key = fold(label);
  const regular = finishes.includes('normal') ? 'normal' : finishes.includes('holo') ? 'holo' : finishes[0] || null;
  const asRegular = approx => regular ? (approx ? {finish: regular, approx} : {finish: regular}) : {reason: 'This card has no finish in the catalogue.'};
  if (finishMode === 'ignore' || !key || /^(standard|normal|regular|nonholo|unlimited|shadowless|expansionstamp)/.test(key)) return asRegular();
  const approximate = reason => finishMode === 'strict' ? {reason} : asRegular(`${reason.replace(/\.$/, '')}; counted as ${regular ? finishLabel(regular).toLowerCase() : 'regular'}.`);
  const strict = key.startsWith('1stedition') ? 'first_edition' : key.startsWith('reverse') ? 'reverse' : ['holo', 'rareholo', 'holofoil', 'foil'].includes(key) ? 'holo' : /^w(promo|stamp)/.test(key) ? 'w_promo' : null;
  if (strict) return finishes.includes(strict) ? {finish: strict} : approximate(`This card is not listed in the ${finishLabel(strict).toLowerCase()} finish.`);
  if (/holo|foil/.test(key)) return finishes.includes('holo') ? {finish: 'holo'} : finishes.includes('reverse') ? {finish: 'reverse'} : asRegular();
  return approximate(`Finish “${label}” is not recognised.`);
}

// Rows that were never meant to import (no copies owned, folder placeholders, deck rows) are not problems; everything else skipped is.
export const isIdleRow = row => row.status === 'skipped' && /^(Quantity is 0|Placeholder row|Rows of type)/.test(row.reason || '');
export function skipReasons(rows, limit = 6) {
  const groups = new Map();
  for (const row of rows) if (row.status === 'skipped' && !isIdleRow(row)) {
    const reason = String(row.reason || 'Unknown').replace(/ cop(y|ies)/g, '').replace(/\d+/g, '#');
    groups.set(reason, (groups.get(reason) || 0) + 1);
  }
  return [...groups].map(([reason, count]) => ({reason, count})).sort((a, b) => b.count - a.count).slice(0, limit);
}

export const dexCandidates = rows => rows.map(row => ({file: row.file, line: row.line, name: row.name, number: row.number, set: row.set, variant: row.variant, quantity: row.quantity,
  language: row.language || 'en', locale: row.locale, sourceSet: String(row.sourceId || '').slice(0, String(row.sourceId || '').lastIndexOf('-')),
  card: row.status === 'matched' ? row.catalogueCard : null, reason: row.status === 'skipped' ? row.reason : '', approx: row.approx || ''}));

// Candidates need {name, number, set, quantity, card|null, reason} plus either `variant` (a DexTCG label) or `finish` (a catalogue code).
// existing: Map "cardUuid|finish" → copies owned now. mode "set" makes owned = the file's count; "add" adds to what is owned.
export function planOwned(candidates, {existing = new Map(), mode = 'set', finishMode = 'match'} = {}) {
  const rows = candidates.map(candidate => ({...candidate, status: candidate.reason ? 'skipped' : 'pending'}));
  for (const row of rows.filter(row => row.status === 'pending')) {
    if (!row.card) { row.status = 'skipped'; row.reason = 'Card not found in the catalogue.'; continue; }
    const resolved = row.finish ? (cardFinishes(row.card).includes(row.finish) ? {finish: row.finish} : {reason: `This card is not listed in the ${finishLabel(row.finish).toLowerCase()} finish.`})
      : finishFromLabel(row.variant, row.card, finishMode);
    if (resolved.reason) { row.status = 'skipped'; row.reason = resolved.reason; } else { row.finish = resolved.finish; const notes = [row.approx, resolved.approx].filter(Boolean).join(' '); if (notes) row.approx = notes; }
  }
  // The same card and finish in several files (a collection and its folders) repeats the owned count: keep the largest, never the sum.
  const best = new Map();
  for (const row of rows.filter(row => row.status === 'pending')) {
    const key = `${row.card.uuid}|${row.finish}|${fold(row.variant || row.finish)}`, prior = best.get(key);
    if (!prior) { best.set(key, row); continue; }
    const [keep, drop] = row.quantity > prior.quantity ? [row, prior] : [prior, row];
    drop.status = 'duplicate'; drop.reason = 'Same card and finish listed more than once; the larger count is kept.'; best.set(key, keep);
  }
  // Different labels that map to one finish (ignoring finishes) are different physical copies and add up.
  const totals = new Map();
  for (const row of best.values()) {
    const key = `${row.card.uuid}|${row.finish}`, total = totals.get(key) || {cardId: row.card.uuid, finish: row.finish, count: 0, rows: []};
    total.count = Math.min(MAX_OWNED, total.count + row.quantity); total.rows.push(row); totals.set(key, total);
  }
  const entries = [];
  for (const [key, total] of totals) {
    const before = existing.get(key) || 0, after = importedQuantity(mode, before, total.count);
    for (const row of total.rows) { row.before = before; row.after = after; row.status = after === before ? 'unchanged' : 'ready'; row.reason = after === before ? 'Already owned in this quantity.' : ''; }
    if (after !== before) entries.push({cardId: total.cardId, finish: total.finish, quantity: after});
  }
  const count = status => rows.filter(row => row.status === status).length, idle = rows.filter(isIdleRow).length;
  return {rows, entries, counts: {ready: count('ready'), unchanged: count('unchanged'), duplicate: count('duplicate'), skipped: count('skipped'), idle, problems: count('skipped') - idle,
    approximated: rows.filter(row => row.approx && (row.status === 'ready' || row.status === 'unchanged')).length}};
}

// Sets named in the file that the catalogue does not have yet, with how many rows each affects, most affected first.
// Sets in other languages show the DexTCG set code, which is what the match is made on.
export function missingSets(rows) {
  const counts = new Map();
  for (const row of rows) if (row.status === 'skipped' && /set not found/i.test(row.reason || '')) {
    const label = `${row.set || '?'}${row.language && row.language !== 'en' ? ` [${row.locale}${row.sourceSet ? ' ' + row.sourceSet : ''}]` : ''}`;
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts].map(([name, rowsAffected]) => ({name, rows: rowsAffected})).sort((a, b) => b.rows - a.rows || a.name.localeCompare(b.name));
}

// Rows whose language has no catalogue at all, by language: tells the user which languages to import.
export function missingLanguages(rows) {
  const counts = new Map();
  for (const row of rows) if (row.status === 'skipped' && /^No .+ catalogue yet/.test(row.reason || '')) counts.set(row.locale, (counts.get(row.locale) || 0) + 1);
  return [...counts].map(([locale, rowsAffected]) => ({locale, rows: rowsAffected})).sort((a, b) => b.rows - a.rows);
}

export const BACKUP_FORMAT = 'pokedex-hunt-pokemon-collection';
const LANGUAGE_CODE = /^[a-z]{2}(?:-[a-z]{2,4})?$/;
// Backups use TCGdex card IDs and a language, never database IDs, so they restore into any environment.
// Version 1 backups (English only, language at the top) still restore.
export const encodeBackup = cards => ({format: BACKUP_FORMAT, version: 2, entries: cards.flatMap(card =>
  Object.entries(card.owned).sort((a, b) => FINISH_ORDER.indexOf(a[0]) - FINISH_ORDER.indexOf(b[0])).map(([finish, quantity]) => ({cardId: card.id, language: card.language || 'en', finish, quantity})))});
export function decodeBackup(value) {
  const v1 = value?.version === 1 && value.language === 'en', v2 = value?.version === 2;
  if (value?.format !== BACKUP_FORMAT || !(v1 || v2)) throw Error('Not a Pokédex Hunt Pokémon collection backup.');
  if (!Array.isArray(value.entries) || value.entries.length > 200000) throw Error('A backup holds at most 200,000 card finishes.');
  const seen = new Set();
  return value.entries.map(entry => {
    const language = v1 ? 'en' : entry?.language;
    if (typeof entry?.cardId !== 'string' || !entry.cardId || entry.cardId.length > 64 || !LANGUAGE_CODE.test(language || '') || !/^[a-z][a-z0-9_]{0,29}$/.test(entry.finish) || !Number.isInteger(entry.quantity) || entry.quantity < 1 || entry.quantity > MAX_OWNED)
      throw Error('Invalid entry in the backup.');
    const key = `${language}|${entry.cardId}|${entry.finish}`;
    if (seen.has(key)) throw Error('Duplicate card finish in the backup.');
    seen.add(key);
    return {cardId: entry.cardId, language, finish: entry.finish, quantity: entry.quantity};
  });
}
export const backupKey = (language, id) => `${language}|${id}`;
// cardsByKey: Map backupKey(language, TCGdex id) → catalogue card.
export const backupCandidates = (entries, cardsByKey) => entries.map((entry, index) => {
  const card = cardsByKey.get(backupKey(entry.language, entry.cardId)) || null;
  return {file: 'backup', line: index + 1, name: card?.name || entry.cardId, number: card?.localId || '', set: card?.setId || '', language: entry.language, finish: entry.finish, quantity: entry.quantity, card,
    reason: card ? '' : 'Not in the catalogue yet'};
});

const csvCell = value => { const text = String(value ?? ''); return '"' + (/^[=+\-@\t\r]/.test(text) ? "'" : '') + text.replace(/"/g, '""') + '"'; };
export const exportCollectionCsv = cards => '\uFEFF' + 'Language,Set code,Set,Number,Name,Rarity,Finish,Quantity,TCGdex ID\r\n' + cards.flatMap(card =>
  Object.entries(card.owned).sort((a, b) => FINISH_ORDER.indexOf(a[0]) - FINISH_ORDER.indexOf(b[0])).map(([finish, quantity]) =>
    [card.language || 'en', card.setCode, card.setName, card.number, card.name, card.rarity, finishLabel(finish), quantity, card.id].map(csvCell).join(','))).join('\r\n') + '\r\n';
export const exportImportReport = rows => '\uFEFF' + 'File,Row,Language,Card,Set,Number,Finish in file,Finish used,Owned now,In file,After import,Result\r\n' + rows.map(row =>
  [row.file, row.line, row.language || 'en', row.name, row.set, row.number, row.variant || '', row.finish ? finishLabel(row.finish) : '', row.before ?? '', row.quantity ?? '', row.after ?? '', row.reason || (row.status === 'ready' || row.status === 'unchanged' ? (row.approx ? 'Approximated: ' + row.approx : row.status === 'ready' ? 'Ready' : row.status) : row.status)]
    .map(csvCell).join(',')).join('\r\n');
