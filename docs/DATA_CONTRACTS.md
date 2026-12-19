# Data contracts and next-feature boundaries

These decisions guide roadmap steps 2–4. Release 0.10.0 establishes reusable modules and metadata fields; it does not add a test login, another provider or multilingual catalogue support.

## Collection and synchronization

`collection.js` owns JavaScript target identities, validation and collection merge rules. A species target is `(list_id, dex_number)`. An exact target is `(list_id, card_id, language, variant)`; the local key uses U+001F separators, which target validation excludes from components. SQL remains the authority for permissions, bounds and versions. Identity text is trimmed, language/variant are lowercase, quantity is at most 999, and Need/Upgrade is one priority per target.

JSON and first-connect merges prefer Need over Upgrade and take maximum quantities. CSV merges preserve an existing outstanding priority and take maximum quantities. These are intentionally different product rules. Quantity adjustments are additive idempotent operations; priority edits use expected versions. Both can advance the priority version when restoring/collecting a target. Preserve tombstones and operation IDs, and chain dependent changes using the acknowledged version.

`sync-storage.js` persists batches, receipts, snapshots and account scopes. `sync-state.js` projects visible state; `sync-engine.js` coordinates identity, membership, retry and UI callbacks. `supabase-sync.js` owns SDK/RPC adaptation. Controllers must not rewrite a shared pending queue or treat a failed persistence attempt as a successful edit.

## Additional providers

Keep existing English TCGdex card IDs stable. Do not insert another provider's bare ID into the existing global `catalogue_cards.id` namespace. A future migration must introduce provider-record identity `(source, language, external_id)` and an explicit, reviewed mapping to the stable internal card ID. Existing rows can retain their current IDs; new identities must be collision-safe without rewriting old wants, reports or backups.

Set identity must distinguish provider records and language editions. Matching requires verified source, language, set edition and collector number, with card identity checks. Names and collector numbers alone are insufficient. Ambiguous candidates stay unresolved for review. Disappeared upstream records remain addressable; `sourceListed: false` is provenance metadata, not permission to delete or retarget wants.

Preserve `source`, `language`, category, variants, illustrator and image revision through normalization and offline persistence. Current publication explicitly sets `source: tcgdex` and `language: en`; Supabase is storage, not the originating catalogue provider. Future alternative images need their own attribution, verified card/language match, source URL and revision. They must not inherit another edition's scan merely because an external ID matches.

`image-policy.js` already distinguishes source/language/URL/revision for URL memories and pending image requests. Scan URLs include a revision cache key. Adding providers still requires database identity mapping, source selection, rights/access assessment and image fallback acceptance tests.

## Languages and finishes

Current imports/search are English. Adding Japanese/Chinese requires language-specific catalogue/set identities, Unicode-aware search, explicit locale mappings and suitable indexes. Do not extend the English ASCII-folded CSV matcher by simply accepting more locale labels. Test native script, punctuation, alternate names, ambiguous set numbers and cross-language ID collisions.

A want's language is independent of finish. `standard` means Any finish within that requested language; ignoring variants never changes language. Species wants currently have no language preference. A future preference schema must define its default, per-list/target overrides, Hunt behavior and migration of existing English wants before enabling other-language results. Exact-card matching and social validation must check the mapped language edition end to end.

## Restricted test identity

Use a real separate Supabase Auth UUID and ordinary owner/viewer memberships. Choose an explicitly restricted test sign-in method and provisioning/reset workflow before implementation. SQL currently accepts any authenticated provider with the required membership, while the UI exposes Google only; changing that UI is a security/product decision, not a reason to bypass RLS.

Do not add client impersonation, service-role credentials or a generally accessible demo account with access to real lists. Sample wishlists must be clearly marked, isolated and reset only by authorized testers. Account switching must clear active views, social drafts and cache request state; recovery and pending writes remain scoped to their original account/list. Acceptance needs both sides of viewer submission, owner review and feedback, alongside denial of unrelated real-list access.
