# Restricted test account and sample wishlists

> Written for 0.11.0. Since migration 024 the sample lists are ordinary `wishlist.list` rows (the registry in `private.test_pairs` / `private.test_sample_lists` was re-pointed, list IDs unchanged) and the functions keep their names. Only Pokémon sample wishlists exist; the tester pair still works the same way.

## Release plan and decisions

Step 2 uses an administrator-created, confirmed Supabase email/password identity paired with one authorized tester's existing Google UUID. There is no signup, impersonation, embedded credential or administrator key in the app. Switching means signing out, then using Google or the test credentials. Supabase sessions still synchronize across tabs; use a separate browser profile to keep both identities open simultaneously.

Profile offers restricted test sign-in when signed out. A provisioned pair sees a sample-data panel. Two sample lists reverse owner/viewer roles, use ordinary memberships and the existing Hunt inbox. Each contains a species target and an exact target from an already imported English Pokémon card, with two copies and Need/Upgrade priorities. Sample names start with `[TEST]`. No fake catalogue records are published.

Migration 010 adds a private pair registry, sample-list registry, administrator-only provisioning and authenticated status/reset RPCs. Membership/invitation guards prevent a test identity joining real lists and prevent outsiders joining sample lists. Ordinary owner/viewer checks continue to authorize all edits and social actions. Reset is restricted to either member of an active pair and atomically replaces only that pair's registered sample lists and notifications. It uses fresh list UUIDs and an expected run UUID so delayed edits and concurrent reset retries cannot change a fresh run. Old operation receipts remain for retry safety.

Account changes must clear private views, dialogs, social drafts and pending UI requests; persisted writes and recovery backups remain scoped to their original account/list. Local legacy wants must never be copied into sample lists. Reset works online only. Close other test tabs and finish or discard sample edits before resetting; stale tabs will learn that their old lists no longer exist.

## Provisioning

1. Apply migrations 001–010 in order, applying only files not already installed. Deploy the matching app. This repository work does not change your hosted project.
2. Keep Google enabled. Enable email/password authentication in Supabase. Do not enable public signup for this feature; review the project's signup setting separately if you intentionally allow new Google users. The app exposes no email signup flow. Keep existing email confirmation requirements.
3. In Supabase's trusted administrator environment, create a **new dedicated** email/password Auth user with a strong unique password and a confirmed address you control (an email alias is sufficient; no second Google account is required). Name it `Pokédex Test`. Deliver its credentials privately to the authorized tester. Never commit credentials or enter administrator keys into the app.
4. Copy the existing Google user's UUID and new test user's UUID from Authentication. In the SQL Editor run:

   ```sql
   select private.provision_test_pair('GOOGLE_USER_UUID'::uuid, 'TEST_USER_UUID'::uuid);
   ```

   The test identity must have no existing lists, memberships, pending invitations or catalogue administrator role. One identity cannot participate in multiple pairs. The function refuses to adopt existing real lists. Provisioning does not seed data yet.
5. Sign in as either paired account. In Profile choose **Create sample wishlists**. At least one English Pokémon card must already exist in the shared catalogue. The panel names the card and set to use in Hunt. A missing catalogue leaves existing sample data intact.
6. To repeat, use **Reset sample wishlists**, read the confirmation and continue. Both paired accounts can reset their own samples. Real lists are never reset by this operation.

For revocation, ban the dedicated test Auth user in Supabase and set `active = false` on its row in `private.test_pairs` from the SQL Editor. Deactivation alone disables sample status/reset, not ordinary existing memberships or cached offline access. To remove online sample access, delete only lists joined through `private.test_sample_lists` for that pair; their wants and notifications cascade. Keep the pair registry to retain the boundary that prevents this identity joining real lists. Browser copies follow the existing offline retention policy. Do not delete the Auth user while it remains a final owner.

The implementation follows Supabase's [password sign-in API](https://supabase.com/docs/reference/javascript/auth-signinwithpassword) and [administrator user creation](https://supabase.com/docs/reference/javascript/auth-admin-createuser). Administrator credentials belong only in the trusted provisioning environment.

## Acceptance

1. Google sign-in still works. The dedicated password signs into the test account; incorrect credentials and an unregistered email account do not replace the active app session. Password fields clear after submission and when the dialog closes. Sign out before changing accounts.
2. As Google user, create samples and see `[TEST] Your wishlist` as owner and `[TEST] Partner wishlist` as viewer. The test account sees the opposite. Real list membership remains unchanged.
3. In Hunt select the sample card's set. Report a species find for the viewed list with a note. Switch identities, open the inbox, accept with feedback and confirm exactly one copy is deducted. Switch back and read the feedback.
4. Repeat for an exact-card target, declining with feedback; its quantity stays unchanged. Check the reverse direction as well. Test owner/viewer changes between the pair through normal sharing controls, then reset to restore baseline roles.
5. Queue a sample edit offline, switch accounts and reconnect. It must remain bound to the original account/list. Confirm dialogs, drafts, search results and recovery exports do not show the previous account's private state.
6. Reset twice, including from two tabs with the same run UUID. Only the first reset succeeds. Old list IDs disappear, both new lists contain baseline quantities, old sample notifications disappear, and real lists/notifications/catalogue stay unchanged. A delayed write to an old list must fail.
7. An unrelated authenticated user and an anonymous caller cannot reset or read samples. The test account cannot create/join a real list or become catalogue administrator through the app. Sample owners cannot invite unrelated users. Removing/demoting the final owner still fails.

Local verification on 2026-12-19: 51 unit tests pass, static syntax/DOM/shell/documentation checks pass, and all 20 PostgreSQL integration checks pass against migrations 001–010 in a fresh loopback-only database. New checks cover restricted session promotion, operator provisioning, reversed memberships, sharing denials, both directions of social decisions/feedback, concurrent reset, stale writes, pair isolation, missing catalogue rollback and deactivation. No hosted migration, Auth provisioning, deployment or interactive browser test was performed. The checklist above remains the hosted acceptance plan.
