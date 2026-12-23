import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {PACK_PROVIDER, packCardRecord, packSetRecord, buildPack, buildDexPack} from '../catalog-pack.js';
import {pokemonIndexFromCatalog, pokemonCardFromCatalog} from '../catalog-pokemon-read.js';

// Exercises migration 030: a pack set is imported under its own provider in a language TCGdex also has, with Japanese rarities and set aliases.
export async function testCatalogPack({admin, actor, check, alice, bob}) {
 const raw = (id, number, name, rarity, extra = {}) => ({jp_id: id, name, number, set_total: '069', rarity, card_type: 'Pokémon', types_en: ['Grass'], pokedex_number: 1, img: `https://example.test/${id}.jpg`, author: ['Artist'], ...extra});
 const pack = buildPack({language: 'ja', generatedOn: '2026-01-01T00:00:00Z', names: new Map([['xy5t', 'Tidal Storm']]), folders: [
  {folder: 'XY5-Bt', cards: [raw(1, '001', 'フシギダネ', 'rare_c_c'), raw(2, '002', 'フシギソウ', 'rare_sr_c'), raw(3, '003', 'ミズゴロウ', null, {card_type: 'グッズ', pokedex_number: null})]}]});
 const set = pack.sets[0], ids = set.cards.map(card => card.externalId);
 const names = {1: 'Bulbasaur'};
 const run = (user, p = set) => actor(user, 'select public.catalog_import_set($1,$2,$3,$4,$5,$6) data', ['pokemon', PACK_PROVIDER, 'ja', JSON.stringify(packSetRecord(p)), JSON.stringify(p.cards.map(card => packCardRecord(card, names, 'ja'))), p.cards.map(card => card.externalId)]).then(rows => rows[0].data);
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];

 await check('a catalogue pack imports under its own provider, with Japanese rarities, kinds, aliases and its set name', async () => {
  await assert.rejects(run(bob), {code: '42501'});
  const result = await run(alice);
  assert.deepEqual([result.added, result.updated], [3, 0]);
  const stored = await one("select s.provider_id, s.name, s.attributes, s.printed_total from catalog.card_set s where s.external_id = 'XY5-Bt' and s.language = 'ja'");
  assert.deepEqual([stored.provider_id, stored.name, stored.attributes.aliases, stored.printed_total], [PACK_PROVIDER, 'Tidal Storm', ['xy5t'], 69]);
  const cards = (await admin.query("select c.external_id, c.collector_number, c.attributes, r.label, r.tier from catalog.card c left join catalog.rarity r on r.id = c.rarity_id where c.provider_id = $1 order by c.external_id", [PACK_PROVIDER])).rows;
  assert.deepEqual(cards.map(c => [c.external_id, c.collector_number, c.label, c.tier, c.attributes.setTotal]), [['XY5-Bt:1', '001', 'C', 'common', '69'], ['XY5-Bt:2', '002', 'SR', 'premium', '69'], ['XY5-Bt:3', '003', null, null, '69']]);
  assert.equal((await one("select count(*)::int n from catalog.rarity where game_id = 'pokemon' and reviewed = false and label in ('C','SR')")).n, 0);
  const kinds = (await admin.query("select c.external_id, t.code from catalog.card c join catalog.card_trait ct on ct.card_id = c.id join catalog.trait t on t.id = ct.trait_id join catalog.trait_type tt on tt.id = t.trait_type_id where tt.code in ('card_kind','trainer_kind') and c.provider_id = $1 order by 1, 2", [PACK_PROVIDER])).rows;
  assert.deepEqual(kinds.map(k => [k.external_id, k.code]), [['XY5-Bt:1', 'pokemon'], ['XY5-Bt:2', 'pokemon'], ['XY5-Bt:3', 'item'], ['XY5-Bt:3', 'trainer']]);
 });

 await check('re-importing a pack set updates it in place, and the index tells each set\'s provider and aliases to the matcher', async () => {
  const again = await run(alice, {...set, cards: set.cards.map(card => ({...card, name: card.name + '!'}))});
  assert.deepEqual([again.added, again.updated], [0, 3]);
  const raw = (await actor(bob, "select public.catalog_index('pokemon','ja') data"))[0].data;
  const index = pokemonIndexFromCatalog(raw), found = index.sets.find(s => s.id === 'XY5-Bt');
  assert.deepEqual([found.providerId, found.aliases, found.name], [PACK_PROVIDER, ['xy5t'], 'Tidal Storm']);
  assert(index.rarityTiers.some(t => t.code === 'premium'));
  // The same IDs may exist in English under TCGdex without colliding.
  assert.equal((await one("select count(*)::int n from catalog.card where language = 'en' and provider_id = $1", [PACK_PROVIDER])).n, 0);
 });

 await check('pack cards are found by number and printed total, and their language filters collections', async () => {
  const found = (await actor(bob, "select public.catalog_search('pokemon','ja','',null,'2') data"))[0].data;
  assert.deepEqual(found.cards.map(c => [c.externalId, c.language]), [['XY5-Bt:2', 'ja']]);
  const card = pokemonCardFromCatalog(found.cards[0]);
  assert.deepEqual([card.printedTotal, card.language, card.rarity], ['69', 'ja', 'SR']);
  const {d: col} = (await actor(bob, 'select public.collection_create($1) d', ['Japanese']))[0];
  await actor(bob, 'select public.collection_adjust_item($1,$2,$3,$4,$5)', [col.id, found.cards[0].id, 'holo', 2, randomUUID()]);
  const mine = (await actor(bob, "select public.collection_search($1,'pokemon','ja','owned') d", [col.id]))[0].d;
  assert.deepEqual([mine.cards.length, mine.cards[0].owned, mine.summary], [1, {holo: 2}, {copies: 2, cards: 1}]);
  assert.equal((await actor(bob, "select public.collection_search($1,'pokemon','en','owned') d", [col.id]))[0].d.cards.length, 0);
 });

 await check('a DexTCG-built set imports under its own provider in any language, reuses English rarities and is found again by its code and number', async () => {
  const dex = buildDexPack({language: 'zh-cn', rows: [
   {language: 'zh-cn', set: 'Gem Pack Vol. 6', id: 'scn_gem6-1', number: '1/80', name: 'Exeggcute', rarity: 'Rare'},
   {language: 'zh-cn', set: 'Gem Pack Vol. 6', id: 'scn_gem6-2', number: '2/80', name: 'Volbeat', rarity: 'No Rarity'}]});
  const dset = dex.sets[0];
  const result = (await actor(alice, 'select public.catalog_import_set($1,$2,$3,$4,$5,$6) data', ['pokemon', 'dextcg', 'zh-cn', JSON.stringify(packSetRecord(dset)), JSON.stringify(dset.cards.map(card => packCardRecord(card, {}, 'zh-cn', 'dextcg'))), dset.cards.map(card => card.externalId)]))[0].data;
  assert.deepEqual([result.added, result.updated], [2, 0]);
  const cards = (await admin.query("select c.external_id, c.collector_number, r.label, c.attributes from catalog.card c left join catalog.rarity r on r.id = c.rarity_id where c.provider_id = 'dextcg' order by 1")).rows;
  assert.deepEqual(cards.map(c => [c.external_id, c.collector_number, c.label, c.attributes.setTotal]), [['scn_gem6-1', '1', 'Rare', '80'], ['scn_gem6-2', '2', null, '80']]);
  const index = pokemonIndexFromCatalog((await actor(bob, "select public.catalog_index('pokemon','zh-cn') data"))[0].data);
  assert.deepEqual([index.sets[0].id, index.sets[0].providerId, index.sets[0].aliases, index.sets[0].name], ['dex:zh-cn:gem6', 'dextcg', ['gem6'], 'Gem Pack Vol. 6']);
  assert.deepEqual((await actor(bob, "select public.catalog_search('pokemon','zh-cn','volbeat') data"))[0].data.cards.map(c => c.externalId), ['scn_gem6-2']);
 });
}