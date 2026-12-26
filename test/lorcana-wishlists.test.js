import test from 'node:test';
import assert from 'node:assert/strict';
import {markerFor, normalizeWant, groupWants, saveWant, loadLists, loadList, createList, matchCards, flattenTraits, modesFor, wantKey, wantTarget, groupHuntRows, huntRows, normalizeList, normalizeHuntCard, setListVariants} from '../lorcana-wishlists.js';

const ID = '11111111-1111-4111-8111-111111111111', SET = '22222222-2222-4222-8222-222222222222';
const want = (extra = {}) => ({id: 'w', kind: 'card', mode: 'need', cardId: ID, finish: null, quantity: 1, version: 1, label: 'Elsa', detail: '1 · 42', image: 'https://x.test/a.jpg', ...extra});

test('markers come from the first letters of the name and fall back to LST', () => {
  assert.equal(markerFor('Elsa binder'), 'EB');
  assert.equal(markerFor('Ruby Sapphire deck list'), 'RSD');
  assert.equal(markerFor('Élan 2'), 'E');
  assert.equal(markerFor('123'), 'LST');
});

test('wants normalise their target, version and display text, and group by active mode', () => {
  const card = normalizeWant(want({version: '4', quantity: '2'}));
  assert.deepEqual([card.targetId, card.version, card.quantity, card.label], [ID, 4, 2, 'Elsa']);
  assert.deepEqual(wantTarget(card), {kind: 'card', id: ID, finish: null});
  assert.equal(normalizeWant({kind: 'trait', traitId: 7, mode: 'collect'}).targetId, '7');
  assert.equal(normalizeWant({kind: 'set', setId: SET}).targetId, SET);
  const wants = [want({id: '1', label: 'Zed'}), want({id: '2', label: 'Anna', cardId: 'b'}), want({id: '3', mode: 'collect', kind: 'set', cardId: null, setId: SET, label: 'Set'}), want({id: '4', mode: null, quantity: 0})].map(normalizeWant);
  const groups = groupWants(wants);
  assert.deepEqual(groups.map(group => [group.mode, group.wants.map(w => w.label)]), [['need', ['Anna', 'Zed']], ['collect', ['Set']]]);
  assert.deepEqual([modesFor('card'), modesFor('subject'), modesFor('set'), modesFor('trait'), modesFor('x')], [['need', 'upgrade'], ['need', 'upgrade', 'collect'], ['collect'], ['collect'], []]);
});

test('saving a want creates it at version 0, updates it at its version and adjusts the quantity once', async () => {
  const calls = [];
  const rpc = async (name, args) => { calls.push([name, args]); return name === 'wishlist_set_want' ? want({mode: args.p_mode, version: args.p_expected_version + 1, quantity: args.p_mode === 'collect' ? 0 : 1}) : want({mode: args.p_revive_mode, quantity: 3}); };
  const list = {id: 'L', wants: [normalizeWant(want({id: 'old', version: 5, finish: 'foil'}))]};
  await saveWant(rpc, list, {kind: 'card', id: ID, finish: null}, 'upgrade', 3);
  assert.deepEqual(calls.map(call => call[0]), ['wishlist_set_want', 'wishlist_adjust_want']);
  assert.equal(calls[0][1].p_expected_version, 0);
  assert.deepEqual([calls[1][1].p_quantity_delta, calls[1][1].p_revive_mode], [2, 'upgrade']);
  calls.length = 0;
  await saveWant(rpc, list, {kind: 'card', id: ID, finish: 'foil'}, 'need', 1);
  assert.deepEqual([calls.length, calls[0][1].p_expected_version], [1, 5]);
  calls.length = 0;
  await saveWant(rpc, list, {kind: 'set', id: SET, finish: null}, 'collect', 9);
  assert.equal(calls.length, 1);
  assert.equal(wantKey('card', ID, 'foil'), `card|${ID}|foil`);
});

test('lists load after pending invitations are claimed, only for Lorcana, and a list loads with its wants', async () => {
  const calls = [];
  const rpc = async (name, args) => {
    calls.push(name);
    if (name === 'wishlist_list_mine') { assert.deepEqual(args, {p_game: 'lorcana'}); return [{id: 'a', name: 'A', marker: 'A', permission: 'owner', collectionId: null, gameId: 'lorcana'}]; }
    if (name === 'wishlist_get') return {id: 'a', name: 'A', marker: 'A', permission: 'viewer', collectionId: 'c', gameId: 'lorcana', wants: [want()]};
    if (name === 'accounts_claim_invites') throw Error('offline hiccup');
    return {id: 'n', name: args.p_name, marker: args.p_marker, permission: 'owner', collectionId: args.p_collection_id, gameId: args.p_game};
  };
  assert.deepEqual((await loadLists(rpc)).map(list => list.id), ['a']);
  assert.deepEqual(calls, ['accounts_claim_invites', 'wishlist_list_mine']);
  const list = await loadList(rpc, 'a');
  assert.deepEqual([list.permission, list.collectionId, list.wants.length], ['viewer', 'c', 1]);
  const created = await createList(rpc, {name: 'Elsa binder', collectionId: 'c'});
  assert.deepEqual([created.marker, created.collectionId, created.gameId], ['EB', 'c', 'lorcana']);
});

test('card search matches every word across name, number, set and ink, skips retired cards and stops at the limit', () => {
  const card = (id, name, extra = {}) => ({id, name, number: id, identifier: `${id}/204`, setName: 'The First Chapter', setCode: '1', color: 'Amber', sourceListed: true, ...extra});
  const catalogue = {cards: [card('1', 'Elsa - Snow Queen', {color: 'Sapphire'}), card('2', 'Elsa - Spirit of Winter', {color: 'Sapphire', sourceListed: false}), card('3', 'Anna'), card('4', 'Elsa - Gift of Winter', {color: 'Amber'})]};
  assert.deepEqual(matchCards(catalogue, 'elsa sapphire').map(c => c.id), ['1']);
  assert.deepEqual(matchCards(catalogue, 'elsa').map(c => c.id), ['1', '4']);
  assert.deepEqual(matchCards(catalogue, 'elsa', 1).map(c => c.id), ['1']);
  assert.deepEqual(matchCards(catalogue, '   '), []);
  assert.deepEqual(flattenTraits([{type: 'ink', label: 'Ink', traits: [{id: 5, label: 'Ruby'}]}, {type: 'rule_box', label: 'Rule', traits: [{id: 6, label: 'x'}]}]), [{id: '5', label: 'Ink: Ruby', type: 'ink', image: null}]);
});

test('lists know whether printings with the same art count as one, and Hunt groups them',async()=>{
 assert.equal(normalizeList({id:'1',name:'A',marker:'A',permission:'owner'}).variants,'grouped');
 assert.equal(normalizeList({id:'1',name:'A',marker:'A',permission:'owner',variants:'all'}).variants,'all');
 assert.equal(normalizeList({id:'1',name:'A',marker:'A',permission:'owner',variants:'other'}).variants,'grouped');
 const calls=[];await setListVariants(async(name,args)=>{calls.push([name,args]);return {};},'L','all');
 assert.deepEqual(calls,[['wishlist_set_variants',{p_list_id:'L',p_variants:'all'}]]);
 const card=(id,familyId)=>normalizeHuntCard({id,familyId,name:id,setCode:'1',collectorNumber:'1',attributes:{identifier:'1/204'}});
 assert.equal(card('x','f').familyId,'f');assert.equal(card('x').familyId,null);assert.equal(card('x').identifier,'1/204');
 const rows=[{card:card('a','f'),matches:[1]},{card:card('b',null),matches:[2]},{card:card('c','f'),matches:[3]}];
 const groups=groupHuntRows(rows);
 assert.deepEqual(groups.map(g=>[g.card.id,g.blocks.map(b=>b.card.id)]),[['a',['a','c']],['b',['b']]]);
});
test('Hunt can be limited to inks and rarities; a card passes with any selected value',()=>{
 const card=(id,ink,rarity)=>({id,name:id,setCode:'1',setName:'S',number:id,ink,rarity});
 const hunt={cards:new Map([['a',card('a',['Amber'],'Rare')],['b',card('b',['Ruby','Steel'],'Common')],['c',card('c',['Steel'],'Rare')]]),matches:['a','b','c'].map(cardId=>({cardId,mode:'need'}))};
 const ids=options=>huntRows(hunt,options).map(row=>row.card.id);
 assert.deepEqual(ids({}),['a','b','c']);
 assert.deepEqual(ids({inks:new Set(['Steel'])}),['b','c']);
 assert.deepEqual(ids({inks:new Set(['Steel','Amber']),rarities:new Set(['Rare'])}),['a','c']);
 assert.deepEqual(ids({rarities:new Set(['Legendary'])}),[]);
 assert.deepEqual(ids({inks:new Set()}),['a','b','c']);
});