// Usage: node scripts/bump-version.mjs 0.14.0
// Sets the release version everywhere it is stored: package.json, package-lock.json, the ?v= cache-busting suffix of every
// module and shell asset, the version shown in the header, and the shell cache name (which is advanced by one).
import {readFile, readdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const next = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(next || '')) { console.error('Usage: node scripts/bump-version.mjs <major.minor.patch>'); process.exit(1); }
const root = fileURLToPath(new URL('..', import.meta.url));
const edit = async (file, change) => {
  const path = join(root, file), before = await readFile(path, 'utf8'), after = change(before);
  if (after !== before) await writeFile(path, after);
  return after !== before;
};

const changed = [];
for (const file of ['package.json', 'package-lock.json']) {
  if (await edit(file, text => text.replace(/("version": ")\d+\.\d+\.\d+(")/, `$1${next}$2`).replace(/("packages": \{\s*"": \{\s*"name": "[^"]+",\s*"version": ")\d+\.\d+\.\d+(")/, `$1${next}$2`))) changed.push(file);
}
for (const file of (await readdir(root)).filter(name => /\.(js|html|webmanifest)$/.test(name))) {
  if (await edit(file, text => {
    let result = text.replace(/\?v=\d+\.\d+\.\d+/g, `?v=${next}`).replace(/(<small>v)\d+\.\d+\.\d+(<\/small>)/, `$1${next}$2`);
    if (file === 'sw.js') result = result.replace(/(dex-hunt-shell-v)(\d+)/, (_, prefix, number) => prefix + (Number(number) + 1));
    return result;
  })) changed.push(file);
}
console.log(`Version ${next}: updated ${changed.length} files.`);
