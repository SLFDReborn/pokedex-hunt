# Supabase setup for private family lists

Version 0.5.0 uses Google through Supabase Auth. Every shopping list is private: only its owners and explicitly invited viewers can read it. Owners can create multiple lists, manage equal co-owners or viewers, rename lists, change markers, remove access, and cancel pending invitations.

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

## 3. Apply the private-list migration

Apply the migrations in filename order with the Supabase CLI, or paste only the migrations not yet installed into the SQL Editor:

1. `supabase/migrations/202612120001_shared_species_wants.sql`
2. `supabase/migrations/202612120002_private_family_lists.sql`
3. `supabase/migrations/202612120003_fix_create_list_owner.sql`
4. `supabase/migrations/202612120004_exact_cards_and_quantities.sql`
5. `supabase/migrations/202612120005_list_markers_and_coowners.sql`
6. `supabase/migrations/202612130006_shared_catalogue.sql`
7. `supabase/migrations/202612150007_social_finds.sql`
8. `supabase/migrations/202612160008_dextcg_import.sql`

After migration 006, follow [shared catalogue setup](SHARED_CATALOGUE.md) to designate a catalogue administrator and import English sets. This role is separate from list ownership. Until sets are imported, online catalogue search cannot discover their cards; existing lists and saved metadata are preserved.

Migration 007 enables Hunt find notifications and owner accept/decline actions. No extra credentials or services are required. Follow [social finds setup](SOCIAL_FINDS.md) for the UI flow and manual checks.

Migration 008 adds the owner-only merge used by DexTCG CSV imports. See [CSV import setup](DEXTCG_IMPORT.md). It retains existing priorities and the larger quantity, making repeated imports safe.

The second migration immediately removes all anonymous reads and writes. It adds owners, list memberships, pending email invitations, authenticated RPCs, and membership-based RLS. The existing David & Arwen list and wants keep the same IDs, but nobody can access them until an administrator assigns the first owner.

## 4. Assign the existing David & Arwen list

1. Open the updated app and sign in once with David's or Arwen's Google account. The app will say that the account has no lists; this first sign-in creates the Supabase Auth user.
2. In the Supabase SQL Editor, run the following with the same Google email:

```sql
select private.assign_legacy_list_owner('owner@example.com');
```

3. Refresh the app. The existing **David & Arwen** list and its wants will appear.
4. Open **Manage & offline → Share this list** and invite the other person's Google email as an owner.

`assign_legacy_list_owner` is not executable by browser roles. It refuses to replace a different existing owner.

## 5. Creating and sharing other lists

Any signed-in user can create a private list with a 1–3 letter marker. The creator becomes its first owner. For example, your sister can create her list and invite her husband as an equal owner.

- If the invited email has already signed into Pokédex Hunt, access is added immediately.
- Otherwise a pending invitation is stored for 30 days and claimed automatically when that confirmed Google email signs in.
- Pokédex Hunt does not send invitation email yet; the owner should share the app link directly.
- Owners can invite equal co-owners or view-only members, change roles, remove members, rename the list, change its marker, and cancel pending invitations. The final owner cannot be removed or downgraded.

Authorization uses the immutable Supabase user UUID. Email is used only inside a server-side function to match a pending invitation to the confirmed Google account.

## Privacy and offline behavior

- The Google flow requests only `openid`, `email`, and `profile`.
- Signed-out users cannot read any database list.
- RLS checks membership for every list and want read; write and list-management RPCs require owner permission.
- Cached wants use a separate browser-storage key for each user and list. Signing out hides the previous list from the app, and another account cannot flush its queued operations.
- The original `dex-hunt-wants-v1` device list is copied only into the first authenticated list context on that browser. The normal first-connect merge screen and recovery backup remain available.
- Catalogue metadata is shared in Supabase after migration 006. An administrator imports it from TCGdex; normal accounts have read-only access. Card scans remain at their source URLs and in device caches.
- Exact-card wants store only their stable catalogue ID, set, collector number, language, variant label, status, and outstanding quantity. Scans remain device-local.
- Quantity adjustments are atomic and idempotent. Recording one find decrements one outstanding copy; retrying the same queued operation cannot decrement twice.

## Manual verification checklist

1. A signed-out browser cannot read `shopping_lists`, `species_wants`, memberships, or invitations with the publishable key.
2. David sees the assigned list; an unrelated signed-in account does not.
3. David invites Arwen, and Arwen sees the list only after signing into the invited Google account.
4. A co-owner can add, reprioritize, and collect wants; a viewer can read but cannot mutate through either the UI or RPC.
5. Create a second family list and confirm its members cannot see David & Arwen.
6. Remove a member and confirm refresh removes the list from their selector.
7. Switch between two lists and confirm counts, want tiles, and shopping matches change immediately.
8. Sign out on a shared device and confirm the private wants disappear from the UI.
9. Queue an edit offline, switch accounts, reconnect, and confirm the queued operation remains bound to its original user and list.
10. Confirm the local and production Google redirects both complete without an OAuth redirect error.
11. Increase a Pokémon to two copies, record one find, and confirm one remains on a second device.
12. Add an exact card as both needed and upgrade, change its quantity, and confirm its square badge and count sync.
13. For a card that matches both a species and exact target, use each find action separately and confirm the other target is unchanged.
14. Retry the same quantity operation after interrupting its response and confirm it decrements only once.
15. Confirm existing editor memberships became owners after migration 005.
16. Create several lists with distinct markers and confirm Shop by set combines their matches, sorts owned matches first, uses circles for species and squares for exact cards, and fades viewer markers.
17. Confirm two owners can rename the same list and manage members, but the final owner cannot be removed or changed to a viewer.

## Official references

- [Supabase Google sign-in](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
- [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
- [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Supabase publishable versus secret keys](https://supabase.com/docs/guides/api/api-keys)
