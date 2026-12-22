# Pokédex Hunt

Pokédex Hunt is a mobile-first, installable companion for Pokémon wishlists and English Lorcana collections. Pokémon keeps red missing-species wants and orange upgrade wants, shared hunts and offline downloads. Lorcana tracks owned copies separately for regular and foil printings.

Unreleased, version 0.13.8: migrations 012–029 and a **Card database administration** panel lay the foundation for one multi-game, multilingual data model ([data model](docs/DATA_MODEL.md)): catalogue, accounts/profiles, a catalogue read API, and `wishlist` and `collection` schemas with need / upgrade / collect modes. Administrators can publish new Lorcana sets from a LorcanaJSON file; the Pokémon importer fills the same catalogue. The Lorcana screens read that catalogue and use shareable collections, **and now shareable Lorcana wishlists** (cards, characters, sets and inks, as Need, Upgrade or Collect); Pokémon card search reads the catalogue too with rarity and card-type filters. Migration 024 is the **cut-over** (lists, sharing, wants, finds and Hunt run on the new tables behind unchanged function names) and migration 025 **deletes the legacy tables**; read [the setup guide](docs/SUPABASE_SETUP.md) before applying either. **Lorcana Hunt** (migration 028) lists the cards your wishlists still look for; owners tap Got it to add them to the collection and viewers report finds. The Pokémon **Collection** tab (migration 029) tracks owned copies per finish in the same shareable collections, imports DexTCG exports as copies owned (set or add) and exports a spreadsheet or backup.

Version 0.12.1 fixes a misleading list-members error during cached/offline startup and resume. Sharing controls wait for verified online owner access and member loading retries after reconnection, including when the selected list stays the same. No new database migration is required. All 64 unit tests and static checks pass; phone/browser acceptance and deployment remain outstanding.

Version 0.12.0 adds a **Card game** selector and Lorcana inventory under the selected list. Browse 3,556 English printings, edit owned counts, preview Dreamborn CSV imports, export mapped cards for Dreamborn and keep complete JSON backups. The supplied starter-deck CSV resolves all 55 rows and 120 copies in round-trip tests. Shared inventory uses existing owner/viewer memberships and migration 011. Promo/special-printing Dreamborn mappings remain unverified and are explicitly reported; see the [Lorcana guide](docs/LORCANA.md). Live deployment and Dreamborn's own import preview have not been performed.

Version 0.11.0 adds a restricted email/password test identity and two resettable sample wishlists with opposite owner/viewer roles. An administrator pairs the dedicated account with an authorized Google user; Profile then offers sample creation/reset and signed-out test login. Both accounts use the normal Hunt notifications, decisions and feedback. See [test account setup and acceptance](docs/TEST_ACCOUNT.md). No second Google account is required.

The audit fixes from 0.10.0 remain in place: scoped recovery, offline snapshots, concurrent-tab queues, quantity-preserving merges and catalogue/image refresh. CSV imports still default to **Ignore variants — accept any finish**. See the [remediation record](docs/AUDIT_REMEDIATION.md).

**Import DexTCG CSV** in Manage lists → Cards lets you preview one or several exports, import missing copies (Folder Quantity minus Quantity), choose how to handle finishes, and review/download skipped rows. Japanese, Chinese and other unsupported locales are skipped. Re-imports preserve existing status and the larger quantity. Existing finish-specific wants remain until cleared; a [manual list reset script](supabase/scripts/reset_list_card_wants.sql) is included for a fresh import. See [cleanup instructions](docs/DEXTCG_IMPORT.md#clear-old-card-wants-and-re-import).

**Upgrade:** apply migration 011 after 001–010 if it is not installed yet, then deploy/reload the 0.12.1 app, including `data/lorcana-en.json`. Export important collections, finish pending sync and close older tabs before upgrading. Test Auth user creation and pairing are separate administrator steps. No migration, account provisioning or deployment has been performed on your live project. See [Supabase setup](docs/SUPABASE_SETUP.md) and [test account setup](docs/TEST_ACCOUNT.md).

The shared English Pokémon catalogue remains in Supabase. Exact-card search is independent of your wants, and Hunt joins cards to selected accessible lists. Catalogue administrators can import and refresh English sets from Profile. Existing lists, permissions, card IDs, quantities, and v2 backups remain compatible.

New Pokémon card searches require an internet connection. Matching metadata is saved on the device; Profile can download wanted cards across all accessible collections for offline use. Images remain separately cached. Normal configured Pokémon searches use Supabase, while TCGdex metadata downloads run only in the administrator importer. Unconfigured local-only installations retain direct downloads. Use Profile to export/import the selected Pokémon wishlist, including quantities and exact cards. Lorcana uses bundled metadata, separate inventory backups and online shared writes; recently downloaded inventory remains readable offline.

**Offline use:** a restored sign-in session can reopen saved lists for seven days after membership verification. Open and link each selectable list online first; download matching metadata/scans for offline Hunt. Access is checked again before queued writes reach Supabase. Sign-out hides private views but does not erase browser data. New Pokémon searches, DexTCG matching/saving and social notifications require a connection. Shared Lorcana inventory edits and imports also require a connection; they are not queued offline.

List creation, naming, abbreviations and invitations are managed in dialogs from Manage lists. Profile shows the Google account name, owned/viewed list overview, backups and database tools.

Hunt includes all owned and view-only lists by default. Uncheck lists in step 1 to exclude their matches and markers, or choose Include all lists to restore them. Exclusions last for the current page session and are separate for each account. Found opens a chooser when several list/target combinations match. Owned targets update directly; viewed targets open a notification composer. The Hunt inbox covers every accessible list, independently of these filters. Notifications refresh while the app is open; this release does not send email or operating-system push alerts.

## Local development

Node 20 or newer runs the development server and unit tests. There are no bundled runtime npm dependencies; a configured browser loads the pinned Supabase client from jsDelivr. The optional SQL suite uses development-only PostgreSQL packages installed with `npm ci`.

```sh
npm test
npm run check
npm start
```

Open `http://127.0.0.1:4173/`. GitHub Pages still serves the static files from the repository root; no build step was added.

`npm run test:audit` runs focused sync regressions. For actual SQL checks, run `npm ci` followed by `npm run test:db`: the harness creates a fresh loopback-only PostgreSQL database under `.tmp`, tests the full migration chain and concurrent writes, then stops the server. It never uses the app configuration or contacts Supabase. Browser/OAuth/deployed PostgREST acceptance remains with the user.

## Supabase

Follow [docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md). The schema migrations are in `supabase/migrations/`, and browser configuration contains only the public project URL and publishable key. Never put a secret/service-role key, database password, Google client secret, or provisioning credential in this repository.

The [architecture reference](docs/ARCHITECTURE.md) covers modules, schema, permissions, data flows and offline storage. The [audit report](docs/ARCHITECTURE_AUDIT.md) preserves the original findings; the [remediation record](docs/AUDIT_REMEDIATION.md) and [data contracts](docs/DATA_CONTRACTS.md) describe their resolution and future-feature boundaries. The next-feature plan is maintained in [docs/ROADMAP.md](docs/ROADMAP.md).
