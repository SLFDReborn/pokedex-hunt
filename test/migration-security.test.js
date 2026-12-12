import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const migrationUrl=new URL('../supabase/migrations/202612120001_shared_species_wants.sql',import.meta.url);

test('migration enables RLS and limits anonymous reads to the fixed shared list',async()=>{
 const sql=(await readFile(migrationUrl,'utf8')).toLowerCase();
 for(const table of ['shopping_lists','species_wants']){
  assert.match(sql,new RegExp(`alter table public\\.${table} enable row level security`));
  assert.match(sql,new RegExp(`alter table public\\.${table} force row level security`));
 }
 assert.match(sql,/revoke all on public\.shopping_lists, public\.species_wants from anon, authenticated/);
 assert.match(sql,/grant select on public\.shopping_lists, public\.species_wants to anon, authenticated/);
 assert.match(sql,/71b85130-88c7-4a63-a5c6-49160e89d850/);
});

test('shared writes are fixed-list, version checked, and idempotent',async()=>{
 const sql=(await readFile(migrationUrl,'utf8')).toLowerCase();
 assert.match(sql,/only the shared list is available/);
 assert.match(sql,/grant execute on function public\.apply_species_want[\s\S]+to anon, authenticated/);
 assert.doesNotMatch(sql,/auth\.uid\(\)/);
 assert.match(sql,/p_expected_version/);assert.match(sql,/want version conflict/);
 assert.match(sql,/private\.species_want_operations/);assert.match(sql,/operation_id uuid primary key/);
 assert.match(sql,/priority is null or priority in \('red', 'orange'\)/);
});

test('the service worker retains the configured Supabase module graph for offline reloads',async()=>{
 const sw=(await readFile(new URL('../sw.js',import.meta.url),'utf8')).toLowerCase();
 assert.match(sw,/r\.destination==='script'/);assert.match(sw,/cdn\.jsdelivr\.net/);assert.match(sw,/cache\.put\(r,response\.clone\(\)\)/);
});
