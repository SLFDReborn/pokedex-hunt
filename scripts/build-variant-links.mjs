// Builds the Lorcana variant groups: printings with exactly the same art.
//   python and Pillow are needed once for the image fingerprints (scripts/art-fingerprint.py).
//   node scripts/build-variant-links.mjs [--out data/lorcana-variant-groups.json] [--review variant-review.html] [--cache <folder>]
// 1. LorcanaJSON links a card to its promo and reprint printings (promoIds, baseId, reprintOfId, reprintedAsIds); Enchanted, Epic and Iconic
//    versions never join. Those links are candidates only: the same artist can draw a card twice (Buzz Lightyear - Providing Cover).
// 2. The illustration of every candidate is compared with the others (low-resolution fingerprint of the art area). Pairs that correlate at 0.9 or
//    more are the same art, pairs under 0.5 are different, and the pairs in between are written to a review sheet for a person to decide.
// 3. data/lorcana-variant-overrides.json ({"same": [[idA, idB]], "different": [[idA, idB]]}) holds those decisions. They always win and survive re-runs.
// The admin panel publishes the resulting file (Profile → Card database administration → Link variants).
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join, resolve, dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {buildLorcanaVariantGroups} from '../catalog-lorcana.js';
import {splitByArt, correlation, SAME_ART, DIFFERENT_ART, VARIANT_GROUPS_FORMAT} from '../catalog-variants.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, i, all) => value.startsWith('--') ? [...pairs, [value.slice(2), all[i + 1]]] : pairs, []));
const out = args.out || join(root, 'data', 'lorcana-variant-groups.json');
const reviewFile = args.review || join(root, 'variant-review.html');
const overridesFile = args.overrides || join(root, 'data', 'lorcana-variant-overrides.json');
const cache = args.cache || join(root, '.tmp', 'variant-images');
const python = args.python || (process.platform === 'win32' ? 'python' : 'python3');
const UA = {'User-Agent': 'Mozilla/5.0 (compatible; tcg-hunt-variant-builder)'};
mkdirSync(cache, {recursive: true});

const data = await (await fetch(args.source || 'https://lorcanajson.org/files/current/en/allCards.json', {headers: UA})).json();
const byId = new Map(data.cards.map(card => [String(card.id), card]));
const candidates = buildLorcanaVariantGroups(data).groups;
const ids = [...new Set(candidates.flat())];
console.log(`${candidates.length} candidate groups (${ids.length} printings) from the LorcanaJSON links.`);

// images
let downloaded = 0;
const queue = [...ids];
await Promise.all(Array.from({length: 8}, async () => {
  while (queue.length) {
    const id = queue.shift(), file = join(cache, id + '.jpg'), url = byId.get(id).images?.thumbnail || byId.get(id).images?.full;
    if (existsSync(file) || !url) continue;
    for (let attempt = 1; attempt <= 4; attempt++) {
      try { const response = await fetch(url, {headers: UA}); if (!response.ok) throw Error(response.status); writeFileSync(file, Buffer.from(await response.arrayBuffer())); downloaded++; break; }
      catch (error) { if (attempt === 4) console.log(`  no image for ${id}: ${error.message}`); else await new Promise(resolve => setTimeout(resolve, 1000 * attempt)); }
    }
  }
}));
console.log(`${downloaded} images downloaded (the rest were cached).`);

const run = spawnSync(python, [join(root, 'scripts', 'art-fingerprint.py'), cache], {input: JSON.stringify(ids), encoding: 'utf8', maxBuffer: 256 * 1024 * 1024});
if (run.status !== 0) { console.error(run.stderr || run.error); process.exit(1); }
const prints = JSON.parse(run.stdout);
console.log(`${Object.keys(prints).length} fingerprints.`);

const overrides = existsSync(overridesFile) ? JSON.parse(readFileSync(overridesFile, 'utf8')) : {same: [], different: []};
const groups = [], review = [], noImage = [];
let split = 0;
for (const candidate of candidates) {
  // A printing without an image cannot be compared: it stays on its own unless a person says otherwise.
  const similarity = (a, b) => prints[a] && prints[b] ? correlation(prints[a], prints[b]) : -1;
  for (const id of candidate) if (!prints[id]) noImage.push(id);
  const result = splitByArt(candidate, similarity, {overrides});
  if (result.clusters.length > 1) split++;
  for (const cluster of result.clusters) if (cluster.length > 1) groups.push(cluster.map(Number).sort((a, b) => a - b).map(String));
  review.push(...result.review);
}
groups.sort((a, b) => Number(a[0]) - Number(b[0]));
writeFileSync(out, JSON.stringify({format: VARIANT_GROUPS_FORMAT, version: 1, game: 'lorcana', provider: 'lorcanajson', language: 'en', generatedOn: new Date().toISOString(),
  source: data.metadata?.generatedOn || null, thresholds: {same: SAME_ART, different: DIFFERENT_ART}, groups, review}));
console.log(`${groups.length} art groups (${groups.reduce((total, group) => total + group.length, 0)} printings); ${split} candidate groups were split by art; ${review.length} pairs need a decision; ${noImage.length} printings had no image.`);

// review sheet: a static page, decisions are kept in the browser and exported as the overrides file
const label = id => { const card = byId.get(id); return {id, name: card.fullName, ident: card.fullIdentifier, rarity: card.rarity, image: card.images?.thumbnail || card.images?.full || ''}; };
const pairs = review.map(pair => ({similarity: pair.similarity, a: label(pair.a), b: label(pair.b)}));
const esc = value => String(value).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
writeFileSync(reviewFile, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Variant review</title>
<style>body{font-family:system-ui,sans-serif;margin:0;background:#eef3f8;color:#172638}header{position:sticky;top:0;background:#fff;border-bottom:1px solid #dce5ed;padding:10px 16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}main{padding:16px;display:grid;gap:16px;max-width:1100px;margin:auto}.pair{background:#fff;border:1px solid #dce5ed;border-radius:14px;padding:12px}.cards{display:grid;grid-template-columns:1fr 1fr;gap:12px}.cards img{width:100%;border-radius:8px}.cards p{margin:4px 0;font-size:.9rem}button{font:inherit;border:0;border-radius:10px;padding:10px 16px;font-weight:700;cursor:pointer;background:#e9f0f5}button.on.same{background:#1b6370;color:#fff}button.on.different{background:#c53b49;color:#fff}.row{display:flex;gap:8px;margin-top:10px}.sim{color:#607184;font-size:.85rem}</style>
<header><strong>Same art or different art?</strong><span id="count"></span><button id="download">Download overrides</button><span class="sim">Decisions are kept in this browser. Put the downloaded file at data/lorcana-variant-overrides.json and run the builder again.</span></header><main id="list"></main>
<script>
const pairs=${JSON.stringify(pairs).replace(/</g, '\\u003c')},existing=${JSON.stringify(overrides).replace(/</g, '\\u003c')},KEY='tcg-hunt-variant-review';
const saved=JSON.parse(localStorage.getItem(KEY)||'{}'),k=p=>p.a.id+'|'+p.b.id,esc=${esc.toString()};
const render=()=>{let done=0;document.getElementById('list').innerHTML=pairs.map((p,i)=>{const s=saved[k(p)]||'';if(s)done++;const c=x=>'<div><img loading="lazy" src="'+esc(x.image)+'" alt=""><p><strong>'+esc(x.name)+'</strong></p><p>'+esc(x.ident)+' · '+esc(x.rarity)+'</p></div>';return '<section class="pair"><div class="sim">Similarity '+p.similarity+'</div><div class="cards">'+c(p.a)+c(p.b)+'</div><div class="row"><button data-i="'+i+'" data-v="same" class="same '+(s==='same'?'on':'')+'">Same art</button><button data-i="'+i+'" data-v="different" class="different '+(s==='different'?'on':'')+'">Different art</button></div></section>'}).join('')||'<p>Nothing to review.</p>';document.getElementById('count').textContent=done+' of '+pairs.length+' decided'};
document.getElementById('list').onclick=e=>{const b=e.target.closest('button');if(!b)return;const p=pairs[b.dataset.i];saved[k(p)]=saved[k(p)]===b.dataset.v?'':b.dataset.v;localStorage.setItem(KEY,JSON.stringify(saved));render()};
document.getElementById('download').onclick=()=>{const out={same:[...(existing.same||[])],different:[...(existing.different||[])]};for(const p of pairs){const s=saved[k(p)];if(s)out[s].push([p.a.id,p.b.id])}const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(out,null,1)],{type:'application/json'}));a.download='lorcana-variant-overrides.json';a.click()};
render();
</script></html>`);
console.log(`Review sheet: ${reviewFile} (${pairs.length} pairs).`);
