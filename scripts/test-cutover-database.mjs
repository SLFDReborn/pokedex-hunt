import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pokemonCardFromCatalog} from '../catalog-pokemon-read.js';

// Exercises migration 024 (the wishlist cut-over) on the data left by every earlier suite: the guarded, all-or-nothing switch, then
// every legacy-named function and compatibility view on the new tables.
export async function testCutover({admin, actor, check, alice, bob, claire, outsider, listId, oldOperationId, applyCutover}) {
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const rows = async (user, sql, args = [], role) => actor(user, sql, args, role);
 const sample = async (user, sql, args = []) => (await actor(user, sql, args))[0];

 await check('cut-over stops without changing anything when rows cannot be represented, and proceeds once they are accepted', async () => {
  await admin.query("insert into public.exact_card_wants(list_id,card_id,set_id,collector_number,card_name,language,variant,priority,quantity) values($1,'ghost-1','ghost','1','Ghost','en','standard','red',1)", [listId]);
  await assert.rejects(applyCutover(), /cannot be represented/);
  await admin.query('rollback');
  assert.equal((await one("select to_regclass('public.shopping_lists') is not null as ok")).ok, true);
  assert.equal((await one("select count(*)::int n from wishlist.migration_state where key='cutover'")).n, 0);
  await admin.query("insert into wishlist.migration_state(key) values ('accept_exceptions')");
  await applyCutover();
  assert.equal((await one("select (value->>'lists')::int n from wishlist.migration_state where key='cutover'")).n > 0, true);
  assert.equal((await one("select count(*)::int n from wishlist.migration_exception where kind='card-want' and legacy_key like 'ghost-1%'")).n, 1);
  await assert.rejects(actor(alice, 'select public.wishlist_sync_from_legacy()'), /Administrator required|cut-over/);
 });

 await check('legacy tables are retired, compatibility views are member-only and read-only, and the cut-over is recorded', async () => {
  const kinds = (await admin.query(`select c.relname, c.relkind from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public'
   and c.relname in ('species_wants','exact_card_wants','species_wants_legacy','exact_card_wants_legacy','shopping_lists_legacy','list_members_legacy','list_invites_legacy','hunt_finds_legacy') order by 1`)).rows;
  assert.deepEqual(kinds.map(row => [row.relname, row.relkind]), [['exact_card_wants', 'v'], ['exact_card_wants_legacy', 'r'], ['hunt_finds_legacy', 'r'], ['list_invites_legacy', 'r'],
   ['list_members_legacy', 'r'], ['shopping_lists_legacy', 'r'], ['species_wants', 'v'], ['species_wants_legacy', 'r']]);
  assert.equal((await one("select to_regclass('public.shopping_lists') is null as gone")).gone, true);
  await assert.rejects(actor(null, 'select * from public.species_wants', [], 'anon'), {code: '42501'});
  await assert.rejects(actor(alice, 'select * from public.species_wants_legacy'), {code: '42501'});
  await assert.rejects(actor(alice, "insert into public.species_wants(list_id,dex_number) values ($1,1)", [listId]), {code: '55000'});
  const expected = (await one("select count(*)::int n from wishlist.want w join catalog.subject s on s.id=w.subject_id where w.list_id=$1 and s.kind='species' and w.finish_id is null and w.mode is distinct from 'collect'", [listId])).n;
  assert.equal(expected > 0, true);
  assert.equal((await rows(alice, 'select * from public.species_wants where list_id=$1', [listId])).length, expected);
  assert.equal((await rows(bob, 'select * from public.species_wants where list_id=$1', [listId])).length, expected);
  assert.equal((await rows(outsider, 'select * from public.species_wants')).filter(row => row.list_id === listId).length, 0);
  const [first] = await rows(alice, 'select * from public.species_wants where list_id=$1 order by dex_number limit 1', [listId]);
  assert.deepEqual(Object.keys(first).sort(), ['dex_number', 'list_id', 'priority', 'quantity', 'quantity_version', 'updated_at', 'version']);
  assert.equal(['red', 'orange', null].includes(first.priority), true);
  const exact = (await rows(alice, 'select * from public.exact_card_wants where list_id=$1', [listId]));
  assert.equal(exact.every(row => typeof row.card_id === 'string' && row.language === 'en' && ['standard', 'normal', 'reverse', 'holo'].includes(row.variant)), true);
  assert.equal((await rows(outsider, 'select * from public.exact_card_wants where list_id=$1', [listId])).length, 0);
  const operator = (await actor(alice, 'select public.wishlist_reconciliation() data'))[0].data;
  assert.equal(operator.cutover.lists > 0, true);
  await assert.rejects(actor(bob, 'select public.wishlist_reconciliation()'), {code: '42501'});
  await assert.rejects(actor(alice, 'select wishlist.legacy_subject(25)'), {code: '42501'});
 });

 const list = (await rows(alice, "select * from public.create_family_list('Cut-over list','cut')"))[0], list2 = list.list_id;
 const tester = randomUUID(), partner = randomUUID(), newcomer = randomUUID();

 await check('lists and sharing keep their names, shapes and rules on the new tables', async () => {
  assert.deepEqual([list.name, list.marker, list.permission, list.owner_id], ['Cut-over list', 'CUT', 'owner', alice]);
  assert.equal((await rows(bob, 'select * from public.list_my_lists_v3()')).some(row => row.list_id === list2), false);
  assert.deepEqual((await rows(alice, "select * from public.invite_list_member($1,'bob@example.test','viewer')", [list2]))[0], {status: 'member', email: 'bob@example.test'});
  assert.deepEqual((await rows(alice, "select * from public.invite_list_member($1,'claire@example.test','owner')", [list2]))[0], {status: 'member', email: 'claire@example.test'});
  assert.deepEqual((await rows(alice, "select * from public.invite_list_member($1,'newcomer@example.test','viewer')", [list2]))[0], {status: 'invited', email: 'newcomer@example.test'});
  const mine = (await rows(bob, 'select * from public.list_my_lists_v3()')).find(row => row.list_id === list2);
  assert.deepEqual([mine.permission, mine.owner_id, mine.is_sample, mine.marker], ['viewer', alice, false, 'CUT']);
  const sharing = await rows(alice, 'select * from public.get_list_sharing($1)', [list2]);
  assert.deepEqual(sharing.map(entry => [entry.entry_type, entry.email, entry.permission]), [['member', 'alice@example.test', 'owner'], ['member', 'bob@example.test', 'viewer'],
   ['member', 'claire@example.test', 'owner'], ['invite', 'newcomer@example.test', 'viewer']]);
  assert.equal(sharing[3].expires_at instanceof Date, true); assert.equal(sharing[0].expires_at, null); assert.equal(sharing[0].display_name, 'alice');
  await assert.rejects(rows(bob, 'select * from public.get_list_sharing($1)', [list2]), {code: '42501'});
  await assert.rejects(rows(bob, "select public.rename_family_list($1,'x','XX')", [list2]), {code: '42501'});
  await rows(alice, "select public.rename_family_list($1,'Cut-over renamed','cr')", [list2]);
  assert.deepEqual((await rows(alice, 'select name, marker from public.list_my_lists_v3()')).find(row => row.name === 'Cut-over renamed').marker, 'CR');
  await rows(alice, "select public.set_list_member_permission($1,$2,'viewer')", [list2, claire]);
  await assert.rejects(rows(alice, "select public.set_list_member_permission($1,$2,'viewer')", [list2, alice]), {code: '23514'});
  await rows(alice, "select public.set_list_member_permission($1,$2,'owner')", [list2, claire]);
  await admin.query("insert into auth.users(id,email,email_confirmed_at) values($1,'newcomer@example.test',now())", [newcomer]);
  assert.equal((await sample(newcomer, 'select public.claim_list_invites() n')).n, 1);
  assert.equal((await rows(newcomer, 'select * from public.list_my_lists_v3()')).some(row => row.list_id === list2 && row.permission === 'viewer'), true);
  await rows(alice, 'select public.remove_list_member($1,$2)', [list2, newcomer]);
  assert.equal((await rows(newcomer, 'select * from public.list_my_lists_v3()')).some(row => row.list_id === list2), false);
  await rows(alice, "select * from public.invite_list_member($1,'later@example.test','viewer')", [list2]);
  const invite = (await rows(alice, 'select * from public.get_list_sharing($1)', [list2])).find(entry => entry.entry_type === 'invite');
  await rows(alice, 'select public.cancel_list_invite($1,$2)', [list2, invite.entry_id]);
  assert.equal((await rows(alice, 'select * from public.get_list_sharing($1)', [list2])).some(entry => entry.entry_type === 'invite'), false);
  await assert.rejects(rows(outsider, "select * from public.invite_list_member($1,'x@example.test','viewer')", [list2]), {code: '42501'});
 });

 await check('species wants keep the priority, quantity and version rules, replay safely and stay owner-only', async () => {
  const [op1, op2, op3, op4, op5] = Array.from({length: 5}, () => randomUUID());
  const apply = (user, dex, priority, version, op) => rows(user, 'select * from public.apply_species_want($1,$2,$3,$4,$5)', [list2, dex, priority, version, op]);
  const created = (await apply(alice, 25, 'red', 0, op1))[0];
  assert.deepEqual([created.dex_number, created.priority, String(created.version)], [25, 'red', '1']);
  assert.deepEqual((await apply(alice, 25, 'red', 0, op1))[0].version, created.version);
  await assert.rejects(apply(alice, 26, 'red', 0, op1), {code: '23000'});
  await assert.rejects(apply(alice, 25, 'orange', 0, op2), {code: '40001'});
  const changed = (await apply(claire, 25, 'orange', 1, op2))[0];
  assert.deepEqual([changed.priority, String(changed.version)], ['orange', '2']);
  const adjust = (user, delta, revive, op) => rows(user, 'select * from public.adjust_species_want_quantity($1,25,$2,$3,$4)', [list2, delta, revive, op]);
  const more = (await adjust(alice, 2, null, op3))[0];
  assert.deepEqual([more.priority, more.quantity, String(more.version), String(more.quantity_version)], ['orange', 3, '2', '2']);
  assert.equal((await adjust(alice, 2, null, op3))[0].quantity, 3);
  const cleared = (await adjust(alice, -3, null, op4))[0];
  assert.deepEqual([cleared.priority, cleared.quantity, String(cleared.version)], [null, 0, '3']);
  await assert.rejects(adjust(alice, 1, null, op5), {code: '23514'});
  const revived = (await adjust(alice, 1, 'red', randomUUID()))[0];
  assert.deepEqual([revived.priority, revived.quantity, String(revived.version)], ['red', 1, '4']);
  const [shown] = await rows(bob, 'select * from public.species_wants where list_id=$1 and dex_number=25', [list2]);
  assert.deepEqual([shown.priority, shown.quantity], ['red', 1]);
  await assert.rejects(apply(bob, 27, 'red', 0, randomUUID()), {code: '42501'});
  await assert.rejects(apply(outsider, 27, 'red', 0, randomUUID()), {code: '42501'});
  await assert.rejects(apply(alice, 0, 'red', 0, randomUUID()), {code: '23514'});
  await assert.rejects(apply(alice, 27, 'blue', 0, randomUUID()), {code: '23514'});
  await assert.rejects(apply(alice, 27, 'red', 0, null), {code: '23514'});
  await apply(alice, 1024, 'orange', 0, randomUUID());
  assert.equal((await one("select name from catalog.subject where game_id='pokemon' and kind='species' and code='1024'")).name, 'Pokémon #1024');
  await rows(alice, "select * from public.adjust_species_want_quantity($1,1024,-1,null,$2)", [list2, randomUUID()]);
 });

 await check('exact card wants resolve TCGdex IDs and finishes, keep versions and report unknown cards or finishes', async () => {
  const apply = (user, card, variant, priority, version, op, language = 'en') => rows(user,
   'select * from public.apply_exact_card_want($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [list2, card, 'ignored', 'ignored', 'ignored', language, variant, priority, version, op]);
  const op = randomUUID(), created = (await apply(alice, 'qa99-001', 'standard', 'orange', 0, op))[0];
  assert.deepEqual({...created, version: String(created.version), quantity_version: String(created.quantity_version), updated_at: created.updated_at instanceof Date},
   {card_id: 'qa99-001', set_id: 'qa99', collector_number: '001', card_name: 'Testmon ex', language: 'en', variant: 'standard', priority: 'orange', quantity: 1, version: '1', quantity_version: '1', updated_at: true});
  assert.equal((await apply(alice, 'qa99-001', 'standard', 'orange', 0, op))[0].quantity, 1);
  await assert.rejects(apply(alice, 'qa99-001', 'standard', 'red', 0, randomUUID()), {code: '40001'});
  const holo = (await apply(alice, 'qa99-001', 'holo', 'red', 0, randomUUID()))[0];
  assert.deepEqual([holo.variant, holo.priority], ['holo', 'red']);
  await assert.rejects(apply(alice, 'qa99-001', 'reverse', 'red', 0, randomUUID()), {code: '23514'});
  await assert.rejects(apply(alice, 'qa99-001', 'sparkly', 'red', 0, randomUUID()), {code: '23514'});
  await assert.rejects(apply(alice, 'nope-1', 'standard', 'red', 0, randomUUID()), {code: '23514'});
  await assert.rejects(apply(alice, 'qa99-001', 'standard', 'red', 0, randomUUID(), 'fr'), {code: '23514'});
  await assert.rejects(apply(bob, 'qa99-002', 'standard', 'red', 0, randomUUID()), {code: '42501'});
  const adjust = (card, variant, delta, revive, op2) => rows(alice, 'select * from public.adjust_exact_card_quantity($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [list2, card, 'x', 'x', 'x', 'en', variant, delta, revive, op2]);
  const more = (await adjust('qa99-001', 'standard', 2, null, randomUUID()))[0];
  assert.deepEqual([more.quantity, String(more.quantity_version), String(more.version), more.priority], [3, '2', '1', 'orange']);
  assert.equal((await adjust('qa99-002', 'standard', 2, 'red', randomUUID()))[0].quantity, 2);
  await assert.rejects(adjust('qa99-003', 'standard', 1, null, randomUUID()), {code: '23514'});
  const shown = await rows(bob, 'select card_id, variant, priority, quantity from public.exact_card_wants where list_id=$1 order by card_id, variant', [list2]);
  assert.deepEqual(shown, [{card_id: 'qa99-001', variant: 'holo', priority: 'red', quantity: 1}, {card_id: 'qa99-001', variant: 'standard', priority: 'orange', quantity: 3},
   {card_id: 'qa99-002', variant: 'standard', priority: 'red', quantity: 2}]);
 });

 await check('card imports merge repeatably with the legacy payload and messages', async () => {
  const run = (user, cards) => sample(user, 'select public.import_exact_card_wants($1,$2) data', [list2, JSON.stringify(cards)]).then(row => row.data);
  const item = (cardId, quantity, extra = {}) => ({cardId, language: 'en', variant: 'standard', priority: 'red', quantity, ...extra});
  assert.deepEqual(await run(alice, [item('qa99-001', 5), item('qa99-003', 1)]), {added: 1, increased: 1, unchanged: 0});
  assert.deepEqual(await run(alice, [item('qa99-001', 5), item('qa99-003', 1)]), {added: 0, increased: 0, unchanged: 2});
  const [kept] = await rows(alice, "select priority, quantity from public.exact_card_wants where list_id=$1 and card_id='qa99-001' and variant='standard'", [list2]);
  assert.deepEqual(kept, {priority: 'orange', quantity: 5});
  await assert.rejects(run(alice, [item('qa99-001', 1, {language: 'fr'})]), /Only English wants/);
  await assert.rejects(run(alice, [item('nope-1', 1)]), /no longer available/);
  await assert.rejects(run(alice, [item('qa99-001', 1), item('qa99-001', 2)]), /Combine duplicate/);
  await assert.rejects(run(alice, [item('qa99-001', 1, {priority: 'blue'})]), /Invalid quantity or status/);
  await assert.rejects(run(bob, [item('qa99-001', 1)]), /Only a current owner/);
  await rows(alice, "select * from public.adjust_exact_card_quantity($1,'qa99-003','x','x','x','en','standard',-1,null,$2)", [list2, randomUUID()]);
 });

 await check('catalogue_hunt returns the cards the Pokémon screens store, honouring lists, sets, paging and membership', async () => {
  const hunt = (user, lists, sets = null, after = '', limit = 500) => sample(user, 'select public.catalogue_hunt($1,$2,$3,$4) data', [lists, sets, after, limit]).then(row => row.data);
  const all = await hunt(alice, [list2]);
  assert.deepEqual(all.map(card => card.id), ['audit-2', 'qa99-001', 'qa99-002']);
  const reference = (await actor(alice, "select public.catalog_cards_by_external_ids('pokemon','en',$1) data", [['qa99-001']]))[0].data.map(pokemonCardFromCatalog)[0];
  delete reference.uuid; delete reference.rarityTier; delete reference.types; // migration 036 adds the types later
  assert.deepEqual(all.find(card => card.id === 'qa99-001'), reference);
  assert.deepEqual((await hunt(alice, [list2], ['qa99'])).map(card => card.id), ['qa99-001', 'qa99-002']);
  assert.deepEqual((await hunt(alice, [list2], null, '', 1)).map(card => card.id), ['audit-2']);
  assert.deepEqual((await hunt(alice, [list2], null, 'audit-2', 1)).map(card => card.id), ['qa99-001']);
  assert.deepEqual((await hunt(bob, [list2])).map(card => card.id), ['audit-2', 'qa99-001', 'qa99-002']);
  assert.deepEqual(await hunt(outsider, [list2]), []);
  assert.equal((await hunt(alice, null)).length >= 3, true);
  await assert.rejects(actor(null, 'select public.catalogue_hunt()', [], 'anon'), {code: '42501'});
 });

 await check('finds keep the legacy arguments and inbox shape, lower wants once, and report feedback once', async () => {
  const submit = (user, id, card, kind, dex, variant = 'standard', note = 'I saw one') => sample(user, 'select public.submit_hunt_find($1,$2,$3,$4,$5,$6,$7,$8) data', [id, list2, card, kind, dex, 'en', variant, note]).then(row => row.data);
  const [speciesFind, exactFind] = [randomUUID(), randomUUID()];
  assert.deepEqual(await submit(bob, speciesFind, 'audit-2', 'species', 25), {id: speciesFind, status: 'pending', duplicate: false});
  assert.equal((await submit(bob, speciesFind, 'audit-2', 'species', 25)).duplicate, true);
  await assert.rejects(submit(alice, randomUUID(), 'audit-2', 'species', 25), /must currently view/);
  await assert.rejects(submit(bob, randomUUID(), 'audit-2', 'species', 26), /no longer wanted/);
  await assert.rejects(submit(bob, randomUUID(), 'qa99-001', 'species', 25), /does not match/);
  await assert.rejects(submit(bob, speciesFind, 'qa99-001', 'species', 25), /belongs to another find/);
  assert.equal((await submit(bob, exactFind, 'qa99-002', 'exact', 0)).status, 'pending');
  const inbox = (await sample(alice, 'select public.hunt_find_inbox() data')).data;
  assert.deepEqual([inbox.pendingCount, inbox.feedbackCount], [2, 0]);
  const received = Object.fromEntries(inbox.items.map(entry => [entry.id, entry]));
  assert.deepEqual([received[speciesFind].cardId, received[speciesFind].setId, received[speciesFind].kind, received[speciesFind].finderName, received[speciesFind].note, received[speciesFind].listName],
   ['audit-2', 'audit', 'received', 'bob', 'I saw one', 'Cut-over renamed']);
  assert.deepEqual([received[exactFind].cardId, received[exactFind].setId, received[exactFind].cardName, received[exactFind].number, received[exactFind].targetLabel],
   ['qa99-002', 'qa99', 'Potion', '002', 'Exact card · Any finish']);
  assert.equal((await sample(bob, 'select public.hunt_find_inbox() data')).data.pendingCount, 0);
  await assert.rejects(sample(bob, "select public.review_hunt_find($1,'accepted','')", [speciesFind]), /Only a current owner|cannot edit/);
  const accepted = (await sample(alice, "select public.review_hunt_find($1,'accepted','Thanks') data", [exactFind])).data;
  assert.deepEqual([accepted.status, accepted.alreadyReviewed, accepted.remaining, accepted.reviewerName], ['accepted', false, 1, 'alice']);
  assert.equal((await sample(alice, "select public.review_hunt_find($1,'accepted','') data", [exactFind])).data.alreadyReviewed, true);
  const [exact] = await rows(alice, "select quantity from public.exact_card_wants where list_id=$1 and card_id='qa99-002'", [list2]);
  assert.equal(exact.quantity, 1);
  const species = (await sample(alice, "select public.review_hunt_find($1,'accepted','') data", [speciesFind])).data;
  assert.equal(species.remaining, 0);
  const [cleared] = await rows(alice, 'select priority, quantity from public.species_wants where list_id=$1 and dex_number=25', [list2]);
  assert.deepEqual(cleared, {priority: null, quantity: 0});
  const feedback = (await sample(bob, 'select public.hunt_find_inbox() data')).data;
  assert.deepEqual([feedback.feedbackCount, feedback.items.map(entry => entry.kind)], [2, ['feedback', 'feedback']]);
  await sample(bob, 'select public.read_hunt_find_feedback($1)', [exactFind]);
  await sample(bob, 'select public.read_hunt_find_feedback($1)', [speciesFind]);
  assert.equal((await sample(bob, 'select public.hunt_find_inbox() data')).data.feedbackCount, 0);
  await assert.rejects(sample(alice, 'select public.read_hunt_find_feedback($1)', [exactFind]), /no longer available/);
 });

 await check('Collect wants can receive finds: accepting records the find and leaves the want and the collection alone', async () => {
  const collection = (await sample(alice, "select public.collection_create('Cut-over collection') data")).data;
  await sample(alice, 'select public.wishlist_set_collection($1,$2)', [list2, collection.id]);
  const subject = (await one("select id from catalog.subject where game_id='pokemon' and kind='species' and code='1020'")).id;
  const set = (await one("select id from catalog.card_set where provider_id='tcgdex' and external_id='qa99'")).id;
  const energy = (await one("select t.id from catalog.trait t join catalog.trait_type tt on tt.id=t.trait_type_id where tt.game_id='pokemon' and tt.code='card_kind' and t.code='energy'")).id;
  const want = async target => (await sample(alice, "select public.wishlist_set_want($1,$2,'collect',0,$3) data", [list2, JSON.stringify(target), randomUUID()])).data;
  const [bySubject, bySet, byTrait] = [await want({kind: 'subject', id: subject}), await want({kind: 'set', id: set}), await want({kind: 'trait', id: String(energy)})];
  const card = async external => (await one('select id from catalog.card where external_id=$1', [external])).id;
  const find = (target, external) => sample(bob, 'select public.wishlist_submit_find($1,$2,$3,$4,$5) data', [randomUUID(), list2, external, target.id, 'seen']).then(row => row.data);
  const [subjectFind, setFind, traitFind] = [await find(bySubject, await card('qa99-001')), await find(bySet, await card('qa99-002')), await find(byTrait, await card('qa99-003'))];
  await assert.rejects(find(bySet, await card('audit-2')), /does not match/);
  await assert.rejects(find(byTrait, await card('qa99-001')), /does not match/);
  const items = (await sample(alice, 'select public.hunt_find_inbox() data')).data.items;
  assert.deepEqual(items.map(entry => entry.targetLabel).sort(), ['Collect · Energy', 'Collect · QA Set', 'Testmon']);
  const reviewed = (await sample(alice, "select public.review_hunt_find($1,'accepted','') data", [subjectFind.id])).data;
  assert.deepEqual([reviewed.status, reviewed.remaining], ['accepted', null]);
  assert.equal((await one('select mode from wishlist.want where id=$1', [bySubject.id])).mode, 'collect');
  assert.equal((await one('select count(*)::int n from collection.item where collection_id=$1', [collection.id])).n, 0);
  assert.equal((await sample(alice, "select public.review_hunt_find($1,'declined','Not this one') data", [setFind.id])).data.status, 'declined');
  assert.equal((await sample(alice, "select public.review_hunt_find($1,'accepted','') data", [traitFind.id])).data.remaining, null);
 });

 await check('receipts copied from before the cut-over replay as success without changing anything', async () => {
  const [before] = await rows(alice, 'select quantity, version, quantity_version from public.species_wants where list_id=$1 and dex_number=26', [listId]);
  const [replayed] = await rows(alice, "select * from public.adjust_species_want_quantity($1,26,1,'red',$2)", [listId, oldOperationId]);
  assert.deepEqual([replayed.quantity, Number(replayed.version), Number(replayed.quantity_version)], [before.quantity, Number(before.version), Number(before.quantity_version)]);
  const [again] = await rows(alice, 'select quantity from public.species_wants where list_id=$1 and dex_number=26', [listId]);
  assert.equal(again.quantity, before.quantity);
 });

 await check('test accounts reset and report samples on the new tables, still confined to their pair', async () => {
  for (const [id, name] of [[tester, 'tester2'], [partner, 'partner2']]) await admin.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())', [id, `${name}@example.test`]);
  await assert.rejects(rows(tester, 'select private.provision_test_pair($1,$2)', [tester, partner]), {code: '42501'});
  await admin.query('select private.provision_test_pair($1,$2)', [tester, partner]);
  await assert.rejects(admin.query('select private.provision_test_pair($1,$2)', [partner, outsider]), /already paired/);
  assert.equal((await sample(outsider, 'select public.test_account_status() data')).data.enabled, false);
  const status = (await sample(tester, 'select public.test_account_status() data')).data;
  assert.deepEqual([status.enabled, status.isTestIdentity, status.lists], [true, false, []]);
  await assert.rejects(sample(tester, 'select public.reset_test_samples($1)', [randomUUID()]), {code: '40001'});
  const reset = (await sample(tester, 'select public.reset_test_samples($1) data', [status.runId])).data;
  assert.deepEqual(reset.lists.map(entry => entry.name).sort(), ['[TEST] Partner wishlist', '[TEST] Your wishlist']);
  assert.equal(reset.lists.every(entry => typeof entry.cardId === 'string' && typeof entry.setId === 'string' && typeof entry.cardName === 'string'), true);
  const [mine] = reset.lists.filter(entry => entry.marker === 'TST');
  const [partnerList] = reset.lists.filter(entry => entry.marker === 'PAL');
  const listed = await rows(partner, 'select * from public.list_my_lists_v3()');
  assert.deepEqual(listed.map(row => [row.marker, row.permission, row.is_sample]).sort(), [['PAL', 'owner', true], ['TST', 'viewer', true]]);
  const [want] = await rows(partner, 'select * from public.species_wants where list_id=$1', [mine.listId]);
  assert.deepEqual([want.priority, want.quantity], ['red', 2]);
  const [card] = await rows(partner, 'select * from public.exact_card_wants where list_id=$1', [mine.listId]);
  assert.deepEqual([card.priority, card.quantity, card.card_id], ['orange', 2, mine.listId && reset.lists[0].cardId]);
  assert.equal((await rows(outsider, 'select * from public.species_wants where list_id=$1', [mine.listId])).length, 0);
  await assert.rejects(rows(tester, "select * from public.invite_list_member($1,'outsider@example.test','viewer')", [mine.listId]), {code: '42501'});
  await assert.rejects(admin.query("insert into wishlist.member(list_id,user_id,permission) values($1,$2,'viewer')", [list2, partner]), /Test identities can only join registered sample lists/);
  const second = (await sample(tester, 'select public.reset_test_samples($1) data', [(await sample(tester, 'select public.test_account_status() data')).data.runId])).data;
  assert.equal(second.lists.some(entry => entry.listId === mine.listId || entry.listId === partnerList.listId), false);
  assert.equal((await one('select count(*)::int n from wishlist.list where id = any($1)', [[mine.listId, partnerList.listId]])).n, 0);
  assert.equal((await rows(partner, 'select * from public.species_wants')).every(row => row.quantity === 2), true);
 });
}

// Exercises migration 025 after the cut-over: the guards, what is removed, and that everything the app calls still works.
export async function testCleanup({admin, actor, check, alice, bob, outsider, applyCleanup}) {
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const sample = async (user, sql, args = []) => (await actor(user, sql, args))[0];

 await check('clean-up stops without changing anything while legacy catalogue cards are missing from the multi-game catalogue', async () => {
  await admin.query("insert into public.catalogue_cards(id,set_id,name,collector_number,rarity,category,data) values ('ghost-card','audit','Ghost','99','Common','Pokemon','{}')");
  await assert.rejects(applyCleanup(), /missing from the multi-game catalogue/);
  await admin.query('rollback');
  assert.equal((await one("select to_regclass('public.catalogue_cards') is not null as present")).present, true);
  await admin.query('select catalog.sync_pokemon_from_legacy()');
  assert.equal((await one("select count(*)::int n from catalog.card where external_id='ghost-card'")).n, 1);
 });

 await check('clean-up drops the legacy tables, catalogue copy, mirror machinery and legacy functions', async () => {
  await applyCleanup();
  const tables = ['shopping_lists_legacy', 'list_members_legacy', 'list_invites_legacy', 'species_wants_legacy', 'exact_card_wants_legacy', 'hunt_finds_legacy', 'catalogue_cards',
   'catalogue_sets', 'catalogue_series', 'catalogue_pokemon', 'catalogue_card_pokemon'];
  for (const table of tables) assert.equal((await one('select to_regclass($1) is null as gone', ['public.' + table])).gone, true, table);
  for (const table of ['lorcana_inventory', 'lorcana_inventory_operations', 'species_want_operations', 'exact_card_operations', 'catalogue_imports'])
   assert.equal((await one('select to_regclass($1) is null as gone', ['private.' + table])).gone, true, table);
  assert.equal((await one("select to_regclass('wishlist.migration_exception') is null and to_regclass('collection.legacy_inventory') is null and to_regclass('catalog.legacy_pokemon_finish') is null as gone")).gone, true);
  const left = (await admin.query(`select n.nspname || '.' || p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proname in
   ('wishlist_sync_from_legacy','catalog_sync_pokemon_set','catalogue_info','catalogue_search','catalogue_import_set','catalogue_seed_pokemon','catalogue_cards_by_ids','list_my_lists','list_my_lists_v2',
    'create_shopping_list','get_lorcana_inventory','save_lorcana_inventory','apply_species_want_v008','lock_list_write','is_list_owner','sync_from_legacy','reconcile','sync_pokemon_from_legacy')`)).rows;
  assert.deepEqual(left, []);
  assert.equal((await one("select to_regclass('private.catalogue_admins') is not null as present")).present, true);
  assert.equal((await one("select to_regclass('wishlist.migration_state') is not null as present")).present, true);
 });

 await check('everything the app calls keeps working after the clean-up', async () => {
  const list = (await actor(alice, "select * from public.create_family_list('After clean-up','ACL')"))[0];
  await actor(alice, "select * from public.invite_list_member($1,'bob@example.test','viewer')", [list.list_id]);
  const wanted = (await actor(alice, "select * from public.apply_species_want($1,25,'red',0,$2)", [list.list_id, randomUUID()]))[0];
  assert.deepEqual([wanted.dex_number, wanted.priority], [25, 'red']);
  await actor(alice, "select * from public.apply_exact_card_want($1,'qa99-001','qa99','001','x','en','standard','orange',0,$2)", [list.list_id, randomUUID()]);
  assert.equal((await actor(bob, 'select * from public.species_wants where list_id=$1', [list.list_id])).length, 1);
  assert.deepEqual((await sample(bob, 'select public.catalogue_hunt($1) data', [[list.list_id]])).data.map(card => card.id).includes('qa99-001'), true);
  assert.equal((await sample(alice, 'select public.hunt_find_inbox() data')).data.pendingCount >= 0, true);
  assert.equal((await actor(alice, 'select * from public.list_my_lists_v3()')).some(row => row.list_id === list.list_id), true);
  assert.equal((await sample(alice, 'select public.wishlist_reconciliation() data')).data.cutover.lists > 0, true);
  assert.equal((await sample(alice, 'select public.collection_list_mine() data')).data.length >= 0, true);
  await assert.rejects(actor(alice, "select public.wishlist_sync_from_legacy()"), {code: '42883'});
 });

 await check('species names can be seeded by administrators only, including species no card references yet', async () => {
  await assert.rejects(actor(bob, "select public.catalog_seed_species('pokemon',$1)", [JSON.stringify({1010: 'Iron Leaves'})]), {code: '42501'});
  assert.equal((await sample(alice, "select public.catalog_seed_species('pokemon',$1) n", [JSON.stringify({1010: 'Iron Leaves', 1011: 'Dipplin'})])).n, 2);
  await sample(alice, "select public.catalog_seed_species('pokemon',$1) n", [JSON.stringify({1010: 'Iron Leaves II'})]);
  const index = (await sample(bob, "select public.catalog_index('pokemon','en') data")).data;
  assert.deepEqual([index.subjects.species['1010'], index.subjects.species['1011']], ['Iron Leaves II', 'Dipplin']);
  await assert.rejects(actor(alice, "select public.catalog_seed_species('pokemon',$1)", [JSON.stringify({0: 'Nothing'})]), {code: '23514'});
  await assert.rejects(actor(alice, "select public.catalog_seed_species('nope',$1)", [JSON.stringify({1: 'x'})]), /Unknown game/);
  await assert.rejects(actor(outsider, "select public.catalog_seed_species('pokemon',$1)", [JSON.stringify({1: 'x'})]), {code: '42501'});
 });
}
