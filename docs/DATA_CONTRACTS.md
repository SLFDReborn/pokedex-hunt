# Data contracts and next-feature boundaries

These decisions guided the roadmap steps for the test identity, an additional provider and languages (all delivered in 0.11–0.13). Release 0.10.0 established reusable modules and metadata fields; 0.11.0 added the restricted test identity; 0.12.0 added Lorcana; 0.13.x delivered the additional provider and multilingual catalogue ([CHANGELOG.md](CHANGELOG.md)).

> The database layout of [DATA_MODEL.md](DATA_MODEL.md) (shared multi-game catalogue, collection, wishlist and accounts schemas) is implemented and has **replaced** the Pokémon/Lorcana table separation described below: Lorcana inventory is now `collection.item`, migration 011's private snapshot tables are gone (migration 025), and Pokémon and Lorcana IDs live in one catalogue. The client-side contracts (operation UUIDs, expected versions, tombstones, scoped snapshots) remain valid for Pokémon wishlists. Treat this page as design history for those contracts; for the current structure read [ARCHITECTURE.md](ARCHITECTURE.md).

## Lorcana inventory

Lorcana uses `lorcana:lorcanajson:en:<external ID>` identities in a separate catalogue and inventory. No Lorcana IDs are inserted into Pokémon catalogue, wants or social-find tables. Set codes are scoped to this provider/language catalogue. Dreamborn coordinates are a separate mapping and are not internal identities. Unverified promos remain in inventory and full backups but are reported as skipped in CSV exchange.

Owned quantities are integers from 0 to 9999 for `normal` and `foil`; these are independent of Pokémon `standard` (Any finish) wants. Imports set represented counts, including zero, and retain unrepresented finishes. Duplicate CSV rows are skipped for explicit resolution. JSON inventory v1 is a separate backup format from Pokémon wishlist v1/v2.

Migration 011 stores a whole-list snapshot and revision privately. Owner writes lock the list using the existing lock order, compare the expected revision and record operation receipts. Stale writes fail atomically. Retries with the same operation/payload return current inventory without undoing later edits. All reads and retries require current membership/ownership. Browser snapshots are account/list scoped with a seven-day expiry; configured edits require a connection. Local-only edits use Web Locks and revision comparison. Lorcana does not use or alter the Pokémon offline operation queue.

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

Use a real separate Supabase Auth UUID and ordinary owner/viewer memberships. Release 0.11.0 chooses an administrator-created email/password identity paired with one authorized Google tester. The app validates the registered identity through a nonpersistent Auth client before activating its session. Ordinary SQL membership checks still authorize every wishlist and social action. Migration 010 restricts the test identity to registered samples and sample sharing to the pair. See [provisioning and acceptance](TEST_ACCOUNT.md).

Do not add client impersonation, service-role credentials or a generally accessible demo account with access to real lists. Sample wishlists remain marked `[TEST]`, isolated and reset only by the registered pair. Reset replaces their registered list UUIDs atomically and checks an expected run UUID; old queues cannot modify the new run. `list_my_lists_v3` returns `is_sample` so the app never copies legacy device wants into samples. Account switching clears active views, social drafts and cache request state; recovery and pending writes remain scoped to their original account/list. Acceptance needs both sides of viewer submission, owner review and feedback, alongside denial of unrelated real-list access.
