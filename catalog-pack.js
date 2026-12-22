// Catalogue packs: one JSON file with the sets and cards of a second data source, built offline by scripts/build-catalogue-pack.mjs and
// uploaded in the admin panel. Pure functions only (no network, no DOM) so the builder, the admin panel and the tests share them.
// The source is the open PTCG-database project (derived from pokemon-card.com): Japanese and Traditional Chinese sets that TCGdex lacks.
export const PACK_FORMAT = 'pokedex-hunt-catalogue-pack';
export const PACK_PROVIDER = 'ptcgdb';
export const PACK_LANGUAGES = {ja: 'jp', 'zh-tw': 'tc'};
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
  if (pack.game !== 'pokemon' || pack.provider !== PACK_PROVIDER) throw Error('Unsupported pack source.');
  if (!PACK_LANGUAGES[pack.language]) throw Error(`Unsupported pack language ${pack.language}.`);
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

// Which sets to import: those no other provider already covers (matched by folded ID, code or alias). Re-importing the pack's own sets updates them.
export function planPackImport(pack, existingSets) {
  const covered = new Map();
  for (const set of existingSets) if (set.providerId !== pack.provider) for (const key of [set.id, set.externalId, set.code]) { const f = fold(key); if (f) covered.set(f, set.name); }
  const importing = [], skipped = [];
  for (const set of pack.sets) {
    const hit = [set.externalId, set.code, ...(set.aliases || [])].map(fold).find(key => covered.has(key));
    if (hit) skipped.push({id: set.externalId, name: set.name, reason: `already in the catalogue (${covered.get(hit)})`}); else importing.push(set);
  }
  return {importing, skipped};
}

const TYPE_TRAIT = {grass: 'Grass', fire: 'Fire', water: 'Water', lightning: 'Lightning', psychic: 'Psychic', fighting: 'Fighting', darkness: 'Darkness', metal: 'Metal', dragon: 'Dragon', fairy: 'Fairy', colorless: 'Colorless'};
const KIND_LABEL = {pokemon: 'Pokémon', trainer: 'Trainer', energy: 'Energy'};
const FINISHES = ['normal', 'reverse', 'holo']; // the source does not say which finishes a card has, so every card may be owned in each

// A pack card → the record catalog_import_set expects. names maps a National Pokédex number to its English species name.
export function packCardRecord(card, names = {}, language = 'ja') {
  const traits = [];
  if (card.kind) traits.push({type: 'card_kind', code: card.kind, label: KIND_LABEL[card.kind]});
  for (const type of card.types || []) if (TYPE_TRAIT[type.toLowerCase()]) traits.push({type: 'pokemon_type', code: type.toLowerCase(), label: TYPE_TRAIT[type.toLowerCase()]});
  if (card.kind === 'trainer' && card.detail) traits.push({type: 'trainer_kind', code: card.detail, label: {item: 'Item', tool: 'Pokémon Tool', supporter: 'Supporter', stadium: 'Stadium'}[card.detail] || card.detail});
  if (card.kind === 'energy' && card.detail) traits.push({type: 'energy_class', code: card.detail, label: card.detail === 'basic' ? 'Basic' : 'Special'});
  return {externalId: card.externalId, collectorNumber: card.collectorNumber, name: card.name, rarity: card.rarity || null, illustrator: card.illustrator || null,
    imageUrl: card.imageUrl || null, sourceListed: true, finishes: FINISHES, traits,
    subjects: (card.dexIds || []).map(number => ({kind: 'species', code: String(number), name: names[number] || `Pokémon #${number}`, sortKey: number})),
    refs: [], aliases: [`${PACK_PROVIDER}:${language}:${card.externalId}`], attributes: card.setTotal ? {setTotal: card.setTotal} : {}};
}
export const packSetRecord = set => ({externalId: set.externalId, code: set.code, name: set.name, releaseDate: null, printedTotal: set.printedTotal ?? null,
  attributes: {aliases: set.aliases || [], total: set.cards.length}});
