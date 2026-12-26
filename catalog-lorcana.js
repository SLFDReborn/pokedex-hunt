// Converts a LorcanaJSON allCards.json into per-set batches for the catalog_import_set RPC.
// Pure and offline: the administrator supplies the file, nothing here contacts the upstream host.
export const LORCANA_GAME = 'lorcana';
export const LORCANA_PROVIDER = 'lorcanajson';

const slug = value => String(value).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const clean = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && !value.length)));
const httpsUrl = value => { try { const url = new URL(value); return url.protocol === 'https:' ? url.href : null; } catch { return null; } };
const trait = (type, label) => { const code = slug(label); return code ? {type, code, label: String(label)} : null; };
const inkTraits = inks => inks.map(ink => trait('ink', ink)).filter(Boolean);
const finishesOf = foilTypes => [...(foilTypes.includes('None') ? ['normal'] : []), ...(foilTypes.some(type => type !== 'None') ? ['foil'] : [])];

export function buildLorcanaCatalogueImport(data, previous = {cards: []}) {
  if (data?.metadata?.language !== 'en' || !Array.isArray(data.cards) || !data.sets || typeof data.sets !== 'object') throw Error('Expected the English LorcanaJSON catalogue.');
  const warnings = [], seen = new Set(), refs = new Map(), batches = new Map();
  const batch = (code, name, source) => {
    if (!batches.has(code)) batches.set(code, {
      set: {externalId: code, code, name, releaseDate: source?.releaseDate || null, printedTotal: Number.isInteger(source?.cardCounts?.base) ? source.cardCounts.base : null,
        attributes: clean({type: source?.type, prereleaseDate: source?.prereleaseDate, cardCounts: source?.cardCounts})},
      cards: []});
    return batches.get(code);
  };
  const addRef = (record, setNumber, cardNumber) => {
    const key = `${setNumber}/${cardNumber}`;
    if (refs.has(key)) { warnings.push(`Dreamborn coordinate ${key} is shared by cards ${refs.get(key)} and ${record.externalId}; only the first is mapped.`); return; }
    refs.set(key, record.externalId); record.refs.push({system: 'dreamborn', ref: key});
  };

  for (const raw of data.cards) {
    const externalId = String(raw?.id);
    if (!Number.isInteger(raw?.id) || raw.id < 1 || seen.has(externalId)) throw Error(`Invalid or duplicate upstream card ID ${externalId}.`);
    const setRecord = data.sets[raw.setCode];
    if (!raw.fullName || !setRecord || !Array.isArray(raw.foilTypes) || !raw.foilTypes.length) throw Error(`Invalid upstream card ${externalId}.`);
    const collectorNumber = String(raw.number ?? raw.code ?? '');
    if (!collectorNumber) throw Error(`Upstream card ${externalId} has no collector number.`);
    seen.add(externalId);
    const inks = Array.isArray(raw.colors) && raw.colors.length ? raw.colors : (raw.color ? String(raw.color).split('-') : []);
    const record = {
      externalId, collectorNumber, name: raw.fullName, rarity: raw.rarity || null, illustrator: raw.artistsText || null,
      imageUrl: httpsUrl(raw.images?.thumbnail || raw.images?.full), sourceListed: true, finishes: finishesOf(raw.foilTypes),
      traits: [trait('card_kind', raw.type), ...(raw.subtypes || []).map(value => trait('subtype', value)), ...inkTraits(inks), raw.story ? trait('franchise', raw.story) : null].filter(Boolean),
      subjects: raw.type === 'Character' && slug(raw.name) ? [{kind: 'character', code: slug(raw.name), name: raw.name}] : [],
      refs: [], aliases: [`lorcana:lorcanajson:en:${externalId}`],
      attributes: clean({identifier: raw.fullIdentifier, version: raw.version, cost: raw.cost, inkwell: raw.inkwell, lore: raw.lore, strength: raw.strength,
        willpower: raw.willpower, moveCost: raw.moveCost, promoGrouping: raw.promoGrouping, foilTypes: raw.foilTypes, imageFull: httpsUrl(raw.images?.full),
        text: raw.fullText ? String(raw.fullText).slice(0, 1000) : undefined})};
    const regular = !raw.promoGrouping && /^[1-9]\d*$/.test(raw.setCode) && Number.isInteger(raw.number) && raw.number > 0
      && new RegExp(`^${raw.number}/\\d+ • EN • ${raw.setCode}$`).test(raw.fullIdentifier);
    if (regular) addRef(record, raw.setCode, raw.number);
    batch(raw.setCode, setRecord.name, setRecord).cards.push(record);
  }

  // Printings that disappeared upstream stay addressable so owned copies never lose their identity.
  let retired = 0;
  for (const old of previous.cards || []) {
    if (!old?.externalId || seen.has(String(old.externalId))) continue;
    const externalId = String(old.externalId);
    const record = {externalId, collectorNumber: String(old.number || old.externalId), name: old.name, rarity: old.rarity || null,
      imageUrl: httpsUrl(old.image), sourceListed: false, finishes: Array.isArray(old.variants) && old.variants.length ? old.variants : ['normal'],
      traits: inkTraits(old.color ? String(old.color).split('-') : []), subjects: [], refs: [], aliases: [old.id || `lorcana:lorcanajson:en:${externalId}`],
      attributes: clean({identifier: old.identifier})};
    if (old.dreamborn) addRef(record, old.dreamborn.setNumber, old.dreamborn.cardNumber);
    batch(old.setCode, old.setName || old.setCode, null).cards.push(record);
    seen.add(externalId); retired++;
  }

  const sets = [...batches.values()].map(({set, cards}) => ({set, cards, expectedIds: cards.map(card => card.externalId)}));
  const variants = buildLorcanaVariantGroups(data);
  return {game: LORCANA_GAME, provider: LORCANA_PROVIDER, language: 'en', generatedOn: data.metadata.generatedOn || null, sets, warnings, variantGroups: variants.groups,
    totals: {sets: sets.length, cards: sets.reduce((sum, batch) => sum + batch.cards.length, 0), retired, variantGroups: variants.groups.length, variantCards: variants.cards}};
}

// Printings with exactly the same art. LorcanaJSON links a card to its promo printings (promoIds / baseId) and its reprints (reprintOfId /
// reprintedAsIds); Enchanted, Epic and Iconic versions (enchantedId / epicId / iconicId) have their own art and never join, and a promo or reprint
// by another artist is another art. Returns {groups: [[externalId, …]] (two or more printings each), cards}.
export function buildLorcanaVariantGroups(data) {
  const cards = new Map((data?.cards || []).map(card => [card.id, card]));
  const own = new Set();
  for (const card of cards.values()) for (const key of ['enchantedId', 'epicId', 'iconicId']) if (cards.has(card[key])) own.add(card[key]);
  const parent = new Map([...cards.keys()].map(id => [id, id]));
  const find = id => { while (parent.get(id) !== id) { parent.set(id, parent.get(parent.get(id))); id = parent.get(id); } return id; };
  const join = (a, b) => { if (cards.has(a) && cards.has(b)) parent.set(find(a), find(b)); };
  for (const card of cards.values()) {
    for (const id of card.promoIds || []) join(card.id, id);
    for (const id of card.reprintedAsIds || []) join(card.id, id);
    if (card.reprintOfId !== undefined) join(card.id, card.reprintOfId);
    if (card.baseId !== undefined && !own.has(card.id)) join(card.id, card.baseId);
  }
  const artist = card => String(card.artistsText ?? (card.artists || []).join(' / ')).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const buckets = new Map();
  for (const card of cards.values()) {
    const key = `${find(card.id)}|${artist(card)}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(card.id);
  }
  const groups = [...buckets.values()].filter(ids => ids.length > 1).map(ids => ids.sort((a, b) => a - b).map(String)).sort((a, b) => Number(a[0]) - Number(b[0]));
  return {groups, cards: groups.reduce((total, ids) => total + ids.length, 0)};
}