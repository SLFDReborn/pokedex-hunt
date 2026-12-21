-- Wishlist finds API (phase 3f of docs/DATA_MODEL.md). Apply after 019. Additive: nothing in the app calls these yet.
-- A viewer reports a card that matches an open need or upgrade want; an owner accepts (which lowers the want) or declines.
-- Collect wants have no quantity to lower, so finds apply to need and upgrade wants only for now.
begin;

create function public.wishlist_submit_find(p_id uuid, p_list_id uuid, p_card_id uuid, p_want_id uuid, p_note text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_user uuid := auth.uid(); v_note text := btrim(coalesce(p_note, '')); v_want wishlist.want%rowtype; v_existing wishlist.find%rowtype; v_name text;
begin
 if v_user is null then raise insufficient_privilege using message = 'Sign in to report a find'; end if;
 if wishlist.permission(p_list_id, v_user) is distinct from 'viewer' then
  raise insufficient_privilege using message = 'You must currently view this list to notify its owners. Owners can record finds directly.';
 end if;
 if p_id is null or p_card_id is null or p_want_id is null or char_length(v_note) > 1000 then raise check_violation using message = 'Invalid find details'; end if;
 -- Serialize retries of one request ID, including across different targets.
 perform pg_advisory_xact_lock(hashtextextended('hunt-find:' || p_id::text, 0));
 select * into v_existing from wishlist.find f where f.id = p_id;
 if found then
  if v_existing.sender_id is distinct from v_user or v_existing.list_id <> p_list_id or v_existing.card_id <> p_card_id or v_existing.want_id is distinct from p_want_id
   then raise integrity_constraint_violation using message = 'This request ID belongs to another find'; end if;
  return jsonb_build_object('id', v_existing.id, 'status', v_existing.status, 'duplicate', true);
 end if;
 select * into v_want from wishlist.want w where w.id = p_want_id and w.list_id = p_list_id;
 if not found or v_want.mode is null then raise check_violation using message = 'This target is no longer wanted. Refresh Hunt.'; end if;
 if v_want.mode = 'collect' then raise check_violation using message = 'Finds can be reported for need and upgrade wants'; end if;
 if v_want.quantity < 1 then raise check_violation using message = 'This target is no longer wanted. Refresh Hunt.'; end if;
 if v_want.target_kind = 'card' and v_want.card_id <> p_card_id then raise check_violation using message = 'This card does not match the want'; end if;
 if v_want.target_kind = 'subject' and not exists (select 1 from catalog.card_subject cs where cs.card_id = p_card_id and cs.subject_id = v_want.subject_id)
  then raise check_violation using message = 'This card does not match the selected subject'; end if;
 v_name := left(coalesce(accounts.display_name(v_user), 'A collector'), 120);
 insert into wishlist.find(id, list_id, sender_id, finder_name, want_id, card_id, subject_id, finish_id, note)
 values (p_id, p_list_id, v_user, v_name, v_want.id, p_card_id, v_want.subject_id, v_want.finish_id, v_note)
 on conflict do nothing returning * into v_existing;
 if not found then
  select * into v_existing from wishlist.find f where f.sender_id = v_user and f.list_id = p_list_id and f.card_id = p_card_id
   and coalesce(f.subject_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(v_want.subject_id, '00000000-0000-0000-0000-000000000000'::uuid)
   and coalesce(f.finish_id, 0) = coalesce(v_want.finish_id, 0) and f.status = 'pending';
  if not found then raise exception 'This find changed while being sent. Please retry.'; end if;
  return jsonb_build_object('id', v_existing.id, 'status', v_existing.status, 'duplicate', true);
 end if;
 return jsonb_build_object('id', v_existing.id, 'status', v_existing.status, 'duplicate', false);
end;
$$;

-- Pending finds for owners and unread feedback for senders.
create function public.wishlist_find_inbox() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read find notifications'; end if;
 return (
  with inbox as (
   select f.*, l.name as list_name, l.marker, case when f.status = 'pending' then 'received' else 'feedback' end as entry_kind
   from wishlist.find f join wishlist.member m on m.list_id = f.list_id and m.user_id = auth.uid() join wishlist.list l on l.id = f.list_id
   where (f.status = 'pending' and m.permission = 'owner') or (f.status <> 'pending' and f.sender_id = auth.uid() and f.sender_seen_at is null))
  select jsonb_build_object('pendingCount', count(*) filter (where i.entry_kind = 'received'), 'feedbackCount', count(*) filter (where i.entry_kind = 'feedback'),
   'items', coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.entry_kind, 'listId', i.list_id, 'listName', i.list_name, 'marker', i.marker,
     'cardId', i.card_id, 'cardName', c.name, 'setName', s.name, 'number', c.collector_number, 'image', c.image_url, 'finderName', i.finder_name,
     'targetLabel', case when i.subject_id is not null then coalesce(sl.name, sub.name) else 'Exact card · ' || coalesce(fin.label, 'Any finish') end,
     'note', i.note, 'createdAt', i.created_at, 'status', i.status, 'feedback', i.feedback, 'reviewerName', i.reviewer_name, 'reviewedAt', i.reviewed_at,
     'remaining', i.remaining_after) order by case when i.entry_kind = 'received' then 0 else 1 end, i.created_at, i.id), '[]'::jsonb))
  from inbox i join catalog.card c on c.id = i.card_id join catalog.card_set s on s.id = c.set_id
  left join catalog.subject sub on sub.id = i.subject_id left join catalog.subject_label sl on sl.subject_id = sub.id and sl.language = c.language
  left join catalog.finish fin on fin.id = i.finish_id);
end;
$$;

-- The first owner decision wins: retries and concurrent reviews never lower a want twice.
create function public.wishlist_review_find(p_id uuid, p_decision text, p_feedback text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_list uuid; v_find wishlist.find%rowtype; v_remaining integer; v_name text;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to review a find'; end if;
 if p_decision is null or p_decision not in ('accepted', 'declined') or char_length(coalesce(p_feedback, '')) > 1000 then raise check_violation using message = 'Invalid review'; end if;
 select f.list_id into v_list from wishlist.find f where f.id = p_id;
 perform wishlist.lock_write(v_list);
 select * into v_find from wishlist.find f where f.id = p_id for update;
 if not found then raise exception 'This find is no longer available.'; end if;
 if v_find.status <> 'pending' then
  return jsonb_build_object('id', v_find.id, 'status', v_find.status, 'alreadyReviewed', true, 'reviewerName', v_find.reviewer_name, 'remaining', v_find.remaining_after);
 end if;
 if p_decision = 'accepted' then
  update wishlist.want w set quantity = w.quantity - 1, mode = case when w.quantity = 1 then null else w.mode end,
   quantity_version = w.quantity_version + 1, version = w.version + case when w.quantity = 1 then 1 else 0 end, updated_at = now()
  where w.id = v_find.want_id and w.quantity > 0 and w.mode in ('need', 'upgrade') returning w.quantity into v_remaining;
  if not found then raise exception 'This target is already collected or removed. Decline the find instead; no quantity was changed.'; end if;
 end if;
 v_name := left(coalesce(accounts.display_name(auth.uid()), 'A list owner'), 120);
 update wishlist.find f set status = p_decision, feedback = btrim(coalesce(p_feedback, '')), reviewed_by = auth.uid(), reviewer_name = v_name,
  reviewed_at = now(), sender_seen_at = null, remaining_after = v_remaining where f.id = p_id;
 return jsonb_build_object('id', p_id, 'status', p_decision, 'alreadyReviewed', false, 'reviewerName', v_name, 'remaining', v_remaining);
end;
$$;

create function public.wishlist_read_find_feedback(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read feedback'; end if;
 update wishlist.find f set sender_seen_at = coalesce(f.sender_seen_at, now())
 where f.id = p_id and f.sender_id = auth.uid() and f.status <> 'pending' and exists (select 1 from wishlist.member m where m.list_id = f.list_id and m.user_id = auth.uid());
 if not found then raise exception 'This feedback is no longer available.'; end if;
end;
$$;

revoke all on function public.wishlist_submit_find(uuid, uuid, uuid, uuid, text), public.wishlist_find_inbox(), public.wishlist_review_find(uuid, text, text),
 public.wishlist_read_find_feedback(uuid) from public, anon, authenticated;
grant execute on function public.wishlist_submit_find(uuid, uuid, uuid, uuid, text), public.wishlist_find_inbox(), public.wishlist_review_find(uuid, text, text),
 public.wishlist_read_find_feedback(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
