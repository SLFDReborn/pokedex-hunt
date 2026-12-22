# Pokédex Hunt roadmap

## Product scope

Pokédex Hunt focuses on wishlists, finding cards, and helping others find theirs. Pokémon remains wishlist-focused. Lorcana adds English owned-card inventory with separate regular and foil quantities, plus Dreamborn.ink collection import/export. Full-set/master-set completion tracking is not yet agreed. See the [Lorcana guide](LORCANA.md).

## Unreleased — multi-game data model (version 0.13.8: phases 1–3, catalogue read API, stages 1–3e)

- Migration 012 adds the `catalog` schema from [DATA_MODEL.md](DATA_MODEL.md): games, providers, languages, language-specific sets and printings, finishes, rarities with tiers, subjects (Pokémon species, Lorcana characters), traits (card kind, ink, subtype, franchise…), external references and old-ID aliases. It is additive; existing Pokémon and Lorcana tables and features are unchanged.
- Migration 013 adds the `accounts` schema: display profiles (created automatically at sign-up) and application roles. Catalogue administrators move into it, with `private.catalogue_admins` kept as a compatibility view.
- Migration 014 adds the catalogue read API (search, cards by ID, alias resolution, subjects, traits) used by the next client phases. The Pokémon admin importer now fills traits (type, stage, rule box, trainer kind, energy class) and finishes too.
- Migrations 015–020 add the `wishlist` and `collection` schemas: a repeatable, reconciled copy of your lists, sharing, wants, finds, receipts and Lorcana inventories, plus the new RPCs for collections, lists, sharing, wants with the **need / upgrade / collect** modes, Hunt against a linked collection, and finds. They are not used by the app yet and never change the legacy tables.
- A new **Card database administration** panel lets a catalogue administrator publish a LorcanaJSON file set by set, review new rarity names, and publish new Lorcana sets without a deployment. Verified locally against the real upstream file (3,556 printings, 17 sets, 714 characters, 193 songs, every existing inventory ID resolvable) and real TCGdex sets.
- 122 unit tests, static checks and 89 isolated PostgreSQL checks pass. **Stage 1 (migration 022):** the Lorcana screens now read the catalogue from the database and work on shareable **collections** (picker, create, rename, invite/remove/change members) instead of per-list inventories; local-only mode keeps the bundled file. **Stage 2 (migration 023):** Pokémon index, search and saved-card refresh read the multi-game catalogue; the add-card search gains rarity-group and card-type filters. **Stage 3a (migration 024, the cut-over):** one guarded, all-or-nothing transaction moved lists, sharing, wants, finds and Hunt onto the new tables behind the same function names and read views, so the app did not change; finds also work for Collect wants. **Stage 3b (migration 025):** the legacy tables, the legacy catalogue copy, the mirror and the old functions are deleted (guarded, irreversible); the importer now publishes only to the multi-game catalogue. **Stage 3c (migration 026):** wishlists belong to one game, and the Lorcana Manage lists screen manages shareable wishlists of cards, characters, sets and inks with Need, Upgrade and Collect. **Stage 3d (migration 028):** Lorcana Hunt shows what your wishlists still look for (Need against owned copies, Upgrade, Collect), owners tap "Got it" to add the card to the collection, viewers report finds and accepted finds do the same. **Stage 3e (migration 029):** the Pokémon **Collection** tab tracks owned copies per finish in the same shareable collections as Lorcana (browse owned / not owned / all cards by set, name or Pokédex number, rarity and card type; plus/minus per finish; sharing; spreadsheet and JSON backup export), imports DexTCG exports as copies owned and restores backups, and both games' imports can now set or add counts. Next: retiring the legacy-named wrappers, and copies held in decks and binders. Version numbers are set with `npm run version:set -- <version>`.

## Implemented locally: 0.12.1 — member loading after offline restore

- Cached owner memberships no longer trigger online-only sharing requests during startup or resume.
- Member loading waits for verified online access and retries on recovery even when the account/list stays unchanged. Stale responses are ignored after account/access changes; real request failures remain visible.
- Sharing controls remain unavailable until access is verified. Existing wishlist offline editing and server membership checks are retained.
- All 64 unit tests and static checks pass, including five new sharing regressions. No schema change, live deployment or interactive phone/browser test was performed.

## Implemented locally: 0.12.0 — English Lorcana owned inventory

- Game selector and collection browsing with independent regular/foil owned counts under existing lists.
- Dreamborn CSV preview and export, repeatable count updates, skipped-row reports and complete JSON inventory backups.
- Bundled English LorcanaJSON catalogue; provider IDs remain separate from Pokémon IDs and Dreamborn coordinates.
- Migration 011 adds private inventory with member reads, owner writes, atomic revisions and retry receipts. Offline snapshots are read-only for configured installations.
- The supplied 55-row, 120-copy starter-deck file round-trips successfully. Unit/static and 23 isolated database checks pass. Browser visual acceptance, Dreamborn-side preview and live deployment remain outstanding. Promo/special-printing mappings are not enabled without verification.
- See the [Lorcana guide](LORCANA.md) for behavior, limitations and rollout.

## Implemented locally: 0.11.0 — test account and sample wishlists

- Restricted administrator-provisioned email/password identity paired with an authorized Google tester; explicit sign-out/sign-in switching needs no second Google account.
- Profile creates/resets two `[TEST]` wishlists with reversed owner/viewer roles and species/exact wants from the existing English catalogue.
- Ordinary Hunt, inbox, accept/decline and feedback flows exercise both identities. Server guards isolate sample sharing and prevent the test identity joining real lists.
- Migration 010 resets only registered samples using fresh list IDs and a run token. Delayed writes cannot affect the new run; real lists and catalogue are preserved.
- 51 unit tests, static checks and 20 isolated PostgreSQL integration checks pass. Hosted migration/provisioning and interactive acceptance remain outstanding; see [test account guide](TEST_ACCOUNT.md).

## Implemented locally: 0.10.0 — audit remediation

- Addressed A01–A06 and R01–R04 with account-scoped recovery, tombstone/quantity fixes, offline snapshots, concurrent-tab journals, cache revision handling and shared pure contracts.
- Migration 009 fixes concurrent retries, stabilizes permission checks, extends final-owner protection and adds catalogue metadata refresh. Existing migration history and public RPC signatures are retained.
- Added sync/CSV/cache/storage regression tests and an isolated PostgreSQL harness; 13 SQL integration checks pass. No live database migration, deployment or interactive browser testing was performed.
- See the [remediation record](AUDIT_REMEDIATION.md) for rollout, evidence and storage/offline policies, and [data contracts](DATA_CONTRACTS.md) for the next features.

## Implemented locally: 0.9.2 — optional variant-independent imports

- CSV imports default to Ignore variants, merging finishes into one Any finish want with the largest missing quantity. The toggle is remembered and can be changed in the preview.
- The overview/report preserves the CSV finish and shows the resulting import target.
- A manual, list-scoped SQL utility clears existing card wants for re-import while retaining sync versions, general Pokémon wants and catalogue data.
- No schema migration beyond 008 is needed. The cleanup script has not been executed; static checks only.

## Implemented locally: 0.9.1 — grouped card finishes

- Manage lists shows one image per card, grouping imported finishes underneath instead of displaying repeated card tiles.
- Each finish retains its quantity, priority and individual actions. Search also matches finish names and languages.
- Applies to existing wants without a database migration or re-import. Static checks only; interactive testing remains with the user.

## Implemented locally: 0.9.0 — DexTCG CSV imports

- Manage lists → Cards has a multi-file CSV preview and import into an owned list.
- Imports missing copies (Folder Quantity minus Quantity) with Need/Upgrade for new wants, preserving separate variant labels.
- Unsupported locales including Japanese/Chinese, malformed rows, unavailable cards and uncertain matches are skipped with a downloadable overview.
- Existing priorities and larger quantities are retained; overlapping files and repeat imports do not accumulate copies.
- Hunt/Found now handles every exact variant of a matching card, including social finds.
- Migration 008 adds an atomic owner-only merge RPC. No live migration or app tests run; see `docs/DEXTCG_IMPORT.md`.

## Implemented locally: 0.8.0 — social finds in Hunt

- The existing Found button supports owned and viewed lists in one chooser.
- Viewed-list finds notify owners about one copy with an optional note; wants stay unchanged until acceptance.
- Hunt has a map-icon badge and a top-of-page inbox button, with one card per popup page, finder details, note, and Accept/Decline actions with optional feedback.
- The finder receives the decision and feedback in the same inbox. Counts include pending received finds and unread responses.
- Owner decisions are atomic and retry-safe; co-owners cannot decrement the same report twice. Membership is checked on every RPC.
- Migration 007 is ready for the user to apply. No live database or interactive tests run; see `docs/SOCIAL_FINDS.md`.

## Implemented locally: 0.7.0 — shared Supabase catalogue

- Migration 006 adds English sets/series, card records, Pokémon names, indexed card-to-Pokémon links, and a separate catalogue administrator role.
- Shared SQL card search and membership-scoped Hunt queries replace normal TCGdex metadata requests for configured installations.
- Profile administration can discover new sets, import all missing sets, refresh a selected set, and stop/resume between atomic set publications.
- Trainer and Energy cards, rarity, variant flags, and image URLs are retained alongside Pokémon cards. Existing wants and IDs remain unchanged.
- Offline downloads fetch matching cards across all accessible lists; images stay separately cached.
- The user confirmed the shared catalogue works. Fresh installations still need migration 006, administrator assignment, and the initial import; see `docs/SHARED_CATALOGUE.md`.

## Released locally: 0.6.3 — catalogue search and responsive navigation

- Bottom navigation for Manage lists, Hunt and Profile, with responsive search dialogs.
- Separate Pokémon and Cards tabs, a visible selected collection, and Need/Upgrade search actions.
- Online TCGdex card discovery by Pokémon name/number, optional set name/abbreviation and collector number, independent of the local wants cache.
- Whole-series selection with partial-selection indication in the two-step Hunt flow.
- Hunt uses a Found button with a chooser for matching owned lists or target types, replacing the results-screen list selector.
- Collection ownership/viewer counts, Google account, sharing, selected-collection import/export and offline downloads under Profile.
- No schema migration for 0.6.3. Syntax and static-reference checks only; interactive testing is left to the user as requested.

## Existing collection functionality

- Google sign-in through Supabase Auth with persistent browser sessions.
- Private owner/viewer memberships, multiple lists, one-tap switching, and owner-managed invitations.
- Pending invitations are matched server-side to a confirmed Google email; browser roles cannot read invitation records or `auth.users`.
- Existing David & Arwen list and wants remain stable and receive an explicit administrator-assigned first owner.
- Anonymous reads and writes are removed; RLS and write RPCs require authenticated membership.
- Private wants are cached per user and list and hidden by the app on sign-out.
- Stable `(list_id, dex_number)` rows, tombstones, optimistic versions, and idempotent operation IDs.
- Account/list-bound operation queue, resume/refresh retries, first-connect preview, and recovery backups. Release 0.10.0 repairs the audited multiple-tab durability, offline startup, recovery isolation and first-connect quantity defects.
- Existing catalogue, scans, red/orange UI, printing, JSON backups, and two-step shopping flow remain local and compatible.
- Exact physical printings use stable catalogue IDs plus set, collector number, language, and variant fields.
- Red/orange squares distinguish exact-card targets from red/orange species dots.
- Species and exact-card wants each support an outstanding quantity; finding one copy decrements one through an idempotent atomic operation.
- A physical card matching both target kinds presents separate actions and never clears both silently.
- v2 JSON exports retain exact cards and quantities while v1 imports remain supported.
- Every list has a 1–3 letter marker; existing editor memberships migrate to equal owner status.
- All owners can edit wants, list settings, and membership; management RPCs and the migration 009 trigger prevent removing/demoting the final owner, including through Auth-user deletion.
- Shop by set combines every accessible list, sorts owned matches first, and shows red/orange circle or square markers with view-only markers faded.

Hosted verification and release publication are not part of this local implementation; see `docs/SUPABASE_SETUP.md`.

## Next steps (in priority order)

### 1. Documentation and architecture audit — completed locally, 2026-12-17

- Reconciled the README, setup guides, migration instructions and roadmap with implemented behavior, correcting stale or conflicting descriptions.
- Documented application modules, database schema, authentication/permissions, catalogue imports, wishlist synchronization, offline storage and main data flows.
- Reviewed module responsibilities and coupling, duplicated logic, error handling, cache invalidation, synchronization conflicts, migration compatibility and access boundaries.
- Assessed readiness for a test identity, an additional catalogue provider and multilingual cards, identifying assumptions that would cause rework.
- Recorded file references, prioritized findings and a practical remediation plan, distinguishing confirmed defects from risks and open questions.
- Delivered the [architecture reference](ARCHITECTURE.md) and [evidence-based audit report](ARCHITECTURE_AUDIT.md), reconciled the guides, and added repeatable local probes in `scripts/audit-sync.mjs`.
- The original audit recorded 18/19 passing tests and five defect reproductions. Follow-up remediation on 2026-12-19 repaired these paths, expanded regression coverage and executed all nine migrations plus concurrency/access checks in isolated PostgreSQL.
- All audit findings are addressed locally in 0.10.0; see [remediation and rollout](AUDIT_REMEDIATION.md). Hosted verification and interactive acceptance are still required before release.

### 2. Test account and sample wishlists — implemented locally, 2026-12-19

- Provide a separate test identity with a couple of sample wishlists that can be added/shared for testing, without requiring a second Google account.
- Allow the tester to exercise both sides of social interactions: find a card for another list, receive a notification, accept/decline it, and receive feedback.
- Include owner/viewer sharing scenarios and a way to reset the sample data for another test.
- Authentication choice: administrator-created email/password account, registered tester pair and explicit sign-out/sign-in. Test access preserves real membership checks, with server-enforced sample boundaries and no account impersonation.
- Implementation, provisioning, reset behavior and acceptance are documented in the [test account guide](TEST_ACCOUNT.md). Hosted setup and interactive acceptance are not yet completed.

### 3. Additional card and image source

- Investigate an additional source of card metadata and scans, especially for cards whose images are missing from the current catalogue.
- Evaluate coverage, identifiers, image quality, access requirements and permitted reuse before selecting a provider.
- Match records by source, language, set and collector number with validation of card identity. Preserve existing wishlist references and retain source attribution.
- Use verified alternative images when the primary scan is unavailable, including in offline image downloads. Surface ambiguous matches for review.
- Consider Japanese and other-language coverage when choosing the source, to support the next step.

### 4. Japanese and other languages

- Extend catalogue imports, set selection, card search, Hunt and offline downloads to Japanese and other supported languages, including Chinese where source coverage permits.
- Define language preferences for wants and distinguish language editions explicitly; similar names or collector numbers must not merge unrelated printings.
- Extend DexTCG CSV matching to supported non-English locales. Continue reporting unsupported or ambiguous rows in the import overview.
- Keep Ignore variants independent from language selection: ignoring a finish must not silently change the requested language.
- Preserve existing English wants and quantities during the transition.

Steps 3–4 are planned, not implemented functionality. Identity, provider and language boundaries are recorded in [data contracts](DATA_CONTRACTS.md). Each release needs its own UI/data/migration/edge-case/acceptance plan before implementation. Interactive testing remains with the user unless requested otherwise.
