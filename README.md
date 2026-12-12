# Pokédex Hunt

Pokédex Hunt is a mobile-first, installable shopping companion for an English Pokémon card binder. It keeps red missing-species wants and orange upgrade wants, groups matching cards by set, and retains the catalogue and downloaded scans on the device.

Version 0.3.1 adds Google sign-in and private Supabase family lists, including a mobile OAuth redirect fix. Owners can create multiple lists, invite editors or viewers, remove access, and switch lists without signing in again. With blank values in `config.js`, the app continues to work entirely locally and keeps the v1 backup format.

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
