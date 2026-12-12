# Supabase setup for one shared list

This release uses Supabase Postgres on the Free plan while GitHub Pages remains the frontend host. It deliberately has no login: every installed copy of the app uses Supabase's public `anon` role to access the same **David & Arwen** list.

Only want records sync. TCGdex catalogue data and all scans remain in the browser's IndexedDB/Cache Storage.

## Security boundary

The project URL and publishable key are public browser configuration, not credentials for a person. Anyone who obtains the deployed app or those values can read and edit this one shared list. Do not store private information in it.

RLS still restricts reads and RPC writes to the fixed list ID `71b85130-88c7-4a63-a5c6-49160e89d850`. Direct table inserts, updates, and deletes remain revoked. A future multi-user migration can add Supabase Auth, list memberships, and editor/viewer permissions without changing the existing list or want identities.

## 1. Create the project and apply the migration

1. Create a Supabase project.
2. Apply `supabase/migrations/202612120001_shared_species_wants.sql` with the Supabase CLI (`supabase db push`) or paste it into the SQL Editor.
3. Confirm that the `David & Arwen` list exists with ID `71b85130-88c7-4a63-a5c6-49160e89d850`.

The migration enables and forces RLS on every exposed table. Mutations are only possible through `apply_species_want`, which checks the fixed list ID, expected row version, and unique operation ID. Collected wants remain as null-priority tombstones so a stale offline edit cannot recreate them.

Do not run a production migration or change the live project without explicit approval.

## 2. Add the public browser configuration

Copy the Project URL and **publishable key** from the Supabase Connect dialog into `config.js`:

```js
export default {
  supabaseUrl: 'https://your-project-ref.supabase.co',
  supabasePublishableKey: 'sb_publishable_...',
  sharedListId: '71b85130-88c7-4a63-a5c6-49160e89d850',
  sharedListName: 'David & Arwen',
  clientModuleUrl: 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.90.1/+esm'
};
```

No OAuth provider, redirect URL, email delivery, or Auth user is required. Never substitute a secret/service-role key, database password, OAuth client secret, or other provisioning credential.

## 3. First-device behavior

- A blank device pulls the shared list automatically.
- A device with local wants pauses before linking and shows local/shared/merged counts.
- **Merge this device into shared** adds device-only wants and uses red when priorities collide.
- **Use the shared list** does not upload the old device list.
- Before either choice, the original v1 local list is saved in `dex-hunt-pre-sync-backups-v1` and can be downloaded from the sync panel.
- Retries are safe. Writes are individual species operations, never whole-list replacement.

JSON merge imports sync normally. A replace import on a linked shared list requires typing `REPLACE`, saves another recovery backup, and emits explicit per-species changes/tombstones. The v1 JSON remains importable.

## 4. Verification checklist

1. With only the publishable configuration, two browser profiles see the same shared counts.
2. Add, change priority, and collect from either profile, then refresh the other.
3. Put one profile offline, edit, reload, reconnect, and confirm the pending count clears.
4. Edit different species in both profiles before refresh; both changes must survive.
5. Queue an old priority change offline, collect the same species elsewhere, reconnect, and confirm the collected tombstone wins.
6. Retry an operation after interrupting its response; the version must increment only once.
7. Attempt reads and RPC writes with another list UUID; RLS/the RPC must reject them.
8. Attempt direct table insert, update, and delete calls with the publishable key; privileges must reject them.
9. Block or pause the backend; local shopping and queued edits must keep working.
10. Run the normal two-step mobile shopping flow and confirm downloaded catalogue data and scans still work offline.

Free-plan projects with insufficient database activity over a seven-day window may be paused; the local app continues working and pending operations retry after the project is restored.

## Schema extension boundary

Future migrations must keep the existing `(list_id, dex_number)` identity and tombstones import-compatible. Exact physical-card targets should be added as separate stable records keyed by list plus a catalogue identifier, with explicit language, collector number, and finish/variant fields rather than overloading `species_wants`. Quantity starts at one and should use a versioned outstanding-count field and an idempotent decrement RPC.

## Official references

- [Secure frontend data access and RLS](https://supabase.com/docs/guides/database/secure-data)
- [Publishable versus secret keys](https://supabase.com/docs/guides/getting-started/api-keys)
- [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Free project pausing](https://supabase.com/docs/guides/platform/free-project-pausing)
