import test from 'node:test';
import assert from 'node:assert/strict';
import {readdir, readFile} from 'node:fs/promises';

// Supabase loads pg-safeupdate for API sessions: an UPDATE or DELETE without a WHERE clause fails there, also inside functions, but not in the local
// test database. Migrations from 040 on are scanned so that cannot reach production again.
test('every UPDATE and DELETE statement in the newer migrations has a WHERE clause', async () => {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const files = (await readdir(dir)).filter(name => name.endsWith('.sql') && Number(name.slice(10, 12)) >= 40);
  assert.ok(files.length >= 5);
  const offenders = [];
  for (const name of files) {
    const text = (await readFile(new URL(name, dir), 'utf8')).replace(/--[^\n]*/g, '');
    for (const match of text.matchAll(/(?<!do\s)\b(update\s+[\w.]+(?:\s+(?:as\s+)?\w+)?\s+set\b|delete\s+from\s+[\w.]+)/gi)) {
      const statement = text.slice(match.index, text.indexOf(';', match.index));
      if (!/\bwhere\b/i.test(statement)) offenders.push(`${name}: ${statement.replace(/\s+/g, ' ').slice(0, 90)}`);
    }
  }
  assert.deepEqual(offenders, []);
});
