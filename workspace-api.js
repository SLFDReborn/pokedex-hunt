import {newOperationId} from './workspace-core.js?v=0.27.0';

// Thin wrappers over the deck, binder and wishlist RPCs of migrations 041-044. Each takes the screen's `rpc(name, args)`; writes carry a fresh operation ID
// (a retry of the same call may pass the same ID, so the database answers it once).
const NO_FEATURES = {reservations: false, perGameCollections: false};

export async function fetchFeatures(rpc) {
  try { const value = await rpc('app_features', {}); return {reservations: !!value?.reservations, perGameCollections: !!value?.perGameCollections}; }
  catch { return NO_FEATURES; }
}
// What the database supports, asked once per signed-in person: the screens read get() and wait for ensure() before they choose collections.
export function createFeatures({rpc, onChange = () => {}}) {
  let value = NO_FEATURES, user = '', pending = null;
  return {
    get: () => value,
    async ensure(userId, force = false) {
      if (!userId) return value;
      if (userId === user && !force) return pending ? pending : value;
      user = userId;
      pending = fetchFeatures(rpc).then(next => { value = next; pending = null; onChange(value); return value; });
      return pending;
    }
  };
}
// An older database lacks these functions: the screens then say so instead of failing.
export const workspaceUnsupported = error => ['42883', 'PGRST202', '42P01'].includes(error?.code) || /collection_(containers|container_get|binder_)|wishlist_workspace|app_features/.test(String(error?.message || ''));

export const fetchContainers = (rpc, collectionId) => rpc('collection_containers', {p_collection_id: collectionId});
export async function fetchContainer(rpc, id) {
  // Binders can hold 2,000 slots; the database answers at most 1,000 layout entries at a time.
  const first = await rpc('collection_container_get', {p_container_id: id, p_offset: 0, p_limit: 1000});
  const total = Number(first.total) || 0;
  let layout = first.layout || [], requirements = first.requirements || [];
  for (let offset = 1000; offset < total && offset < 5000; offset += 1000) {
    const next = await rpc('collection_container_get', {p_container_id: id, p_offset: offset, p_limit: 1000});
    layout = layout.concat(next.layout || []); requirements = requirements.concat(next.requirements || []);
  }
  return {...first, layout, requirements};
}
export const createBinder = (rpc, {collectionId, name, description = '', pageSize = 9, game, template = null, operationId = newOperationId()}) =>
  rpc('collection_binder_create', {p_collection_id: collectionId, p_name: name, p_description: description, p_page_size: pageSize, p_game: game, p_template: template, p_operation_id: operationId});
export const saveBinder = (rpc, id, revision, patch, operationId = newOperationId()) =>
  rpc('collection_binder_save', {p_container_id: id, p_expected_revision: revision, p_operation_id: operationId, p_patch: patch});
export const assignCopy = (rpc, requirementId, cardId, finish, quantity = 1, operationId = newOperationId()) =>
  rpc('collection_assign', {p_requirement_id: requirementId, p_card_id: cardId, p_finish: finish, p_quantity: quantity, p_operation_id: operationId});
export const releaseCopies = (rpc, assignmentIds, operationId = newOperationId()) => rpc('collection_release', {p_assignment_ids: assignmentIds, p_operation_id: operationId});
export const transferCopy = (rpc, assignmentId, toRequirementId, quantity, operationId = newOperationId()) =>
  rpc('collection_transfer', {p_assignment_id: assignmentId, p_to_requirement_id: toRequirementId, p_quantity: quantity, p_operation_id: operationId});
export const activationPreview = (rpc, id) => rpc('collection_container_activation_preview', {p_container_id: id});
export const setActive = (rpc, id, active, revision, confirm = false, operationId = newOperationId()) =>
  rpc('collection_container_set_active', {p_container_id: id, p_active: active, p_expected_revision: revision, p_operation_id: operationId, p_confirm_conflicts: confirm});
export const suggestFill = (rpc, id) => rpc('collection_container_suggest', {p_container_id: id});
export const confirmFill = (rpc, id, placements, operationId = newOperationId()) =>
  rpc('collection_assign_confirm', {p_container_id: id, p_operation_id: operationId, p_placements: placements.map(({requirementId, cardId, finish, quantity}) => ({requirementId, cardId, finish, quantity}))});
export const fetchCandidates = (rpc, requirementId, ownedOnly = false, offset = 0, limit = 24) =>
  rpc('collection_candidates', {p_requirement_id: requirementId, p_owned_only: ownedOnly, p_offset: offset, p_limit: limit});
export const fetchAvailability = (rpc, collectionId, cardIds) => rpc('collection_availability', {p_collection_id: collectionId, p_card_ids: cardIds});

export const fetchWorkspace = (rpc, listId, offset = 0, limit = 500) => rpc('wishlist_workspace', {p_list_id: listId, p_limit: limit, p_offset: offset});
export const setCompleted = (rpc, source, id, completed, version, operationId = newOperationId()) =>
  rpc('wishlist_set_completed', {p_source: source, p_id: id, p_completed: completed, p_expected_version: version, p_operation_id: operationId});
export const setWantConstraints = (rpc, listId, wantId, version, {language = null, rarityPolicy = 'any', useAvailable = false}, operationId = newOperationId()) =>
  rpc('wishlist_set_want_constraints', {p_list_id: listId, p_want_id: wantId, p_expected_version: version, p_language: language, p_rarity_policy: rarityPolicy, p_use_available: useAvailable, p_operation_id: operationId});
export const fetchLinkedHunt = (rpc, listId, container = null, offset = 0, limit = 20) =>
  rpc('wishlist_linked_hunt', {p_list_id: listId, p_container: container, p_offset: offset, p_limit: limit});
export const createCollection = (rpc, name, game, perGame) => rpc('collection_create', perGame ? {p_name: name, p_game: game} : {p_name: name});
