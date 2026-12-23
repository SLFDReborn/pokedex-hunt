// Catalogue packs: one JSON file with the sets and cards of a second data source, built offline by scripts/build-catalogue-pack.mjs and
// uploaded in the admin panel. Pure functions only (no network, no DOM) so the builder, the admin panel and the tests share them.
// The source is the open PTCG-database project (derived from pokemon-card.com): Japanese and Traditional Chinese sets that TCGdex lacks.
export const PACK_FORMAT = 'pokedex-hunt-catalogue-pack';
export const PACK_PROVIDER = 'ptcgdb';
export const DEX_PROVIDER = 'dextcg';
export const PACK_LANGUAGES = {ja: 'jp', 'zh-tw': 'tc'};
// Providers a pack may come from. ptcgdb packs are built from the PTCG-database project (ja, zh-tw); dextcg packs from a person's own DexTCG export (any language).
const PROVIDERS = {[PACK_PROVIDER]: language => Boolean(PACK_LANGUAGES[language]), [DEX_PROVIDER]: language => /^[a-z]{2}(-[a-z]{2,4})?$/.test(String(language))};
// Source IDs are not reliable, so a pack never replaces a set another provider already holds: those are skipped when the pack is imported.
const MAX_SETS = 600, MAX_CARDS_PER_SET = 3000, MAX_CARDS = 60000;

const fold = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const digits = value => { const match = /^\s*0*(\d+)\s*$/.exec(String(value ?? '')); return match ? match[1] : null; };

// pokemon-card.com rarity image names → the symbols printed on Japanese cards. Cards with no symbol (most old cards) have no rarity.
const RARITY = {rare_c_c: 'C', rare_c: 'C', rare_c2: 'C', rare_u_c: 'U', rare_u: 'U', rare_u2: 'U', rare_r_c: 'R', rare_r: 'R', rare_rr: 'RR', rare_rrr: 'RRR', rare_sr_c: 'SR', rare_sr: 'SR',
  rare_ar: 'AR', rare_sar: 'SAR', rare_ur_c: 'UR', rare_ur: 'UR', rare_hr: 'HR', rare_ssr: 'SSR', rare_chr: 'CHR', rare_csr: 'CSR', rare_tr: 'TR', rare_s: 'S', rare_s_2: 'S', rare_ss: 'SS',
  rare_ma: 'MA', rare_mur: 'MUR', rare_pr: 'PR', prismstar: 'Prism Star', hikaru: 'Holo'};
export const rarityLabel = slug => RARITY[String(slug ?? '').toLowerCase()] || null;

// Card types are printed in the card's language. Unknown ones leave the card without a kind rather than guessing.
const KIND = {
  'pokémon': ['pokemon'], pokemon: ['pokemon'], 'ポケモン': ['pokemon'], '寶可夢': ['pokemon'], '宝可梦': ['pokemon'],
  'グッズ': ['trainer', 'item'], '物品': ['trainer', 'item'], 'ポケモンのどうぐ': ['trainer', 'tool'], '寶可夢道具': ['trainer', 'tool'],
  'サポート': ['trainer', 'supporter'], '支援者': ['trainer', 'supporter'], 'スタジアム': ['trainer', 'stadium'], '競技場': ['trainer', 'stadium'],
  '基本エネルギー': ['energy', 'basic'], '基本能量': ['energy', 'basic'], '特殊エネルギー': ['energy', 'special'], '特殊能量': ['energy', 'special'], 'エネルギー': ['energy'], '能量': ['energy']};
export const kindOf = cardType => { const [kind, detail] = KIND[String(cardType ?? '').trim().toLowerCase()] || KIND[String(cardType ?? '').trim()] || []; return kind ? {kind, detail: detail || null} : {kind: null, detail: null}; };

// DexTCG spells some old set codes differently from the folder names ("XY5-Bt" is "xy5t", "DPt1-B" is "pt1").
export function dexAliases(folder) {
  const aliases = new Set(), plain = String(folder).replace(/-B(?=[A-Za-z]*$)/, '');
  if (fold(plain) !== fold(folder)) aliases.add(fold(plain));
  const platinum = /^dpt(\d+)$/.exec(fold(plain)); if (platinum) aliases.add('pt' + platinum[1]);
  return [...aliases];
}

const sourceId = (raw, folder, language) => {
  if (language === 'ja') return raw.jp_id != null ? String(raw.jp_id) : null;
  const match = /\/(\d+)\/?$/.exec(String(raw.url ?? '')) || /(\d{4,})\.\w+$/.exec(String(raw.img ?? ''));
  return match ? match[1] : null;
};

// One raw card of the source → a pack card. Returns null for a card that cannot be identified.
export function convertCard(raw, folder, language) {
  const id = sourceId(raw, folder, language);
  if (!id || !String(raw?.name ?? '').trim()) return null;
  const number = String(raw.number ?? '').trim();
  const {kind, detail} = kindOf(raw.card_type);
  const dex = Number(raw.pokedex_number);
  const image = typeof raw.img === 'string' && /^https:\/\//.test(raw.img) ? raw.img : null;
  return {externalId: `${folder}:${id}`, collectorNumber: number && number.length <= 40 ? number : '-', name: String(raw.name).trim().slice(0, 200),
    rarity: rarityLabel(raw.rarity), imageUrl: image, illustrator: Array.isArray(raw.author) && raw.author[0] ? String(raw.author[0]).slice(0, 120) : null,
    kind, detail, types: (Array.isArray(raw.types_en) ? raw.types_en : Array.isArray(raw.types) ? raw.types : []).filter(type => typeof type === 'string' && /^[A-Za-z]+$/.test(type)),
    dexIds: Number.isInteger(dex) && dex >= 1 && dex <= 1025 ? [dex] : [], setTotal: digits(raw.set_total), sourceUrl: typeof raw.url === 'string' ? raw.url : null};
}

// folders: [{folder, cards:[raw]}]. names: Map(folded code → display name), taken from a DexTCG export by the builder.
export function buildPack({language, folders, names = new Map(), source = {}, generatedOn = new Date().toISOString()}) {
  if (!PACK_LANGUAGES[language]) throw Error(`Unsupported pack language ${language}.`);
  const sets = [], skipped = [];
  for (const {folder, cards: rawCards} of folders) {
    const seen = new Set(), cards = [];
    for (const raw of rawCards) {
      const card = convertCard(raw, folder, language);
      if (!card) { skipped.push(`${folder}: card without an ID or name`); continue; }
      if (seen.has(card.externalId)) { skipped.push(`${folder}: duplicate card ${card.externalId}`); continue; }
      seen.add(card.externalId); cards.push(card);
    }
    if (!cards.length) { skipped.push(`${folder}: no usable cards`); continue; }
    const totals = new Map(); for (const card of cards) if (card.setTotal) totals.set(card.setTotal, (totals.get(card.setTotal) || 0) + 1);
    const common = [...totals].sort((a, b) => b[1] - a[1])[0]?.[0];
    const aliases = dexAliases(folder), displayName = [fold(folder), ...aliases].map(code => names.get(code)).find(Boolean)
      || (language === 'zh-tw' ? String(rawCards[0]?.set_full_name || '').trim() : '') || folder;
    sets.push({externalId: folder, code: folder.slice(0, 40), name: displayName.slice(0, 200), printedTotal: common ? Number(common) : null, aliases, cards});
  }
  return {format: PACK_FORMAT, version: 1, game: 'pokemon', provider: PACK_PROVIDER, language, generatedOn, source, sets, skipped};
}

// Validates an uploaded pack and returns {sets, cards}. Everything is re-checked here because the file comes from outside the app.
export function validatePack(pack) {
  if (pack?.format !== PACK_FORMAT || pack.version !== 1) throw Error('This is not a Pokédex Hunt catalogue pack.');
  if (pack.game !== 'pokemon' || !Object.hasOwn(PROVIDERS, pack.provider)) throw Error('Unsupported pack source.');
  if (!PROVIDERS[pack.provider](pack.language)) throw Error(`Unsupported pack language ${pack.language}.`);
  if (!Array.isArray(pack.sets) || !pack.sets.length || pack.sets.length > MAX_SETS) throw Error(`A pack holds 1 to ${MAX_SETS} sets.`);
  let cards = 0; const setIds = new Set();
  for (const set of pack.sets) {
    if (typeof set?.externalId !== 'string' || !set.externalId || set.externalId.length > 80 || typeof set.code !== 'string' || !set.code || typeof set.name !== 'string' || !set.name) throw Error('A pack set is invalid.');
    if (setIds.has(set.externalId)) throw Error(`Set ${set.externalId} appears twice.`);
    setIds.add(set.externalId);
    if (!Array.isArray(set.cards) || !set.cards.length || set.cards.length > MAX_CARDS_PER_SET) throw Error(`Set ${set.externalId} has no cards or too many.`);
    const ids = new Set();
    for (const card of set.cards) {
      if (typeof card?.externalId !== 'string' || !card.externalId || card.externalId.length > 120 || ids.has(card.externalId)) throw Error(`Set ${set.externalId} has an invalid or repeated card.`);
      if (typeof card.name !== 'string' || !card.name || typeof card.collectorNumber !== 'string' || !card.collectorNumber) throw Error(`Card ${card.externalId} is invalid.`);
      ids.add(card.externalId);
    }
    cards += set.cards.length;
  }
  if (cards > MAX_CARDS) throw Error(`A pack holds at most ${MAX_CARDS.toLocaleString('en')} cards.`);
  return {sets: pack.sets.length, cards};
}

// Which sets to import: those no other provider already covers (matched by folded ID, code or alias). Sets this pack imported before are updated
// only when asked (refresh), or when they are incomplete (fewer cards than the pack has), so running the same pack again resumes where it stopped.
export function planPackImport(pack, existingSets, {refresh = false} = {}) {
  const covered = new Map(), own = new Map(), names = new Map();
  for (const set of existingSets) {
    if (set.providerId === pack.provider) { own.set(set.externalId || set.id, set); continue; }
    for (const key of [set.id, set.externalId, set.code]) { const f = fold(key); if (f) covered.set(f, set.name); }
    if (pack.provider === DEX_PROVIDER && fold(set.name)) names.set(fold(set.name), set.name);
  }
  const importing = [], skipped = [];
  for (const set of pack.sets) {
    // A supplement holds the cards an existing set lacks or numbers differently, so it is meant to sit next to that set.
    const hit = set.supplement ? null : [set.externalId, set.code, ...(set.aliases || [])].map(fold).find(key => covered.has(key));
    // Sets named after a DexTCG export are also compared by name, because English DexTCG sets have no code TCGdex would share.
    const named = !set.supplement && pack.provider === DEX_PROVIDER && names.has(fold(set.name)) ? names.get(fold(set.name)) : null;
    const done = own.get(set.externalId);
    if (hit || named) skipped.push({id: set.externalId, name: set.name, reason: `already in the catalogue (${named || covered.get(hit)})`});
    else if (done && !refresh && Number(done.cardCount) >= set.cards.length) skipped.push({id: set.externalId, name: set.name, reason: 'already imported from this pack', own: true});
    else importing.push(set);
  }
  return {importing, skipped};
}

const TYPE_TRAIT = {grass: 'Grass', fire: 'Fire', water: 'Water', lightning: 'Lightning', psychic: 'Psychic', fighting: 'Fighting', darkness: 'Darkness', metal: 'Metal', dragon: 'Dragon', fairy: 'Fairy', colorless: 'Colorless'};
const KIND_LABEL = {pokemon: 'Pokémon', trainer: 'Trainer', energy: 'Energy'};
const FINISHES = ['normal', 'reverse', 'holo']; // the source does not say which finishes a card has, so every card may be owned in each

// A pack card → the record catalog_import_set expects. names maps a National Pokédex number to its English species name.
export function packCardRecord(card, names = {}, language = 'ja', provider = PACK_PROVIDER) {
  const traits = [];
  if (card.kind) traits.push({type: 'card_kind', code: card.kind, label: KIND_LABEL[card.kind]});
  for (const type of card.types || []) if (TYPE_TRAIT[type.toLowerCase()]) traits.push({type: 'pokemon_type', code: type.toLowerCase(), label: TYPE_TRAIT[type.toLowerCase()]});
  if (card.kind === 'trainer' && card.detail) traits.push({type: 'trainer_kind', code: card.detail, label: {item: 'Item', tool: 'Pokémon Tool', supporter: 'Supporter', stadium: 'Stadium'}[card.detail] || card.detail});
  if (card.kind === 'energy' && card.detail) traits.push({type: 'energy_class', code: card.detail, label: card.detail === 'basic' ? 'Basic' : 'Special'});
  return {externalId: card.externalId, collectorNumber: card.collectorNumber, name: card.name, rarity: card.rarity || null, illustrator: card.illustrator || null,
    imageUrl: card.imageUrl || null, sourceListed: true, finishes: FINISHES, traits,
    subjects: (card.dexIds || []).map(number => ({kind: 'species', code: String(number), name: names[number] || `Pokémon #${number}`, sortKey: number})),
    refs: [], aliases: [`${provider}:${language}:${card.externalId}`], attributes: card.setTotal ? {setTotal: card.setTotal} : {}};
}
export const packSetRecord = set => ({externalId: set.externalId, code: set.code, name: set.name, releaseDate: null, printedTotal: set.printedTotal ?? null,
  attributes: {aliases: set.aliases || [], total: set.cards.length, ...(set.supplement ? {supplement: true} : {})}});

// ---- packs built from a DexTCG export (provider dextcg)
// rows: [{language, set, id, number, name, rarity, illustrator}] for the cards of sets no catalogue source has. One pack per language.
// The set code is the part of DexTCG's card ID before the number ("jpn_svmc-2" → "svmc"); the matcher finds the set again by that code.
const dexCode = id => fold(String(id).slice(0, String(id).lastIndexOf('-')).replace(/^[a-z]{2,4}_/i, ''));
// ---- complete sets from TCGCSV (the TCGplayer product dump): English card names, numbers, rarity and images
// A DexTCG-built set (above) holds only the cards of an export. When a TCGplayer group is verified to be the same set (its cards match the export's
// cards by number and name), the pack takes the whole group instead, keeps the export's cards the group does not have, and adds the images.
const TCG_TYPES = {grass: 'Grass', fire: 'Fire', water: 'Water', lightning: 'Lightning', psychic: 'Psychic', fighting: 'Fighting', darkness: 'Darkness', metal: 'Metal', dragon: 'Dragon', fairy: 'Fairy', colorless: 'Colorless'};
const stripZeros = value => String(value ?? '').trim().replace(/^0+(?=\d)/, '');
const WORDS = value => new Set(String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length >= 3 && !['the', 'and', 'pokemon', 'card', 'game', 'set'].includes(word)));
const related = (a, b) => { const x = fold(a), y = fold(b); return Boolean(x && y && (x === y || x.includes(y) || y.includes(x))); };

// products: the `results` of https://tcgcsv.com/tcgplayer/<category>/<groupId>/products. Only products with a printed number are cards.
export function tcgcsvCards(group, products) {
  const cards = [];
  for (const product of products || []) {
    const ext = Object.fromEntries((product.extendedData || []).map(entry => [entry.name, entry.value]));
    const printed = String(ext.Number ?? '').trim(); if (!printed) continue;
    const [number, total] = printed.split('/').map(part => part.trim());
    const name = String(product.name ?? '').replace(/\s*-\s*[A-Za-z]*\d+\/\d+\s*$/, '').replace(/\s*\(#?\d+\)\s*$/, '').trim();
    if (!number || !name) continue;
    const cardType = String(ext.CardType ?? ext['Card Type'] ?? '').trim().toLowerCase();
    const type = TCG_TYPES[cardType];
    const kind = type ? 'pokemon' : /energy/.test(cardType) ? 'energy' : /trainer|item|supporter|stadium|tool/.test(cardType) ? 'trainer' : null;
    const rarity = String(ext.Rarity ?? '').trim();
    cards.push({externalId: `g${group.groupId}:${product.productId}`.slice(0, 120), collectorNumber: number.slice(0, 40), name: name.slice(0, 200),
      rarity: rarity && !/^(unconfirmed|none|no rarity)$/i.test(rarity) ? rarity : null, imageUrl: /^https:\/\//.test(product.imageUrl || '') ? product.imageUrl : null, illustrator: null,
      kind, detail: kind === 'energy' ? (/basic/.test(cardType) || /^basic /i.test(name) ? 'basic' : 'special') : null, types: type ? [type] : [], dexIds: [], setTotal: digits(total), sourceUrl: null});
  }
  // TCGplayer lists holo and stamped variants as extra products with the same number ("Diglett (Mirror Holofoil)"): they are the same card here.
  const seen = new Map(), result = [];
  for (const card of cards) {
    const base = fold(card.name.replace(/\s*\([^)]*\)\s*$/, '')), key = `${stripZeros(card.collectorNumber)}|${card.setTotal || ''}|${base}`, variant = /\([^)]*\)\s*$/.test(card.name);
    if (!seen.has(key)) { seen.set(key, result.length); result.push(card); }
    else if (!variant && /\([^)]*\)\s*$/.test(result[seen.get(key)].name)) result[seen.get(key)] = card;
  }
  return result;
}
export function groupHits(rows, cards) {
  const byNumber = new Map();
  for (const card of cards) { const key = stripZeros(card.collectorNumber); byNumber.set(key, [...(byNumber.get(key) || []), card]); }
  return rows.filter(row => (byNumber.get(stripZeros(row.collectorNumber)) || []).some(card => related(card.name, row.name) && (!row.setTotal || !card.setTotal || stripZeros(row.setTotal) === stripZeros(card.setTotal)))).length;
}

// candidates: [{group, cards}]. A group is accepted when at least 70% of the export's cards are found in it; a set with fewer than three cards
// also needs a word in common with the group's name, because a couple of cards can match a wrong group by chance. Groups in `used` are taken.
export function pickGroup(setName, rows, candidates, used = new Set()) {
  let best = null;
  const words = WORDS(setName), figures = [...String(setName).matchAll(/\d{2,}/g)].map(match => match[0]);
  for (const candidate of candidates) {
    if (used.has(candidate.group.groupId)) continue;
    // A year or a number in the set's name ("Energies 2011", "Start Deck 100") must appear in the group's name: basic energies and common
    // Pokémon share names and numbers across many groups, so cards alone are not proof.
    if (figures.some(figure => !String(candidate.group.name).includes(figure))) continue;
    const hits = groupHits(rows, candidate.cards);
    if (!candidate.cards.length || hits < Math.max(1, Math.ceil(rows.length * 0.7))) continue;
    const overlap = [...WORDS(candidate.group.name)].filter(word => words.has(word)).length;
    if (rows.length < 3 && !overlap) continue;
    const score = hits * 10 + overlap;
    if (!best || score > best.score) best = {...candidate, hits, score};
  }
  return best;
}

// One group completes one set: when several sets pick the same group, the best fit keeps it and the others look further.
export function assignGroups(entries) {
  const result = new Map(), used = new Set();
  const pending = entries.map(entry => ({...entry, picked: null}));
  for (let round = 0; round < 5; round++) {
    for (const entry of pending) entry.picked = pickGroup(entry.set.name, entry.set.cards, entry.candidates, used);
    const claims = new Map();
    for (const entry of pending) if (entry.picked && !result.has(entry.set.externalId)) claims.set(entry.picked.group.groupId, [...(claims.get(entry.picked.group.groupId) || []), entry]);
    let settled = false;
    for (const [groupId, claimants] of claims) { const winner = claimants.sort((a, b) => b.picked.score - a.picked.score)[0]; result.set(winner.set.externalId, winner.picked); used.add(groupId); settled = true; }
    if (!settled) break;
  }
  return result;
}

// Candidate groups for a set: those sharing words with its name, best overlap first.
export function candidateGroups(setName, groups, limit = 10) {
  const words = WORDS(setName);
  return groups.map(group => ({group, overlap: [...WORDS(group.name)].filter(word => words.has(word)).length})).filter(entry => entry.overlap).sort((a, b) => b.overlap - a.overlap).slice(0, limit).map(entry => entry.group);
}

// Takes the whole group for a set and keeps the export's cards the group lacks. The set keeps its DexTCG name and code, so the importer still finds it.
export function enrichDexSet(set, picked) {
  const taken = new Set(), byNumber = new Map();
  for (const card of picked.cards) { const key = stripZeros(card.collectorNumber); byNumber.set(key, [...(byNumber.get(key) || []), card]); }
  for (const row of set.cards) for (const card of byNumber.get(stripZeros(row.collectorNumber)) || []) if (related(card.name, row.name)) taken.add(row.externalId);
  const extra = set.cards.filter(row => !taken.has(row.externalId));
  const totals = new Map(); for (const card of picked.cards) if (card.setTotal) totals.set(card.setTotal, (totals.get(card.setTotal) || 0) + 1);
  const common = [...totals].sort((a, b) => b[1] - a[1])[0]?.[0];
  const cards = [...picked.cards, ...extra].sort((a, b) => stripZeros(a.collectorNumber).localeCompare(stripZeros(b.collectorNumber), 'en', {numeric: true}));
  return {...set, printedTotal: common ? Number(common) : set.printedTotal, cards, source: {tcgcsvGroup: picked.group.groupId, name: picked.group.name, matched: picked.hits, ofExport: set.cards.length, added: picked.cards.length, kept: extra.length}};
}

export function buildDexPack({language, rows, source = {}, generatedOn = new Date().toISOString()}) {
  const sets = new Map(), skipped = [];
  for (const row of rows) {
    const code = dexCode(row.id), name = String(row.name ?? '').trim(), setName = String(row.set ?? '').trim();
    if (!code || !name || !setName) { skipped.push(`${row.id || '?'}: card without a set code, name or set`); continue; }
    const key = `${code}\u0000${setName}`;
    if (!sets.has(key)) sets.set(key, {externalId: `dex:${language}:${code}`.slice(0, 80), code: code.slice(0, 40), name: setName.slice(0, 200), aliases: [code], printedTotal: null, cards: new Map(), totals: new Map(), supplement: Boolean(row.supplement)});
    const set = sets.get(key), [number, total] = String(row.number ?? '').split('/').map(part => part.trim());
    if (set.cards.has(row.id)) continue;
    const totalDigits = digits(total);
    if (totalDigits) set.totals.set(totalDigits, (set.totals.get(totalDigits) || 0) + 1);
    set.cards.set(row.id, {externalId: String(row.id).slice(0, 120), collectorNumber: (number && number.length <= 40 ? number : '-'), name: name.slice(0, 200), rarity: /^(no rarity|none|-)?$/i.test(String(row.rarity ?? '').trim()) ? null : String(row.rarity).trim(),
      imageUrl: null, illustrator: String(row.illustrator ?? '').trim().slice(0, 120) || null, kind: null, detail: null, types: [], dexIds: [], setTotal: totalDigits, sourceUrl: null});
  }
  const out = [];
  for (const set of sets.values()) {
    const common = [...set.totals].sort((a, b) => b[1] - a[1])[0]?.[0];
    out.push({externalId: set.externalId, code: set.code, name: set.name, printedTotal: common ? Number(common) : null, aliases: set.aliases, ...(set.supplement ? {supplement: true} : {}), cards: [...set.cards.values()]});
  }
  return {format: PACK_FORMAT, version: 1, game: 'pokemon', provider: DEX_PROVIDER, language, generatedOn, source, sets: out, skipped};
}
