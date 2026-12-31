// Always starts a fresh, loopback-only PostgreSQL cluster. No external URL or
// application config is accepted. Supabase Auth is represented by minimal test
// users/roles and auth.uid(); this does not test OAuth or the PostgREST gateway.
import {testAccounts} from './test-accounts-database.mjs';
import {testLorcana} from './test-lorcana-database.mjs';
import {testCatalog} from './test-catalog-database.mjs';
import {testAccountsSchema} from './test-accounts-schema-database.mjs';
import {testWishlistMirror} from './test-wishlist-database.mjs';
import {testCollectionApi} from './test-collection-database.mjs';
import {testCollectionDecks} from './test-collection-decks-database.mjs';
import {testCollectionSearch} from './test-collection-search-database.mjs';
import {testPokemonSpeciesDecks} from './test-pokemon-species-decks-database.mjs';
import {testCatalogPack} from './test-catalog-pack-database.mjs';
import {testWishlistLists} from './test-wishlist-lists-database.mjs';
import {testWishlistWants} from './test-wishlist-wants-database.mjs';
import {testWishlistFinds} from './test-wishlist-finds-database.mjs';
import {testCutover, testCleanup} from './test-cutover-database.mjs';
import {testWishlistGames} from './test-wishlist-games-database.mjs';
import {testLorcanaHunt, testLorcanaImportPreview} from './test-lorcana-hunt-database.mjs';
import {testCatalogImages} from './test-catalog-images-database.mjs';
import {testCardVariants} from './test-card-variants-database.mjs';
import {testBinderReadiness} from './test-binder-readiness-database.mjs';
import {testAvailability} from './test-availability-database.mjs';
import {testWishlistNeeds} from './test-wishlist-needs-database.mjs';
import {testPerGameCutover} from './test-cutover-per-game-database.mjs';
import {testBinders} from './test-binders-database.mjs';
import EmbeddedPostgres from 'embedded-postgres';
import {Client} from 'pg';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, writeFile, access} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {resolve, join} from 'node:path';
import {createServer} from 'node:net';
import {randomUUID, randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

await mkdir('.tmp', {recursive: true});
const directory = await mkdtemp(resolve('.tmp/pg-audit-'));
const socket = createServer();
await new Promise((ok, fail) => { socket.once('error', fail); socket.listen(0, '127.0.0.1', ok); });
const port = socket.address().port; await new Promise(ok => socket.close(ok));
const password = randomBytes(24).toString('hex');
const makeClient = () => new Client({host: '127.0.0.1', port, user: 'postgres', password, database: 'postgres', connectionTimeoutMillis: 10000, statement_timeout: 12000});
const logs = [], cluster = new EmbeddedPostgres({databaseDir: join(directory, 'data'), port,
  user: 'postgres', password, persistent: true, createPostgresUser: false,
  postgresFlags: ['-h', '127.0.0.1', '-c', 'max_connections=30'],
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  onLog: message => logs.push(String(message)), onError: message => logs.push(String(message))});
let admin, passed = 0;
const alice = randomUUID(), bob = randomUUID(), claire = randomUUID(), outsider = randomUUID();
const check = async (label, run) => { await run(); console.log('PASS ' + label); passed++; };
async function actor(user, sql, args = [], role = 'authenticated', readOnly = false) {
  const client = makeClient(); await client.connect();
  try {
    await client.query(readOnly ? 'begin read only' : 'begin');
    await client.query(`set local role ${role}`);
    await client.query("select set_config('request.jwt.claim.sub',$1,true)", [user || '']);
    const result = await client.query(sql, args); await client.query('commit'); return result.rows;
  } catch (error) { await client.query('rollback'); throw error; }
  finally { await client.end(); }
}
async function waitForAdvisory(count) {
  for (let attempt = 0; attempt < 200; attempt++) {
    await admin.query('select pg_stat_clear_snapshot()');
    const result = await admin.query("select count(*)::int n from pg_stat_activity where wait_event='advisory' and datname=current_database()");
    if (result.rows[0].n >= count) return;
    await delay(10);
  }
  throw Error('Concurrent requests did not reach the advisory-lock barrier.');
}
try {
  await cluster.initialise(); await cluster.start(); console.log('Temporary PostgreSQL started on loopback.');
  admin = makeClient(); await admin.connect();
  await admin.query(`create role anon nologin; create role authenticated nologin;
    create schema auth;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,created_at timestamptz default now(),raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema public,auth to anon,authenticated;
    grant execute on function auth.uid() to anon,authenticated;`);
  const migrations = (await readdir('supabase/migrations')).filter(name => name.endsWith('.sql')).sort();
    const late = ['wishlist_cutover', 'legacy_cleanup', 'wishlist_games', 'catalog_images',   'lorcana_hunt', 'card_variants', 'hunt_card_types', 'need_semantics',     'per_game_cutover',     '_binders.sql', '_alloc_pool_where.sql', '_hunt_volatile.sql', '_lorcana_import_preview.sql'].map(key => migrations.find(name => name.includes(key)));
        const [cutover, cleanup, games, images, huntMigration, variantsMigration, typesMigration, needsMigration, perGameMigration, bindersMigration, poolFixMigration, huntVolatileMigration] = late;
  const history = migrations.filter(name => !late.includes(name));
  for (const name of history.filter(name => name < '202612190009')) await admin.query(await readFile(join('supabase/migrations', name), 'utf8'));
  for (const [id, name] of [[alice, 'alice'], [bob, 'bob'], [claire, 'claire'], [outsider, 'outsider']]) {
    await admin.query("insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values($1,$2,now(),$3)", [id, `${name}@example.test`, {full_name: name}]);
  }
  const [list] = await actor(alice, "select * from public.create_family_list('Audit sample','AUD')"), listId = list.list_id;
  await actor(alice, "select * from public.invite_list_member($1,'bob@example.test','viewer')", [listId]);
  await actor(alice, "select * from public.invite_list_member($1,'claire@example.test','owner')", [listId]);

  // Reproduce the old ledger-lookup race at a deterministic lock barrier.
  const oldId = randomUUID();
  await admin.query('begin');
  await admin.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`species-quantity:${listId}:26`]);
  const oldRequests = Promise.allSettled([1, 2].map(() => actor(alice,
    "select * from public.adjust_species_want_quantity($1,26,1,'red',$2)", [listId, oldId])));
  await waitForAdvisory(2); await admin.query('commit');
  const oldResults = await oldRequests;
  assert.equal(oldResults.filter(result => result.status === 'rejected' && result.reason.code === '23505').length, 1);
  console.log('CONFIRMED baseline 008 concurrent duplicate request raises 23505.');
  for (const name of history.filter(name => name >= '202612190009')) await admin.query(await readFile(join('supabase/migrations', name), 'utf8'));
  await check('ordered migration chain 001–011 and legacy operation retry', async () => {
    const [row] = await actor(alice, "select * from public.adjust_species_want_quantity($1,26,1,'red',$2)", [listId, oldId]);
    assert.equal(row.quantity, 1);
  });
  await check('anonymous, viewer and unrelated-user access boundaries', async () => {
    await assert.rejects(actor(null, 'select * from public.species_wants', [], 'anon'), {code: '42501'});
    assert.equal((await actor(outsider, 'select * from public.species_wants')).length, 0);
    assert.equal((await actor(bob, 'select * from public.species_wants')).length, 1);
    await assert.rejects(actor(bob, "select * from public.adjust_species_want_quantity($1,26,1,'red',$2)", [listId, randomUUID()]), {code: '42501'});
    await assert.rejects(actor(bob, 'select * from public.get_list_sharing($1)', [listId]), {code: '42501'});
    await assert.rejects(actor(alice, 'select * from private.species_quantity_operations'), {code: '42501'});
    await assert.rejects(actor(alice, "select * from private.adjust_species_want_quantity_v008($1,26,1,'red',$2)", [listId, randomUUID()]), {code: '42501'});
  });
  await check('simultaneous duplicate requests return one stored outcome', async () => {
    const id = randomUUID();
    await admin.query('begin'); await admin.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`want-operation:${id}`]);
    const requests = Promise.all([1, 2].map(() => actor(alice, "select * from public.adjust_species_want_quantity($1,27,1,'red',$2)", [listId, id])));
    await waitForAdvisory(2); await admin.query('commit'); const rows = await requests;
    assert.equal(rows[0][0].quantity, 1); assert.equal(rows[1][0].quantity, 1);
    const result = await admin.query('select quantity from public.species_wants where list_id=$1 and dex_number=27', [listId]);
    assert.equal(result.rows[0].quantity, 1);
  });
  await check('absent-row priority and quantity race has no unique violation', async () => {
    const results = await Promise.allSettled([
      actor(alice, "select * from public.apply_species_want($1,28,'red',0,$2)", [listId, randomUUID()]),
      actor(claire, "select * from public.adjust_species_want_quantity($1,28,1,'red',$2)", [listId, randomUUID()])
    ]);
    assert(results.every(result => result.status === 'fulfilled' || result.reason.code === '40001'));
  });
  const set = {id: 'audit', name: 'Audit set', code: 'AUD', language: 'en', serieId: 'audit-series', serieName: 'Audit'};
  const card = {id: 'audit-1', name: 'Example', localId: '1', setId: 'audit', dexIds: [25], image: 'https://example.test/card.png', rarity: 'Common', category: 'Pokemon'};
  await check('catalogue administration, manifest validation and source attribution', async () => {
    await assert.rejects(actor(bob, 'select public.catalogue_import_set($1,$2,$3)', [set, JSON.stringify([card]), [card.id]]), /administrator/);
    await admin.query('insert into private.catalogue_admins values($1)', [alice]);
    await actor(alice, 'select public.catalogue_import_set($1,$2,$3)', [set, JSON.stringify([card]), [card.id]]);
    await assert.rejects(actor(alice, 'select public.catalogue_import_set($1,$2,$3)', [set, JSON.stringify([card, card]), [card.id, card.id]]), /duplicated/);
    const [result] = await actor(bob, "select public.catalogue_search('','{audit}','',24,0) data");
    assert.equal(result.data.cards[0].source, 'tcgdex'); assert(result.data.cards[0].imageRevision);
    const [saved] = await actor(bob, 'select public.catalogue_cards_by_ids($1) data', [[card.id]]);
    assert.equal(saved.data[0].id, card.id);
    await assert.rejects(actor(null, 'select public.catalogue_cards_by_ids($1)', [[card.id]], 'anon'), {code: '42501'});
  });
  const target = {cardId: card.id, language: 'en', variant: 'standard', quantity: 3, priority: 'red'};
  await check('CSV maximum merge races direct quantity without lost copies', async () => {
    await Promise.all([
      actor(alice, 'select public.import_exact_card_wants($1,$2)', [listId, JSON.stringify([target])]),
      actor(claire, "select * from public.adjust_exact_card_quantity($1,'audit-1','audit','1','Example','en','standard',1,'red',$2)", [listId, randomUUID()])
    ]);
    const result = await admin.query("select quantity from public.exact_card_wants where list_id=$1 and card_id='audit-1'", [listId]);
    assert([3, 4].includes(result.rows[0].quantity));
    await assert.rejects(actor(bob, 'select public.import_exact_card_wants($1,$2)', [listId, JSON.stringify([target])]), {code: '42501'});
    await assert.rejects(actor(alice, 'select public.import_exact_card_wants($1,$2)', [listId, JSON.stringify([{...target, language: 'ja'}])]), /English/);
  });
  await check('exact tombstone re-add needs retained version and old API remains usable', async () => {
    const [empty] = await actor(alice, "select * from public.adjust_exact_card_quantity($1,'audit-1','audit','1','Example','en','standard',-999,'red',$2)", [listId, randomUUID()]);
    await assert.rejects(actor(alice, "select * from public.apply_exact_card_want($1,'audit-1','audit','1','Example','en','standard','red',0,$2)", [listId, randomUUID()]), {code: '40001'});
    const [restored] = await actor(alice, "select * from public.apply_exact_card_want($1,'audit-1','audit','1','Example','en','standard','red',$2,$3)", [listId, empty.version, randomUUID()]);
    assert.equal(restored.quantity, 1);
    assert.equal((await actor(alice, "select * from public.create_shopping_list('Legacy client')"))[0].permission, 'owner');
  });
  await check('parallel exact-quantity retries use one receipt', async () => {
    const id = randomUUID(), query = "select * from public.adjust_exact_card_quantity($1,'audit-1','audit','1','Example','en','standard',1,'red',$2)";
    const results = await Promise.all([actor(alice, query, [listId, id]), actor(alice, query, [listId, id])]);
    assert.equal(results[0][0].quantity, 2); assert.equal(results[1][0].quantity, 2);
  });
  await check('Hunt intersects requested lists with current membership', async () => {
    const [hidden] = await actor(outsider, 'select public.catalogue_hunt($1) data', [[listId]]); assert.deepEqual(hidden.data, []);
    const [visible] = await actor(bob, 'select public.catalogue_hunt($1) data', [[listId]]); assert.equal(visible.data.length, 1);
  });
  await actor(alice, "select * from public.adjust_species_want_quantity($1,25,3,'red',$2)", [listId, randomUUID()]);
  await check('social submission, co-owner concurrent acceptance and feedback', async () => {
    const findId = randomUUID();
    await actor(bob, "select public.submit_hunt_find($1,$2,'audit-1','species',25,'en','standard','Found one')", [findId, listId]);
    await assert.rejects(actor(outsider, "select public.review_hunt_find($1,'accepted','')", [findId]), {code: '42501'});
    await Promise.all([alice, claire].map(id => actor(id, "select public.review_hunt_find($1,'accepted','Thanks')", [findId])));
    const result = await admin.query('select quantity from public.species_wants where list_id=$1 and dex_number=25', [listId]); assert.equal(result.rows[0].quantity, 2);
    const [inbox] = await actor(bob, 'select public.hunt_find_inbox() data'); assert.equal(inbox.data.items[0].feedback, 'Thanks');
    await actor(bob, 'select public.read_hunt_find_feedback($1)', [findId]);
  });
  await check('permission revocation serializes before a waiting write', async () => {
    await admin.query('begin'); await admin.query('select 1 from public.shopping_lists where id=$1 for update', [listId]);
    const pending = actor(claire, "select * from public.adjust_species_want_quantity($1,25,1,'red',$2)", [listId, randomUUID()]);
    const rejected = assert.rejects(pending, {code: '42501'});
    await admin.query("update public.list_members set permission='viewer' where list_id=$1 and user_id=$2", [listId, claire]);
    await admin.query('commit'); await rejected;
    await actor(alice, "select public.set_list_member_permission($1,$2,'owner')", [listId, claire]);
  });
  await check('final-owner protection also covers direct Auth-user deletion', async () => {
    // Alice owns the legacy-client list alone, so even an operator deletion fails.
    await assert.rejects(admin.query('delete from auth.users where id=$1', [alice]), {code: '23514'});
    const results = await Promise.allSettled([
      actor(alice, "select public.set_list_member_permission($1,$2,'viewer')", [listId, claire]),
      actor(claire, "select public.set_list_member_permission($1,$2,'viewer')", [listId, alice])
    ]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    const result = await admin.query("select count(*)::int n from public.list_members where list_id=$1 and permission='owner'", [listId]); assert.equal(result.rows[0].n, 1);
  });
  await check('catalogue refresh advances image revision and retains absent source records', async () => {
    const before = (await admin.query("select data from public.catalogue_cards where id='audit-1'")).rows[0].data;
    await actor(alice, 'select public.catalogue_import_set($1,$2,$3)', [set, JSON.stringify([card]), [card.id]]);
    const after = (await admin.query("select data from public.catalogue_cards where id='audit-1'")).rows[0].data;
    assert.notEqual(after.imageRevision, before.imageRevision);
    await actor(alice, 'select public.catalogue_import_set($1,$2,$3)', [set, JSON.stringify([{...card, id: 'audit-2', localId: '2'}]), ['audit-2']]);
    const retained = (await admin.query("select data from public.catalogue_cards where id='audit-1'")).rows[0].data;
    assert.equal(retained.sourceListed, false);
  });
  await testCatalog({admin,actor,check,alice,bob});
  await testAccountsSchema({admin,actor,check,alice,bob,outsider});
  await testLorcana({admin,actor,check,alice,bob,claire,outsider,listId});
  await testWishlistMirror({admin,actor,check,alice,bob,listId});
  await testCollectionApi({admin,actor,check,alice,bob,claire});
  await testCollectionDecks({admin,actor,check,alice,bob,claire,outsider});
  await testCollectionSearch({admin,actor,check,alice,bob,claire,outsider});
  await testCatalogPack({admin,actor,check,alice,bob});
  await testWishlistLists({admin,actor,check,alice,bob,claire,outsider});
  await testWishlistWants({admin,actor,check,alice,bob,outsider});
  await testWishlistFinds({admin,actor,check,alice,bob,claire,outsider});
  await testAccounts({admin,actor,check,alice,bob,outsider,listId});
  await testCutover({admin,actor,check,alice,bob,claire,outsider,listId,oldOperationId:oldId,applyCutover:async()=>admin.query(await readFile(join('supabase/migrations',cutover),'utf8'))});
  await testCleanup({admin,actor,check,alice,bob,outsider,applyCleanup:async()=>admin.query(await readFile(join('supabase/migrations',cleanup),'utf8'))});
  await testWishlistGames({admin,actor,check,alice,bob,claire,outsider,applyGames:async()=>admin.query(await readFile(join('supabase/migrations',games),'utf8')),applyImages:async()=>admin.query(await readFile(join('supabase/migrations',images),'utf8'))});
  await testLorcanaHunt({admin,actor,check,alice,bob,claire,outsider,applyHunt:async()=>admin.query(await readFile(join('supabase/migrations',huntMigration),'utf8'))});
    await testCatalogImages({admin,actor,check,alice,bob});
  await testPokemonSpeciesDecks({admin,actor,check,alice,bob,claire,outsider});
  await testCardVariants({admin,actor,check,alice,bob,claire,outsider,applyVariants:async()=>admin.query(await readFile(join('supabase/migrations',variantsMigration),'utf8'))});
  await check('Hunt cards carry their energy types once migration 036 is applied', async () => {
    await admin.query(await readFile(join('supabase/migrations',typesMigration),'utf8'));
    const {rows:[row]}=await admin.query("select wishlist.legacy_card_json(array(select c.id from catalog.card c where c.game_id='pokemon' and c.external_id='qa99-001')) data");
    assert.deepEqual(row.data[0].types,['Fire']);
  });
  await testBinderReadiness({admin,actor,check,alice,bob,claire,outsider});
  await testAvailability({admin,actor,check,alice,bob,claire,outsider,waitForAdvisory});
  await testWishlistNeeds({admin,actor,check,alice,bob,claire,outsider,applyNeeds:async()=>admin.query(await readFile(join('supabase/migrations',needsMigration),'utf8'))});
  await testPerGameCutover({admin,actor,check,alice,bob,claire,outsider,applyCutover:async()=>admin.query(await readFile(join('supabase/migrations',perGameMigration),'utf8'))});
  await testBinders({admin,actor,check,alice,bob,claire,outsider,applyBinders:async()=>{for(const file of [bindersMigration,poolFixMigration,huntVolatileMigration])await admin.query(await readFile(join('supabase/migrations',file),'utf8'));}});
  await testLorcanaImportPreview({admin,actor,check,alice,bob,outsider,applyPreview:async()=>admin.query(await readFile(join('supabase/migrations',migrations.find(name=>name.includes('_lorcana_import_preview.sql'))),'utf8'))});
  console.log(`${passed} PostgreSQL integration checks passed. Temporary data: ${directory}`);
} finally {
  if (admin) { await admin.query('rollback').catch(() => {}); await admin.end(); }
  if(process.platform==='win32'){
    // The dependency uses unchecked taskkill on Windows, which can hang under
    // restricted process permissions. Ask this exact temporary cluster to stop.
    const running=await access(join(directory,'data','postmaster.pid')).then(()=>true,()=>false);
    if(running){
      const {pg_ctl}=await import('@embedded-postgres/windows-x64');
      await promisify(execFile)(pg_ctl,['stop','-D',join(directory,'data'),'-m','fast','-w','-t','15'],{windowsHide:true,timeout:20000});
    }
  }else await cluster.stop();
  await writeFile(join(directory, 'postgres.log'), logs.join('\n'));
}
