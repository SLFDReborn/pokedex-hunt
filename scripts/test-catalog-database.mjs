import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pokemonCatalogRecord, pokemonCatalogSet} from '../catalog-pokemon.js';
import {pokemonCardFromCatalog, pokemonIndexFromCatalog, pokemonSearchArguments} from '../catalog-pokemon-read.js';

// Exercises migrations 012 and 014 on the shared audit fixtures: alice is a catalogue administrator, bob is not.
export async function testCatalog({admin, actor, check, alice, bob}) {
 const set = {externalId: '1', code: '1', name: 'The First Chapter', releaseDate: '2023-09-01', printedTotal: 204};
 const mickey = {externalId: '1', collectorNumber: '1', name: 'Mickey Mouse - True Friend', rarity: 'Common', illustrator: 'A. Artist',
  imageUrl: 'https://example.test/a.jpg', finishes: ['normal', 'foil'], aliases: ['lorcana:lorcanajson:en:1'], refs: [{system: 'dreamborn', ref: '1/1'}],
  attributes: {cost: 3, version: 'True Friend'},
  subjects: [{kind: 'character', code: 'mickey-mouse', name: 'Mickey Mouse'}],
  traits: [{type: 'card_kind', code: 'character', label: 'Character'}, {type: 'ink', code: 'amber', label: 'Amber'}, {type: 'ink', code: 'steel', label: 'Steel'},
   {type: 'subtype', code: 'storyborn', label: 'Storyborn'}, {type: 'subtype', code: 'hero', label: 'Hero'},
   {type: 'franchise', code: 'mickey-friends', label: 'Mickey & Friends'}]};
 const song = {externalId: '2', collectorNumber: '2', name: 'Let It Go', rarity: 'Mythic', finishes: ['foil'], aliases: ['lorcana:lorcanajson:en:2'],
  traits: [{type: 'card_kind', code: 'action', label: 'Action'}, {type: 'subtype', code: 'song', label: 'Song'}, {type: 'ink', code: 'ruby', label: 'Ruby'}]};
 const run = (user, cards, ids = cards.map(card => card.externalId), setRecord = set, game = 'lorcana', provider = 'lorcanajson', language = 'en') =>
  actor(user, 'select public.catalog_import_set($1,$2,$3,$4,$5,$6) data', [game, provider, language, JSON.stringify(setRecord), JSON.stringify(cards), ids]).then(rows => rows[0].data);
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const snapshot = async () => (await one(`select (select count(*)::int from catalog.card) cards, (select count(*)::int from catalog.import_run) runs,
  (select coalesce(sum(revision),0)::int from catalog.dataset_revision) revisions, (select count(*)::int from catalog.card_alias) aliases`));
 const idOf = async external => (await one("select id from catalog.card where provider_id='lorcanajson' and language='en' and external_id=$1", [external])).id;

 await check('catalogue is readable by signed-in users, never writable, and administration stays private', async () => {
  await assert.rejects(actor(null, 'select * from catalog.card', [], 'anon'), {code: '42501'});
  await assert.rejects(actor(null, 'select public.catalog_info()', [], 'anon'), {code: '42501'});
  assert.equal((await actor(bob, 'select count(*)::int n from catalog.game'))[0].n, 2);
  await assert.rejects(actor(bob, "insert into catalog.game values ('x','X')"), {code: '42501'});
  await assert.rejects(actor(alice, "update catalog.card set name='x'"), {code: '42501'});
  await assert.rejects(actor(alice, 'select * from catalog.import_run'), {code: '42501'});
  await assert.rejects(actor(alice, 'select * from catalog.rarity_alias'), {code: '42501'});
  await assert.rejects(actor(bob, 'select catalog.is_admin()'), {code: '42501'});
  assert.equal((await actor(bob, 'select public.catalog_info() data'))[0].data.admin, false);
  assert.equal((await actor(alice, 'select public.catalog_info() data'))[0].data.admin, true);
 });

 await check('legacy Pokemon catalogue is mirrored idempotently with aliases, finishes, subjects and traits', async () => {
  await assert.rejects(actor(bob, "select public.catalog_sync_pokemon_set('audit')"), {code: '42501'});
  assert.equal((await actor(alice, "select public.catalog_sync_pokemon_set('audit') n"))[0].n, 2);
  const cards = (await admin.query(`select c.external_id, c.language, c.game_id, c.source_listed, r.tier, c.id from catalog.card c
   join catalog.card_set s on s.id = c.set_id left join catalog.rarity r on r.id = c.rarity_id
   where s.provider_id = 'tcgdex' and s.external_id = 'audit' order by c.external_id`)).rows;
  assert.deepEqual(cards.map(card => [card.external_id, card.language, card.game_id, card.source_listed, card.tier]),
   [['audit-1', 'en', 'pokemon', false, 'common'], ['audit-2', 'en', 'pokemon', true, 'common']]);
  assert.equal((await one("select card_id from catalog.card_alias where alias='audit-1'")).card_id, cards[0].id);
  assert.equal((await one(`select count(*)::int n from catalog.card_subject cs join catalog.subject s on s.id = cs.subject_id
   where cs.card_id = any($1) and s.kind = 'species' and s.code = '25'`, [cards.map(card => card.id)])).n, 2);
  const finishes = (await admin.query(`select distinct f.code from catalog.card_finish cf join catalog.finish f on f.id = cf.finish_id where cf.card_id = any($1)`, [cards.map(card => card.id)])).rows;
  assert.deepEqual(finishes.map(row => row.code), ['normal']);
  assert.equal((await one(`select count(*)::int n from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id
   where ct.card_id = any($1) and t.code = 'pokemon'`, [cards.map(card => card.id)])).n, 2);
  const before = await snapshot();
  await actor(alice, "select public.catalog_sync_pokemon_set('audit')");
  const after = await snapshot();
  assert.equal(after.cards, before.cards); assert.equal(after.aliases, before.aliases);
  assert.deepEqual((await admin.query("select id from catalog.card where external_id like 'audit-%' order by external_id")).rows.map(row => row.id), cards.map(card => card.id));
  assert.equal((await actor(alice, 'select public.catalog_sync_pokemon_set(null) n'))[0].n >= 2, true);
  assert.equal((await snapshot()).cards, before.cards);
 });

 await check('generic import stores cards, finishes, traits, subjects, references, aliases and new rarities', async () => {
  await assert.rejects(run(bob, [mickey]), {code: '42501'});
  const result = await run(alice, [mickey, song]);
  assert.deepEqual([result.added, result.updated, result.retired], [2, 0, 0]);
  assert.equal(result.warnings.length, 1); assert.match(result.warnings[0], /Mythic/);
  const card = await one("select * from catalog.card where external_id='1' and provider_id='lorcanajson'");
  assert.equal(card.language, 'en'); assert.equal(card.game_id, 'lorcana'); assert.equal(card.collector_number, '1');
  assert.equal(card.attributes.version, 'True Friend'); assert.match(card.search_text, /^mickeymouse/);
  const traits = (await admin.query(`select tt.code || ':' || t.code v from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id
   join catalog.trait_type tt on tt.id = t.trait_type_id where ct.card_id = $1 order by 1`, [card.id])).rows.map(row => row.v);
  assert.deepEqual(traits, ['card_kind:character', 'franchise:mickey-friends', 'ink:amber', 'ink:steel', 'subtype:hero', 'subtype:storyborn']);
  const subject = await one(`select s.name, l.name label from catalog.card_subject cs join catalog.subject s on s.id = cs.subject_id
   join catalog.subject_label l on l.subject_id = s.id and l.language = 'en' where cs.card_id = $1`, [card.id]);
  assert.deepEqual([subject.name, subject.label], ['Mickey Mouse', 'Mickey Mouse']);
  assert.equal((await one("select card_id from catalog.card_external_ref where system='dreamborn' and ref='1/1'")).card_id, card.id);
  assert.equal((await one("select card_id from catalog.card_alias where alias='lorcana:lorcanajson:en:1'")).card_id, card.id);
  const finishes = (await admin.query(`select f.code, cf.listed from catalog.card_finish cf join catalog.finish f on f.id = cf.finish_id
   where cf.card_id = (select id from catalog.card where external_id='2' and provider_id='lorcanajson') order by 1`)).rows;
  assert.deepEqual(finishes, [{code: 'foil', listed: true}]);
  assert.equal((await one("select tier from catalog.rarity r join catalog.rarity_alias a on a.rarity_id = r.id where a.provider_id='lorcanajson' and a.raw_value='Mythic'")).tier, 'unknown');
  assert.equal((await one("select tier from catalog.rarity r join catalog.card c on c.rarity_id = r.id where c.external_id='1' and c.provider_id='lorcanajson'")).tier, 'common');
  const aliceInfo = (await actor(alice, "select public.catalog_info('lorcana') data"))[0].data;
  assert.equal(aliceInfo.unreviewedRarities.some(row => row.label === 'Mythic'), true);
  assert.equal(aliceInfo.sets[0].cardCount, 2);
  assert.deepEqual((await actor(bob, "select public.catalog_info('lorcana') data"))[0].data.unreviewedRarities, []);
  assert.equal((await one("select revision::int from catalog.dataset_revision where game_id='lorcana' and language='en'")).revision, 1);
  const log = await one("select status, cards_added from catalog.import_run where game_id='lorcana' order by id desc limit 1");
  assert.deepEqual([log.status, log.cards_added], ['succeeded', 2]);
 });

 await check('reimport keeps IDs, never deletes, retires absent cards and tracks finish and image changes', async () => {
  const [mickeyId, songId] = [await idOf('1'), await idOf('2')];
  const revision = (await one('select image_revision from catalog.card where id=$1', [mickeyId])).image_revision;
  const again = await run(alice, [mickey, song]);
  assert.deepEqual([again.added, again.updated, again.retired], [0, 2, 0]);
  assert.deepEqual([await idOf('1'), await idOf('2')], [mickeyId, songId]);
  await run(alice, [{...mickey, imageUrl: 'https://example.test/b.jpg'}, {...song, finishes: ['normal']}]);
  assert.notEqual((await one('select image_revision from catalog.card where id=$1', [mickeyId])).image_revision, revision);
  const finishes = (await admin.query(`select f.code, cf.listed from catalog.card_finish cf join catalog.finish f on f.id = cf.finish_id where cf.card_id = $1 order by 1`, [songId])).rows;
  assert.deepEqual(finishes, [{code: 'foil', listed: false}, {code: 'normal', listed: true}]);
  const retired = await run(alice, [mickey]);
  assert.equal(retired.retired, 1);
  assert.equal((await one('select source_listed from catalog.card where id=$1', [songId])).source_listed, false);
  assert.equal((await one('select count(*)::int n from catalog.card_alias where card_id=$1', [songId])).n, 1);
  assert.equal((await run(alice, [mickey, song])).updated, 2);
  assert.equal((await one('select source_listed from catalog.card where id=$1', [songId])).source_listed, true);
  assert.equal((await one("select revision::int from catalog.dataset_revision where game_id='lorcana' and language='en'")).revision, 5);
 });

 await check('invalid imports roll back completely', async () => {
  const before = await snapshot();
  const third = {...song, externalId: '3', collectorNumber: '3', name: 'Third', aliases: ['lorcana:lorcanajson:en:3']};
  const cases = [
   [/Incomplete set/, () => run(alice, [mickey, song], ['1'])],
   [/duplicated/, () => run(alice, [mickey, mickey], ['1', '1'])],
   [/Unknown finish/, () => run(alice, [mickey, {...third, finishes: ['sparkle']}])],
   [/Invalid trait/, () => run(alice, [mickey, {...third, traits: [{type: 'nope', code: 'x'}]}])],
   [/Invalid subject/, () => run(alice, [mickey, {...third, subjects: [{kind: 'villain', code: 'x', name: 'X'}]}])],
   [/already belongs to another card/, () => run(alice, [mickey, {...third, aliases: ['lorcana:lorcanajson:en:1']}])],
   [/already belongs to another card/, () => run(alice, [mickey, {...third, refs: [{system: 'dreamborn', ref: '1/1'}]}])],
   [/different set/, () => run(alice, [mickey], ['1'], {...set, externalId: '9', code: '9', name: 'Other'})],
   [/Unknown game or provider/, () => run(alice, [mickey], ['1'], set, 'pokemon', 'lorcanajson')],
   [/Unknown language/, () => run(alice, [mickey], ['1'], set, 'lorcana', 'lorcanajson', 'xx')],
   [/Invalid card record/, () => run(alice, [mickey, {...third, name: ''}])]
  ];
  for (const [pattern, attempt] of cases) await assert.rejects(attempt(), pattern);
  assert.deepEqual(await snapshot(), before);
  assert.equal((await one("select count(*)::int n from catalog.card_set where external_id='9'")).n, 0);
  assert.equal((await one("select count(*)::int n from catalog.card where external_id='3'")).n, 0);
 });

 await check('concurrent imports of one set serialize without duplicates', async () => {
  const before = await snapshot();
  const results = await Promise.all([run(alice, [mickey, song]), run(alice, [mickey, song])]);
  assert(results.every(result => result.added === 0 && result.updated === 2));
  assert.equal((await snapshot()).cards, before.cards);
  assert.equal((await one("select count(*)::int n from catalog.card_set where provider_id='lorcanajson'")).n, 1);
 });

 await check('rarity tiers are curated by administrators only', async () => {
  const {id} = await one("select r.id from catalog.rarity r join catalog.rarity_alias a on a.rarity_id = r.id where a.raw_value='Mythic'");
  await assert.rejects(actor(bob, "select public.catalog_update_rarity($1,'premium')", [id]), {code: '42501'});
  await assert.rejects(actor(alice, "select public.catalog_update_rarity($1,'legendary')", [id]), /tier/);
  assert.equal((await actor(alice, "select public.catalog_update_rarity($1,'premium',20) data", [id]))[0].data.tier, 'premium');
  assert.equal((await actor(alice, "select public.catalog_info('lorcana') data"))[0].data.unreviewedRarities.length, 0);
  assert.equal((await one('select reviewed from catalog.rarity where id=$1', [id])).reviewed, true);
  assert.equal((await one("select reviewed from catalog.rarity where game_id='pokemon' and code='none'")).reviewed, true);
 });

 const find = (user, o = {}) => actor(user, 'select public.catalog_search($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) data',
  [o.game ?? 'lorcana', o.language ?? 'en', o.query ?? '', o.sets ?? null, o.number ?? '', o.subject ?? null, o.traits ?? null, o.tiers ?? null,
   o.retired ?? true, o.limit ?? 24, o.offset ?? 0]).then(rows => rows[0].data);
 const traitId = async (type, code) => (await one("select t.id from catalog.trait t join catalog.trait_type tt on tt.id = t.trait_type_id where tt.game_id='lorcana' and tt.code=$1 and t.code=$2", [type, code])).id;

 await check('search matches names and subjects with folded punctuation and returns the canonical card shape', async () => {
  const result = await find(bob, {query: 'mickey'});
  assert.equal(result.total, 1);
  const [card] = result.cards;
  assert.equal(card.id, await idOf('1'));
  assert.deepEqual([card.name, card.game, card.provider, card.language, card.collectorNumber, card.setCode, card.setName, card.setExternalId, card.sourceListed],
   ['Mickey Mouse - True Friend', 'lorcana', 'lorcanajson', 'en', '1', '1', 'The First Chapter', '1', true]);
  assert.deepEqual([card.rarity.code, card.rarity.tier], ['common', 'common']);
  assert.deepEqual(card.finishes, ['normal', 'foil']);
  assert(card.traits.some(t => t.type === 'ink' && t.code === 'amber' && t.label === 'Amber'));
  assert.deepEqual(card.subjects.map(s => [s.kind, s.code, s.name]), [['character', 'mickey-mouse', 'Mickey Mouse']]);
  assert.equal(card.attributes.version, 'True Friend'); assert.equal(card.imageUrl, 'https://example.test/a.jpg'); assert.equal(card.illustrator, 'A. Artist');
  for (const query of ['MICKEY-mouse', 'Mickey Mouse', ' mickey ']) assert.equal((await find(bob, {query})).total, 1);
  for (const query of ['zzz', 'mick%', 'mick_']) assert.equal((await find(bob, {query})).total, 0);
  assert.equal((await find(bob, {number: '001'})).total, 1);
  assert.deepEqual((await find(bob)).cards.map(c => c.collectorNumber), ['1', '2']);
 });

 await check('filters combine: sets, subject, traits, rarity tier, retirement and paging', async () => {
  const [amber, hero, ruby] = [await traitId('ink', 'amber'), await traitId('subtype', 'hero'), await traitId('ink', 'ruby')];
  assert.deepEqual([(await find(bob, {traits: [amber, hero]})).total, (await find(bob, {traits: [amber, ruby]})).total, (await find(bob, {traits: [ruby]})).total], [1, 0, 1]);
  const mickeySubject = (await one("select id from catalog.subject where code='mickey-mouse'")).id;
  assert.equal((await find(bob, {subject: mickeySubject})).total, 1);
  assert.deepEqual([(await find(bob, {tiers: ['common']})).cards.map(c => c.externalId), (await find(bob, {tiers: ['premium']})).cards.map(c => c.externalId), (await find(bob, {tiers: ['rare']})).total], [['1'], ['2'], 0]);
  const setId = (await one("select id from catalog.card_set where provider_id='lorcanajson' and external_id='1'")).id;
  assert.deepEqual([(await find(bob, {sets: [setId]})).total, (await find(bob, {sets: [randomId()]})).total], [2, 0]);
  const [first, second] = [await find(bob, {limit: 1}), await find(bob, {limit: 1, offset: 1})];
  assert.deepEqual([first.total, first.cards.map(c => c.externalId), second.total, second.cards.map(c => c.externalId)], [2, ['1'], 2, ['2']]);
  assert.equal((await find(bob, {game: 'pokemon'})).total, 2);
  assert.deepEqual((await find(bob, {game: 'pokemon', retired: false})).cards.map(c => c.externalId), ['audit-2']);
  assert.equal((await find(bob, {game: 'pokemon', query: '25'})).total, 2);
  assert.equal((await find(bob, {game: 'pokemon', query: '26'})).total, 0);
  await assert.rejects(find(bob, {game: 'nope'}), /Unknown game/);
  await assert.rejects(find(bob, {language: 'xx'}), /Unknown language/);
  await assert.rejects(actor(null, "select public.catalog_search('lorcana')", [], 'anon'), {code: '42501'});
 });

 await check('cards by ID keep order and deduplicate, and old text IDs resolve', async () => {
  const [mickeyId, songId] = [await idOf('1'), await idOf('2')];
  const cards = (await actor(bob, 'select public.catalog_cards_by_ids($1) data', [[songId, mickeyId, songId, randomId()]]))[0].data;
  assert.deepEqual(cards.map(c => c.id), [songId, mickeyId]);
  const pokemonId = (await one("select id from catalog.card where external_id='audit-1'")).id;
  const resolved = (await actor(bob, 'select public.catalog_resolve_aliases($1) data', [['lorcana:lorcanajson:en:1', 'audit-1', 'nope']]))[0].data;
  assert.deepEqual(resolved, {'lorcana:lorcanajson:en:1': mickeyId, 'audit-1': pokemonId});
  await assert.rejects(actor(null, 'select public.catalog_cards_by_ids($1)', [[mickeyId]], 'anon'), {code: '42501'});
 });

 await check('subjects and traits are listed with localised labels and per-language counts', async () => {
  const listed = (await actor(bob, "select public.catalog_subjects('lorcana') data"))[0].data;
  assert.deepEqual([listed.total, listed.subjects.map(s => [s.name, s.kind, s.cardCount])], [1, [['Mickey Mouse', 'character', 1]]]);
  assert.equal((await actor(bob, "select public.catalog_subjects('lorcana','en',null,'mic') data"))[0].data.total, 1);
  assert.equal((await actor(bob, "select public.catalog_subjects('lorcana','en','species') data"))[0].data.total, 0);
  const species = (await actor(bob, "select public.catalog_subjects('pokemon','en','species','25') data"))[0].data;
  assert.deepEqual([species.subjects[0].code, species.subjects[0].sortKey, species.subjects[0].cardCount], ['25', 25, 2]);
  const amber = await traitId('ink', 'amber'), subject = (await one("select id from catalog.subject where code='mickey-mouse'")).id;
  await admin.query("insert into catalog.trait_label(trait_id,language,label) values($1,'fr','Ambre')", [amber]);
  await admin.query("insert into catalog.subject_label(subject_id,language,name) values($1,'fr','Mickey Souris')", [subject]);
  const traits = async language => (await actor(bob, "select public.catalog_traits('lorcana',$1) data", [language]))[0].data;
  const ink = (await traits('en')).find(type => type.type === 'ink');
  assert.deepEqual([ink.traits.map(t => t.code), ink.traits.find(t => t.code === 'amber').label, ink.traits.find(t => t.code === 'amber').cardCount], [['amber', 'amethyst', 'emerald', 'ruby', 'sapphire', 'steel'], 'Amber', 1]);
  const french = (await traits('fr')).find(type => type.type === 'ink').traits.find(t => t.code === 'amber');
  assert.deepEqual([french.label, french.cardCount], ['Ambre', 0]);
  const frenchSubject = (await actor(bob, "select public.catalog_subjects('lorcana','fr') data"))[0].data.subjects[0];
  assert.deepEqual([frenchSubject.name, frenchSubject.cardCount], ['Mickey Souris', 0]);
  await assert.rejects(actor(bob, "select public.catalog_traits('lorcana','xx')"), /Unknown language/);
 });

 await check('catalog_info exposes set details for pickers', async () => {
  const sets = (await actor(bob, "select public.catalog_info('lorcana') data"))[0].data.sets;
  const first = sets.find(set => set.externalId === '1');
  assert.deepEqual([first.releaseDate, first.printedTotal, first.seriesName, first.cardCount], ['2023-09-01', 204, null, 2]);
 });

 await check('catalogue snapshots return everything a browser needs to cache and browse a game', async () => {
  const snapshot = (await actor(bob, "select public.catalog_snapshot('lorcana') data"))[0].data;
  const revision = (await one("select revision::int from catalog.dataset_revision where game_id='lorcana' and language='en'")).revision;
  assert.deepEqual([snapshot.game, snapshot.language, snapshot.revision, snapshot.cards.length], ['lorcana', 'en', revision, 2]);
  const mickeyCard = snapshot.cards.find(card => card.externalId === '1');
  assert.deepEqual({...mickeyCard, id: typeof mickeyCard.id}, {id: 'string', externalId: '1', name: 'Mickey Mouse - True Friend', setCode: '1', setName: 'The First Chapter', setExternalId: '1',
   releaseDate: '2023-09-01', number: '1', identifier: null, image: 'https://example.test/a.jpg', rarity: 'Common', rarityTier: 'common', ink: ['Amber', 'Steel'],
   franchise: ['Mickey & Friends'], kind: 'Character', subtypes: ['Hero', 'Storyborn'], finishes: ['normal', 'foil'], dreamborn: '1/1', sourceListed: true});
  const songCard = snapshot.cards.find(card => card.externalId === '2');
  assert.deepEqual([songCard.franchise, songCard.kind, songCard.subtypes, songCard.releaseDate], [[], 'Action', ['Song'], '2023-09-01']);
  const setId = (await one("select id from catalog.card_set where provider_id='lorcanajson' and external_id='1'")).id;
  assert.equal((await actor(bob, "select public.catalog_snapshot('lorcana','en',$1) data", [[setId]]))[0].data.cards.length, 2);
  assert.equal((await actor(bob, "select public.catalog_snapshot('lorcana','en',$1) data", [[randomUUID()]]))[0].data.cards.length, 0);
  assert.equal((await actor(bob, "select public.catalog_snapshot('lorcana','fr') data"))[0].data.cards.length, 0);
  await assert.rejects(actor(bob, "select public.catalog_snapshot('nope')"), /Unknown game/);
  await assert.rejects(actor(bob, "select public.catalog_snapshot('lorcana','xx')"), /Unknown language/);
  await assert.rejects(actor(null, "select public.catalog_snapshot('lorcana')", [], 'anon'), {code: '42501'});
 });

 await check('Pokémon index and provider-ID lookups give the existing screens their shapes, with rarity and card-type filters', async () => {
  const names = {1020: 'Testmon'};
  const raws = [
   {id: 'qa99-001', localId: '001', name: 'Testmon ex', category: 'Pokemon', rarity: 'Double rare', illustrator: 'A. Artist', image: 'https://assets.tcgdex.net/en/sv/qa99/001',
    types: ['Fire'], stage: 'Stage1', suffix: 'ex', dexId: [1020], variants: {holo: true}},
   {id: 'qa99-002', localId: '002', name: 'Potion', category: 'Trainer', trainerType: 'Item', rarity: 'Common', variants: {normal: true, reverse: true}},
   {id: 'qa99-003', localId: '003', name: 'Fire Energy', category: 'Energy', energyType: 'Normal', rarity: 'Common', variants: {normal: true}}];
  const setRaw = {id: 'qa99', name: 'QA Set', releaseDate: '2026-01-01', cardCount: {official: 3, total: 3}, serie: {id: 'sv', name: 'Scarlet & Violet'}, symbol: 'https://assets.tcgdex.net/univ/sv/qa99/symbol'};
  const ids = raws.map(card => card.id);
  await run(alice, raws.map(card => pokemonCatalogRecord(card, names)), ids, pokemonCatalogSet(setRaw, 'QA9', ids), 'pokemon', 'tcgdex', 'en');
  const raw = (await actor(bob, "select public.catalog_index('pokemon','en') data"))[0].data;
  assert.equal(raw.admin, false); assert.equal((await actor(alice, "select public.catalog_index('pokemon') data"))[0].data.admin, true);
  assert.equal(raw.revision >= 1, true); assert.equal(raw.cardCount >= 3, true);
  const index = pokemonIndexFromCatalog(raw), set = index.sets.find(candidate => candidate.id === 'qa99');
  assert.deepEqual([set.code, set.serieId, set.official, set.total, set.cardCount, typeof set.uuid], ['QA9', 'sv', 3, 3, 3, 'string']);
  assert.equal(index.species['1020'], 'Testmon');
  assert.equal(index.cardKinds.some(kind => kind.code === 'energy'), true);
  assert.equal(raw.rarities.find(rarity => rarity.label === 'Double rare').tier, 'premium');
  assert.equal(index.rarityTiers.some(tier => tier.code === 'premium'), true);
  assert.equal((await actor(bob, "select public.catalog_index('lorcana','fr') data"))[0].data.sets.length, 0);
  await assert.rejects(actor(bob, "select public.catalog_index('nope')"), /Unknown game/);
  await assert.rejects(actor(bob, "select public.catalog_index('pokemon','xx')"), /Unknown language/);
  await assert.rejects(actor(null, "select public.catalog_index('pokemon')", [], 'anon'), {code: '42501'});

  const byIds = (await actor(bob, "select public.catalog_cards_by_external_ids('pokemon','en',$1) data", [['qa99-003', 'nope', 'qa99-001', 'qa99-003']]))[0].data.map(pokemonCardFromCatalog);
  assert.deepEqual(byIds.map(card => card.id), ['qa99-003', 'qa99-001']);
  const [energy, testmon] = byIds;
  assert.deepEqual([testmon.dexIds, testmon.category, testmon.rarity, testmon.rarityTier, testmon.variants, testmon.setId, testmon.localId, testmon.illustrator],
   [[1020], 'Pokemon', 'Double rare', 'premium', {holo: true}, 'qa99', '001', 'A. Artist']);
  assert.deepEqual([energy.category, energy.dexIds, energy.rarity], ['Energy', [], 'Common']);
  assert.equal(testmon.image, 'https://assets.tcgdex.net/en/sv/qa99/001/low.webp');
  assert.deepEqual((await actor(bob, "select public.catalog_cards_by_external_ids('pokemon','fr',$1) data", [['qa99-001']]))[0].data, []);
  await assert.rejects(actor(null, "select public.catalog_cards_by_external_ids('pokemon','en',$1)", [['qa99-001']], 'anon'), {code: '42501'});

  const search = async query => {
   const {args, empty} = pokemonSearchArguments(query, index);
   if (empty) return {total: 0, cards: []};
   const keys = Object.keys(args), result = (await actor(bob, `select public.catalog_search(${keys.map((key, i) => `${key} := $${i + 1}`).join(', ')}) data`, keys.map(key => args[key])))[0].data;
   return {total: result.total, cards: result.cards.map(pokemonCardFromCatalog)};
  };
  const idsOf = async query => (await search({p_set_ids: ['qa99'], p_pokemon: '', p_number: '', ...query})).cards.map(card => card.id).sort();
  assert.deepEqual(await idsOf({}), ['qa99-001', 'qa99-002', 'qa99-003']);
  assert.deepEqual(await idsOf({p_pokemon: '1020'}), ['qa99-001']);
  assert.deepEqual(await idsOf({p_pokemon: 'testmon', p_number: '1'}), ['qa99-001']);
  assert.deepEqual(await idsOf({rarityTiers: ['premium']}), ['qa99-001']);
  assert.deepEqual(await idsOf({rarityTiers: ['common']}), ['qa99-002', 'qa99-003']);
  assert.deepEqual(await idsOf({cardKind: 'trainer'}), ['qa99-002']);
  assert.deepEqual(await idsOf({cardKind: 'energy', rarityTiers: ['common']}), ['qa99-003']);
  assert.deepEqual(await idsOf({cardKind: 'pokemon', rarityTiers: ['common']}), []);
  assert.deepEqual(await idsOf({p_set_ids: ['nope']}), []);
  assert.equal((await search({p_set_ids: ['qa99'], p_pokemon: '', p_number: ''})).total, 3);
 });
}

const randomId = () => randomUUID();
