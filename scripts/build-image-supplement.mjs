// Builds an image supplement for cards TCGdex has no artwork for, from a second source:
//   1. TCGplayer product photos through TCGCSV (https://tcgcsv.com): the group abbreviation is the set code, the product's Number is the card number.
//   2. English only: images.pokemontcg.io (set matched by name and release date, every URL checked before it is kept).
// Browsers cannot call TCGCSV, hence this script. On the corporate network TCGdex is blocked: run it from a network that reaches
// api.tcgdex.net, tcgcsv.com and (for English) api.pokemontcg.io / images.pokemontcg.io, with NODE_USE_ENV_PROXY=1 when a proxy is required.
//   node scripts/build-image-supplement.mjs --language ja --out images-ja.json [--cache .tmp/images] [--no-pokemontcg]
// Upload the file under Profile → Shared catalogue administration → Image supplement. Images are only ever added to cards without one.
import {readFileSync, writeFileSync, existsSync, mkdirSync} from 'node:fs';
import {speciesNames} from '../database.js';
import {join} from 'node:path';
import {TCGCSV_CATEGORY, SUPPLEMENT_FORMAT, numberKey, tcgplayerCards, pickTcgplayerGroup, pickGroupByDate, pickProductByName, rankNumberlessGroups, matchVintageCards, tcgplayerCardProducts, pokemontcgSetFor, pokemontcgImageUrl} from '../catalog-images.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, i, all) => value.startsWith('--') ? [...pairs, [value.slice(2), value.startsWith('--no-') ? true : all[i + 1]]] : pairs, []));
const {language, out, cache} = args;
if (!TCGCSV_CATEGORY[language] || !out) { console.error('Usage: node scripts/build-image-supplement.mjs --language ja|en --out <file.json> [--cache <folder>] [--no-pokemontcg]'); process.exit(1); }
if (cache && !existsSync(cache)) mkdirSync(cache, {recursive: true});

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function getJson(url, key) {
  const file = cache && key ? join(cache, key + '.json') : null;
  if (file && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, {headers: {'User-Agent': 'Mozilla/5.0 (compatible; tcg-hunt-image-supplement)'}, signal: AbortSignal.timeout(60000)});
      if (!response.ok) throw Error(`HTTP ${response.status}`);
      const value = await response.json();
      if (file) writeFileSync(file, JSON.stringify(value));
      return value;
    } catch (error) { if (attempt >= 3) throw Error(`${url}: ${error.message}`); await sleep(1500 * attempt); }
  }
}
async function pool(items, limit, job) { let next = 0; await Promise.all(Array.from({length: Math.min(limit, items.length)}, async () => { while (next < items.length) { const i = next++; await job(items[i], i); } })); }

// 1. what TCGdex lacks
const briefs = await getJson(`https://api.tcgdex.net/v2/${language}/sets`, `tcgdex-${language}-sets`);
const sets = [];
await pool(briefs, 6, async brief => {
  const set = await getJson(`https://api.tcgdex.net/v2/${language}/sets/${encodeURIComponent(brief.id)}`, `tcgdex-${language}-${brief.id.replace(/[^\w.-]/g, '_')}`);
  const missing = (set.cards || []).filter(card => !card.image);
  if (missing.length) sets.push({...set, missing});
});
const missingTotal = sets.reduce((total, set) => total + set.missing.length, 0);
console.log(`${sets.length} ${language} sets have cards without an image (${missingTotal} cards).`);

// 2. TCGplayer
const groups = (await getJson(`https://tcgcsv.com/tcgplayer/${TCGCSV_CATEGORY[language]}/groups`, `tcgcsv-${language}-groups`)).results;
const productsOf = new Map();
const supplement = new Map(), usedGroup = new Map(), unmatchedSets = [];
const add = (set, number, url) => { if (!supplement.has(set.id)) supplement.set(set.id, new Map()); supplement.get(set.id).set(number, url); };
const loadGroup = async group => { if (!productsOf.has(group.groupId)) productsOf.set(group.groupId, tcgplayerCards((await getJson(`https://tcgcsv.com/tcgplayer/${TCGCSV_CATEGORY[language]}/${group.groupId}/products`, `tcgcsv-${language}-${group.groupId}`)).results)); };
const fold = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const fill = (set, group) => {
  const found = productsOf.get(group.groupId);
  for (const card of set.missing) { const url = found.images.get(numberKey(card.localId)); if (url) add(set, card.localId, url); }
  usedGroup.set(set.id, group.groupId);
};
// First pass: the group whose abbreviation is the set's code.
for (const set of sets) {
  const keys = [set.id, set.abbreviation?.official, set.abbreviation?.normal].map(fold).filter(Boolean);
  const candidates = groups.filter(group => keys.includes(fold(group.abbreviation)));
  for (const group of candidates) await loadGroup(group);
  const group = pickTcgplayerGroup(set, candidates, candidate => productsOf.get(candidate.groupId), set.missing.map(card => numberKey(card.localId)));
  if (!group) { unmatchedSets.push(set); continue; }
  fill(set, group);
}
const byAbbreviation = [...supplement.values()].reduce((total, map) => total + map.size, 0);
console.log(`TCGplayer by abbreviation: ${byAbbreviation} images for ${supplement.size} sets; ${unmatchedSets.length} sets have no group with their code.`);
// Second pass: groups published around the set's release date that hold most of the wanted numbers. A group that belongs to another TCGdex set by
// abbreviation is never borrowed (the TCGdex "SM4p" may borrow "SM4+"), and a group claimed by several sets (trainer kits with two decks) is
// matched by card name instead of number alone.
const claimed = new Set(briefs.flatMap(set => [set.id, set.abbreviation?.official, set.abbreviation?.normal]).map(fold).filter(Boolean));
const dated = new Map();
for (const set of unmatchedSets) {
  const time = Date.parse(set.releaseDate);
  const near = Number.isFinite(time) ? groups.filter(group => Math.abs(Date.parse(group.publishedOn) - time) <= 14 * 86400000 && (!claimed.has(fold(group.abbreviation)) || fold(set.id).replace(/p$/, '') === fold(group.abbreviation))) : [];
  for (const group of near) await loadGroup(group);
  const group = pickGroupByDate(set, near, candidate => productsOf.get(candidate.groupId), set.missing.map(card => numberKey(card.localId)));
  if (group) dated.set(set, group);
}
const shared = new Map();
for (const group of dated.values()) shared.set(group.groupId, (shared.get(group.groupId) || 0) + 1);
for (const set of unmatchedSets.splice(0)) {
  const group = dated.get(set);
  if (!group) { unmatchedSets.push(set); continue; }
  if (shared.get(group.groupId) > 1) {
    // Several decks in one group: cards are matched by number and name together.
    const found = productsOf.get(group.groupId);
    for (const card of set.missing) { const url = pickProductByName(found, card.localId, card.name); if (url) add(set, card.localId, url); }
    console.log(`  ${set.id} (${set.name}) → ${group.name}: by card name, ${supplement.get(set.id)?.size || 0}/${set.missing.length}`);
    if (!supplement.get(set.id)?.size) unmatchedSets.push(set);
    continue;
  }
  fill(set, group);
  console.log(`  ${set.id} (${set.name}) → ${group.abbreviation || ''} ${group.name}`);
}
const fromTcgplayer = [...supplement.values()].reduce((total, map) => total + map.size, 0);
console.log(`TCGplayer: ${fromTcgplayer} images for ${supplement.size} sets; ${unmatchedSets.length} sets have no matching group.`);

// Third pass (Japanese): vintage sets whose cards have no printed numbers. Pokémon cards are matched to the TCGplayer products by species,
// HP, type and stage; trainers and energies cannot be matched (their names are Japanese here) and stay without an image.
if (language === 'ja' && unmatchedSets.length) {
  const species = await speciesNames();
  const rawProducts = new Map();
  const productsFor = async group => { if (!rawProducts.has(group.groupId)) rawProducts.set(group.groupId, tcgplayerCardProducts((await getJson(`https://tcgcsv.com/tcgplayer/${TCGCSV_CATEGORY[language]}/${group.groupId}/products`, `tcgcsv-${language}-${group.groupId}`)).results)); return rawProducts.get(group.groupId); };
  const left = [];
  for (const set of unmatchedSets) {
    const details = [];
    await pool(set.missing, 6, async card => { const detail = await getJson(`https://api.tcgdex.net/v2/${language}/cards/${encodeURIComponent(card.id)}`, `tcgdex-${language}-card-${card.id.replace(/[^\w.-]/g, '_')}`); if (detail.category === 'Pokemon') details.push({localId: card.localId, dexId: detail.dexId, hp: detail.hp, types: detail.types, stage: detail.stage, rarity: detail.rarity}); });
    const time = Date.parse(set.releaseDate);
    let accepted = null;
    // Release dates at TCGplayer are sometimes a month or a year off: widen the window, but only accept a group when half the Pokémon match.
    for (const days of [14, 400]) {
      const near = Number.isFinite(time) ? groups.filter(group => Math.abs(Date.parse(group.publishedOn) - time) <= days * 86400000) : [];
      for (const group of near) await productsFor(group);
      for (const group of rankNumberlessGroups(set, near, candidate => rawProducts.get(candidate.groupId), set.cards.length, days)) {
        const matched = matchVintageCards(details, rawProducts.get(group.groupId), dex => species[dex]);
        if (details.length && matched.size >= details.length / 2) { accepted = {group, matched}; break; }
      }
      if (accepted) break;
    }
    if (!accepted) { console.log(`  ${set.id}: no group matches at least half of its Pokémon`); left.push(set); continue; }
    for (const [number, url] of accepted.matched) add(set, number, url);
    console.log(`  ${set.id} (${set.name}) → ${accepted.group.name}: ${accepted.matched.size} of ${set.missing.length} cards (${details.length} Pokémon)`);
  }  unmatchedSets.length = 0; unmatchedSets.push(...left);
}
const totalTcgplayer = [...supplement.values()].reduce((total, map) => total + map.size, 0);
// 3. pokemontcg.io (English): only cards still missing, and only URLs that really exist
let fromPokemontcg = 0;
if (language === 'en' && !args['no-pokemontcg']) {
  const apiSets = (await getJson('https://api.pokemontcg.io/v2/sets?select=id,name,releaseDate&pageSize=250', 'pokemontcg-sets')).data;
  const jobs = [];
  for (const set of sets) {
    const api = pokemontcgSetFor({name: set.name, releaseDate: set.releaseDate}, apiSets);
    if (!api) continue;
    for (const card of set.missing) if (!supplement.get(set.id)?.has(card.localId)) jobs.push({set, card, url: pokemontcgImageUrl(api.id, card.localId)});
  }
  await pool(jobs, 8, async job => {
    try { const response = await fetch(job.url, {method: 'HEAD', headers: {'User-Agent': 'Mozilla/5.0 (compatible; tcg-hunt-image-supplement)'}, signal: AbortSignal.timeout(20000)}); if (response.ok) { add(job.set, job.card.localId, job.url); fromPokemontcg++; } } catch { /* unreachable image: leave the card without one */ }
  });
  console.log(`pokemontcg.io: ${fromPokemontcg} images (${jobs.length} URLs checked).`);
}

// 4. write
const result = {format: SUPPLEMENT_FORMAT, version: 1, game: 'pokemon', provider: 'tcgdex', language, generatedOn: new Date().toISOString(),
  sets: [...supplement].map(([externalId, map]) => ({externalId, images: [...map].map(([number, url]) => ({number, url}))})).sort((a, b) => a.externalId.localeCompare(b.externalId))};
writeFileSync(out, JSON.stringify(result));
const total = totalTcgplayer + fromPokemontcg;
console.log(`Wrote ${out}: ${total} images in ${result.sets.length} sets, covering ${Math.round(100 * total / Math.max(1, missingTotal))}% of the ${missingTotal} cards without an image.`);
if (unmatchedSets.length) console.log(`No TCGplayer group for: ${unmatchedSets.slice(0, 40).map(set => set.id).join(', ')}${unmatchedSets.length > 40 ? ', …' : ''}`);
