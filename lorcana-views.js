import {GROUP_KINDS} from './card-groups.js?v=0.28.0';

// The sub-views of the Database and Collection tabs: Cards, Decks, and the card groups (Characters, Franchises, Sets; Inks, Card types and
// Subtypes are reachable from a wishlist but have no tab). Each tab remembers its own view and, inside it, the open deck or group.
// The address shows it: '' (cards), '/decks', '/decks/<deck>', '/characters/<character>' ...
export const SUBS = ['cards', 'decks', ...GROUP_KINDS.map(item => item.sub), 'binders', 'wishlist'];
export const GROUP_SUBS = GROUP_KINDS.map(item => item.sub);
// Database offers every card view; Collection (what you own) offers Cards, Decks and Characters, and the planning views: Binders and the Wishlist.
export const WORKSPACE_SUBS = ['binders', 'wishlist'];
const ALLOWED = {database: [...SUBS.filter(sub => !WORKSPACE_SUBS.includes(sub))], collection: ['cards', 'decks', 'characters', ...WORKSPACE_SUBS]};
export const allowedSub = (mode, sub) => ALLOWED[mode === 'collection' ? 'collection' : 'database'].includes(sub);

// One implementation serves both games: Lorcana (the defaults) and Pokémon (its own tab attribute, panels and views).
export function setupLorcanaViews({changed, attribute = 'data-lorcana-sub', panels = {cards: 'lorcanaCardsPanel', decks: 'lorcanaDecksPanel', groups: 'lorcanaGroupsPanel', binders: 'lorcanaBindersPanel', wishlist: 'lorcanaWishlistPanel'}, allowed = allowedSub, groupSubs = GROUP_SUBS}) {
  const $ = id => document.getElementById(id);
  const subOf = button => button.getAttribute(attribute);
  const views = {database: {sub: 'cards', slug: ''}, collection: {sub: 'cards', slug: ''}};
  let mode = 'database';
  const view = () => views[mode];
  function render() {
    const current = view();
    for (const button of document.querySelectorAll(`[${attribute}]`)) {
      button.hidden = !allowed(mode, subOf(button));
      const selected = subOf(button) === current.sub;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected || (current.sub === 'cards' && subOf(button) === 'cards') ? 0 : -1;
    }
    $(panels.cards).hidden = current.sub !== 'cards';
    $(panels.decks).hidden = current.sub !== 'decks';
    $(panels.groups).hidden = !groupSubs.includes(current.sub);
    for (const sub of WORKSPACE_SUBS) if (panels[sub] && $(panels[sub])) $(panels[sub]).hidden = current.sub !== sub;
  }
  function navigate(sub, slug = '') {
    const current = view();
    current.sub = allowed(mode, sub) ? sub : 'cards';
    current.slug = current.sub === 'cards' ? '' : slug;
    changed();
    window.scrollTo({top: 0, behavior: 'instant'});
  }
  const tabs = [...document.querySelectorAll(`[${attribute}]`)];
  for (const button of tabs) {
    button.addEventListener('click', () => navigate(subOf(button), view().sub === subOf(button) ? view().slug : ''));
    button.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const shown = tabs.filter(tab => !tab.hidden), order = shown.map(subOf), at = Math.max(0, order.indexOf(view().sub));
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
      target.sub = allowed(forMode, sub) ? sub : 'cards';
      target.slug = target.sub === 'cards' ? '' : slug;
    }
  };
}
