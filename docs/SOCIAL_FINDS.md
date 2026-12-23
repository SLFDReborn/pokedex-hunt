# Hunt finds and feedback

> Written for 0.8–0.10. Since migration 024 the reports live in `wishlist.find` (the old `hunt_finds` table is gone) behind the same function names, finds also work for Need, Upgrade and Collect wants, and Lorcana has its own inbox (`wishlist_find_inbox(game)`); accepting a find adds the card to the linked collection when the owner can edit it (see [LORCANA.md](LORCANA.md)). Behaviour and rules below still apply.

## Enable

Part of the normal migration chain ([SUPABASE_SETUP.md](SUPABASE_SETUP.md)): migration 007 introduced finds, 009 serializes owner review with other want writes, 020/024 moved them to the new schema. No new keys, notification service, or catalogue re-import are needed.

## Flow

- Every matching Hunt card has the same **Found** button, including cards matching only viewed lists.
- If several list/target combinations match, the existing chooser includes all of them. A single target goes straight to its action.
- For an owned list, the existing one-copy find action is unchanged.
- For a viewed list, a popup lets the finder include an optional note (up to 1,000 characters), then notify the owners about one copy. Sending does not change any wants.
- The Hunt map icon shows the number of pending finds plus unread responses to the user's own finds. The button at the top of Hunt separates the counts into finds to review and feedback updates. Counts cover every accessible list, regardless of Hunt's set/list selection.
- The button opens a popup with Previous/Next navigation and one card per page: card image when available, card/set/number, target list and target type, finder, timestamp, and note.
- Owners can **Accept** or **Decline**, with optional feedback in either case. Accept decrements only the reported target by one copy. Decline changes no wants. Both return a response to the finder in the same inbox; **Got it** clears that response's badge count.
- The first co-owner decision wins. All owners share the pending find; accepting or declining removes it from their pending inboxes. A concurrent reviewer sees the recorded outcome without another quantity change.
- If the want has already been collected or removed, accepting is refused with guidance to decline instead. The action never recreates a want or decrements a different target.

These are in-app notifications. They refresh on sign-in, opening Hunt/the inbox, reconnecting, returning to the app, and roughly every 30 seconds while the app is visible. Background polling pauses while the review popup is open so the card cannot change under your feedback; decisions refresh the inbox and always check current server state. There is also a manual Refresh button. They do not send email or operating-system push notifications, and the app does not need notification permission.

## Privacy and reliability

`hunt_finds` has RLS enabled and no direct browser grants. Its four RPCs check the current session and membership. Only a current viewer can submit for a list; only current owners can see incoming reports or decide them. Senders can read their own unread responses only while still a member. Other viewers and unrelated accounts cannot read reports, notes, or feedback. Auth profile display names (normally from Google), with generic fallbacks, are used; account emails are not exposed by this feature.

Species finds must reference a shared-catalogue card linked to the requested Pokémon. Exact finds must match an outstanding exact target, including language and variant. Card details and finder names are copied from server-side records rather than accepted from the browser.

Each submission has a stable retry ID. There can be only one pending report from the same finder for the same card/list/target. A duplicate returns the existing report; it does not overwrite its note. After a decision, another copy can be reported if still wanted. Reviews lock the report and update the want and decision in one transaction. Repeating an accept, or accepting concurrently from another owner account, cannot deduct twice. Existing want versions and quantity versions are updated consistently with direct finds.

Sending, reviewing, and acknowledging notifications require a connection. Draft notes/feedback and inbox contents stay in memory, are cleared on account changes, and are not added to collection backups. Owned-list finds can queue in a restored offline context for seven days after membership verification; previously opened/linked lists and the SDK session must be saved. Reconnection rechecks access before flushing. If a response is lost, retry the same action; the server retains the first outcome. Reopening Found creates a new submission ID: pending-target uniqueness prevents a duplicate while the earlier report is pending, but after a decision it can create a new report for another wanted copy. It is not a durable retry of the previous submission.

Resolved records remain in Supabase for idempotency; there is no history or retention-management UI in this release. Deleting a list cascades to its reports.

## Manual checks

1. As a viewer, find a card for an owner's list and include a note. Verify that wants remain unchanged and the owner sees one Hunt badge and the note.
2. Send another different card. Verify the count, Previous/Next pages, and that each note stays with its card.
3. Accept one with feedback. Check the right species/exact target loses exactly one copy, and the finder receives the result and feedback.
4. Decline another with feedback. Check wants are unchanged, then acknowledge the response as the finder.
5. Review the same find in two co-owner accounts, and retry after an interrupted response. Only the first decision should take effect.
6. Submit a duplicate, remove/revoke access before reviewing, and try accepting a target that has already been collected. Verify that duplicate notifications and unauthorized edits are prevented.
7. Check the popup on phone/tablet/desktop, reconnect after going offline, and sign out/switch accounts while a request is pending.

The isolated PostgreSQL suite now executes submission, concurrent co-owner acceptance, feedback and membership-boundary checks. See the [remediation record](AUDIT_REMEDIATION.md). Browser interactions, OAuth and deployed Supabase/PostgREST acceptance remain with the user.
