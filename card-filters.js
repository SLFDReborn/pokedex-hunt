// Small type icons (Pokémon energy types, Lorcana inks) and the helpers the card filters share. The drawings are simple original symbols in the
// type's colour, not the official artwork. All HTML returned here is built from fixed values and escaped labels.
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const key = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');

// glyphs are drawn on a 24x24 grid in white on a coloured disc
const ENERGY = {
  grass: ['#5aa845', 'Grass', '<path d="M6 18C5 10 10 5 18 6c1 8-4 13-12 12z"/>'],
  fire: ['#e8532b', 'Fire', '<path d="M12 3c1 3.5 5 5 5 9.5a5 5 0 0 1-10 0c0-2 1-3.2 2-4.5.2 1.2.8 2 1.6 2.4C10 8 11 5.5 12 3z"/>'],
  water: ['#2f8fd8', 'Water', '<path d="M12 3c3.2 4.2 5.5 7 5.5 10a5.5 5.5 0 0 1-11 0c0-3 2.3-5.800 5.500-10z"/>'],
  lightning: ['#e0aa00', 'Lightning', '<path d="M13.500 2.500 6.500 13h4.200l-1.200 8.500L17.500 10.500h-4.300z"/>'],
  psychic: ['#a85ab5', 'Psychic', '<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 8.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7z" fill-rule="evenodd"/>'],
  fighting: ['#b7652e', 'Fighting', '<path d="M3.500 19 9 6l3.500 6L15 8l5.500 11z"/>'],
  darkness: ['#3c3f4c', 'Darkness', '<path d="M15.500 3a9 9 0 1 0 5.500 15.500A7.500 7.500 0 0 1 15.500 3z"/>'],
  metal: ['#8a98a6', 'Metal', '<path d="M12 2.500l8 4.500v10l-8 4.500-8-4.500V7zM12 8.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7z" fill-rule="evenodd"/>'],
  fairy: ['#e87fb5', 'Fairy', '<path d="M12 2.500l2 7.500 7.500 2-7.500 2-2 7.500-2-7.500-7.500-2 7.500-2z"/>'],
  dragon: ['#c0911c', 'Dragon', '<path d="M3 8l6 2.500L12 4l3 6.500L21 8l-3.500 9L12 21l-5.500-4z"/>'],
  colorless: ['#9aa1a8', 'Colorless', '<path d="M12 4.500a7.500 7.500 0 1 0 0 15 7.500 7.500 0 0 0 0-15zm0 3.500a4 4 0 1 1 0 8 4 4 0 0 1 0-8z" fill-rule="evenodd"/>']
};
const INK = {amber: ['#e9a800', 'Amber'], amethyst: ['#7b4fa0', 'Amethyst'], emerald: ['#2e9e5b', 'Emerald'], ruby: ['#c8283c', 'Ruby'], sapphire: ['#2b6cb0', 'Sapphire'], steel: ['#7d8a96', 'Steel']};
const GEM = '<path d="M12 3.500 19 12l-7 8.500L5 12z"/>';

export const ENERGY_TYPES = Object.entries(ENERGY).map(([code, [, label]]) => ({code, label}));
export const INK_TYPES = Object.entries(INK).map(([code, [, label]]) => ({code, label}));

const icon = (color, label, glyph) => `<span class="type-icon" style="--c:${color}" role="img" aria-label="${esc(label)}" title="${esc(label)}"><svg viewBox="0 0 24 24" aria-hidden="true">${glyph}</svg></span>`;
export function energyIcon(label) {
  const found = ENERGY[key(label)];
  return found ? icon(found[0], found[1], found[2]) : '';
}
export function inkIcon(label) {
  const found = INK[key(label)];
  return found ? icon(found[0], found[1], GEM) : '';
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
