// Splits groups of printings into groups of printings with the SAME ART. Pure logic (no network, no images), so it is unit tested; the image
// comparison itself lives in scripts/build-variant-links.mjs and scripts/art-fingerprint.py.
//
// similarity(a, b) → correlation of the two illustrations, 1 for the same drawing. Pairs at or above `same` are the same art, pairs below
// `different` are different art, and everything in between needs a person (it is listed for review and kept apart until decided).
// overrides: {same: [[idA, idB], …], different: [[idA, idB], …]} are human decisions and always win.
export const SAME_ART = 0.9, DIFFERENT_ART = 0.5;

const key = (a, b) => (String(a) < String(b) ? `${a}|${b}` : `${b}|${a}`);

export function splitByArt(ids, similarity, {same = SAME_ART, different = DIFFERENT_ART, overrides = {}} = {}) {
  const forcedSame = new Set((overrides.same || []).map(([a, b]) => key(a, b))), forcedDifferent = new Set((overrides.different || []).map(([a, b]) => key(a, b)));
  const members = ids.map(String), parent = new Map(members.map(id => [id, id]));
  const find = id => { while (parent.get(id) !== id) { parent.set(id, parent.get(parent.get(id))); id = parent.get(id); } return id; };
  const sims = new Map();
  for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) sims.set(key(members[i], members[j]), similarity(members[i], members[j]));
  const decided = (a, b) => forcedDifferent.has(key(a, b)) ? 'different' : forcedSame.has(key(a, b)) ? 'same' : null;
  // Join by decision or by high similarity, but never across a human "different".
  const clusterOf = id => members.filter(other => find(other) === find(id));
  const blocked = (a, b) => clusterOf(a).some(x => clusterOf(b).some(y => forcedDifferent.has(key(x, y))));
  for (const [a, b] of [...sims.keys()].map(pair => pair.split('|')).sort((p, q) => (decided(q[0], q[1]) === 'same') - (decided(p[0], p[1]) === 'same') || sims.get(key(q[0], q[1])) - sims.get(key(p[0], p[1])))) {
    const verdict = decided(a, b);
    if (verdict === 'different' || find(a) === find(b)) continue;
    if (verdict === 'same' || sims.get(key(a, b)) >= same) { if (!blocked(a, b)) parent.set(find(a), find(b)); }
  }
  const clusters = [...new Set(members.map(find))].map(root => members.filter(id => find(id) === root));
  // Two clusters that are not the same art but resemble each other (best pair) are a question for a person.
  const review = [];
  const bestPair = (left, right) => {
    let best = null;
    for (const a of left) for (const b of right) {
      if (decided(a, b) === 'different') return null;
      const value = sims.get(key(a, b));
      if (!best || value > best.similarity) best = {a, b, similarity: value};
    }
    return best;
  };
  for (let i = 0; i < clusters.length; i++) for (let j = i + 1; j < clusters.length; j++) {
    const best = bestPair(clusters[i], clusters[j]);
    if (best && best.similarity >= different) review.push({a: best.a, b: best.b, similarity: Math.round(best.similarity * 1000) / 1000});
  }
  return {clusters, review};
}

// Normalised 0-1 correlation of two equally long fingerprints (arrays of numbers with mean 0 and deviation 1).
export function correlation(a, b) {
  if (!a || !b || a.length !== b.length || !a.length) return 0;
  let total = 0;
  for (let i = 0; i < a.length; i++) total += a[i] * b[i];
  return total / a.length;
}

export const VARIANT_GROUPS_FORMAT = 'tcg-hunt-variant-groups';

// The groups file written by build-variant-links.mjs. Returns its groups, limited to ids the plan knows, as arrays of at least two ids.
export function validateVariantGroups(value, knownIds = null) {
  if (value?.format !== VARIANT_GROUPS_FORMAT || value.version !== 1 || !Array.isArray(value.groups)) throw Error('This is not a TCG Hunt variant groups file.');
  const seen = new Set(), groups = [];
  for (const group of value.groups) {
    if (!Array.isArray(group)) throw Error('The variant groups file is invalid.');
    const ids = group.map(String).filter(id => !knownIds || knownIds.has(id));
    for (const id of ids) { if (seen.has(id)) throw Error(`Card ${id} is in two variant groups.`); seen.add(id); }
    if (ids.length > 1) groups.push(ids);
  }
  return groups;
}
