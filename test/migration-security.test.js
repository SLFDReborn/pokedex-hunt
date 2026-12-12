import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const migrationUrl=new URL('../supabase/migrations/202612120002_private_family_lists.sql',import.meta.url);
const targetsMigrationUrl=new URL('../supabase/migrations/202612120004_exact_cards_and_quantities.sql',import.meta.url);
const coownersMigrationUrl=new URL('../supabase/migrations/202612120005_list_markers_and_coowners.sql',import.meta.url);

test('private-list migration removes anonymous access and protects all exposed tables',async()=>{
 const sql=(await readFile(migrationUrl,'utf8')).toLowerCase();
 for(const table of ['list_members','list_invites']){
  assert.match(sql,new RegExp(`alter table public\.${table} enable row level security`));
  assert.match(sql,new RegExp(`alter table public\.${table} force row level security`));
 }
 assert.match(sql,/drop policy if exists shopping_lists_shared_read/);
 assert.match(sql,/drop policy if exists species_wants_shared_read/);
 assert.match(sql,/revoke all on public\.shopping_lists, public\.species_wants, public\.list_members, public\.list_invites from anon, authenticated/);
 assert.doesNotMatch(sql,/grant (select|execute)[^;]+ to anon/);
});

test('reads and writes require authenticated list membership',async()=>{
 const sql=(await readFile(migrationUrl,'utf8')).toLowerCase();
 assert.match(sql,/create policy shopping_lists_member_read[\s\S]+auth\.uid\(\)/);
 assert.match(sql,/create policy species_wants_member_read[\s\S]+auth\.uid\(\)/);
 assert.match(sql,/member\.permission in \('owner', 'editor'\)/);
 assert.match(sql,/grant execute on function public\.apply_species_want[\s\S]+to authenticated/);
 assert.match(sql,/v_previous\.created_by <> v_actor/);
});

test('invitations use confirmed account email inside server-side functions',async()=>{
 const sql=(await readFile(migrationUrl,'utf8')).toLowerCase();
 assert.match(sql,/create or replace function public\.claim_list_invites/);
 assert.match(sql,/from auth\.users/);
 assert.match(sql,/email_confirmed_at is not null/);
 assert.match(sql,/revoke all on function private\.assign_legacy_list_owner\(text\) from public, anon, authenticated/);
 assert.doesNotMatch(sql,/grant execute on function private\.assign_legacy_list_owner/);
});

test('the service worker retains the configured Supabase module graph for offline reloads',async()=>{
 const sw=(await readFile(new URL('../sw.js',import.meta.url),'utf8')).toLowerCase();
 assert.match(sw,/r\.destination==='script'/);assert.match(sw,/cdn\.jsdelivr\.net/);assert.match(sw,/cache\.put\(r,response\.clone\(\)\)/);
});

test('exact card and quantity operations stay member-only and idempotent',async()=>{
 const sql=(await readFile(targetsMigrationUrl,'utf8')).toLowerCase();
 assert.match(sql,/alter table public\.exact_card_wants enable row level security/);
 assert.match(sql,/create policy exact_card_wants_member_read[\s\S]+auth\.uid\(\)/);
 assert.match(sql,/member\.permission in \('owner', 'editor'\)/);
 assert.match(sql,/private\.species_quantity_operations/);
 assert.match(sql,/private\.exact_card_quantity_operations/);
 assert.doesNotMatch(sql,/grant (select|execute)[^;]+ to anon/);
});

test('co-owner migration keeps lists private and prevents ownerless lists',async()=>{
 const sql=(await readFile(coownersMigrationUrl,'utf8')).toLowerCase();
 assert.match(sql,/update public\.list_members set permission = 'owner' where permission = 'editor'/);
 assert.match(sql,/check \(permission in \('owner', 'viewer'\)\)/);
 assert.match(sql,/marker ~ '\^\[a-z\]\{1,3\}\$'/);
 assert.match(sql,/private\.is_list_owner/);
 assert.match(sql,/for update/);
 assert.match(sql,/final owner cannot be removed/);
 assert.doesNotMatch(sql,/grant (select|execute)[^;]+ to anon/);
});
