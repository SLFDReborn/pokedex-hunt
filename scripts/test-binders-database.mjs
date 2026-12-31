import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {layoutPages, pokedexTemplate, PAGE_SIZES} from './binder-reference.mjs';
import {pokemonCatalogRecord, pokemonCatalogSet} from '../catalog-pokemon.js';

// Exercises migration 044 (binders, candidates, linked Hunt, features) after the cutover, on per-game collections. alice is a catalogue
// administrator and the owner here (the earlier checks wiped every collection), claire a second owner and bob a viewer.
export async function testBinders({admin, actor, check, alice, bob, claire, outsider, applyBinders}) {
 await applyBinders();
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const call = async (user, sql, args = []) => (await actor(user, sql, args))[0].d;
 const op = () => randomUUID();
 const flag = enabled => admin.query("update collection.feature set enabled=$1 where key='reservations'", [enabled]);
 const timed = async work => { const started = Date.now(); const value = await work(); return [value, Date.now() - started]; };
 const create = async (user, name) => call(user, "select public.collection_create($1,'pokemon') d", [name]);
 const adjust = (user, id, card, finish, delta) => call(user, 'select public.collection_adjust_item($1,$2,$3,$4,$5) d', [id, card, finish, delta, op()]);
 const bind = (user, collection, name, size = 9, template = null, operation = op()) =>
  call(user, 'select public.collection_binder_create($1,$2,$3,$4,$5,$6,$7) d', [collection, name, '', size, 'pokemon', template, operation]);
 const save = (user, id, revision, patch, operation = op()) => call(user, 'select public.collection_binder_save($1,$2,$3,$4) d', [id, revision, operation, JSON.stringify(patch)]);
 const get = (user, id, offset = 0, limit = 1000) => call(user, 'select public.collection_container_get($1,$2,$3) d', [id, offset, limit]);
 const containers = async (user, id) => (await call(user, 'select public.collection_containers($1) d', [id])).containers;
 const card = async external => (await one("select id from catalog.card where provider_id='tcgdex' and language='en' and external_id=$1", [external])).id;
 const potion = await card('qa99-002');

 await check('clients can tell which model they talk to, and collections carry their game and wishlist', async () => {
  assert.deepEqual(await call(alice, 'select public.app_features() d'), {reservations: false, perGameCollections: true});
  await assert.rejects(actor(null, 'select public.app_features()', [], 'anon'), {code: '42501'});
  const collection = (await create(alice, 'Features')).id;
  const mine = (await call(alice, 'select public.collection_list_mine() d')).find(c => c.id === collection);
  assert.equal(mine.gameId, 'pokemon');
  assert.equal(mine.wishlistId, (await one('select id from wishlist.list where collection_id=$1', [collection])).id);
  await admin.query('delete from collection.collection where id=$1', [collection]);
 });

 await check('a binder is created with a page size, validated, retried safely, limited and owner-only', async () => {
  const collection = (await create(alice, 'Binders')).id;
  await admin.query("insert into collection.member(collection_id,user_id,permission) values ($1,$2,'owner'),($1,$3,'viewer')", [collection, claire, bob]);
  const receipt = op(), made = await bind(alice, collection, 'Plain', 9, null, receipt);
  assert.deepEqual([made.name, made.game, made.active, made.revision, made.summary.pages, made.summary.padding, made.slots], ['Plain', 'pokemon', false, 1, 0, 0, 0]);
  assert.deepEqual(await bind(alice, collection, 'Plain', 9, null, receipt), made, 'a retry returns the same binder');
  assert.equal((await containers(alice, collection)).filter(c => c.kind === 'binder').length, 1);
  await assert.rejects(bind(alice, collection, 'Other', 9, null, receipt), {code: '23000'});
  await assert.rejects(bind(alice, collection, '', 9), /between 1 and 80/);
  await assert.rejects(bind(alice, collection, 'Odd', 10), /holds 4, 6, 9/);
  await assert.rejects(bind(alice, collection, 'Template', 9, 'sports'), /Unknown binder template/);
  await assert.rejects(bind(bob, collection, 'Viewer', 9), {code: '42501'});
  await assert.rejects(bind(outsider, collection, 'Outsider', 9), {code: '42501'});
  const lorcana = (await call(alice, "select public.collection_create($1,'lorcana') d", ['Lorcana binders'])).id;
  await assert.rejects(call(alice, 'select public.collection_binder_create($1,$2,$3,$4,$5,$6,$7) d', [lorcana, 'Wrong game', '', 9, 'pokemon', null, op()]), /mismatching game/);
  await assert.rejects(call(alice, 'select public.collection_binder_create($1,$2,$3,$4,$5,$6,$7) d', [lorcana, 'Template', '', 9, null, 'pokedex', op()]), /Unknown binder template/);
  await flag(true);
  assert.equal((await bind(alice, collection, 'Active by default')).active, true, 'binders are active as soon as reservations exist');
  await flag(false);
  await admin.query('delete from collection.collection where id = any($1)', [[collection, lorcana]]);
 });

 await check('layout edits (slots, blanks, breaks, moves, removals) always give the pages and padding the reference model computes', async () => {
  const collection = (await create(alice, 'Layout')).id;
  await admin.query("insert into collection.member(collection_id,user_id,permission) values ($1,$2,'viewer')", [collection, bob]);
  const binder = await bind(alice, collection, 'Layout', 4);
  const species = (await one("select id from catalog.subject where game_id='pokemon' and kind='species' and code='25'")).id;
  let revision = binder.revision;
  const slot = {op: 'add_slot', target: {kind: 'card', id: potion}, rarityPolicy: 'any'};
  const read = async () => (await get(alice, binder.id)).layout;
  const kinds = layout => layout.map(entry => entry.kind === 'requirement' ? 'slot' : entry.kind);
  const apply = async ops => { revision = (await save(alice, binder.id, revision, {ops})).revision; };
  await apply([slot, slot, slot, slot, {op: 'add_break'}, slot, {op: 'add_blank'}, {op: 'add_slot', target: {kind: 'subject', id: species}, language: 'en', rarityPolicy: 'normal'}]);
  let layout = await read();
  assert.deepEqual(kinds(layout), ['slot', 'slot', 'slot', 'slot', 'break', 'slot', 'blank', 'slot']);
  const check = async () => {
   const entries = kinds(await read()).map(kind => kind === 'slot' ? {type: 'slot', id: 'x'} : {type: kind});
   for (const size of PAGE_SIZES) {
    revision = (await save(alice, binder.id, revision, {pageSize: size})).revision;
    const model = layoutPages(entries, size), summary = (await containers(alice, collection)).find(c => c.id === binder.id).summary;
    assert.deepEqual([summary.pages, summary.padding, summary.slots, summary.blanks], [model.pageCount, model.padding, model.slots, model.blanks], `page size ${size}: ${kinds(layout)}`);
   }
  };
  await check();
  // Insert at a position, move, remove; positions stay compact and the page break rules hold (a break at the start or the end adds nothing).
  await apply([{op: 'add_break', at: 0}, {op: 'add_blank', at: 2}, {op: 'add_break'}, {op: 'add_break'}]);
  layout = await read();
  assert.deepEqual(layout.map(entry => entry.position), layout.map((_, index) => index), 'positions are contiguous');
  assert.deepEqual(kinds(layout).slice(0, 4), ['break', 'slot', 'blank', 'slot']);
  await check();
  const moveMe = layout[1];
  await apply([{op: 'move', entry: moveMe.id, to: layout.length - 1}]);
  layout = await read();
  assert.equal(layout[layout.length - 1].id, moveMe.id);
  await apply([{op: 'remove', entry: layout[0].id}, {op: 'remove', entry: layout[1].id}]);
  assert.deepEqual((await read()).map(entry => entry.position), (await read()).map((_, index) => index));
  await check();
  // A small deterministic fuzz against the model.
  let seed = 7; const next = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let round = 0; round < 8; round++) {
   const current = await read(), ops = [];
   for (let i = 0; i < 6; i++) {
    const roll = next(5), at = next(current.length + 1);
    if (roll === 0) ops.push({...slot, at}); else if (roll === 1) ops.push({op: 'add_blank', at}); else if (roll === 2) ops.push({op: 'add_break', at});
    else if (roll === 3 && current.length) ops.push({op: 'move', entry: current[next(current.length)].id, to: next(current.length)});
    else ops.push({...slot});
   }
   await apply(ops);
   await check();
  }
  // Refusals.
  await assert.rejects(save(alice, binder.id, revision - 1, {name: 'Stale'}), {code: '40001'});
  await assert.rejects(save(alice, binder.id, revision, {ops: [{op: 'explode'}]}), /Unknown binder change/);
  await assert.rejects(save(alice, binder.id, revision, {ops: Array.from({length: 501}, () => ({op: 'add_blank'}))}), /At most 500/);
  await assert.rejects(save(alice, binder.id, revision, {color: 'red'}), /Unknown binder change/);
  await assert.rejects(save(alice, binder.id, revision, {ops: [{op: 'add_slot', target: {kind: 'subject', id: species}, rarityPolicy: 'normal'}]}), /needs a language/);
  await assert.rejects(save(bob, binder.id, revision, {name: 'Viewer'}), {code: '42501'});
  const receipt = op(), renamed = await save(alice, binder.id, revision, {name: 'Renamed', description: 'Mine'}, receipt);
  assert.deepEqual(await save(alice, binder.id, revision, {name: 'Renamed', description: 'Mine'}, receipt), renamed);
  assert.deepEqual([(await get(bob, binder.id)).name, (await get(bob, binder.id)).description], ['Renamed', 'Mine']);
  await assert.rejects(get(outsider, binder.id), {code: '42501'});
  await admin.query('delete from collection.collection where id=$1', [collection]);
 });

 await check('slots take copies like deck entries, and removing or changing an active slot needs confirmation before it releases copies', async () => {
  await flag(true);
  const collection = (await create(alice, 'Active binder')).id;
  await adjust(alice, collection, potion, 'normal', 2);
  const binder = await bind(alice, collection, 'Potions', 9);
  assert.equal(binder.active, true);
  let revision = (await save(alice, binder.id, 1, {ops: [{op: 'add_slot', target: {kind: 'card', id: potion}, finish: 'normal'}, {op: 'add_slot', target: {kind: 'card', id: potion}}, {op: 'add_blank'}]})).revision;
  let detail = await get(alice, binder.id);
  const [first, second] = detail.requirements;
  assert.deepEqual([detail.pageSize, detail.layout.length, detail.requirements.length, detail.total, first.finish, second.finish], [9, 3, 2, 3, 'normal', null]);
  await call(alice, 'select public.collection_assign($1,$2,$3,$4,$5) d', [first.id, potion, 'normal', 1, op()]);
  await call(alice, 'select public.collection_assign($1,$2,$3,$4,$5) d', [second.id, potion, 'normal', 1, op()]);
  revision = (await containers(alice, collection)).find(c => c.id === binder.id).revision;
  const reserved = async () => (await call(alice, 'select public.collection_availability($1,$2) d', [collection, [potion]]))[0].reserved;
  assert.equal(await reserved(), 2);
  const entryOf = requirement => detail.layout.find(entry => entry.requirementId === requirement.id).id;
  await assert.rejects(save(alice, binder.id, revision, {ops: [{op: 'remove', entry: entryOf(first)}]}), error => error.code === '23514' && /release/.test(error.message));
  assert.equal(await reserved(), 2, 'a refused save changes nothing');
  await assert.rejects(save(alice, binder.id, revision, {ops: [{op: 'update_slot', entry: entryOf(second), finish: 'reverse'}]}), {code: '23514'});
  await save(alice, binder.id, revision, {confirmRelease: true, ops: [{op: 'update_slot', entry: entryOf(second), finish: 'reverse'}]});
  assert.equal(await reserved(), 1, 'the copy no longer matches the slot and is released');
  revision = (await containers(alice, collection)).find(c => c.id === binder.id).revision;
  await save(alice, binder.id, revision, {confirmRelease: true, ops: [{op: 'remove', entry: entryOf(first)}]});
  assert.deepEqual([await reserved(), (await get(alice, binder.id)).layout.map(entry => entry.kind)], [0, ['requirement', 'blank']]);
  await flag(false);
  await admin.query('delete from collection.collection where id=$1', [collection]);
 });

 await check('candidates list the printings that fit a slot with the copies owned, reserved and available, and only to members', async () => {
  const collection = (await create(alice, 'Candidates')).id;
  await admin.query("insert into collection.member(collection_id,user_id,permission) values ($1,$2,'viewer')", [collection, bob]);
  const species = (await one("select id from catalog.subject where game_id='pokemon' and kind='species' and code='1010'")).id;
  const plain = await card('zzavail-1');
  await adjust(alice, collection, plain, 'normal', 2);
  const binder = await bind(alice, collection, 'Species', 9);
  await save(alice, binder.id, 1, {ops: [{op: 'add_slot', target: {kind: 'subject', id: species}, language: 'en', rarityPolicy: 'normal'}]});
  const [requirement] = (await get(alice, binder.id)).requirements;
  assert.deepEqual([requirement.dex, requirement.label, requirement.targetKind], [1010, 'Pokémon #1010', 'subject']);
  const all = await call(alice, 'select public.collection_candidates($1,false,0,24) d', [requirement.id]);
  assert.deepEqual(all.cards.map(c => c.externalId).sort(), ['zzavail-1', 'zzavail-2'], 'only the printings that satisfy the normal-rarity slot');
  assert.deepEqual(all.cards[0].externalId, 'zzavail-1', 'printings with an available copy come first');
  assert.deepEqual(all.cards[0].copies.find(copy => copy.finish === 'normal'), {finish: 'normal', owned: 2, reserved: 0, available: 2});
  assert.deepEqual((await call(alice, 'select public.collection_candidates($1,true,0,24) d', [requirement.id])).cards.map(c => c.externalId), ['zzavail-1']);
  assert.equal((await call(bob, 'select public.collection_candidates($1,false,0,1) d', [requirement.id])).cards.length, 1);
  await assert.rejects(call(outsider, 'select public.collection_candidates($1,false,0,1) d', [requirement.id]), {code: '42501'});
  await admin.query('delete from collection.collection where id=$1', [collection]);
 });

 await check('the Pokédex template makes 1,025 species slots in generation order, 117 pages of nine with 28 padding pockets, and every page size matches the model', async () => {
  await admin.query("insert into catalog.subject(game_id,kind,code,sort_key,name) select 'pokemon','species',n::text,n,'Species '||n from generate_series(1,1025) n on conflict do nothing");
  const collection = (await create(alice, 'Pokédex')).id;
  const [made, createMs] = await timed(() => bind(alice, collection, 'Pokédex', 9, 'pokedex'));
  assert.deepEqual([made.slots, made.summary.pages, made.summary.padding, made.summary.slots, made.summary.blanks], [1025, 117, 28, 1025, 0]);
  assert.equal(createMs < 8000, true, `template creation took ${createMs} ms`);
  const [detail, readMs] = await timed(() => get(alice, made.id, 0, 600));
  assert.deepEqual([detail.total, detail.layout.length, detail.requirements.length, detail.layout[0].kind], [1033, 600, 596, 'requirement']);
  assert.equal(readMs < 4000, true, `a window of 600 slots took ${readMs} ms`);
  const tail = await get(alice, made.id, 1000, 100);
  assert.equal(tail.layout.length, 33);
  const full = (await get(alice, made.id, 0, 1000)).layout.concat(tail.layout.slice(0));
  const byPosition = new Map(full.map(entry => [entry.position, entry]));
  const breaks = [...byPosition.values()].filter(entry => entry.kind === 'break').map(entry => entry.position).sort((a, b) => a - b);
  assert.deepEqual(breaks, [152, 252, 387, 494, 650, 722, 810, 906].map((start, index) => start - 1 + index), 'a break before every generation after the first');
  const model = pokedexTemplate();
  for (const size of PAGE_SIZES) {
   const revision = (await containers(alice, collection)).find(c => c.id === made.id).revision;
   await save(alice, made.id, revision, {pageSize: size});
   const summary = (await containers(alice, collection)).find(c => c.id === made.id).summary, layout = layoutPages(model, size);
   assert.deepEqual([summary.pages, summary.padding, summary.slots], [layout.pageCount, layout.padding, layout.slots], `page size ${size}`);
  }
  const subjects = (await get(alice, made.id, 0, 3)).requirements;
  assert.deepEqual(subjects.map(r => [r.dex, r.language, r.rarityPolicy, r.quantity]), [[1, 'en', 'normal', 1], [2, 'en', 'normal', 1], [3, 'en', 'normal', 1]]);
  assert.equal(JSON.stringify(await bind(alice, collection, 'Pokédex', 9, 'pokedex', op())).length > 0, true);
  await admin.query('delete from collection.collection where id=$1', [collection]);
 });

 await check('a full binder with owned cards fills from a suggestion in one confirmation, Hunt lists what is still missing, and the workspace stays within its budget', async () => {
  await flag(true);
  const collection = (await create(alice, 'Full binder')).id;
  const list = (await one('select id from wishlist.list where collection_id=$1', [collection])).id;
  const set = {id: 'zzbulk', name: 'Bulk', releaseDate: '2026-05-01', cardCount: {official: 300, total: 300}, serie: {id: 'zz', name: 'ZZ'}};
  const raws = Array.from({length: 300}, (_, index) => ({id: `zzbulk-${index + 1}`, localId: String(index + 1), name: `Bulk ${index + 1}`, category: 'Pokemon', rarity: 'Common', dexId: [index + 1], variants: {normal: true, reverse: true}}));
  const external = raws.map(raw => raw.id);
  await actor(alice, 'select public.catalog_import_set($1,$2,$3,$4,$5,$6)', ['pokemon', 'tcgdex', 'en', JSON.stringify(pokemonCatalogSet(set, 'ZZK', external)), JSON.stringify(raws.map(raw => pokemonCatalogRecord(raw, {}))), external]);
  const ids = await Promise.all(external.map(card));
  const revision = (await call(alice, 'select public.collection_get($1) d', [collection])).revision;
  await call(alice, 'select public.collection_set_items($1,$2,$3,$4,$5) d', [collection, revision, op(), JSON.stringify(ids.map(cardId => ({cardId, finish: 'normal', quantity: 1}))), false]);
  const binder = await bind(alice, collection, 'Pokédex', 9, 'pokedex');
  assert.equal(binder.active, true);
  const [suggestion, suggestMs] = await timed(() => call(alice, 'select public.collection_container_suggest($1) d', [binder.id]));
  assert.deepEqual([suggestion.suggestions.length, suggestion.unfilled.length], [300, 725]);
  assert.equal(suggestMs < 8000, true, `suggested fill took ${suggestMs} ms`);
  const [placed, confirmMs] = await timed(() => call(alice, 'select public.collection_assign_confirm($1,$2,$3) d', [binder.id, op(), JSON.stringify(suggestion.suggestions)]));
  assert.equal(placed.placed, 300);
  assert.equal(confirmMs < 8000, true, `confirming took ${confirmMs} ms`);
  const summary = (await containers(alice, collection)).find(c => c.id === binder.id);
  assert.deepEqual([summary.filled, summary.requirements, summary.assigned], [300, 1025, 300]);
  const [workspace, workspaceMs] = await timed(() => call(alice, 'select public.wishlist_workspace($1,50) d', [list]));
  assert.deepEqual([workspace.linked.length, workspace.totals.linkedMustAcquire, workspace.totals.linkedAvailableToFill], [50, 725, 0]);
  assert.equal(workspaceMs < 8000, true, `the workspace took ${workspaceMs} ms`);
  const [hunt, huntMs] = await timed(() => call(alice, 'select public.wishlist_linked_hunt($1,null,0,20) d', [list]));
  assert.deepEqual([hunt.total, hunt.slots.length, hunt.slots[0].mustAcquire], [725, 20, 1]);
  assert.equal(hunt.slots.every(slot => Array.isArray(slot.candidates)), true);
  assert.equal(huntMs < 8000, true, `linked Hunt took ${huntMs} ms`);
  assert.equal((await call(alice, 'select public.wishlist_linked_hunt($1,$2,20,20) d', [list, binder.id])).slots.length, 20);
  await assert.rejects(call(outsider, 'select public.wishlist_linked_hunt($1,null,0,20) d', [list]), {code: '42501'});
  // PostgREST runs STABLE functions in a read-only transaction, where temp tables cannot be created. Nothing that reaches the coverage engine may be stable.
  const stable = await admin.query(`select n.nspname || '.' || p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'wishlist', 'collection') and p.provolatile <> 'v'
    and (p.prosrc ~ 'coverage_plan|coverage_wants|want_covered|hunt_matches|alloc_prepare|alloc_run') order by 1`);
  assert.deepEqual(stable.rows.map(row => row.name), []);
  assert.equal(Array.isArray((await call(alice, 'select public.wishlist_hunt($1,\'en\',null,50) d', [[list]])).matches), true);
  // The audit script a person runs in the SQL editor: every one of the 725 empty slots belongs to a species the catalogue has no card for.
  const audit = (await readFile('supabase/scripts/audit_binder_slots.sql', 'utf8')).replace("'Starters'::text", "'Pokédex'::text");
  const report = JSON.parse((await admin.query(audit)).rows[0].unfilled_binder_slots);
  assert.deepEqual([report.binders[0].slots, report.binders[0].unfilled, report.binders[0].lists_linked_to_the_collection.length], [1025, 725, 1]);
  const verdicts = Object.entries(report.verdict_counts);
  assert.equal(verdicts.reduce((sum, [, n]) => sum + n, 0), 725);
  assert.equal(report.verdict_counts['NO PRINTING'] >= 700, true, 'species beyond the 300 imported cards have no card at all');
  assert.equal(verdicts.every(([verdict]) => ['NO PRINTING', 'NO FITTING PRINTING', 'MUST BE FOUND', 'FREE COPY OWNED', 'NOT VISIBLE'].includes(verdict)), true);
  assert.equal(report.unfilled_slots.length, 300);
  await flag(false);
  await admin.query('delete from collection.collection where id=$1', [collection]);
 });
}
