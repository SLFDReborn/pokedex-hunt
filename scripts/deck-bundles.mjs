// The Gateway product is sold as two starter decks plus four reward packs that upgrade them. LorcanaJSON lists all six as decks;
// the app shows the two decks, each with the reward-pack cards that share its inks (the packs hold cards of all four inks).
export function bundleGateway(decks, inkOf) {
  const isReward = deck => deck.type === 'Gateway' && /^Reward Pack/i.test(deck.name);
  const rewards = decks.filter(isReward), starters = decks.filter(deck => deck.type === 'Gateway' && !isReward(deck));
  if (!rewards.length || !starters.length) return decks;
  const entries = new Map(starters.map(deck => [deck.code, new Map(deck.entries.map(entry => [`${entry.externalId}|${entry.finish}`, {...entry}]))]));
  for (const reward of rewards) {
    for (const entry of reward.entries) {
      const inks = String(inkOf(entry) || '').split('-').filter(Boolean);
      const target = starters.find(deck => inks.length && inks.every(ink => deck.colors.includes(ink)));
      if (!target) throw Error(`Reward pack card ${reward.code}/${entry.externalId} (${inks.join('/') || 'no ink'}) fits no Gateway starter deck.`);
      const key = `${entry.externalId}|${entry.finish}`, rows = entries.get(target.code), have = rows.get(key);
      if (have) have.quantity += entry.quantity; else rows.set(key, {...entry});
    }
  }
  return decks.filter(deck => !isReward(deck)).map(deck => entries.has(deck.code)
    ? {...deck, includes: rewards.map(reward => ({code: reward.code, name: reward.name, source: reward.source})), entries: [...entries.get(deck.code).values()]}
    : deck);
}
