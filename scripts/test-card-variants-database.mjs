import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Exercises migration 034 (card variants) on its own set so earlier fixtures stay untouched. alice is a catalogue administrator; bob owns the
// throw-away collections and lists (alice's 20-collection cap is already used up elsewhere); claire is a viewer of some lists.
export async function testCardVariants({admin, actor, check, alice, bob, claire, outsider, applyVariants}) {
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const call = async (user, sql, args = []) => (await actor(user, sql, args))[0].d;
 await applyVariants();

 const cards = Array.from({length: 25}, (_, i) => ({externalId: 'var-' + (i + 1), collectorNumber: String(i + 1), name: 'Variant card var-' + (i + 1), rarity: 'Common', finishes: ['normal', 'foil']}));
 const set = {externalId: 'var1', code: 'VAR', name: 'Variant set', releaseDate: '2026-03-01', printedTotal: cards.length};
 await actor(alice, 'select public.catalog_import_set($1,$2,$3,$4,$5,$6)', ['lorcana', 'lorcanajson', 'en', JSON.stringify(set), JSON.stringify(cards), cards.map(c => c.externalId)]);
 const A = 'var-1', B = 'var-2', C = 'var-3', D = 'var-4', E = 'var-5';
 const id = async external => (await one("select id from catalog.card where provider_id='lorcanajson' and language='en' and external_id=$1", [external])).id;
 const [a, b, c, d, e] = [await id(A), await id(B), await id(C), await id(D), await id(E)];
 const setId = (await one("select id from catalog.card_set where provider_id='lorcanajson' and language='en' and external_id='var1'")).id;
 const family = async external => (await one("select family_id from catalog.card where provider_id='lorcanajson' and language='en' and external_id=$1", [external])).family_id;
 const families = async () => JSON.stringify((await admin.query("select external_id, family_id from catalog.card where external_id like 'var-%' order by external_id")).rows);
 const revision = async () => Number((await one("select revision from catalog.dataset_revision where game_id='lorcana' and language='en'")).revision);
 const link = (user, groups, game = 'lorcana', provider = 'lorcanajson', language = 'en') =>
  actor(user, 'select public.catalog_link_families($1,$2,$3,$4) d', [game, provider, language, JSON.stringify(groups)]).then(rows => rows[0].d);
 const exists = async family => Number((await one('select count(*) n from catalog.card_family where id=$1', [family])).n) === 1;

 await check('linking printings is for catalogue administrators and validates every group without changing anything', async () => {
  const before = await families(), revisionBefore = await revision();
  await assert.rejects(link(bob, [[A, B]]), /administrator/);
  await assert.rejects(actor(null, "select public.catalog_link_families('lorcana','lorcanajson','en','[]')", [], 'anon'), {code: '42501'});
  await assert.rejects(link(alice, [[A, B]], 'nope'), /Unknown game or provider/);
  await assert.rejects(link(alice, [[A, B]], 'lorcana', 'tcgdex'), /Unknown game or provider/);
  await assert.rejects(link(alice, [[A, B]], 'lorcana', 'lorcanajson', 'xx'), /Unknown language/);
  await assert.rejects(link(alice, {a: 1}), /must be an array/);
  await assert.rejects(link(alice, [[A, B], [C, 'var-nope']]), /Unknown card var-nope\./);
  await assert.rejects(link(alice, [[A, B]], 'lorcana', 'lorcanajson', 'fr'), /Unknown card var-1\./);
  await assert.rejects(link(alice, [[A, B], [B, C]]), /Card var-2 is in more than one group/);
  await assert.rejects(link(alice, [[A, A]]), /Card var-1 is in more than one group/);
  await assert.rejects(link(alice, [[A]]), /2 to 20 card IDs/);
  await assert.rejects(link(alice, [[]]), /2 to 20 card IDs/);
  await assert.rejects(link(alice, [cards.slice(0, 21).map(card => card.externalId)]), /2 to 20 card IDs/);
  await assert.rejects(link(alice, ['var-1']), /2 to 20 card IDs/);
  await assert.rejects(link(alice, [[A, 7]]), /2 to 20 card IDs/);
  await assert.rejects(link(alice, Array.from({length: 5001}, () => [A, B])), /at most 5000/);
  assert.equal(await families(), before); assert.equal(await revision(), revisionBefore);
 });

 await check('linking creates one family per group, is idempotent, keeps family ids stable and audits every call', async () => {
  const before = await revision(), runs = Number((await one("select count(*) n from catalog.import_run where scope='families'")).n);
  assert.deepEqual(await link(alice, [[A, B], [D, E]]), {groups: 2, cards: 4, cleared: 0, changed: 4});
  const [ab, de] = [await family(A), await family(D)];
  assert(ab && de && ab !== de);
  assert.deepEqual([await family(B), await family(E), await family(C)], [ab, de, null]);
  assert.equal(await revision(), before + 1);
  const settled = await families();
  assert.deepEqual(await link(alice, [[A, B], [D, E]]), {groups: 2, cards: 4, cleared: 0, changed: 0});
  assert.deepEqual(await link(alice, [[E, D], [B, A]]), {groups: 2, cards: 4, cleared: 0, changed: 0});
  assert.equal(await families(), settled); assert.equal(await revision(), before + 1);
  assert.deepEqual(await link(alice, [[A, B], [D, E]]), {groups: 2, cards: 4, cleared: 0, changed: 0});
  const audit = await one("select count(*) n, (array_agg(status order by id desc))[1] status, (array_agg(requested_by order by id desc))[1] requester from catalog.import_run where scope='families'");
  assert.deepEqual([Number(audit.n), audit.status, audit.requester], [runs + 4, 'succeeded', alice]);
  assert.equal(Number((await one("select cards_updated n from catalog.import_run where scope='families' order by id limit 1 offset $1", [runs])).n), 4);
 });

 await check('replacing the groups reuses a shared family, clears removed cards, splits and merges, and deletes orphan families', async () => {
  const [ab, de] = [await family(A), await family(D)], before = await revision();
  assert.deepEqual(await link(alice, [[A, B, C]]), {groups: 1, cards: 3, cleared: 2, changed: 3});
  assert.deepEqual([await family(A), await family(B), await family(C), await family(D), await family(E)], [ab, ab, ab, null, null]);
  assert.equal(await exists(de), false); assert.equal(await exists(ab), true);
  assert.equal(await revision(), before + 1);
  // Two groups from one family: the first keeps the id, the second gets a new family.
  assert.deepEqual(await link(alice, [[A, C], [B, D]]), {groups: 2, cards: 4, cleared: 0, changed: 2});
  assert.deepEqual([await family(A), await family(C)], [ab, ab]);
  const split = await family(B);
  assert(split && split !== ab); assert.equal(await family(D), split);
  // Members of two families form a new family and both old ones disappear.
  assert.deepEqual(await link(alice, [[A, D]]), {groups: 1, cards: 2, cleared: 2, changed: 4});
  const merged = await family(A);
  assert(merged && merged !== ab && merged !== split); assert.equal(await family(D), merged);
  assert.deepEqual([await exists(ab), await exists(split), await exists(merged)], [false, false, true]);
  assert.deepEqual([await family(B), await family(C)], [null, null]);
  // The largest group and an empty list are valid; an empty list clears everything.
  assert.deepEqual(await link(alice, [cards.slice(0, 20).map(card => card.externalId)]), {groups: 1, cards: 20, cleared: 0, changed: 18});
  assert.deepEqual(await link(alice, []), {groups: 0, cards: 0, cleared: 20, changed: 20});
  assert.equal(Number((await one("select count(*) n from catalog.card where external_id like 'var-%' and family_id is not null")).n), 0);
  assert.equal(await exists(merged), false);
  assert.deepEqual(await link(alice, [[A, B], [D, E]]), {groups: 2, cards: 4, cleared: 0, changed: 4});
 });

 await check('the snapshot and the card payload expose the family', async () => {
  const ab = await family(A);
  const snapshot = (await actor(bob, "select public.catalog_snapshot('lorcana','en',$1) d", [[setId]]))[0].d;
  const byId = external => snapshot.cards.find(card => card.externalId === external);
  assert.deepEqual([byId(A).family, byId(B).family, byId(C).family], [ab, ab, null]);
  assert.deepEqual([byId(A).sourceListed, byId(A).number, byId(A).finishes, byId(A).rarity], [true, '1', ['normal', 'foil'], 'Common']);
  const found = (await actor(bob, "select public.catalog_search('lorcana','en','Variant card',$1,'',null,null,null,true,100,0) d", [[setId]]))[0].d;
  const payload = external => found.cards.find(card => card.externalId === external);
  assert.deepEqual([payload(A).familyId, payload(B).familyId, payload(C).familyId], [ab, ab, null]);
  assert.equal(payload(A).collectorNumber, '1');
 });

 const newCollection = name => call(bob, 'select public.collection_create($1) d', [name]).then(row => row.id);
 const own = (collection, cardId, finish, delta = 1) => call(bob, 'select public.collection_adjust_item($1,$2,$3,$4,$5) d', [collection, cardId, finish, delta, randomUUID()]);
 const newList = (collection, name = 'Variants') => call(bob, 'select public.wishlist_create($1,$2,$3,$4) d', [name, 'VAR', 'lorcana', collection]).then(row => row.id);
 const want = async (list, target, mode, quantity = 1) => {
  const created = await call(bob, 'select public.wishlist_set_want($1,$2,$3,0,$4) d', [list, JSON.stringify(target), mode, randomUUID()]);
  return quantity > 1 ? call(bob, 'select public.wishlist_adjust_want($1,$2,$3,$4,$5) d', [list, JSON.stringify(target), quantity - 1, mode, randomUUID()]) : created;
 };
 const hunt = list => call(bob, 'select public.wishlist_hunt($1) d', [[list]]);
 const matched = (result, wantId = null) => result.matches.filter(m => !wantId || m.wantId === wantId).map(m => result.cards.find(card => card.id === m.cardId).externalId).sort();
 const owned = async wantId => Number((await one('select wishlist.want_owned($1) n', [wantId])).n);
 const invite = (list, name) => call(bob, 'select public.wishlist_invite($1,$2,$3) d', [list, name + '@example.test', 'viewer']);

 await check('a list groups variants by default, only its owners change that, and wishlist_get and wishlist_list_mine return it', async () => {
  const list = await newList(null);
  assert.equal((await call(bob, 'select public.wishlist_get($1) d', [list])).variants, 'grouped');
  assert.equal((await call(bob, 'select public.wishlist_list_mine($1) d', ['lorcana'])).find(row => row.id === list).variants, 'grouped');
  assert.equal((await call(bob, 'select public.wishlist_list_mine() d')).find(row => row.id === list).variants, 'grouped');
  assert.deepEqual(await call(bob, "select public.wishlist_set_variants($1,'all') d", [list]), {id: list, variants: 'all'});
  assert.equal((await call(bob, 'select public.wishlist_get($1) d', [list])).variants, 'all');
  assert.equal((await call(bob, 'select public.wishlist_list_mine() d')).find(row => row.id === list).variants, 'all');
  await assert.rejects(call(bob, "select public.wishlist_set_variants($1,'some') d", [list]), {code: '23514'});
  await assert.rejects(call(bob, 'select public.wishlist_set_variants($1,null) d', [list]), {code: '23514'});
  await assert.rejects(call(outsider, "select public.wishlist_set_variants($1,'grouped') d", [list]), {code: '42501'});
  await invite(list, 'claire');
  await assert.rejects(call(claire, "select public.wishlist_set_variants($1,'grouped') d", [list]), {code: '42501'});
  await assert.rejects(actor(null, "select public.wishlist_set_variants($1,'grouped')", [list], 'anon'), {code: '42501'});
  assert.equal((await call(claire, 'select public.wishlist_get($1) d', [list])).variants, 'all');
  assert.deepEqual(await call(bob, "select public.wishlist_set_variants($1,'grouped') d", [list]), {id: list, variants: 'grouped'});
 });

 await check('in a grouped list owning any printing satisfies a Need, Hunt offers every printing of an unowned want and finish is respected', async () => {
  const collection = await newCollection('Variants grouped'), list = await newList(collection);
  const needA = await want(list, {kind: 'card', id: a}, 'need'), needC = await want(list, {kind: 'card', id: c}, 'need', 2), foilD = await want(list, {kind: 'card', id: d, finish: 'foil'}, 'need');
  assert.deepEqual([await owned(needA.id), await owned(needC.id), await owned(foilD.id)], [0, 0, 0]);
  let result = await hunt(list);
  assert.deepEqual(matched(result, needA.id), [A, B]);
  assert.deepEqual(matched(result, needC.id), [C]);
  assert.deepEqual(matched(result, foilD.id), [D, E]);
  assert(result.matches.filter(m => m.wantId === needA.id).every(m => m.mode === 'need' && m.remaining === 1));
  assert.equal(result.cards.find(card => card.externalId === B).familyId, await family(B));
  await own(collection, b, 'normal');
  assert.equal(await owned(needA.id), 1);
  result = await hunt(list);
  assert.deepEqual(matched(result, needA.id), []);
  assert.deepEqual(matched(result, needC.id), [C]);
  // A foil want is not satisfied by a normal copy of a variant, but is by a foil one.
  await own(collection, e, 'normal');
  assert.equal(await owned(foilD.id), 0);
  assert.deepEqual(matched(await hunt(list), foilD.id), [D, E]);
  await own(collection, e, 'foil');
  assert.equal(await owned(foilD.id), 1);
  assert.deepEqual(matched(await hunt(list), foilD.id), []);
  // Copies of a card outside the family do not count.
  await own(collection, c, 'normal');
  assert.equal(await owned(needA.id), 1); assert.equal(await owned(needC.id), 1);
  // Copies add up across variants of the family.
  await own(collection, a, 'normal', 2);
  assert.equal(await owned(needA.id), 3);
 });

 await check('Collect leaves out the whole family once any printing is owned', async () => {
  const collection = await newCollection('Variants collect'), list = await newList(collection);
  const collect = await want(list, {kind: 'set', id: setId}, 'collect');
  const everything = cards.map(card => card.externalId).sort();
  assert.deepEqual(matched(await hunt(list)), everything);
  await own(collection, b, 'normal');
  assert.deepEqual(matched(await hunt(list)), everything.filter(external => ![A, B].includes(external)));
  await own(collection, d, 'foil');
  assert.deepEqual(matched(await hunt(list)), everything.filter(external => ![A, B, D, E].includes(external)));
  assert.equal(new Set((await hunt(list)).matches.filter(m => m.wantId === collect.id).map(m => m.cardId)).size, 21);
 });

 await check('"Got it" and a viewer\'s find accept a printing of the same family in a grouped list and refuse unrelated cards', async () => {
  const collection = await newCollection('Variants found'), list = await newList(collection);
  await invite(list, 'claire');
  const needA = await want(list, {kind: 'card', id: a}, 'need', 2);
  const found = (wantRow, cardId, finish = null) => call(bob, 'select public.wishlist_found($1,$2,$3,$4,$5) d', [list, wantRow.id, cardId, finish, randomUUID()]);
  await assert.rejects(found(needA, c), /does not match the want/);
  await assert.rejects(found(needA, d), /does not match the want/);
  const first = await found(needA, b, 'foil');
  assert.deepEqual([first.addedToCollection, first.finish, first.remaining, first.cardId], [true, 'foil', 1, b]);
  assert.equal(Number((await one('select sum(quantity) n from collection.item where collection_id=$1 and card_id=$2', [collection, b])).n), 1);
  const submit = (user, cardId, wantRow = needA, listId = list) => call(user, 'select public.wishlist_submit_find($1,$2,$3,$4,$5) d', [randomUUID(), listId, cardId, wantRow.id, 'seen']);
  assert.equal((await submit(claire, b)).status, 'pending');
  assert.equal((await submit(claire, a)).status, 'pending');
  await assert.rejects(submit(claire, c), /does not match the want/);
  await assert.rejects(submit(claire, d), /does not match the want/);
  const accepted = await call(bob, "select public.wishlist_review_find($1,'accepted','Thanks') d", [(await one("select id from wishlist.find where list_id=$1 and card_id=$2", [list, b])).id]);
  assert.equal(accepted.addedToCollection, true);
 });

 await check('an all-printings list keeps every printing separate: a variant does not satisfy a Need, Hunt, Collect or a find', async () => {
  const collection = await newCollection('Variants all'), list = await newList(collection);
  await call(bob, "select public.wishlist_set_variants($1,'all') d", [list]);
  await invite(list, 'claire');
  const needA = await want(list, {kind: 'card', id: a}, 'need'), collect = await want(list, {kind: 'set', id: setId}, 'collect');
  await own(collection, b, 'normal');
  assert.equal(await owned(needA.id), 0);
  const result = await hunt(list);
  assert.deepEqual(matched(result, needA.id), [A]);
  const everything = cards.map(card => card.externalId).sort();
  assert.deepEqual(matched(result, collect.id), everything.filter(external => external !== B));
  await assert.rejects(call(bob, 'select public.wishlist_found($1,$2,$3,$4,$5) d', [list, needA.id, b, null, randomUUID()]), /does not match the want/);
  await assert.rejects(call(claire, 'select public.wishlist_submit_find($1,$2,$3,$4,$5) d', [randomUUID(), list, b, needA.id, 'seen']), /does not match the want/);
  assert.equal((await call(claire, 'select public.wishlist_submit_find($1,$2,$3,$4,$5) d', [randomUUID(), list, a, needA.id, 'seen'])).status, 'pending');
  await own(collection, a, 'normal');
  assert.equal(await owned(needA.id), 1);
  assert.deepEqual(matched(await hunt(list), needA.id), []);
  // Changing the setting applies to the wants already in the list.
  const other = await newList(collection), needB = await want(other, {kind: 'card', id: b}, 'need', 3);
  assert.equal(await owned(needB.id), 2);
  await call(bob, "select public.wishlist_set_variants($1,'all') d", [other]);
  assert.equal(await owned(needB.id), 1);
  await call(bob, "select public.wishlist_set_variants($1,'grouped') d", [other]);
  assert.equal(await owned(needB.id), 2);
 });
}
