# Supabase setup

The app uses Google through Supabase Auth, an optional restricted test-account password sign-in, and migrations 001–036 (apply them in order, by hand, in the SQL editor; never edit an applied migration). Lists and collections are private: only members can read them. Owners create multiple lists and collections, manage equal co-owners or viewers, rename them, change markers, remove access and cancel pending invitations. Viewers can read and report finds for owner review. Dedicated test identities are restricted to their registered sample lists. Catalogue data (cards, sets) is shared and readable by every signed-in account; only catalogue administrators publish it.

**Where a fresh project starts.** Apply the whole chain below in order (it takes a few minutes), assign the first list owner and the first catalogue administrator (section 4 and the [shared catalogue guide](SHARED_CATALOGUE.md)), publish the Lorcana sets (Profile → Card database administration) and import the Pokémon sets (Profile → Shared catalogue administration). **Where the live project is:** migrations through 031 have been applied by David; check `select * from catalog.provider;` (should list `tcgdex`, `lorcanajson`, `ptcgdb`, `dextcg`) when in doubt. Lorcana needs no extra credentials; see the [Lorcana guide](LORCANA.md).

This guide describes repository setup, not an inventory of your deployed migrations: check what is installed before applying missing files. See the [architecture](ARCHITECTURE.md), the [data model](DATA_MODEL.md) and, for history, the [audit](ARCHITECTURE_AUDIT.md) and [remediation record](AUDIT_REMEDIATION.md).

The browser receives only the public Supabase URL and publishable key. Keep the Google client secret, Supabase secret/service-role keys, database password, and all other provisioning credentials out of this repository.

## 1. Configure Google sign-in

In [Google Auth Platform](https://console.cloud.google.com/auth/clients), create an OAuth 2.0 Client ID with application type **Web application**.

Add the origins that will run Pokédex Hunt:

- `http://127.0.0.1:4173` for local development.
- The production origin, such as `https://your-name.github.io`. Google origins do not include the repository path.

Under **Authorized redirect URIs**, add the callback URL shown on the Supabase Google provider page. It has this form:

```text
https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback
```

Copy the Google Client ID and Client Secret into **Supabase Dashboard → Authentication → Sign In / Providers → Google**, then enable Google. The client secret belongs only in that dashboard.

If the Google consent screen is still in testing mode, add David, Arwen, and the other intended accounts as Google test users. Publishing the consent screen removes that test-user restriction.

## 2. Configure allowed app redirects

In **Supabase Dashboard → Authentication → URL Configuration**:

1. Set **Site URL** to the deployed app, for example `https://your-name.github.io/pokedex-hunt/`.
2. Add the exact local redirect `http://127.0.0.1:4173/`.
3. Add the exact production redirect, including the GitHub Pages repository path.

The app calculates its redirect from the current origin and pathname. Avoid broad production wildcards.

## 3. Apply the migration chain

For exact Lorcana import coverage previews, apply `supabase/migrations/202612310047_lorcana_import_preview.sql` after migration 046. It adds the authenticated, owner-only `lorcana_import_preview` RPC; previews reuse the real stock writer and coverage engine, then roll back all temporary stock changes. No import is saved and no Need is marked Completed by this RPC.

Apply the migrations in filename order with the Supabase CLI, or paste only the migrations not yet installed into the SQL Editor:

1. `supabase/migrations/202612120001_shared_species_wants.sql`
2. `supabase/migrations/202612120002_private_family_lists.sql`
3. `supabase/migrations/202612120003_fix_create_list_owner.sql`
4. `supabase/migrations/202612120004_exact_cards_and_quantities.sql`
5. `supabase/migrations/202612120005_list_markers_and_coowners.sql`
6. `supabase/migrations/202612130006_shared_catalogue.sql`
7. `supabase/migrations/202612150007_social_finds.sql`
8. `supabase/migrations/202612160008_dextcg_import.sql`
9. `supabase/migrations/202612190009_audit_reliability.sql`
10. `supabase/migrations/202612190010_test_accounts.sql`
11. `supabase/migrations/202612210011_lorcana_inventory.sql`
12. `supabase/migrations/202612210012_catalog.sql`
13. `supabase/migrations/202612210013_accounts.sql`
14. `supabase/migrations/202612210014_catalog_read.sql`
15. `supabase/migrations/202612210015_wishlist_collection_schema.sql`
16. `supabase/migrations/202612210016_wishlist_backfill.sql`
17. `supabase/migrations/202612210017_collection_api.sql`
18. `supabase/migrations/202612210018_wishlist_lists_api.sql`
19. `supabase/migrations/202612210019_wishlist_wants_api.sql`
20. `supabase/migrations/202612210020_wishlist_finds_api.sql`
21. `supabase/migrations/202612210021_reconcile_receipts.sql`
22. `supabase/migrations/202612210022_collection_sharing_snapshot.sql`
23. `supabase/migrations/202612210023_catalog_index.sql`
24. `supabase/migrations/202612210024_wishlist_cutover.sql`
25. `supabase/migrations/202612210025_legacy_cleanup.sql`

26. `supabase/migrations/202612210026_wishlist_games.sql`
27. `supabase/migrations/202612210027_catalog_images.sql`
28. `supabase/migrations/202612210028_lorcana_hunt.sql`
29. `supabase/migrations/202612210029_collection_search.sql`
30. `supabase/migrations/202612210030_catalog_pack_provider.sql`

31. `supabase/migrations/202612210031_dextcg_provider.sql`
32. `supabase/migrations/202612210032_browse_all_languages.sql`
33. `supabase/migrations/202612210033_catalog_set_images.sql`
34. `supabase/migrations/202612210034_card_variants.sql`
35. `supabase/migrations/202612210035_collection_search_any_trait.sql`
36. `supabase/migrations/202612210036_hunt_card_types.sql`
37. `supabase/migrations/202612270037_collection_decks.sql`
38. `supabase/migrations/202612270038_collection_decks_custom.sql`
39. `supabase/migrations/202612280039_pokemon_species_decks.sql`
40. `supabase/migrations/202612280040_collection_cards_order.sql`
41. `supabase/migrations/202612280041_availability_and_containers.sql`
42. `supabase/migrations/202612280042_need_semantics_workspace.sql`
43. `supabase/migrations/202612280043_per_game_cutover.sql`
44. `supabase/migrations/202612280044_binders.sql`
45. `supabase/migrations/202612280045_alloc_pool_where.sql`
46. `supabase/migrations/202612280046_hunt_volatile.sql`
47. `supabase/migrations/202612310047_lorcana_import_preview.sql`

Migration 046 fixes Hunt ("cannot execute CREATE TABLE in a read-only transaction"): PostgREST runs `STABLE` functions in a read-only transaction, and since 044 the coverage engine behind Hunt uses temporary tables, so `wishlist_hunt`, `wishlist.hunt_matches`, `wishlist.want_covered`, `collection.coverage_wants` and `catalogue_hunt` are now `VOLATILE`. No data or result changes. A database test now fails if any function that reaches the engine is not volatile.

Migration 045 fixes 044 on Supabase: the API loads pg-safeupdate, which rejects an `UPDATE` without a `WHERE` (also inside functions), and `collection.alloc_pool` had one, so every suggested fill and coverage preview failed with "UPDATE requires a WHERE clause". It replaces only that function. If you apply 044 from this repository after the fix it already contains the same line, and 045 is then a no-op. `test/migrations-safeupdate.test.js` now scans the migrations for the mistake.
Migration 044 (Phase 4, [BINDER_CONTRACTS.md section 15](BINDER_CONTRACTS.md)) is additive: binders and their layout, the container reads the screens use, `app_features`, `collection_list_mine` with `gameId` and `wishlistId`, candidates for a slot, the linked Hunt read, `wishlist_workspace` with paging, and a set-based allocation engine (it replaces functions from 041 and 042 in place, with the same answers). Apply it after 043. **Order of the remaining operator steps:** apply 044; run `supabase/scripts/apply_regional_form_exclusions.sql` and review the promos (`promo_review_sheet.sql`); enable reservations (`update collection.feature set enabled = true where key = 'reservations';`); deploy version 0.27.0; and only then run the cutover (`collection.cutover`, dry run first). The screens work before the cutover (collections are then listed in both games and binders are created with the game of the screen) and switch to the per-game model by themselves afterwards.
Migration 043 (Phase 3b database layer, [BINDER_CONTRACTS.md section 13](BINDER_CONTRACTS.md)) is safe to apply: it only adds `collection.collection.game_id` (empty), guards that stay inert until a game is set, `collection_create(name, game)` and the cutover function `collection.cutover(approval, apply)`. It changes no data and no behaviour **until you run the cutover**, which is a deliberate, separate step done in the SQL editor as project owner (dry run first). **Do not run the cutover until the clients that use the per-game model are released**: afterwards old clients cannot write Upgrade, share a list or create a collection without a game. Migration 041 now also defines `catalog_review_cards` (bulk reviewed suitability); the reviewed-data scripts `supabase/scripts/apply_regional_form_exclusions.sql` and `supabase/scripts/promo_review_sheet.sql` need 041.

Migration 042 (Phase 3a, [BINDER_CONTRACTS.md section 12](BINDER_CONTRACTS.md)) adds want constraints (language, rarity policy, Collect "use available copies"), sticky completion, the shared coverage pool and the `wishlist_workspace` read; it replaces `wishlist.hunt_matches`, `wishlist.apply_found` and `collection.copy_matches` in place and adds `wishlist_set_want_constraints`, `wishlist_set_completed` and `wishlist_workspace`. It needs 034 and 041 and changes no visible behaviour while `collection.feature 'reservations'` stays off (the new want columns default to "no constraint"). It does **not** perform the cutover (per-game collections, one wishlist per collection, Upgrade to Need): that is Phase 3b and needs the reviewed dry-run. Apply it after 041.

Migration 041 (Phase 2 of [POKEDEX_HUNT_PLAN.md](POKEDEX_HUNT_PLAN.md), see [BINDER_CONTRACTS.md](BINDER_CONTRACTS.md) section 11) adds copy accounting: containers, requirements and assignments, the shared matcher, the reservation guards and the assign, release, transfer, activation and suggested-fill functions. It is additive and changes no screen. `collection_decks_save` gains an optional fifth argument and mirrors every deck into an inactive container; existing decks are mirrored by the migration itself. **Reservations are switched off**: nothing can become active until you run `update collection.feature set enabled = true where key = 'reservations';`, which should wait until the Phase 2 tests have passed on a copy of production. Apply it after 040.

Migration 040 makes `collection_cards` return the cards in the order asked (039 returned them sorted by UUID). Apply it after 039.

Migration 039 adds the Pokémon Characters and Decks views (see [the data model](DATA_MODEL.md#stage-4j-pokémon-characters-and-decks-migration-039)). It replaces `collection.deck_is_valid` so the deck document also accepts Pokémon decks, and adds three read functions: `collection_species`, `collection_species_cards` and `collection_cards`. Apply it after 038 and **before** deploying the client that shows those tabs; until then the Pokémon Decks tab says it needs the latest database update and Characters reports an error. A client older than this release cannot read a document that holds a Pokémon deck, so update the app together with the migration.

Migration 038 makes the server check the decks people build (shape, name, finishes, at most 60 cards, cover, unique ids; see [the data model](DATA_MODEL.md#stage-4i-built-decks-migration-038)). It adds `collection.deck_is_valid` and replaces `collection_decks_save` in place (same signature and grants). Apply it after 037 and **before** deploying the client that builds decks.

Migration 037 adds deck state per collection: `collection_decks_get` (any member) and `collection_decks_save` (owners; revision and operation ID like the inventory) over two private tables (`collection.deck_state`, `collection.deck_operation`). The state holds which published decks are owned and, later, decks people build. It is additive: apply it after 036 and **before** deploying the client that shows the Decks tabs; without it the client keeps working but cannot save deck ownership.

Migration 035 gives `collection_search` a 12th argument, `p_any_trait_ids integer[] default null`: when it is not empty a card must carry at least one of those traits (the energy-type multiselect), on top of the all-of `p_trait_ids` and every other filter. The signature changes, so the migration drops the 11-argument function and creates the 12-argument one with the same grants; callers that pass named arguments without the new one keep working. It is additive: apply it after 034 and **before** deploying the client that sends `p_any_trait_ids`.

Migration 036 replaces `wishlist.legacy_card_json` (used by `catalogue_hunt`) so Pokémon Hunt cards carry their energy `types`, which the Hunt energy filter and icons need. Apply it after 035 and before deploying the client.

Migration 034 adds card variants (printings with exactly the same art): `catalog_link_families` for catalogue administrators, a `variants` setting on wishlists (`wishlist_set_variants`, returned by `wishlist_get` and `wishlist_list_mine`), the family in `catalog_snapshot` (`family`) and in card payloads (`familyId`), and family-aware Need, Hunt, Collect and finds for lists that group variants (the default). It is additive (one new column with a default, new functions, in-place replacement of existing functions with unchanged signatures): apply it after 033 and **before** deploying the client that calls it.

Migration 033 adds `catalog_set_images`, which lets a catalogue administrator fill in missing card images of an existing set from a second source (never overwriting an existing image; only https links on `tcgplayer-cdn.tcgplayer.com` or `images.pokemontcg.io`). It adds one function and changes no table, so it is additive and safe to apply before or after the client deploy: apply it after 032.

Migration 032 lets `collection_search` browse all languages at once (null language), lists sets oldest first in card-number order, makes the text search find Lorcana franchises and subject names in any language, and adds `releaseDate`, `franchise`, `kind` and `subtypes` to each card of `catalog_snapshot`. It replaces both functions in place (same signatures and grants), is additive and safe to apply before or after the client deploy, but the new client expects it: apply it after 031 (before or together with the matching release).

Migration 031 adds the `dextcg` provider for sets built from a DexTCG export (see [the shared catalogue guide](SHARED_CATALOGUE.md)). It is a single insert; apply it after 030 and before uploading those packs.

Migration 030 adds the second Pokémon data source: the `ptcgdb` provider, Japanese rarity symbols with their tiers, and the provider of each set in `catalog_index` (the admin panel uses it so a catalogue pack never overwrites a TCGdex set). It is additive and quick; apply it after 029 and deploy 0.13.12 with it. Then build a catalogue pack and upload it as described in [the shared catalogue guide](SHARED_CATALOGUE.md).

Migration 029 adds the Pokémon Collection tab: `collection_search` browses one game's catalogue against a collection (owned, not owned or all cards, with set, name or Pokédex number, card number, card type and rarity filters, the copies owned per finish and a summary), and `collection_get` now names the game of every item so each screen only works with its own game's cards. It replaces one function and adds one, so it is quick and safe; apply it after 028 and deploy 0.13.8 with it. Deploy the app and the migration together: the 0.13.8 Lorcana screen sends only the changed finishes instead of replacing the whole collection, which is what keeps Pokémon copies in the same collection safe.

Migration 028 adds Lorcana Hunt: `wishlist.want_owned`, a rebuilt `wishlist.hunt_matches` (which now says how many copies are `remaining`), `wishlist_found` (owner "Got it", once per operation id), and accepted finds that add the card to the linked collection. `wishlist_find_inbox` gains an optional game argument (the Pokémon inbox keeps only Pokémon finds). It only replaces functions and the hunt view, so it is quick and safe; apply it after 027 and deploy 0.13.7 with it.

Migration 027 adds representative images (a card standing in for a character, franchise, ink, card type or set) to wants and to the character and trait lists, which the Lorcana wishlist screen shows instead of grey boxes. It only replaces three read functions and adds helpers, so it is quick and safe; apply it after 026. If a hand-run of 026 fails with "column game_id already exists", 026 was already applied: skip it and run 027.

Migration 026 adds the game to wishlists (existing lists stay Pokémon lists), a guard that a want must target the game of its list, `wishlist_delete`, wants that return their display text and card image, and a game filter on `wishlist_list_mine`. Deploy the 0.13.6 app together with it: the Pokémon functions only see Pokémon lists from then on, and the Lorcana Manage lists screen needs it. It is additive and quick; no downtime or backup beyond the usual is needed.

**Migration 025 permanently deletes the legacy tables.** Apply it only after 024 has been running correctly for you, and only after deploying the matching app (0.13.5): the old administrator importer called functions that 025 removes. Take a database backup first; there is no way back except the backup. It is one transaction and stops without changing anything if the cut-over is not recorded, if legacy catalogue cards are missing from the multi-game catalogue (the message names the fix: `select catalog.sync_pokemon_from_legacy();`, then apply it again), or if a non-empty legacy Lorcana inventory was never copied into a collection. It removes the `*_legacy` list, member, invite, want and find tables, the legacy Pokémon catalogue tables, the old Lorcana inventory tables, the old receipt tables, the mirror and reconciliation functions and the legacy functions. After it, administrators publish Pokémon sets only to the multi-game catalogue, and `wishlist_reconciliation` only reports the recorded cut-over.

**Migration 024 is the cut-over and needs a plan.** It moves the app's lists, sharing, wants, finds and Hunt from the legacy tables onto the new `wishlist` and `collection` schemas without any change in the app. Before applying it:

1. Apply 001–023 and check `select * from wishlist.reconcile();` shows `ok = true` everywhere (the migration repeats this check itself). Take a database backup (Supabase dashboard, Database, Backups).
2. Choose a quiet moment: tell everyone who uses the lists to close the app. The migration briefly locks the legacy tables.
3. Run the file in the SQL Editor. It is one transaction: it locks the legacy tables, copies them one last time, reconciles, renames them to `*_legacy` (kept as read-only history), replaces every function the app calls with a wrapper over the new tables, turns `public.species_wants` and `public.exact_card_wants` into read-only views, and ports the test-account functions. If anything is off it stops with a message and changes nothing. If it reports rows that cannot be represented, review `select * from wishlist.migration_exception;`; to cut over anyway and leave those rows behind in the `*_legacy` tables, first run `insert into wishlist.migration_state(key) values ('accept_exceptions');`.
4. Reload the app on every device (a hard reload, or close and reopen the installed app). Open a list, change a want, open Hunt and check the finds inbox.

Tabs that are still open on the old app keep working, because the function names, arguments and results are unchanged. There is no automatic way back after the cut-over: data changed afterwards exists only in the new tables, and the pre-cut-over state is the backup plus the `*_legacy` tables. After the cut-over `wishlist_sync_from_legacy` is refused and `wishlist_reconciliation` reports the recorded cut-over instead. Finds can now also be reported for Collect wants. The `*_legacy` tables, the old private receipt tables and the wrapper functions are removed in a later cleanup release.

Apply through 023 only when you want the new data model present; the released 0.12.x app itself needs only 011, and migrations 012–020 are additive. Migration 022 adds collection sharing and the catalogue snapshot used by the unreleased Lorcana screens, which work on collections instead of lists. Migration 023 adds the catalogue index and provider-ID lookup used by Pokémon search; the 0.13.3 app needs it, and Pokémon card search shows only the sets already present in the multi-game catalogue (every set copied by migration 012 or imported since). Deploy the matching app together with 022 and 023 (013 replaces the physical table `private.catalogue_admins` with a view over the new role table, preserving every row and the old insert/delete instructions). Migration 016 copies the current lists, wants, finds and Lorcana inventories into the new `wishlist` and `collection` schemas. After applying it, run `select * from wishlist.reconcile();` in the SQL Editor: every row must show `ok = true`. Legacy idempotency receipts of deleted lists or users, and repeated operation IDs, cannot be migrated; migration 021 reports them in the `exceptions` column of the `receipts` row instead of failing it. Rows that cannot be represented are listed in `select * from wishlist.migration_exception;`; Lorcana inventory entries appear there until the Lorcana catalogue has been published from **Card database administration**, after which `select wishlist.sync_from_legacy();` copies them. Until migration 024 the mirror is repeatable and never changes the legacy tables, so existing screens keep working. Do not edit data through the new `wishlist_*` and `collection_*` RPCs on your real lists before the cut-over: the next mirror run overwrites it with the legacy state. Do not stop a fresh deployment at 001: it represents the former public legacy list; 002 removes anonymous access. Migrations are ordered history, not reset scripts, and several are not safe to rerun. Check installed migrations before applying missing files; do not replay the chain on an existing project. Migration 012 creates the `catalog` schema, seeds games, languages, finishes, rarities and traits, and copies the existing English Pokémon catalogue into it (about 7 seconds for 26,000 cards in a local test). Its Pokémon copy is repeatable through the administrator RPC `catalog_sync_pokemon_set`. Migration 013 also installs a trigger on `auth.users` that creates a display profile for each new account; it swallows its own errors, so it can never block sign-up. Future fixes should use new migrations rather than editing installed history.

Migration 012 relies on a UTF-8 database, which Supabase provides. After applying it, a catalogue administrator (the same `private.catalogue_admins` role as for Pokémon sets) sees **Card database administration** in Profile: choose an English LorcanaJSON `allCards.json` to publish Lorcana sets. See the [Lorcana guide](LORCANA.md#updating-the-card-database-administrators) and the [data model](DATA_MODEL.md).

After migration 006, follow [shared catalogue setup](SHARED_CATALOGUE.md) to designate a catalogue administrator and import English sets. This role is separate from list ownership. Until sets are imported, online catalogue search cannot discover their cards; existing lists and saved metadata are preserved.

Migration 007 enables Hunt find notifications and owner accept/decline actions. No extra credentials or services are required. Follow [social finds setup](SOCIAL_FINDS.md) for the UI flow and manual checks.

Migration 008 adds the owner-only merge used by DexTCG CSV imports. See [CSV import setup](DEXTCG_IMPORT.md). It retains existing priorities and the larger quantity, making repeated imports safe.

Migration 009 adds shared write/retry locking, protects final owners even during Auth-user deletion, keeps legacy public RPC signatures, and adds revision-aware catalogue metadata refresh. Export important collections, finish pending sync and close older tabs before upgrading.

Migration 010 adds restricted test pairs, sample isolation, sample-aware list membership reads and atomic sample resets. It creates no Auth user or sample lists automatically. Follow [test account provisioning](TEST_ACCOUNT.md) to create a dedicated email/password account and pair it with an authorized Google tester. Keep provisioning credentials outside the browser and repository.

The second migration immediately removes all anonymous reads and writes. It adds owners, list memberships, pending email invitations, authenticated RPCs, and membership-based RLS. The existing David & Arwen list and wants keep the same IDs, but nobody can access them until an administrator assigns the first owner.

## 4. Assign the existing David & Arwen list

1. Open the updated app and sign in once with David's or Arwen's Google account. The app will say that the account has no lists; this first sign-in creates the Supabase Auth user.
2. In the Supabase SQL Editor, run the following with the same Google email:

```sql
select private.assign_legacy_list_owner('owner@example.com');
```

3. Refresh the app. The existing **David & Arwen** list and its wants will appear.
4. Open **Manage lists → Edit list → Share this list** and invite the other person's Google email as an owner.

`assign_legacy_list_owner` is not executable by browser roles. It refuses to replace a different existing owner.

## 5. Creating and sharing other lists

Any signed-in user can create a private list with a 1–3 letter marker. The creator becomes its first owner. For example, your sister can create her list and invite her husband as an equal owner.

- If the invited email has already signed into Pokédex Hunt, access is added immediately.
- Otherwise a pending invitation is stored for 30 days and claimed automatically when that confirmed Google email signs in.
- Pokédex Hunt does not send invitation email yet; the owner should share the app link directly.
- Owners can invite equal co-owners or view-only members, change roles, remove members, rename the list, change its marker, and cancel pending invitations. The final owner cannot be removed or downgraded.

Authorization uses the immutable Supabase user UUID and current membership role. Email matching happens inside server-side functions against confirmed Auth accounts. The app exposes Google and restricted test sign-in; ordinary SQL authorization is provider-independent. The test registry and membership guards restrict sample boundaries regardless of how its Auth identity signs in. The legacy `shopping_lists.owner_id` is not the co-owner authorization source.

## Privacy and offline behavior

- The Google flow requests only `openid`, `email`, and `profile`.
- Signed-out users cannot read any database list.
- RLS checks membership for every list and want read; write and list-management RPCs require owner permission.
- Active wants use a separate browser-storage key for each user and list, and queued operations are filtered by user/list before flushing. Signing out clears active list views but does not erase browser data. Recovery retrieval is also scoped to the current account and accessible selected list, and is unavailable while signed out.
- The original `dex-hunt-wants-v1` device list is copied only into the first authenticated list context on that browser. The normal first-connect merge screen and recovery backup remain available.
- Catalogue metadata is shared in Supabase after migration 006. An administrator imports it from TCGdex; normal accounts have read-only access. Card scans remain at their source URLs and in device caches.
- Exact-card wants store their stable card ID, set, collector number, card name, language, variant label, priority, quantity and sync versions. Scan binaries remain at source URLs/in device caches; catalogue and social-report records may store image URLs.
- Quantity adjustments are atomic and idempotent. Recording one find decrements one outstanding copy; retrying the same queued operation cannot decrement twice.
- Offline startup and foreground restore saved memberships/snapshots with a restored SDK session for seven days after access verification. Selectable lists must have been opened and linked online. Saved all-list snapshots support offline Hunt; metadata/scans are downloaded separately. Revocation is learned on reconnection and checked before any queued write.
- Immutable operation batches and receipts preserve concurrent tabs' edits. Profile can export/discard unsent edits for the selected list; quota failures preserve previous data and malformed storage is not silently reset.
- Collected exact targets retain hidden versions for normal re-adds. First-connect merges keep red priority and the maximum local/shared quantity, with a recovery snapshot before choosing.

## Manual verification checklist

1. A signed-out browser cannot read `shopping_lists`, `species_wants`, memberships, or invitations with the publishable key.
2. David sees the assigned list; an unrelated signed-in account does not.
3. David invites Arwen, and Arwen sees the list only after signing into the invited Google account.
4. A co-owner can add, reprioritize, and collect wants; a viewer can read but cannot mutate through either the UI or RPC.
5. Create a second family list and confirm its members cannot see David & Arwen.
6. Remove a member and confirm refresh removes the list from their selector.
7. Switch between two lists and confirm counts, want tiles, and shopping matches change immediately.
8. Sign out on a shared device and confirm private wants disappear, including recovery downloads. Try the recovery control in both accounts and while signed out.
9. Queue an edit offline, switch accounts, reconnect, and confirm the queued operation remains bound to its original user and list.
10. Confirm the local and production Google redirects both complete without an OAuth redirect error.
11. Increase a Pokémon to two copies, record one find, and confirm one remains on a second device.
12. Add an exact target as Need, change it to Upgrade, change its quantity, and confirm its square badge and count sync. One card/language/finish target has one priority at a time. Collect its last copy and re-add it after refresh and after an offline collect/re-add.
13. For a card that matches both a species and exact target, use each find action separately and confirm the other target is unchanged.
14. Retry the same quantity operation after interrupting its response and confirm it decrements only once.
15. Confirm existing editor memberships became owners after migration 005.
16. Create several lists with distinct markers and confirm Shop by set combines their matches, sorts owned matches first, uses circles for species and squares for exact cards, and fades viewer markers.
17. Confirm two owners can rename the same list and manage members, but the final owner cannot be removed or changed to a viewer.

These are manual acceptance checks, not browser test results. The [remediation record](AUDIT_REMEDIATION.md) records automated regressions and 13 passing integration checks in isolated PostgreSQL. Live Supabase/PostgREST, OAuth redirects and interactive testing remain unverified.

## Official references

- [Supabase Google sign-in](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
- [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
- [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Supabase publishable versus secret keys](https://supabase.com/docs/guides/api/api-keys)
