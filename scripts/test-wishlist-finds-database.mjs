import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Exercises migration 020. Runs after the wants tests, which publish the 'w1'..'w4' Lorcana test cards and their subjects.
export async function testWishlistFinds({admin, actor, check, alice, bob, claire, outsider}) {
 const one = async (sql, args = []) => (await admin.query(sql, args)).rows[0];
 const call = async (user, sql, args = []) => (await actor(user, sql, args))[0].d;
 const cardId = async external => (await one("select id from catalog.card where provider_id='lorcanajson' and external_id=$1", [external])).id;
 const [w1, w3] = [await cardId('w1'), await cardId('w3')];
 const tmickey = (await one("select id from catalog.subject where kind='character' and code='tmickey'")).id;
 const setWant = (user, list, t, mode, expected) => call(user, 'select public.wishlist_set_want($1,$2,$3,$4,$5) d', [list, JSON.stringify(t), mode, expected, randomUUID()]);
 const adjust = (user, list, t, delta, mode) => call(user, 'select public.wishlist_adjust_want($1,$2,$3,$4,$5) d', [list, JSON.stringify(t), delta, mode, randomUUID()]);
 const submit = (user, id, list, card, want, note = 'Found one') => call(user, 'select public.wishlist_submit_find($1,$2,$3,$4,$5) d', [id, list, card, want, note]);
 const review = (user, id, decision, feedback = '') => call(user, 'select public.wishlist_review_find($1,$2,$3) d', [id, decision, feedback]);
 const inbox = user => call(user, 'select public.wishlist_find_inbox() d');
 const wantRow = id => one('select mode, quantity, version, quantity_version from wishlist.want where id=$1', [id]);

 const list = (await call(alice, "select public.wishlist_create('Finds','FND') d")).id;
 await call(alice, "select public.wishlist_invite($1,'claire@example.test','owner')", [list]);
 await call(alice, "select public.wishlist_invite($1,'bob@example.test','viewer')", [list]);
 const collection = (await call(alice, "select public.collection_create('Finds cards') d")).id;
 await call(alice, 'select public.wishlist_set_collection($1,$2) d', [list, collection]);
 const cardWant = await setWant(alice, list, {kind: 'card', id: w3}, 'need', 0);
 await adjust(alice, list, {kind: 'card', id: w3}, 1, null);
 const subjectWant = await setWant(alice, list, {kind: 'subject', id: tmickey}, 'upgrade', 0);
 const collectWant = await setWant(alice, list, {kind: 'subject', id: (await one("select id from catalog.subject where kind='character' and code='telsa'")).id}, 'collect', 0);
 const closed = await setWant(alice, list, {kind: 'card', id: await cardId('w2')}, 'need', 0);
 await setWant(alice, list, {kind: 'card', id: await cardId('w2')}, null, 1);

 await check('finds validate the sender, the want and the card, and submissions are idempotent', async () => {
  const id = randomUUID();
  await assert.rejects(submit(alice, id, list, w3, cardWant.id), {code: '42501'});
  await assert.rejects(submit(outsider, id, list, w3, cardWant.id), {code: '42501'});
  await assert.rejects(actor(null, 'select public.wishlist_submit_find($1,$2,$3,$4)', [id, list, w3, cardWant.id], 'anon'), {code: '42501'});
  await assert.rejects(submit(bob, id, list, w1, cardWant.id), /does not match the want/);
  await assert.rejects(submit(bob, id, list, w3, subjectWant.id), /does not match the selected subject/);
  await assert.rejects(submit(bob, id, list, w1, collectWant.id), /need and upgrade/);
  await assert.rejects(submit(bob, id, list, w3, closed.id), /no longer wanted/);
  await assert.rejects(submit(bob, id, list, w3, randomUUID()), /no longer wanted/);
  await assert.rejects(submit(bob, id, list, w3, cardWant.id, 'x'.repeat(1001)), /Invalid find details/);

  assert.deepEqual(await submit(bob, id, list, w3, cardWant.id), {id, status: 'pending', duplicate: false});
  assert.deepEqual(await submit(bob, id, list, w3, cardWant.id), {id, status: 'pending', duplicate: true});
  await assert.rejects(submit(bob, id, list, w1, subjectWant.id), {code: '23000'});
  assert.deepEqual(await submit(bob, randomUUID(), list, w3, cardWant.id), {id, status: 'pending', duplicate: true});
  assert.equal((await one("select count(*)::int n from wishlist.find where list_id=$1 and status='pending'", [list])).n, 1);
  const mickeyFind = await submit(bob, randomUUID(), list, w1, subjectWant.id, 'Mickey!');
  assert.deepEqual([mickeyFind.status, mickeyFind.duplicate], ['pending', false]);
 });

 await check('owners see pending finds, viewers see feedback, and nobody else sees either', async () => {
  const owners = await inbox(alice);
  assert.deepEqual([owners.pendingCount, owners.feedbackCount], [2, 0]);
  const elsa = owners.items.find(i => i.cardName === 'Elsa A'), mickey = owners.items.find(i => i.cardName === 'Mickey A');
  assert.deepEqual([elsa.finderName, elsa.targetLabel, elsa.setName, elsa.number, elsa.listName, elsa.marker, elsa.note, elsa.kind],
   ['bob', 'Exact card · Any finish', 'Want test set', 'w3', 'Finds', 'FND', 'Found one', 'received']);
  assert.deepEqual([mickey.targetLabel, mickey.note], ['tmickey', 'Mickey!']);
  assert.deepEqual((await inbox(claire)).items.map(i => i.id).sort(), owners.items.map(i => i.id).sort());
  assert.deepEqual([(await inbox(bob)).pendingCount, (await inbox(outsider)).items.length], [0, 0]);
 });

 await check('reviews are owner-only, lower the want once, tombstone at zero and survive races', async () => {
  const items = (await inbox(alice)).items;
  const elsa = items.find(i => i.cardName === 'Elsa A'), mickey = items.find(i => i.cardName === 'Mickey A');
  await assert.rejects(review(bob, elsa.id, 'accepted'), {code: '42501'});
  await assert.rejects(review(outsider, elsa.id, 'accepted'), {code: '42501'});
  await assert.rejects(review(alice, elsa.id, 'maybe'), /Invalid review/);
  await assert.rejects(review(alice, randomUUID(), 'accepted'), {code: '42501'});
  const before = await wantRow(cardWant.id);
  assert.deepEqual([before.mode, before.quantity], ['need', 2]);

  // Two owners accept the same find at once: one decision wins and the want is lowered a single time.
  const race = await Promise.all([review(alice, elsa.id, 'accepted', 'Thanks'), review(claire, elsa.id, 'accepted', 'Thanks')]);
  assert.deepEqual(race.map(r => r.alreadyReviewed).sort(), [false, true]);
  assert(race.every(r => r.status === 'accepted' && r.remaining === 1));
  const after = await wantRow(cardWant.id);
  assert.deepEqual([after.quantity, after.mode, Number(after.quantity_version), Number(after.version)], [1, 'need', Number(before.quantity_version) + 1, Number(before.version)]);
  assert.equal((await review(alice, elsa.id, 'declined')).alreadyReviewed, true);

  // Accepting the last copy clears the want with a new version; a declined find leaves everything alone.
  const subjectBefore = await wantRow(subjectWant.id);
  const mickeyDecision = await review(claire, mickey.id, 'declined', 'Already have it');
  assert.deepEqual([mickeyDecision.status, mickeyDecision.remaining ?? null], ['declined', null]);
  assert.deepEqual(await wantRow(subjectWant.id), subjectBefore);
  const second = randomUUID();
  await submit(bob, second, list, w3, cardWant.id, 'Another');
  assert.equal((await review(alice, second, 'accepted')).remaining, 0);
  const cleared = await wantRow(cardWant.id);
  assert.deepEqual([cleared.mode, cleared.quantity, Number(cleared.version)], [null, 0, Number(after.version) + 1]);

  // A find for a want that is gone can only be declined, and nothing changes.
  const third = randomUUID();
  await setWant(alice, list, {kind: 'card', id: w3}, 'upgrade', Number(cleared.version));
  await submit(bob, third, list, w3, cardWant.id);
  await adjust(alice, list, {kind: 'card', id: w3}, -1, null);
  await assert.rejects(review(alice, third, 'accepted'), /already collected or removed/);
  assert.equal((await one('select status from wishlist.find where id=$1', [third])).status, 'pending');
  assert.equal((await review(alice, third, 'declined')).status, 'declined');
 });

 await check('senders read feedback once and only they can mark it read', async () => {
  const feedback = await inbox(bob);
  assert.deepEqual([feedback.pendingCount, feedback.feedbackCount], [0, 4]);
  const accepted = feedback.items.find(i => i.status === 'accepted' && i.feedback === 'Thanks');
  assert.deepEqual([accepted.kind, accepted.cardName, ['alice', 'claire'].includes(accepted.reviewerName), accepted.remaining], ['feedback', 'Elsa A', true, 1]);
  await assert.rejects(call(alice, 'select public.wishlist_read_find_feedback($1)', [accepted.id]), /no longer available/);
  await assert.rejects(call(outsider, 'select public.wishlist_read_find_feedback($1)', [accepted.id]), /no longer available/);
  await call(bob, 'select public.wishlist_read_find_feedback($1)', [accepted.id]);
  await call(bob, 'select public.wishlist_read_find_feedback($1)', [accepted.id]);
  assert.equal((await inbox(bob)).feedbackCount, 3);
  await assert.rejects(call(bob, 'select public.wishlist_read_find_feedback($1)', [randomUUID()]), /no longer available/);
  // Losing access hides feedback; removing the sender's membership keeps the finds but not the inbox entries.
  await call(alice, 'select public.wishlist_remove_member($1,$2)', [list, bob]);
  assert.equal((await inbox(bob)).feedbackCount, 0);
 });
}
