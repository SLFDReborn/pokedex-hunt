import {imageCandidates,normalizeImage} from './model.js?v=0.13.11';

export const imageIdentity = card => JSON.stringify([card.source === 'supabase' ? 'tcgdex' : card.source || 'tcgdex', card.language || 'en', card.id || card.cardId]);
export const imageMetadataKey = card => JSON.stringify([imageIdentity(card), normalizeImage(card.image), card.imageRevision || '']);
export function versionedImageUrl(url, revision) {
  if (!revision) return url;
  const parsed = new URL(url); parsed.searchParams.set('dex-hunt-revision', String(revision)); return parsed.href;
}
export const imageDisplayUrl = card => {
  const url = normalizeImage(card.image); return url ? versionedImageUrl(url, card.imageRevision) : null;
};
export function preferredImageCandidates(card, rememberedUrl) {
  const known = imageCandidates(card.image).map(url => versionedImageUrl(url, card.imageRevision));
  // The current metadata wins. A remembered fallback is valid only for this
  // source/language/ID/URL/revision, never for a previous publication.
  return [...new Set([known[0], rememberedUrl, ...known.slice(1)].filter(Boolean))];
}
