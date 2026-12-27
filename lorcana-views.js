import {GROUP_KINDS} from './card-groups.js?v=0.22.1';

// The sub-views of the Database and Collection tabs: Cards, Decks, and the card groups (Characters, Franchises, Sets; Inks, Card types and
// Subtypes are reachable from a wishlist but have no tab). Each tab remembers its own view and, inside it, the open deck or group.
// The address shows it: '' (cards), '/decks', '/decks/<deck>', '/characters/<character>' ...
export const SUBS = ['cards', 'decks', ...GROUP_KINDS.map(item => item.sub)];
export const GROUP_SUBS = GROUP_KINDS.map(item => item.sub);
// Database offers every view; Collection (what you own) offers Cards, Decks and Characters for now.
const ALLOWED = {database: SUBS, collection: ['cards', 'decks', 'characters']};
export const allowedSub = (mode, sub) => ALLOWED[mode === 'collection' ? 'collection' : 'database'].includes(sub);

export function setupLorcanaViews({changed}) {
  const $ = id => document.getElementById(id);
  const views = {database: {sub: 'cards', slug: ''}, collection: {sub: 'cards', slug: ''}};
  let mode = 'database';
  const view = () => views[mode];
  function render() {
    const current = view();
    for (const button of document.querySelectorAll('[data-lorcana-sub]')) {
      button.hidden = !allowedSub(mode, button.dataset.lorcanaSub);
      const selected = button.dataset.lorcanaSub === current.sub;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected || (current.sub === 'cards' && button.dataset.lorcanaSub === 'cards') ? 0 : -1;
    }
    $('lorcanaCardsPanel').hidden = current.sub !== 'cards';
    $('lorcanaDecksPanel').hidden = current.sub !== 'decks';
    $('lorcanaGroupsPanel').hidden = !GROUP_SUBS.includes(current.sub);
  }
  function navigate(sub, slug = '') {
    const current = view();
    current.sub = allowedSub(mode, sub) ? sub : 'cards';
    current.slug = current.sub === 'cards' ? '' : slug;
    changed();
    window.scrollTo({top: 0, behavior: 'instant'});
  }
  const tabs = [...document.querySelectorAll('[data-lorcana-sub]')];
  for (const button of tabs) {
    button.addEventListener('click', () => navigate(button.dataset.lorcanaSub, view().sub === button.dataset.lorcanaSub ? view().slug : ''));
    button.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const shown = tabs.filter(tab => !tab.hidden), order = shown.map(tab => tab.dataset.lorcanaSub), at = Math.max(0, order.indexOf(view().sub));
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? order.length - 1 : (at + (event.key === 'ArrowRight' ? 1 : -1) + order.length) % order.length;
      navigate(order[next]);
      shown[next].focus();
    });
  }
  return {
    render, navigate, view,
    mode: () => mode,
    setMode(next) { mode = next === 'collection' ? 'collection' : 'database'; },
    // The address part after the tab.
    route() { const current = view(); return current.sub === 'cards' ? '' : '/' + current.sub + (current.slug ? '/' + encodeURIComponent(current.slug) : ''); },
    // Shows a view without reporting a change (used when the address or another screen decides).
    open(sub, slug = '', forMode = mode) {
      const target = views[forMode === 'collection' ? 'collection' : 'database'];
      target.sub = allowedSub(forMode, sub) ? sub : 'cards';
      target.slug = target.sub === 'cards' ? '' : slug;
    }
  };
}
