import {cardInfo} from './card-tile.js?v=0.28.0';
import {copiesText} from './card-detail.js?v=0.28.0';
import {pokemonTypeIcons} from './card-filters.js?v=0.28.0';
import {ownedCopies} from './pokemon-collection-core.js?v=0.28.0';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

// The tile of a Pokémon card on the Database and Collection tabs, on a species page and on a deck page. Opening and editing go through the
// card popup, so a tile only needs data-card. `ownedText` replaces the "N copies owned" line (a deck says "2 of 4 owned").
export function pokemonCardTile(card, {multiLanguage = false, ownedText = null, badges = ''} = {}) {
  const copies = ownedCopies(card), line = ownedText ?? copiesText(copies), language = multiLanguage ? `<span class="lang-badge">${esc(card.language.toUpperCase())}</span>` : '';
  return `<article class="card browse-card ${copies ? 'owned' : 'unowned'}" data-card="${esc(card.uuid)}" role="button" tabindex="0" aria-label="${esc(card.name)}, ${esc(card.setName)} ${esc(card.number)}. ${esc(line)}"><div class="card-art">${card.image ? `<img src="${esc(card.image)}" alt="" loading="lazy" decoding="async">` : '<div class="card-preview">No image available</div>'}${language || badges ? `<span class="card-badges">${language}${badges}</span>` : ''}</div><h3>${esc(card.name)}</h3>${cardInfo(card)}<div class="card-foot"><span class="owned-line">${esc(line)}</span>${pokemonTypeIcons(card)}</div></article>`;
}
