# TCG Hunt

A mobile-first, installable companion for **Pokémon** and **Disney Lorcana** collectors: shared wishlists, a shopping "Hunt" mode, owned collections per finish, several card languages, and imports from DexTCG and Dreamborn. Static web app (no build step) on GitHub Pages with a Supabase backend. Version **0.14.0**.

> **New here? Read the [project guide](docs/PROJECT_GUIDE.md).** It covers how the app is built, how to run and change it, the current state of the database, and the pitfalls already met.

## What it does

- **Pokémon** — Need / Upgrade wants for species and exact cards, Hunt across all your lists by set, finds reported by viewers, a Collection tab with copies per finish, DexTCG imports (wishlist and owned copies), Japanese, Chinese and other card languages.
- **Disney Lorcana** — Collection (regular/foil), wishlists of cards, characters, sets and inks (Need / Upgrade / Collect), Hunt, Dreamborn import and export.
- **Both** — Google sign-in, owner/viewer sharing, "I found one" notifications, offline use, backups, and an administrator-managed shared card catalogue (TCGdex, PTCG-database, packs, LorcanaJSON).

The full tour, including how every screen looks, is in the [feature guide](docs/FEATURES.md).

## Documentation

| Read | For |
| --- | --- |
| [Project guide](docs/PROJECT_GUIDE.md) | Start here: stack, repository map, workflow, current state, gotchas, glossary |
| [Features](docs/FEATURES.md) | Every feature and the visual language |
| [Changelog](docs/CHANGELOG.md) | What changed in each version |
| [Roadmap](docs/ROADMAP.md) | Open work, ideas, known limits |
| [Architecture](docs/ARCHITECTURE.md) | Modules, sync, offline, security boundaries |
| [Data model](docs/DATA_MODEL.md) | Database design and per-migration implementation status |
| [Supabase setup](docs/SUPABASE_SETUP.md) | Project setup, migration order, cut-over |
| [Shared catalogue](docs/SHARED_CATALOGUE.md) | Catalogue administration, languages, packs and data sources |
| [DexTCG import](docs/DEXTCG_IMPORT.md) · [Lorcana](docs/LORCANA.md) · [Social finds](docs/SOCIAL_FINDS.md) · [Test account](docs/TEST_ACCOUNT.md) | Feature-specific guides |
| [Data contracts](docs/DATA_CONTRACTS.md) · [Audit](docs/ARCHITECTURE_AUDIT.md) · [Remediation](docs/AUDIT_REMEDIATION.md) | Historical design and audit records |
| [Third-party notices](THIRD_PARTY_NOTICES.md) | Data sources and licences |

## Local development

Node 20 or newer runs the development server and tests. There are no bundled runtime npm dependencies; a configured browser loads the pinned Supabase client from jsDelivr. The SQL suite uses development-only PostgreSQL packages installed with `npm ci`.

```sh
npm start              # http://127.0.0.1:4173/
npm run check          # static checks
npm test               # unit tests
npm run test:db        # isolated PostgreSQL integration tests (npm ci first)
npm run version:set -- 0.14.1
```

GitHub Pages serves the repository root as is. `npm run test:db` creates a throw-away loopback-only PostgreSQL under `.tmp`, runs the whole migration chain and concurrency checks, and never contacts Supabase.

## Supabase

Follow [docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md). Schema migrations are in `supabase/migrations/` (001–032) and are applied by hand in the SQL editor, in order, never edited once applied. The browser configuration (`config.js`) contains only the public project URL and publishable key. Never put a secret or service-role key, a database password, a Google client secret or any provisioning credential in this repository.

## Status

Unreleased personal project, deployed by the owner. Automated checks pass (144 unit tests, static checks, 93 PostgreSQL checks). Phone/browser acceptance of the newest screens remains with the owner. See the [roadmap](docs/ROADMAP.md) for what is open.
