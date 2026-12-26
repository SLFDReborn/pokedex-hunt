// Original publisher type symbols, stored locally for offline use.
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const key = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
const ENERGY = {grass:[30,212],fire:[217,142],water:[60,212],lightning:[150,212],psychic:[247,142],fighting:[90,212],darkness:[247,172],metal:[217,172],fairy:[120,212],dragon:[180,212],colorless:[0,212]};
const INKS = ['amber','amethyst','emerald','ruby','sapphire','steel'];
const labelOf = code => code[0].toUpperCase()+code.slice(1);
export const ENERGY_TYPES = Object.keys(ENERGY).map(code=>({code,label:labelOf(code)}));
export const INK_TYPES = INKS.map(code=>({code,label:labelOf(code)}));
export function energyIcon(label) {
  const code=key(label), pos=ENERGY[code];
  return pos ? `<span class="type-icon energy-icon" role="img" aria-label="${esc(labelOf(code))}" title="${esc(labelOf(code))}" style="background-position:-${pos[0]}px -${pos[1]}px"></span>` : '';
}
export function inkIcon(label) {
  const code=key(label);
  return INKS.includes(code) ? `<img class="type-icon ink-icon" src="./assets/types/lorcana-${code}.svg" alt="${esc(labelOf(code))}" aria-label="${esc(labelOf(code))}" title="${esc(labelOf(code))}">` : '';
}
export const iconRow = icons => { const html = icons.filter(Boolean).join(''); return html ? `<span class="type-icons">${html}</span>` : ''; };

// Energy types of a Pokémon card, from its catalogue traits (collection_search payload) or the `types` list of a saved card.
export function pokemonTypes(card) {
  if (Array.isArray(card?.types)) return card.types;
  return (card?.traits || []).filter(trait => trait.type === 'pokemon_type').map(trait => trait.label);
}
export const pokemonTypeIcons = card => iconRow(pokemonTypes(card).map(energyIcon));
export const inkIcons = inks => iconRow((Array.isArray(inks) ? inks : String(inks || '').split('-')).map(inkIcon));

// Rarity groups for Pokémon Hunt: the catalogue's tier, else a guess from the printed rarity name.
export const TIER_OPTIONS = [['common', 'Common'], ['uncommon', 'Uncommon'], ['rare', 'Rare'], ['premium', 'Premium rare'], ['secret', 'Secret rare'], ['promo', 'Promo'], ['unknown', 'Other']].map(([code, label]) => ({code, label}));
export function rarityTierOf(card) {
  if (card?.rarityTier && card.rarityTier !== 'unknown') return card.rarityTier;
  const name = String(card?.rarity || '').toLowerCase();
  if (name === 'common') return 'common';
  if (name === 'uncommon') return 'uncommon';
  if (name === 'rare' || name === 'rare holo' || name === 'holo rare') return 'rare';
  if (/promo/.test(name)) return 'promo';
  return card?.rarityTier || 'unknown';
}

// An empty selection means "no filter"; otherwise a card passes when it matches any of the selected values.
export const passesAny = (selected, values) => !selected?.size || values.some(value => selected.has(value));
export const energyCodesOf = card => pokemonTypes(card).map(key);
export const inkCodesOf = card => (Array.isArray(card?.ink) ? card.ink : String(card?.color || '').split('-')).map(key).filter(Boolean);
