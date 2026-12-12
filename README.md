# Pokédex Hunt

Pokédex Hunt is a mobile-first, installable shopping companion for an English Pokémon card binder. It keeps red missing-species wants and orange upgrade wants, groups matching cards by set, and retains the catalogue and downloaded scans on the device.

Version 0.4.1 adds exact-card wants and multiple outstanding copies for both Pokémon and exact cards, with a mobile cache fix for quantity actions. Google-authenticated private family lists remain the sync boundary. Existing v1 backups stay importable; v2 exports include quantities and exact-card identities.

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
