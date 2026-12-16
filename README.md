# Pokédex Hunt

Pokédex Hunt is a mobile-first, installable shopping companion for an English Pokémon card binder. It keeps red missing-species wants and orange upgrade wants, groups matching cards by set, and retains the catalogue and downloaded scans on the device.

Version 0.9.1 displays one tile per card, with separate finishes, counts and actions underneath. This groups previously imported wants immediately; no re-import or additional migration is needed for this display change.

**Import DexTCG CSV** in Manage lists → Cards lets you preview one or several exports, import missing copies (Folder Quantity minus Quantity), preserve separate finishes, and review/download skipped rows. Japanese, Chinese and other unsupported locales are skipped. Re-imports preserve existing status and the larger quantity.

**Upgrade:** apply migration 008 after earlier migrations and reload the app. See [DexTCG import setup](docs/DEXTCG_IMPORT.md). This migration has not been applied by Codex. Earlier features use [social finds setup](docs/SOCIAL_FINDS.md) and [shared catalogue setup](docs/SHARED_CATALOGUE.md).

The shared English catalogue remains in Supabase. Exact-card search is independent of your wants, and Hunt joins cards to selected accessible lists. Catalogue administrators can import and refresh English sets from Profile. Existing lists, permissions, card IDs, quantities, and v2 backups remain compatible.

New card searches require an internet connection. Matching metadata is saved on the device; Profile can download wanted cards across all accessible collections for offline use. Images remain separately cached. Normal configured searches use Supabase, while TCGdex metadata downloads run only in the administrator importer. Unconfigured local-only installations retain direct downloads. Use Profile to export/import the selected collection, including quantities and exact cards.

List creation, naming, abbreviations and invitations are managed in dialogs from Manage lists. Profile shows the Google account name, owned/viewed list overview, backups and database tools.

Hunt includes all owned and view-only lists by default. Uncheck lists in step 1 to exclude their matches and markers, or choose Include all lists to restore them. Exclusions last for the current page session and are separate for each account. Found opens a chooser when several list/target combinations match. Owned targets update directly; viewed targets open a notification composer. The Hunt inbox covers every accessible list, independently of these filters. Notifications refresh while the app is open; this release does not send email or operating-system push alerts.

## Local development

Node 20 or newer is sufficient; there are no installed runtime dependencies.

```sh
npm test
npm start
```

Open `http://127.0.0.1:4173/`. GitHub Pages still serves the static files from the repository root; no build step was added.

## Supabase

Follow [docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md). The schema migrations are in `supabase/migrations/`, and browser configuration contains only the public project URL and publishable key. Never put a secret/service-role key, database password, Google client secret, or provisioning credential in this repository.

The next-feature plan is maintained in [docs/ROADMAP.md](docs/ROADMAP.md).
