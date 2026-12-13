# Pokédex Hunt

Pokédex Hunt is a mobile-first, installable shopping companion for an English Pokémon card binder. It keeps red missing-species wants and orange upgrade wants, groups matching cards by set, and retains the catalogue and downloaded scans on the device.

Version 0.6.2 introduces three bottom-navigation destinations: Manage lists, Hunt, and Profile. Pokémon and exact-card wants have separate tabs and search dialogs. Exact-card discovery searches TCGdex online independently of downloaded wants, with Pokémon, set and card-number filters. Hunt supports whole-series selection, and Profile groups collection sharing, ownership counts and offline backups. Existing private-list permissions and v2 backups remain compatible; this release needs no new database migration.

New card searches require an internet connection. Chosen card records are saved on the device, and Hunt downloads missing records for accessible collections when online. The Pokémon name index is saved after its first successful download. Use Profile to export/import the selected collection, including quantities and exact cards.

List creation, naming, abbreviations and invitations are managed in dialogs from Manage lists. Profile shows the Google account name, owned/viewed list overview, backups and database tools.

Hunt includes all owned and view-only lists by default. Uncheck lists in step 1 to exclude their matches and markers, or choose Include all lists to restore them. Exclusions last for the current page session and are separate for each account. The results-screen selector only controls where finds are recorded.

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
