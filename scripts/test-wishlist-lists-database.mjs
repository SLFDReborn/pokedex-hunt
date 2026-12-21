import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Exercises migration 018. alice, bob, claire and outsider are existing confirmed users; none is a test identity.
export async function testWishlistLists({admin, actor, check, alice, bob, outsider}) {
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const call = async (user, sql, args = []) => (await actor(user, sql, args))[0].d;
 const create = (user, name, marker) => call(user, 'select public.wishlist_create($1,$2) d', [name, marker]);
 const mine = user => call(user, 'select public.wishlist_list_mine() d');
 const sharing = (user, id) => call(user, 'select public.wishlist_get_sharing($1) d', [id]);
 const invite = (user, id, email, permission) => call(user, permission === undefined ? 'select public.wishlist_invite($1,$2) d' : 'select public.wishlist_invite($1,$2,$3) d', permission === undefined ? [id, email] : [id, email, permission]);
 const permissionOf = async (list, user) => (await one('select permission from wishlist.member where list_id=$1 and user_id=$2', [list, user]))?.permission ?? null;
 const addUser = async (email, confirmed = true) => { const id = randomUUID(); await admin.query('insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values($1,$2,$3,$4)', [id, email, confirmed ? new Date() : null, {full_name: email.split('@')[0]}]); return id; };

 await check('lists are created with owner and marker rules, renamed by owners and linked to a collection', async () => {
  const list = await create(alice, '  Family  ', 'fam');
  assert.deepEqual([list.name, list.marker, list.permission, list.ownerId, list.collectionId, list.isSample], ['Family', 'FAM', 'owner', alice, null, false]);
  assert((await mine(alice)).some(l => l.id === list.id && l.permission === 'owner'));
  assert(!(await mine(outsider)).some(l => l.id === list.id));
  await assert.rejects(create(alice, '', 'ABC'), /between 1 and 80/);
  await assert.rejects(create(alice, 'x'.repeat(81), 'ABC'), /between 1 and 80/);
  for (const marker of ['', 'ABCD', 'A1', 'a-']) await assert.rejects(create(alice, 'Bad', marker), /one to three letters/);
  await assert.rejects(actor(null, "select public.wishlist_create('x','AB')", [], 'anon'), {code: '42501'});
  await assert.rejects(call(outsider, "select public.wishlist_rename($1,'Hijack','HJK') d", [list.id]), {code: '42501'});
  await call(alice, "select public.wishlist_rename($1,'Family renamed','frn') d", [list.id]);
  assert.deepEqual((await mine(alice)).filter(l => l.id === list.id).map(l => [l.name, l.marker]), [['Family renamed', 'FRN']]);

  const collection = await call(alice, "select public.collection_create('Cards') d");
  const foreign = await call(bob, "select public.collection_create('Bob cards') d");
  await call(alice, 'select public.wishlist_set_collection($1,$2) d', [list.id, collection.id]);
  assert.equal((await mine(alice)).find(l => l.id === list.id).collectionId, collection.id);
  await assert.rejects(call(alice, 'select public.wishlist_set_collection($1,$2)', [list.id, foreign.id]), {code: '42501'});
  await assert.rejects(call(outsider, 'select public.wishlist_set_collection($1,$2)', [list.id, null]), {code: '42501'});
  await call(alice, 'select public.wishlist_set_collection($1,$2) d', [list.id, null]);
  assert.equal((await mine(alice)).find(l => l.id === list.id).collectionId, null);
  // Deleting the collection never deletes the list.
  await call(alice, 'select public.wishlist_set_collection($1,$2) d', [list.id, collection.id]);
  await admin.query('delete from collection.collection where id=$1', [collection.id]);
  assert.equal((await mine(alice)).find(l => l.id === list.id).collectionId, null);
 });

 await check('sharing invites members and pending emails, claims confirmed invitations and keeps one owner', async () => {
  const {id} = await create(alice, 'Sharing', 'SHR');
  assert.deepEqual(await invite(alice, id, ' BOB@example.test ', 'viewer'), {status: 'member', email: 'bob@example.test'});
  assert.equal(await permissionOf(id, bob), 'viewer');
  assert((await mine(bob)).some(l => l.id === id && l.permission === 'viewer'));
  await assert.rejects(sharing(bob, id), {code: '42501'});
  await assert.rejects(invite(bob, id, 'x@example.test', 'viewer'), {code: '42501'});
  await assert.rejects(invite(alice, id, 'alice@example.test'), /already has access/);
  await assert.rejects(invite(alice, id, 'not-an-email'), /valid email/);
  await assert.rejects(invite(alice, id, 'x@example.test', 'admin'), /Invalid list permission/);

  assert.deepEqual(await invite(alice, id, 'newbie@example.test', 'viewer'), {status: 'invited', email: 'newbie@example.test'});
  await invite(alice, id, 'newbie@example.test', 'owner');
  const entries = await sharing(alice, id);
  assert.deepEqual(entries.map(e => [e.type, e.displayName, e.permission]), [['member', 'alice', 'owner'], ['member', 'bob', 'viewer'], ['invite', 'newbie@example.test', 'owner']]);
  const pending = entries.find(e => e.type === 'invite');
  await call(alice, 'select public.wishlist_cancel_invite($1,$2)', [id, pending.id]);
  assert.equal((await sharing(alice, id)).filter(e => e.type === 'invite').length, 0);
  await invite(alice, id, 'newbie@example.test', 'viewer');

  const unconfirmed = await addUser('newbie@example.test', false);
  assert.equal(await call(unconfirmed, 'select public.accounts_claim_invites() d'), 0);
  await admin.query('delete from auth.users where id=$1', [unconfirmed]);
  const newbie = await addUser('newbie@example.test');
  assert.equal(await call(newbie, 'select public.accounts_claim_invites() d'), 1);
  assert.equal(await call(newbie, 'select public.accounts_claim_invites() d'), 0);
  assert.equal(await permissionOf(id, newbie), 'viewer');
  await assert.rejects(actor(null, 'select public.accounts_claim_invites()', [], 'anon'), {code: '42501'});

  // Permissions: promote, protect the last owner, and serialize two owners demoting each other.
  await assert.rejects(call(alice, "select public.wishlist_set_member_permission($1,$2,'viewer')", [id, alice]), /at least one owner/);
  await assert.rejects(call(alice, 'select public.wishlist_remove_member($1,$2)', [id, alice]), /final owner/);
  await assert.rejects(admin.query('delete from wishlist.member where list_id=$1 and user_id=$2', [id, alice]), {code: '23514'});
  await assert.rejects(call(alice, "select public.wishlist_set_member_permission($1,$2,'owner')", [id, outsider]), {code: 'P0002'});
  await call(alice, "select public.wishlist_set_member_permission($1,$2,'owner')", [id, bob]);
  const race = await Promise.allSettled([
   call(alice, "select public.wishlist_set_member_permission($1,$2,'viewer')", [id, bob]),
   call(bob, "select public.wishlist_set_member_permission($1,$2,'viewer')", [id, alice])]);
  assert.equal(race.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal((await one("select count(*)::int n from wishlist.member where list_id=$1 and permission='owner'", [id])).n, 1);
  const owner = (await one("select user_id from wishlist.member where list_id=$1 and permission='owner'", [id])).user_id;
  const demoted = owner === alice ? bob : alice;
  await call(owner, "select public.wishlist_set_member_permission($1,$2,'owner')", [id, demoted]);
  await call(demoted, 'select public.wishlist_remove_member($1,$2)', [id, newbie]);
  assert.equal(await permissionOf(id, newbie), null);
  await call(demoted, 'select public.wishlist_remove_member($1,$2)', [id, newbie]); // removing an absent member is a no-op
  await admin.query('delete from auth.users where id=$1', [newbie]);
 });

 await check('test identities cannot join lists or collections outside their registered samples', async () => {
  const [tester, testUser] = [await addUser('tester-two@example.test'), await addUser('test-two@example.test')];
  await admin.query('select private.provision_test_pair($1,$2)', [tester, testUser]);
  try {
   const {id} = await create(alice, 'Guarded', 'GRD');
   await assert.rejects(invite(alice, id, 'test-two@example.test', 'viewer'), /Test identities can only join registered sample lists/);
   await assert.rejects(admin.query("insert into wishlist.invite(list_id,email,invited_by) values($1,'test-two@example.test',$2)", [id, alice]), /Sample sharing requires the registered pair/);
   const collection = await call(alice, "select public.collection_create('Guarded cards') d");
   await assert.rejects(admin.query("insert into collection.member(collection_id,user_id,permission) values($1,$2,'viewer')", [collection.id, testUser]), /cannot join collections/);
   await assert.rejects(admin.query("insert into collection.invite(collection_id,email,invited_by) values($1,'test-two@example.test',$2)", [collection.id, alice]), /cannot join collections/);
   await assert.rejects(create(testUser, 'Mine', 'MNE'), /Test identities can only join registered sample lists/);
  } finally {
   await admin.query('delete from private.test_pairs where tester_id=$1', [tester]);
   await admin.query('delete from auth.users where id=any($1)', [[tester, testUser]]);
  }
 });
}
