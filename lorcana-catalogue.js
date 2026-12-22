// Lorcana catalogue from the database: converts the catalog_snapshot RPC into the shape the collection screen browses, and caches
// it by dataset revision so only a new set (or a correction) triggers a download.
const SNAPSHOT_KEY = 'lorcana:en';
const FINISH_ORDER = ['normal', 'foil'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const httpsUrl = value => { try { return new URL(value).protocol === 'https:' ? value : null; } catch { return null; } };

export function catalogueFromSnapshot(snapshot) {
  if (snapshot?.game !== 'lorcana' || snapshot.language !== 'en' || !Array.isArray(snapshot.cards) || !Number.isSafeInteger(Number(snapshot.revision)))
    throw Error('Unexpected Lorcana catalogue from the database.');
  const cards = snapshot.cards.map(raw => {
    if (!UUID.test(raw?.id) || !raw.name || !raw.externalId || !raw.setCode) throw Error('Invalid Lorcana card in the database catalogue.');
    const [setNumber, cardNumber, ...extra] = typeof raw.dreamborn === 'string' ? raw.dreamborn.split('/') : [];
    return {id: raw.id, externalId: String(raw.externalId), legacyId: `lorcana:lorcanajson:en:${raw.externalId}`, source: 'lorcanajson', language: 'en',
      name: raw.name, setCode: String(raw.setCode), setName: String(raw.setName || raw.setCode), number: String(raw.number ?? ''), identifier: raw.identifier || '',
      image: httpsUrl(raw.image), rarity: raw.rarity || '', color: Array.isArray(raw.ink) ? raw.ink.join('-') : '',
      variants: FINISH_ORDER.filter(finish => Array.isArray(raw.finishes) && raw.finishes.includes(finish)),
      dreamborn: setNumber && cardNumber && !extra.length ? {setNumber, cardNumber} : null, sourceListed: raw.sourceListed !== false};
  });
  return {version: 2, source: 'database', language: 'en', revision: Number(snapshot.revision), generatedOn: String(snapshot.generatedOn || new Date(0).toISOString()), cards,
    sets: Array.isArray(snapshot.sets) ? snapshot.sets.filter(set => UUID.test(set?.id)).map(set => ({id: set.id, code: String(set.code), name: String(set.name || set.code)})) : []};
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
    const sets = (info?.sets || []).filter(set => set.game === 'lorcana' && set.language === 'en').map(set => ({id: set.id, code: set.code, name: set.name}));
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
