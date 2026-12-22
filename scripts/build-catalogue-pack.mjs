// Builds a catalogue pack from a checkout of https://github.com/type-null/PTCG-database (MIT licence; the card data is derived from pokemon-card.com).
//   git clone --depth 1 https://github.com/type-null/PTCG-database.git
//   node scripts/build-catalogue-pack.mjs --source PTCG-database --language ja --out pack-ja.json [--names dex-collection.csv]
// --names reads set names from a DexTCG export (the dataset only knows set codes). Languages: ja (data_jp), zh-tw (data_tc).
// Run it on any machine that has the checkout; upload the file under Profile → Shared catalogue administration → Import catalogue pack.
import {readdirSync, readFileSync, writeFileSync, statSync, existsSync} from 'node:fs';
import {join} from 'node:path';
import {buildPack, PACK_LANGUAGES, dexAliases} from '../catalog-pack.js';
import {parseDexCsv} from '../dextcg-core.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, i, all) => value.startsWith('--') ? [...pairs, [value.slice(2), all[i + 1]]] : pairs, []));
const {source, language, out, names: namesFile} = args;
if (!source || !PACK_LANGUAGES[language] || !out) { console.error('Usage: node scripts/build-catalogue-pack.mjs --source <PTCG-database folder> --language ja|zh-tw --out <file.json> [--names <DexTCG export.csv>]'); process.exit(1); }
const root = join(source, 'data_' + PACK_LANGUAGES[language]);
if (!existsSync(root)) { console.error(`Folder not found: ${root}`); process.exit(1); }

const fold = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const names = new Map();
if (namesFile) {
  const locale = {ja: 'japanese', 'zh-tw': 'traditionalchinese'}[language];
  const bytes = readFileSync(namesFile), encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  for (const record of parseDexCsv(new TextDecoder(encoding).decode(bytes), 500000)) {
    const v = record.values; if (fold(v.locale) !== locale || !v.set || !v.id) continue;
    const code = fold(String(v.id).slice(0, String(v.id).lastIndexOf('-')).replace(/^[a-z]{2,4}_/i, ''));
    if (code && !names.has(code)) names.set(code, v.set);
  }
  console.log(`${names.size} set names read from ${namesFile}.`);
}

const folders = [];
for (const folder of readdirSync(root).sort()) {
  const directory = join(root, folder);
  if (!statSync(directory).isDirectory()) continue;
  const cards = [];
  for (const file of readdirSync(directory)) if (file.endsWith('.json')) cards.push(JSON.parse(readFileSync(join(directory, file), 'utf8')));
  folders.push({folder: folder.trim(), cards});
}
let commit = '';
try { commit = readFileSync(join(source, '.git', 'HEAD'), 'utf8').trim(); const ref = /^ref: (.+)$/.exec(commit); if (ref) commit = readFileSync(join(source, '.git', ref[1]), 'utf8').trim(); } catch { /* not a checkout */ }
const pack = buildPack({language, folders, names, source: {name: 'type-null/PTCG-database', url: 'https://github.com/type-null/PTCG-database', licence: 'MIT', commit, folder: 'data_' + PACK_LANGUAGES[language]}});
writeFileSync(out, JSON.stringify(pack));
const cards = pack.sets.reduce((total, set) => total + set.cards.length, 0), named = pack.sets.filter(set => set.name !== set.code).length;
console.log(`${out}: ${pack.sets.length} sets, ${cards.toLocaleString('en')} cards, ${named} sets with a name, ${pack.skipped.length} skipped.`);
for (const line of pack.skipped.slice(0, 15)) console.log('  skipped ' + line);
console.log('Set codes DexTCG spells differently:', pack.sets.filter(set => set.aliases.length).slice(0, 12).map(set => `${set.externalId}→${set.aliases.join('/')}`).join(', '));
