# Pokédex Hunt

Pokédex Hunt is a mobile-first, installable shopping companion for an English Pokémon card binder. It keeps red missing-species wants and orange upgrade wants, groups matching cards by set, and retains the catalogue and downloaded scans on the device.

Version 0.7.0 adds a shared English physical-card catalogue in Supabase. Exact-card search reads it independently of your wants; Hunt joins cards to all selected accessible lists. A separate catalogue administrator can import every English set, refresh individual sets, and resume the initial import from Profile. Includes Trainer and Energy cards, rarity, images, variant flags, series, and Pokémon links. Existing lists, permissions, card IDs, quantities, and v2 backups remain compatible.

**Setup required:** apply migration 006, designate a catalogue administrator, and import the sets. See [shared catalogue setup](docs/SHARED_CATALOGUE.md). This migration and the initial import have not been applied to your live project.

New card searches require an internet connection. Matching metadata is saved on the device; Profile can download wanted cards across all accessible collections for offline use. Images remain separately cached. Normal configured searches use Supabase, while TCGdex metadata downloads run only in the administrator importer. Unconfigured local-only installations retain direct downloads. Use Profile to export/import the selected collection, including quantities and exact cards.

List creation, naming, abbreviations and invitations are managed in dialogs from Manage lists. Profile shows the Google account name, owned/viewed list overview, backups and database tools.

Hunt includes all owned and view-only lists by default. Uncheck lists in step 1 to exclude their matches and markers, or choose Include all lists to restore them. Exclusions last for the current page session and are separate for each account. Each result has a Found button: a single owned target is marked directly; multiple matching owned lists or target types open a chooser. Each find decrements only the chosen target by one copy. Notifications for other owners are planned for a later version.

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
