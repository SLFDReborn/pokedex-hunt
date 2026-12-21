import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Exercises migration 013 after the catalogue checks: alice is a catalogue administrator, bob is not.
export async function testAccountsSchema({admin, actor, check, alice, bob, outsider}) {
 const profile = async user => (await actor(user, 'select public.accounts_my_profile() data'))[0].data;
 const isAdmin = async user => (await actor(user, 'select public.catalog_info() data'))[0].data.admin;
 const addUser = async (email, meta) => { const id = randomUUID(); await admin.query('insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values($1,$2,now(),$3)', [id, email, meta]); return id; };

 await check('every Auth user has a profile, roles live in app_role and the legacy admin view keeps working', async () => {
  assert.equal((await admin.query('select count(*)::int n from auth.users u where not exists (select 1 from accounts.profile p where p.user_id = u.id)')).rows[0].n, 0);
  assert.deepEqual([(await profile(alice)).displayName, (await profile(alice)).roles], ['alice', ['catalog_admin']]);
  assert.deepEqual((await profile(bob)).roles, []);
  assert((await admin.query('select user_id from private.catalogue_admins')).rows.some(row => row.user_id === alice));
  assert.equal(await isAdmin(bob), false);
  await admin.query('insert into private.catalogue_admins values($1)', [bob]);
  assert.equal(await isAdmin(bob), true); assert.deepEqual((await profile(bob)).roles, ['catalog_admin']);
  await admin.query('delete from private.catalogue_admins where user_id=$1', [bob]);
  assert.equal(await isAdmin(bob), false);
  // The legacy plain insert and the documented accounts.app_role statement must both work, including when repeated.
  const legacy = "insert into private.catalogue_admins (user_id) select id from auth.users where lower(email) = lower('bob@example.test')";
  const documented = "insert into accounts.app_role (user_id, role, granted_by) select id, 'catalog_admin', id from auth.users where lower(email) = lower('bob@example.test') on conflict (user_id, role) do nothing";
  await admin.query(legacy); await admin.query(legacy); await admin.query(documented); await admin.query(documented);
  assert.equal(await isAdmin(bob), true);
  assert.equal((await admin.query('select count(*)::int n from accounts.app_role where user_id=$1', [bob])).rows[0].n, 1);
  await admin.query('delete from private.catalogue_admins where user_id=$1', [bob]);
  assert.equal(await isAdmin(bob), false);
  assert.equal((await admin.query("select count(*)::int n from accounts.app_role where user_id=$1", [bob])).rows[0].n, 0);
 });

 await check('profile and role tables are private and cannot be used to self-grant', async () => {
  await assert.rejects(actor(alice, 'select * from accounts.profile'), {code: '42501'});
  await assert.rejects(actor(alice, "insert into accounts.app_role(user_id,role) values ($1,'catalog_admin')", [outsider]), {code: '42501'});
  await assert.rejects(actor(bob, "select accounts.has_role('catalog_admin')"), {code: '42501'});
  await assert.rejects(actor(bob, 'select accounts.display_name($1)', [alice]), {code: '42501'});
  await assert.rejects(actor(null, 'select public.accounts_my_profile()', [], 'anon'), {code: '42501'});
  await assert.rejects(actor(null, "select public.accounts_set_display_name('x')", [], 'anon'), {code: '42501'});
  assert.equal(await isAdmin(outsider), false);
 });

 await check('sign-ups get profiles from their metadata, names validate, and deleting the user removes the profile', async () => {
  const dana = await addUser('dana@example.test', {name: 'Dana Test'}), erin = await addUser('erin@example.test', {}), none = await addUser(null, {});
  assert.deepEqual([(await profile(dana)).displayName, (await profile(erin)).displayName, (await profile(none)).displayName], ['Dana Test', 'erin', 'Player']);
  assert.equal((await actor(dana, "select public.accounts_set_display_name('  Dana D  ') data"))[0].data.displayName, 'Dana D');
  for (const bad of ['', '   ', 'x'.repeat(61), 'bad\u0007name']) await assert.rejects(actor(dana, 'select public.accounts_set_display_name($1)', [bad]), /Invalid display name/);
  assert.equal((await profile(dana)).displayName, 'Dana D');
  assert.equal((await profile(bob)).displayName, 'bob');
  await admin.query('delete from accounts.profile where user_id=$1', [erin]);
  assert.equal((await profile(erin)).displayName, 'erin');
  await admin.query('delete from auth.users where id = any($1)', [[dana, erin, none]]);
  assert.equal((await admin.query('select count(*)::int n from accounts.profile where user_id = any($1)', [[dana, erin, none]])).rows[0].n, 0);
 });
}
