// Builds catalogue packs for the sets that no catalogue source has, from your own DexTCG export.
//   node scripts/build-dextcg-pack.mjs --dextcg dex-collection.csv --report pokemon-import-report.csv --out-dir packs
// Add --tcgcsv to complete English and Japanese sets with all their cards and images from TCGCSV (see below); --cache <folder> keeps the downloads.
// --report is the import report you download from the Collection import preview: its "set not found" rows say which sets are missing
// (so run the preview first, with the TCGdex catalogues and the PTCG-database pack already imported). One pack per language is written.
// Packs hold only the cards your export lists for those sets (name, number, rarity, artist); there are no images. Upload them under
// Profile → Shared catalogue administration → Choose catalogue pack, then preview the DexTCG import again.
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {buildDexPack, tcgcsvCards, candidateGroups, assignGroups, enrichDexSet} from '../catalog-pack.js';
import {parseDexCsv, LOCALE_LANGUAGE} from '../dextcg-core.js';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync as readCache} from 'node:fs';

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, i, all) => value.startsWith('--') ? [...pairs, [value.slice(2), all[i + 1]]] : pairs, []));
if (!args.dextcg || !args.report) { console.error('Usage: node scripts/build-dextcg-pack.mjs --dextcg <DexTCG export.csv> --report <import report.csv> [--out-dir <folder>]'); process.exit(1); }
const outDir = args['out-dir'] || '.';
const fold = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const read = file => { const bytes = readFileSync(file); return new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8').decode(bytes); };

// The report's columns are File, Row, Language, Card, Set, … Result. Missing sets are the ones whose rows were refused as "set not found".
const missing = new Set(), failing = new Set();
const reportLines = parseCsv(read(args.report));
const head = reportLines.shift().map(cell => cell.trim());
const [iLanguage, iSet, iResult, iNumber] = ['Language', 'Set', 'Result', 'Number'].map(name => head.indexOf(name));
if ([iLanguage, iSet, iResult, iNumber].some(i => i < 0)) { console.error('This is not an import report (expected Language, Set, Number and Result columns).'); process.exit(1); }
for (const cells of reportLines) {
  if (/set not found|catalogue yet/i.test(cells[iResult] || '')) missing.add(`${cells[iLanguage]}|${fold(cells[iSet])}`);
  if (/not found|not guessed|more than one|share this number/i.test(cells[iResult] || '')) failing.add(`${cells[iLanguage]}|${fold(cells[iSet])}|${String(cells[iNumber] || '').trim()}`);
}
console.log(`${missing.size} missing sets named in the report.`);
// --supplement "ja:Set name|en:Other set": sets a source already has but without (all of) your cards, for example because it lists no printed numbers.
// They are built from the export like the missing sets, and flagged so they are imported next to the existing set instead of being skipped.
const supplement = new Set((args.supplement || '').split('|').filter(Boolean).map(entry => { const [language, ...name] = entry.split(':'); return `${language}|${fold(name.join(':'))}`; }));

const byLanguage = new Map();
for (const record of parseDexCsv(read(args.dextcg), 500000)) {
  const v = record.values, language = LOCALE_LANGUAGE[fold(v.locale)];
  const extra = supplement.has(`${language}|${fold(v.set)}`) && failing.has(`${language}|${fold(v.set)}|${String(v.number || '').trim()}`);
  if (!language || !['collection', 'standard'].includes(fold(v.type || 'standard')) || !(extra || missing.has(`${language}|${fold(v.set)}`))) continue;
  byLanguage.set(language, [...(byLanguage.get(language) || []), {language, set: v.set, id: v.id, number: v.number, name: v.name, rarity: v.rarity, illustrator: v.illustrator, ...(extra || supplement.has(`${language}|${fold(v.set)}`) ? {supplement: true} : {})}]);
}
mkdirSync(outDir, {recursive: true});

// ---- optional: complete the sets from TCGCSV (https://tcgcsv.com, the daily TCGplayer product dump). English sets come from category 3 and
// Japanese sets from category 85; TCGplayer has no Chinese cards. A set is only completed when its group is verified card by card against
// your export. Needs a connection to tcgcsv.com (the site blocks browsers, so this runs here). Be polite: results are cached on disk and
// requests are spaced out; TCGCSV asks for a custom User-Agent and fewer than 10,000 requests a day.
const CATEGORY = {en: 3, ja: 85};
const cacheDir = args.cache || '.tcgcsv-cache';
async function getJson(url) {
  mkdirSync(cacheDir, {recursive: true});
  const file = join(cacheDir, createHash('sha1').update(url).digest('hex') + '.json');
  if (existsSync(file)) return JSON.parse(readCache(file, 'utf8'));
  for (let attempt = 1; ; attempt++) {
    try {
      await new Promise(resolve => setTimeout(resolve, 150));
      const response = await fetch(url, {headers: {'User-Agent': 'pokedex-hunt-personal-collection-tool/1.0 (personal use)'}});
      if (!response.ok) throw Error(`HTTP ${response.status}`);
      const json = await response.json(); writeFileSync(file, JSON.stringify(json)); return json;
    } catch (error) { if (attempt >= 3) throw Error(`${url}: ${error.message}${error.cause ? ' (' + error.cause.message + ')' : ''}`); await new Promise(resolve => setTimeout(resolve, 1500 * attempt)); }
  }
}
async function complete(pack) {
  const category = CATEGORY[pack.language];
  if (!category) { console.log(`  ${pack.language}: TCGplayer has no such cards; keeping the export's cards only.`); return pack; }
  const groups = (await getJson(`https://tcgcsv.com/tcgplayer/${category}/groups`)).results || [];
  const sets = [], summary = {completed: 0, kept: 0};
  const entries = [];
  for (const set of pack.sets) {
    // A Japanese supplement is just the few cards a source lacks; completing it from TCGplayer would only duplicate the set it sits next to.
    if (set.supplement && pack.language !== 'en') { sets.push(set); summary.kept++; continue; }
    const candidates = [];
    for (const group of candidateGroups(set.name, groups)) {
      const products = (await getJson(`https://tcgcsv.com/tcgplayer/${category}/${group.groupId}/products`)).results || [];
      candidates.push({group, cards: tcgcsvCards(group, products)});
    }
    entries.push({set, candidates});
  }
  const assigned = assignGroups(entries);
  for (const {set} of entries) {
    const picked = assigned.get(set.externalId);
    if (!picked) { sets.push(set); summary.kept++; console.log(`  - ${set.name}: no verified TCGplayer group, keeping ${set.cards.length} cards from the export`); continue; }
    const full = enrichDexSet(set, picked); sets.push(full); summary.completed++;
    console.log(`  + ${set.name}: ${full.cards.length} cards from “${picked.group.name}” (${picked.hits}/${set.cards.length} of yours verified${full.source.kept ? `, ${full.source.kept} kept from the export` : ''})`);
  }
  console.log(`  ${pack.language}: ${summary.completed} sets completed, ${summary.kept} kept as exported.`);
  return {...pack, sets};
}

for (const [language, rows] of byLanguage) {
  let pack = buildDexPack({language, rows, source: {name: 'DexTCG export', file: args.dextcg.split(/[\\/]/).pop()}});
  if (process.argv.includes('--tcgcsv')) { console.log(`Completing ${language} sets from TCGCSV…`); pack = await complete(pack); pack.source.tcgcsv = 'https://tcgcsv.com'; }
  const file = join(outDir, `pokemon-catalogue-pack-dextcg-${language}.json`);
  writeFileSync(file, JSON.stringify(pack));
  console.log(`${file}: ${pack.sets.length} sets, ${pack.sets.reduce((total, set) => total + set.cards.length, 0)} cards${pack.skipped.length ? `, ${pack.skipped.length} skipped` : ''}.`);
}
if (!byLanguage.size) console.log('Nothing to build: no row of the export belongs to a missing set.');

// A small strict CSV reader for the report (comma separated, quoted cells, UTF-8 BOM).
function parseCsv(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; continue; }
    if (c === '"') quoted = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); if (row.some(x => x !== '')) rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  rows[0] = rows[0].map(cell => cell.replace(/^\uFEFF/, ''));
  return rows;
}
