# Pokédex Hunt

Pokédex Hunt is a mobile-first, installable shopping companion for an English Pokémon card binder. It keeps red missing-species wants and orange upgrade wants, groups matching cards by set, and retains the catalogue and downloaded scans on the device.

Version 0.2.0 adds optional, no-login Supabase sync for one shared **David & Arwen** list. With blank values in `config.js`, the app continues to work entirely locally and keeps the v1 backup format and `dex-hunt-wants-v1` storage key.

## Local development

Node 20 or newer is sufficient; there are no installed runtime dependencies.

```sh
npm test
npm start
```

Open `http://127.0.0.1:4173/`. GitHub Pages still serves the static files from the repository root; no build step was added.

## Supabase

Follow [docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md). The schema migration is in `supabase/migrations/`, and browser configuration contains only public project/list values. Never put a secret/service-role key, database password, OAuth client secret, or provisioning credential in this repository.

The next-feature plan is maintained in [docs/ROADMAP.md](docs/ROADMAP.md).
