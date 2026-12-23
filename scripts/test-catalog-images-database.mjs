import assert from 'node:assert/strict';

// Exercises migration 033 (catalog_set_images) on its own set so earlier fixtures stay untouched: alice is a catalogue administrator, bob is not.
export async function testCatalogImages({admin, actor, check, alice, bob}) {
 const tcgplayer = number => `https://tcgplayer-cdn.tcgplayer.com/product/${number}_in_1000x1000.jpg`;
 const pokemontcg = number => `https://images.pokemontcg.io/img1/${number}.png`;
 const card = (externalId, collectorNumber, imageUrl) => ({externalId, collectorNumber, name: 'Image card ' + externalId, rarity: 'Common', finishes: ['normal'], ...(imageUrl ? {imageUrl} : {})});
 const cards = [card('img-1', '1'), card('img-2', '002'), card('img-3', '3', 'https://example.test/keep.jpg'), card('img-5a', '5', 'https://example.test/five.jpg'), card('img-5b', '5'),
  card('img-6a', '6'), card('img-6b', '6'), card('img-7', '7'), card('img-07', '07')];
 const set = {externalId: 'img1', code: 'IMG', name: 'Image supplement set', releaseDate: '2026-02-01', printedTotal: cards.length};
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const images = (user, list, set = 'img1', game = 'lorcana', provider = 'lorcanajson', language = 'en') =>
  actor(user, 'select public.catalog_set_images($1,$2,$3,$4,$5) data', [game, provider, language, set, JSON.stringify(list)]).then(rows => rows[0].data);
 const revision = async () => Number((await one("select revision from catalog.dataset_revision where game_id='lorcana' and language='en'")).revision);
 const image = async external => (await one("select image_url, image_revision from catalog.card where provider_id='lorcanajson' and language='en' and external_id=$1", [external]));
 const state = async () => JSON.stringify((await admin.query("select external_id, image_url, image_revision from catalog.card where external_id like 'img-%' order by external_id")).rows);

 await actor(alice, 'select public.catalog_import_set($1,$2,$3,$4,$5,$6)', ['lorcana', 'lorcanajson', 'en', JSON.stringify(set), JSON.stringify(cards), cards.map(c => c.externalId)]);

 await check('image supplements fill a missing image once, never overwrite, audit the run and bump the dataset revision only when something changed', async () => {
  const before = await revision(), runs = Number((await one("select count(*) n from catalog.import_run where scope='images:img1'")).n);
  assert.equal((await image('img-1')).image_url, null);
  assert.deepEqual(await images(alice, [{number: '1', url: tcgplayer(1)}, {number: '3', url: tcgplayer(3)}, {number: '99', url: tcgplayer(99)}]), {updated: 1, alreadyHadImage: 1, unmatched: 1});
  const filled = await image('img-1');
  assert.equal(filled.image_url, tcgplayer(1)); assert(filled.image_revision);
  assert.equal((await image('img-3')).image_url, 'https://example.test/keep.jpg');
  assert.equal(await revision(), before + 1);
  const run = await one("select status, cards_updated, requested_by from catalog.import_run where scope='images:img1' order by id desc limit 1");
  assert.deepEqual([run.status, run.cards_updated, run.requested_by], ['succeeded', 1, alice]);
  const settled = await state();
  assert.deepEqual(await images(alice, [{number: '1', url: pokemontcg(1)}, {number: '3', url: pokemontcg(3)}, {number: '99', url: tcgplayer(99)}]), {updated: 0, alreadyHadImage: 2, unmatched: 1});
  assert.equal(await state(), settled);
  assert.equal(await revision(), before + 1);
  assert.equal(Number((await one("select count(*) n from catalog.import_run where scope='images:img1'")).n), runs + 2);
  assert.deepEqual(await images(alice, []), {updated: 0, alreadyHadImage: 0, unmatched: 0});
  assert.equal(await revision(), before + 1);
 });

 await check('card numbers match exactly first, then without leading zeros, and every variant with a missing image is filled', async () => {
  assert.deepEqual(await images(alice, [{number: '2', url: tcgplayer(2)}]), {updated: 1, alreadyHadImage: 0, unmatched: 0});
  assert.equal((await image('img-2')).image_url, tcgplayer(2));
  const lead = await images(alice, [{number: '0001', url: pokemontcg(1)}, {number: '03', url: pokemontcg(3)}]);
  assert.deepEqual(lead, {updated: 0, alreadyHadImage: 2, unmatched: 0});
  assert.deepEqual(await images(alice, [{number: '7', url: pokemontcg(7)}]), {updated: 1, alreadyHadImage: 0, unmatched: 0});
  assert.equal((await image('img-7')).image_url, pokemontcg(7)); assert.equal((await image('img-07')).image_url, null);
  assert.deepEqual(await images(alice, [{number: '5', url: pokemontcg(5)}, {number: '6', url: pokemontcg(6)}]), {updated: 2, alreadyHadImage: 0, unmatched: 0});
  assert.equal((await image('img-5a')).image_url, 'https://example.test/five.jpg'); assert.equal((await image('img-5b')).image_url, pokemontcg(5));
  assert.equal((await image('img-6a')).image_url, pokemontcg(6)); assert.equal((await image('img-6b')).image_url, pokemontcg(6));
  assert.deepEqual(await images(alice, [{number: 'A1', url: pokemontcg(1)}]), {updated: 0, alreadyHadImage: 0, unmatched: 1});
 });

 await check('image supplements are refused to non-administrators and anonymous callers', async () => {
  const before = await state();
  await assert.rejects(images(bob, [{number: '07', url: tcgplayer(7)}]), /administrator/);
  await assert.rejects(actor(null, "select public.catalog_set_images('lorcana','lorcanajson','en','img1','[]')", [], 'anon'), {code: '42501'});
  assert.equal(await state(), before);
 });

 await check('image supplements validate game, provider, language, set, list size, hosts, schemes and numbers without changing anything', async () => {
  const before = await state(), revisionBefore = await revision(), good = {number: '07', url: tcgplayer(7)};
  await assert.rejects(images(alice, [good], 'img1', 'nope'), /Unknown game or provider/);
  await assert.rejects(images(alice, [good], 'img1', 'lorcana', 'tcgdex'), /Unknown game or provider/);
  await assert.rejects(images(alice, [good], 'img1', 'lorcana', 'lorcanajson', 'xx'), /Unknown language/);
  await assert.rejects(images(alice, [good], 'nope'), /Unknown set/);
  await assert.rejects(images(alice, [good], 'img1', 'lorcana', 'lorcanajson', 'fr'), /Unknown set/);
  await assert.rejects(images(alice, {number: '07', url: tcgplayer(7)}), /must be an array/);
  await assert.rejects(images(alice, Array.from({length: 1001}, (_, i) => ({number: String(i), url: tcgplayer(i)}))), /at most 1000/);
  assert.deepEqual(await images(alice, Array.from({length: 1000}, (_, i) => ({number: 'X' + i, url: tcgplayer(i)}))), {updated: 0, alreadyHadImage: 0, unmatched: 1000});
  for (const url of ['http://tcgplayer-cdn.tcgplayer.com/a.jpg', 'ftp://images.pokemontcg.io/a.png', '//images.pokemontcg.io/a.png', 'images.pokemontcg.io/a.png', 'data:image/png;base64,AAAA',
   'https://example.test/a.jpg', 'https://evil.tcgplayer-cdn.tcgplayer.com/a.jpg', 'https://images.pokemontcg.io.evil.example/a.png', 'https://images.pokemontcg.io@evil.example/a.png',
   'https://images.pokemontcg.io:8443/a.png', 'https://images.pokemontcg.io/a b.png', 'https://images.pokemontcg.io/a.png\n', 'https://',
   'https://images.pokemontcg.io/' + 'a'.repeat(500)]) {
   await assert.rejects(images(alice, [good, {number: '07', url}]), /https link|not allowed|500 characters/, url);
  }
  assert.deepEqual(await images(alice, [{number: 'X', url: 'https://IMAGES.pokemontcg.io/' + 'a'.repeat(470)}]), {updated: 0, alreadyHadImage: 0, unmatched: 1});
  for (const entry of [{number: '', url: tcgplayer(7)}, {number: '  ', url: tcgplayer(7)}, {number: '1'.repeat(41), url: tcgplayer(7)}]) {
   await assert.rejects(images(alice, [entry]), /Invalid card number/);
  }
  for (const entry of [{url: tcgplayer(7)}, {number: '07'}, {number: 7, url: tcgplayer(7)}, {number: '07', url: 5}, 'text', null]) {
   await assert.rejects(images(alice, [entry]), /text number and a text url/);
  }
  assert.equal(await state(), before); assert.equal(await revision(), revisionBefore);
  assert.equal((await image('img-07')).image_url, null);
  assert.deepEqual(await images(alice, [good]), {updated: 1, alreadyHadImage: 0, unmatched: 0});
 });
}
