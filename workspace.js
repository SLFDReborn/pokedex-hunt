import {createRequirementDialog} from './workspace-requirement.js?v=0.27.0';
import {createContainerActions} from './workspace-container.js?v=0.27.0';
import {setupBinders} from './workspace-binders.js?v=0.27.0';
import {setupWishlist} from './workspace-wishlist.js?v=0.27.0';
import {setupDeckReservations} from './workspace-decks.js?v=0.27.0';
import {fetchContainer, fetchAvailability} from './workspace-api.js?v=0.27.0';
import {availabilityText} from './workspace-core.js?v=0.27.0';

// The binder, wishlist and deck-reservation screens of one game's Collection tab. The game screen owns the collection; this module only needs to know which one is open.
// host: {game, rpc, notify, online(), views, collection() -> {id,name,permission,gameId,wishlistId}|null, features() -> {reservations, perGameCollections},
//   languages() -> codes, message() -> why the views cannot open ('' when they can), panels: {binders, wishlist}, canEditDecks()}
export function setupWorkspace(host) {
  const features = () => host.features?.() || {reservations: false, perGameCollections: false};
  const blocked = () => {
    const reason = host.message?.() || '';
    if (reason) return reason;
    const collection = host.collection();
    if (!collection) return 'Choose a collection under Manage…';
    if (collection.gameId && collection.gameId !== host.game) return 'This collection belongs to another game.';
    return host.online() ? '' : 'Connect to open this view.';
  };
  let binders = null, wishlist = null, reservations = null;
  // A copy was placed, released or a deck or binder was activated: every open screen reads again.
  const changed = async () => { binders?.invalidate(); wishlist?.invalidate(); reservations?.refreshMounted(); };
  const requirementDialog = createRequirementDialog({rpc: host.rpc, notify: host.notify, online: host.online, changed, reload: id => fetchContainer(host.rpc, id)});
  const actions = createContainerActions({rpc: host.rpc, notify: host.notify, online: host.online});
  const base = {game: host.game, rpc: host.rpc, notify: host.notify, online: host.online, views: host.views, collection: host.collection, features, blocked, languages: () => host.languages?.() || ['en']};
  binders = setupBinders({...base, panelId: host.panels.binders, requirementDialog, actions});
  wishlist = setupWishlist({...base, panelId: host.panels.wishlist});
  reservations = setupDeckReservations({rpc: host.rpc, notify: host.notify, online: host.online, collection: host.collection, features, canEdit: () => !!host.canEditDecks?.(), requirementDialog, actions});

  return {
    render() { binders.render(); wishlist.render(); },
    reset() { binders.reset(); wishlist.reset(); reservations.invalidate(); },
    reservations,
    // Copies placed on decks and binders after the inventory or decks changed in the game screen.
    invalidate() { reservations.invalidate(); binders.invalidate(); wishlist.invalidate(); },
    // "2 Foil reserved: Deck A (2) · 1 available" for the card popup; '' when nothing is reserved or reservations are off.
    async availability(card) {
      const collection = host.collection();
      if (!features().reservations || !collection || !host.online()) return '';
      try { return availabilityText(await fetchAvailability(host.rpc, collection.id, [card])); } catch { return ''; }
    }
  };
}
