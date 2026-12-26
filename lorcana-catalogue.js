// Lorcana catalogue from the database: converts the catalog_snapshot RPC into the shape the collection screen browses, and caches
// it by dataset revision so only a new set (or a correction) triggers a download.
const SNAPSHOT_KEY = 'lorcana:en:v3';
const FINISH_ORDER = ['normal', 'foil'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const httpsUrl = value => { try { return new URL(value).protocol === 'https:' ? value : null; } catch { return null; } };
const stringList = value => Array.isArray(value) ? value.map(String).filter(Boolean) : [];

export function catalogueFromSnapshot(snapshot) {
  if (snapshot?.game !== 'lorcana' || snapshot.language !== 'en' || !Array.isArray(snapshot.cards) || !Number.isSafeInteger(Number(snapshot.revision)))
    throw Error('Unexpected Lorcana catalogue from the database.');
  const cards = snapshot.cards.map(raw => {
    if (!UUID.test(raw?.id) || !raw.name || !raw.externalId || !raw.setCode) throw Error('Invalid Lorcana card in the database catalogue.');
    const [setNumber, cardNumber, ...extra] = typeof raw.dreamborn === 'string' ? raw.dreamborn.split('/') : [];
    return {id: raw.id, externalId: String(raw.externalId), legacyId: `lorcana:lorcanajson:en:${raw.externalId}`, source: 'lorcanajson', language: 'en',
      name: raw.name, setCode: String(raw.setCode), setName: String(raw.setName || raw.setCode), number: String(raw.number ?? ''), identifier: raw.identifier || '',
      image: httpsUrl(raw.image), rarity: raw.rarity || '', rarityTier: raw.rarityTier || '', color: Array.isArray(raw.ink) ? raw.ink.join('-') : '',
      family: UUID.test(raw.family || '') ? raw.family : null, franchise: stringList(raw.franchise), kind: raw.kind ? String(raw.kind) : '', subtypes: stringList(raw.subtypes),
      variants: FINISH_ORDER.filter(finish => Array.isArray(raw.finishes) && raw.finishes.includes(finish)),
      dreamborn: setNumber && cardNumber && !extra.length ? {setNumber, cardNumber} : null, sourceListed: raw.sourceListed !== false};
  });
  return {version: 2, source: 'database', language: 'en', revision: Number(snapshot.revision), generatedOn: String(snapshot.generatedOn || new Date(0).toISOString()), cards,
    sets: Array.isArray(snapshot.sets) ? snapshot.sets.filter(set => UUID.test(set?.id)).map(set => ({id: set.id, code: String(set.code), name: String(set.name || set.code), releaseDate: set.releaseDate || null})) : []};
}

// The details shown in the card popup: what the catalogue snapshot holds, completed by the full card from the database when it is available.
export function lorcanaFacts(card, full = null) {
  const labels = type => (full?.traits || []).filter(trait => trait.type === type).map(trait => trait.label);
  const attributes = full?.attributes || {};
  const franchise = labels('franchise').length ? labels('franchise') : card.franchise || [], subtypes = labels('subtype').length ? labels('subtype') : card.subtypes || [];
  return [['Set', card.setCode ? `${card.setName} (${card.setCode})` : card.setName], ['Number', card.identifier || card.number], ['Rarity', card.rarity],
    ['Ink', card.color ? card.color.split('-').join(' / ') : ''], ['Card type', labels('card_kind')[0] || card.kind], ['Subtype', subtypes.join(', ')], ['Franchise', franchise.join(', ')],
    ['Cost', attributes.cost], ['Inkable', attributes.inkwell === undefined ? '' : attributes.inkwell ? 'Yes' : 'No'], ['Strength', attributes.strength], ['Willpower', attributes.willpower], ['Lore', attributes.lore],
    ['Illustrator', full?.illustrator], ['Text', attributes.text]].filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '');
}

const fold = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const byNumber = (a, b) => String(a).localeCompare(String(b), undefined, {numeric: true});

// Browsing order: the oldest set first (sets without a date follow in set-code order), then the card number within a set.
export function sortLorcanaCards(cards, sets = []) {
  const dates = new Map(sets.map(set => [set.code, set.releaseDate || '']));
  const date = card => dates.get(card.setCode) || '9999';
  return [...cards].sort((a, b) => date(a).localeCompare(date(b)) || byNumber(a.setCode, b.setCode) || byNumber(a.number, b.number) || String(a.id).localeCompare(String(b.id)));
}

// "Ariel - On Human Legs" → the character and its version title; cards without a version keep the whole name.
export function splitCardName(name) {
  const text = String(name || ''), at = text.indexOf(' - ');
  return at > 0 ? {title: text.slice(0, at), subtitle: text.slice(at + 3)} : {title: text, subtitle: ''};
}

// The search box covers the card name (which holds the character), its number, set, ink, franchise, card type and subtypes.
export function matchesLorcanaQuery(card, query) {
  const needle = fold(query).trim();
  return !needle || [card.name, card.number, card.identifier, card.setName, card.setCode, card.color, card.kind, ...(card.franchise || []), ...(card.subtypes || [])].some(value => fold(value).includes(needle));
}

// Printings with exactly the same art form one group (catalog family); a card without a family is a group of one. Cards keep their order, the group
// sits where its first printing is, and `owned` is the number of copies held over all its printings.
export function groupVariants(cards, owned = () => 0) {
  const groups = [], byFamily = new Map();
  for (const card of cards) {
    const group = card.family ? byFamily.get(card.family) : null;
    if (group) { group.cards.push(card); group.owned += owned(card); continue; }
    const created = {key: card.family || card.id, cards: [card], owned: owned(card)};
    groups.push(created);
    if (card.family) byFamily.set(card.family, created);
  }
  return groups;
}

// Every printing of the card's art group in the catalogue, oldest set first (the card itself when it has no family).
export function versionsOf(card, catalogue, sets = catalogue.sets || []) {
  if (!card?.family) return [card];
  return sortLorcanaCards(catalogue.cards.filter(other => other.family === card.family), sets);
}
// Set, ink and rarity choices for the filters, newest set first.
export function lorcanaFilterOptions(catalogue) {
  const dates = new Map((catalogue.sets || []).map(set => [set.code, set.releaseDate || '']));
  const sets = new Map(catalogue.cards.map(card => [card.setCode, card.setName]));
  const inks = new Set(), rarities = new Map();
  for (const card of catalogue.cards) {
    for (const ink of card.color ? card.color.split('-') : []) inks.add(ink);
    if (card.rarity && !rarities.has(card.rarity)) rarities.set(card.rarity, card.rarityTier || '');
  }
  const tierOrder = ['common', 'uncommon', 'rare', 'super_rare', 'legendary', 'enchanted', 'promo'];
  return {
    sets: [...sets].map(([code, name]) => ({code, name, releaseDate: dates.get(code) || ''})).sort((a, b) => (b.releaseDate || '').localeCompare(a.releaseDate || '') || byNumber(b.code, a.code)),
    inks: [...inks].sort(), rarities: [...rarities.keys()].sort((a, b) => (tierOrder.indexOf(rarities.get(a)) + 1 || 99) - (tierOrder.indexOf(rarities.get(b)) + 1 || 99) || a.localeCompare(b))
  };
}

// A store holds one JSON value per key. Cache Storage keeps a few megabytes out of localStorage and works offline.
export function browserSnapshotStore(cacheStorage = globalThis.caches) {
  const request = key => new Request(`https://dex-hunt.invalid/catalogue/${encodeURIComponent(key)}`);
  return {
    async read(key) { try { const hit = await (await cacheStorage.open('dex-hunt-catalogue-v1')).match(request(key)); return hit ? await hit.json() : null; } catch { return null; } },
    async write(key, value) { try { await (await cacheStorage.open('dex-hunt-catalogue-v1')).put(request(key), new Response(JSON.stringify(value))); } catch { /* an uncached catalogue still works for this session */ } }
  };
}

export async function loadLorcanaCatalogue({rpc, store, online = true}) {
  const cached = await store.read(SNAPSHOT_KEY);
  const usable = cached?.game === 'lorcana' && cached.language === 'en' && Array.isArray(cached.cards) ? cached : null;
  if (!online) {
    if (!usable) throw Error('Connect once to download the Lorcana catalogue.');
    return catalogueFromSnapshot(usable);
  }
  try {
    const info = await rpc('catalog_info', {p_game: 'lorcana'});
    const current = (info?.revisions || []).find(entry => entry.game === 'lorcana' && entry.language === 'en');
    // Sets come from the info call, so a cached snapshot never needs downloading again just to learn its set IDs.
    const sets = (info?.sets || []).filter(set => set.game === 'lorcana' && set.language === 'en').map(set => ({id: set.id, code: set.code, name: set.name, releaseDate: set.releaseDate || null}));
    if (usable && current && Number(current.revision) === Number(usable.revision)) return catalogueFromSnapshot({...usable, sets: sets.length ? sets : usable.sets});
    const fresh = {...(await rpc('catalog_snapshot', {p_game: 'lorcana', p_language: 'en'})), sets};
    const catalogue = catalogueFromSnapshot(fresh);
    await store.write(SNAPSHOT_KEY, fresh);
    return catalogue;
  } catch (error) {
    // A flaky connection should not hide a catalogue this device already has.
    if (usable) return catalogueFromSnapshot(usable);
    throw error;
  }
}
