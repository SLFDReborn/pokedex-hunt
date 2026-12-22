import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Exercises migration 026 after the cut-over and clean-up: every list belongs to one game, and wants must match it.
export async function testWishlistGames({admin, actor, check, alice, bob, claire, outsider, applyGames, applyImages}) {
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const call = async (user, sql, args = []) => (await actor(user, sql, args))[0].d;

 await applyGames();

 await check('lists belong to a game, existing lists stay Pokémon lists, and the Pokémon functions only see Pokémon lists', async () => {
  assert.equal((await one("select count(*)::int n from wishlist.list where game_id <> 'pokemon'")).n, 0);
  const lorcana = await call(alice, "select public.wishlist_create('Elsa binder','els','lorcana') d");
  assert.deepEqual([lorcana.gameId, lorcana.marker, lorcana.collectionId, lorcana.permission], ['lorcana', 'ELS', null, 'owner']);
  const pokemon = await call(alice, "select public.wishlist_create('Pikachu','pik') d");
  assert.equal(pokemon.gameId, 'pokemon');
  const legacy = await actor(alice, "select * from public.create_family_list('Legacy create','LEG')");
  assert.equal((await one('select game_id from wishlist.list where id=$1', [legacy[0].list_id])).game_id, 'pokemon');
  const lorcanaOnly = await call(alice, "select public.wishlist_list_mine('lorcana') d");
  assert.deepEqual(lorcanaOnly.map(row => [row.id, row.gameId]), [[lorcana.id, 'lorcana']]);
  const all = await call(alice, 'select public.wishlist_list_mine() d');
  assert.equal(all.some(row => row.id === lorcana.id) && all.some(row => row.id === pokemon.id), true);
  assert.equal((await actor(alice, 'select * from public.list_my_lists_v3()')).some(row => row.list_id === lorcana.id), false);
  assert.equal((await actor(alice, 'select * from public.list_my_lists_v3()')).some(row => row.list_id === pokemon.id), true);
  assert.equal((await call(alice, 'select public.wishlist_get($1) d', [lorcana.id])).gameId, 'lorcana');
  await assert.rejects(actor(alice, "select public.wishlist_create('x','AB','nope')"), {code: '23514'});
  await assert.rejects(actor(null, "select public.wishlist_create('x','AB','lorcana')", [], 'anon'), {code: '42501'});
 });

 await check('a new list can be linked to one of the creator\'s collections', async () => {
  const collection = await call(alice, "select public.collection_create('Linked collection') d");
  const list = await call(alice, "select public.wishlist_create('Linked','LNK','lorcana',$1) d", [collection.id]);
  assert.equal(list.collectionId, collection.id);
  assert.equal((await call(alice, 'select public.wishlist_get($1) d', [list.id])).collectionId, collection.id);
  await assert.rejects(actor(bob, "select public.wishlist_create('Stolen','STL','lorcana',$1)", [collection.id]), {code: '42501'});
 });

 await check('wants must target the game of their list, whichever function creates them', async () => {
  const collection = await call(alice, "select public.collection_create('Guard collection') d");
  const lorcana = (await call(alice, "select public.wishlist_create('Lorcana wants','LCW','lorcana',$1) d", [collection.id])).id;
  const pokemon = (await call(alice, "select public.wishlist_create('Pokémon wants','PKW') d")).id;
  const lorcanaCard = (await one("select id from catalog.card where game_id='lorcana' and language='en' order by external_id limit 1")).id;
  const pokemonCard = (await one("select id from catalog.card where external_id='qa99-001'")).id;
  const set = (target, list, mode = 'need') => actor(alice, 'select public.wishlist_set_want($1,$2,$3,0,$4)', [list, JSON.stringify(target), mode, randomUUID()]);
  await set({kind: 'card', id: lorcanaCard}, lorcana);
  await set({kind: 'card', id: pokemonCard}, pokemon);
  await assert.rejects(set({kind: 'card', id: pokemonCard}, lorcana), {code: '23514'});
  await assert.rejects(set({kind: 'card', id: lorcanaCard}, pokemon), /another game/);
  const pokemonSubject = (await one("select id from catalog.subject where game_id='pokemon' and kind='species' and code='1020'")).id;
  await assert.rejects(set({kind: 'subject', id: pokemonSubject}, lorcana), /another game/);
  const pokemonSet = (await one("select id from catalog.card_set where external_id='qa99'")).id;
  await assert.rejects(set({kind: 'set', id: pokemonSet}, lorcana, 'collect'), /another game/);
  await assert.rejects(actor(alice, 'select public.wishlist_import_card_wants($1,$2)', [lorcana, JSON.stringify([{cardId: pokemonCard, finish: null, quantity: 1, mode: 'need'}])]), /another game/);
  await assert.rejects(actor(alice, "select * from public.apply_species_want($1,25,'red',0,$2)", [lorcana, randomUUID()]), /another game/);
 });

 await check('a list returns display text for each want, and representative images once migration 027 is applied', async () => {
  await applyImages();
  const collection = await call(alice, "select public.collection_create('Label collection') d");
  const list = (await call(alice, "select public.wishlist_create('Labels','LBL','lorcana',$1) d", [collection.id])).id;
  const card = await one("select c.id, c.name, c.image_url, s.code, c.collector_number from catalog.card c join catalog.card_set s on s.id=c.set_id where c.external_id='1' and c.game_id='lorcana'");
  const subject = (await one("select id from catalog.subject where game_id='lorcana' and code='mickey-mouse'")).id;
  const set = (await one("select id from catalog.card_set where provider_id='lorcanajson' and external_id='1'")).id;
  const ink = (await one("select t.id from catalog.trait t join catalog.trait_type tt on tt.id=t.trait_type_id where tt.game_id='lorcana' and tt.code='ink' and t.code='amber'")).id;
  const add = (target, mode) => actor(alice, 'select public.wishlist_set_want($1,$2,$3,0,$4)', [list, JSON.stringify(target), mode, randomUUID()]);
  await add({kind: 'card', id: card.id}, 'need'); await add({kind: 'subject', id: subject}, 'collect'); await add({kind: 'set', id: set}, 'collect'); await add({kind: 'trait', id: String(ink)}, 'collect');
  const wants = (await call(alice, 'select public.wishlist_get($1) d', [list])).wants;
  const byKind = Object.fromEntries(wants.map(want => [want.kind, want]));
  assert.deepEqual([byKind.card.label, byKind.card.detail, byKind.card.image], [card.name, `${card.code} · ${card.collector_number}`, card.image_url]);
  assert.deepEqual([byKind.subject.label, byKind.subject.detail], ['Mickey Mouse', 'Character']);
  assert.deepEqual([byKind.set.label, byKind.set.detail], ['The First Chapter', 'Set 1']);
  assert.deepEqual([byKind.trait.label, byKind.trait.detail], ['Amber', 'Ink']);
  assert.equal(byKind.card.mode, 'need'); assert.equal(typeof byKind.card.version, 'number');
  // Characters, sets and inks have no artwork of their own: a card stands for them.
  for (const kind of ['subject', 'set', 'trait']) assert.equal(byKind[kind].image, 'https://example.test/a.jpg', kind);
  const subjects = (await call(alice, "select public.catalog_subjects('lorcana','en','character','mick') d")).subjects;
  assert.equal(subjects[0].image, 'https://example.test/a.jpg');
  const traits = (await call(alice, "select public.catalog_traits('lorcana','en') d")).find(type => type.type === 'ink').traits;
  assert.equal(traits.find(trait => trait.code === 'amber').image, 'https://example.test/a.jpg');
  assert.equal(traits.find(trait => trait.code === 'emerald').image, null);
 });

 await check('owners can delete a list with everything in it, sample lists are protected, others cannot', async () => {
  const list = (await call(alice, "select public.wishlist_create('Doomed','DMD','lorcana') d")).id;
  await actor(alice, "select public.wishlist_invite($1,'bob@example.test','viewer')", [list]);
  await actor(alice, "select public.wishlist_invite($1,'claire@example.test','owner')", [list]);
  await assert.rejects(actor(bob, 'select public.wishlist_delete($1)', [list]), {code: '42501'});
  await assert.rejects(actor(outsider, 'select public.wishlist_delete($1)', [list]), {code: '42501'});
  await actor(claire, 'select public.wishlist_delete($1)', [list]);
  assert.equal((await one('select count(*)::int n from wishlist.list where id=$1', [list])).n, 0);
  assert.equal((await one('select count(*)::int n from wishlist.member where list_id=$1', [list])).n, 0);
  const sample = await one('select list_id from private.test_sample_lists limit 1');
  if (sample) {
   const owner = (await one("select user_id from wishlist.member where list_id=$1 and permission='owner'", [sample.list_id])).user_id;
   await assert.rejects(actor(owner, 'select public.wishlist_delete($1)', [sample.list_id]), /reset, not deleted/);
  }
 });
}
