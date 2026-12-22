import {readFile, readdir, access} from 'node:fs/promises';
import {resolve, dirname, join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rootFiles = await readdir(root);
const modules = rootFiles.filter(name => name.endsWith('.js'));
const javascript = [...modules];
for (const directory of ['scripts', 'test']) {
  for (const name of await readdir(join(root, directory))) if (/\.(?:mjs|js)$/.test(name)) javascript.push(`${directory}/${name}`);
}
for (const file of javascript) {
  const result = spawnSync(process.execPath, ['--check', join(root, file)], {encoding: 'utf8'});
  assert.equal(result.status, 0, `${file}: ${result.stderr || result.error || 'syntax check failed'}`);
}

const html = await readFile(join(root, 'index.html'), 'utf8');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
assert.equal(new Set(ids).size, ids.length, 'Duplicate HTML IDs');
const sw = await readFile(join(root, 'sw.js'), 'utf8');
const assets = JSON.parse(sw.match(/const files=(\[[^;]+\]);/)[1]);
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
// collection-sharing.js looks elements up by `${prefix}Name`; every screen that uses it must provide every id.
const prefixed = {'collection-sharing.js': ['lorcana', 'pcol']};
for (const file of modules) {
  const source = await readFile(join(root, file), 'utf8');
  for (const [, id] of source.matchAll(/\$\(['"]([^'"]+)['"]\)/g)) for (const full of (prefixed[file] || ['']).map(prefix => prefix + id)) assert(ids.includes(full), `${file}: missing DOM ID ${full}`);
  for (const [, dependency] of source.matchAll(/(?:from\s*|import\s*\()['"](\.\/[^'"]+)['"]/g)) {
    await access(join(root, dependency.split('?')[0]));
    assert(assets.includes(dependency), `${file}: uncached module ${dependency}`);
    assert(dependency.endsWith(`?v=${version}`), `${file}: stale module version ${dependency}`);
  }
  if (file !== 'sw.js') assert(assets.includes(`./${file}?v=${version}`), `Missing shell module ${file}`);
}
for (const asset of assets) await access(join(root, asset.split('?')[0]));
for (const [, asset] of html.matchAll(/(?:src|href)="(\.\/[^"#]+)"/g)) {
  await access(join(root, asset.split('?')[0]));
  if (!asset.endsWith('.md')) assert(assets.includes(asset), `Uncached HTML asset ${asset}`);
}

const markdown = [...rootFiles.filter(name => name.endsWith('.md')),
  ...(await readdir(join(root, 'docs'))).filter(name => name.endsWith('.md')).map(name => `docs/${name}`)];
let links = 0;
for (const file of markdown) {
  const source = await readFile(join(root, file), 'utf8');
  for (const [, href] of source.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
    if (/^(?:https?:|mailto:)/.test(href)) continue;
    const [path, anchor] = href.split('#'), target = path ? resolve(root, dirname(file), decodeURIComponent(path)) : join(root, file);
    await access(target); links++;
    if (anchor && target.endsWith('.md')) {
      const contents = await readFile(target, 'utf8');
      const headings = [...contents.matchAll(/^#{1,6}\s+(.+)$/gm)].map(([, heading]) => heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/ /g, '-').trim());
      assert(headings.includes(decodeURIComponent(anchor)), `${file}: missing anchor ${href}`);
    }
  }
}
console.log(`Checked ${javascript.length} JavaScript files, ${ids.length} DOM IDs, ${assets.length} shell assets and ${links} local documentation links.`);
