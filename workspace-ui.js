import {normalizeImage} from './model.js?v=0.28.0';

// Small rendering helpers shared by the workspace screens (binders, decks' reservations, wishlist).
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const FINISH = {normal: 'Normal', foil: 'Foil', holo: 'Holo', reverse: 'Reverse holo', first_edition: 'First edition', w_promo: 'W promo'};
export const finishText = code => FINISH[code] || String(code || '').replace(/[-_]/g, ' ').replace(/^./, c => c.toUpperCase());
export const image = url => { const safe = normalizeImage(url); return safe ? `<img src="${esc(safe)}" alt="" loading="lazy" decoding="async">` : '<span class="slot-blank-art"></span>'; };
export const bar = (percent, label) => `<div class="deck-progress" role="img" aria-label="${esc(label)}"><span style="width:${Math.max(0, Math.min(100, percent))}%"></span></div>`;

// A modal the screen owns; its content is replaced as a whole.
export function makeDialog(className, label) {
  const dialog = document.createElement('dialog');
  dialog.className = `search-dialog ${className}`;
  dialog.setAttribute('aria-label', label);
  document.body.append(dialog);
  return dialog;
}
export const closeButton = '<button class="secondary" type="button" data-ws-close aria-label="Close">✕</button>';
export function wireClose(dialog) { dialog.addEventListener('click', event => { if (event.target.closest?.('[data-ws-close]')) dialog.close(); }); }

// Names of cards by id, fetched in chunks and remembered, for screens that only receive ids (a suggested fill).
export async function cardNames(rpc, ids, cache) {
  const missing = [...new Set(ids)].filter(id => !cache.has(id));
  for (let at = 0; at < missing.length; at += 500) {
    const rows = await rpc('catalog_cards_by_ids', {p_ids: missing.slice(at, at + 500)});
    for (const card of rows || []) cache.set(card.id, card);
  }
  return cache;
}
