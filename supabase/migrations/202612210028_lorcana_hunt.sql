-- Lorcana Hunt (stage 3, step 4 of docs/DATA_MODEL.md). Apply after 027.
--  * Need now compares its quantity with the copies the linked collection holds ("need 4, own 1" leaves 3 to find). Upgrade keeps asking
--    for its full quantity and Collect shows every matching card the collection lacks. Without a linked collection nothing is owned, so
--    Pokémon lists behave exactly as before.
--  * wishlist_found: an owner's "Got it" adds the card to the linked collection (and lowers an Upgrade want).
--  * Accepting a viewer's find does the same as "Got it". A list without a collection, or whose collection the reviewer cannot edit, keeps
--    the previous behaviour: the Need or Upgrade want is lowered once.
--  * The finds inbox can be limited to one game.
begin;

-- Copies of the linked collection that count towards a want: a card's own copies, or any card of a character, in the wanted finish.
-- Later this is where copies sitting in decks and binders will be subtracted.
create function wishlist.want_owned(p_want_id uuid) returns integer
language sql stable security definer set search_path = '' as $$
 select coalesce(case w.target_kind
  when 'card' then (select sum(i.quantity) from collection.item i where i.collection_id = l.collection_id and i.card_id = w.card_id and (w.finish_id is null or i.finish_id = w.finish_id))
  when 'subject' then (select sum(i.quantity) from collection.item i join catalog.card_subject cs on cs.card_id = i.card_id
   where i.collection_id = l.collection_id and cs.subject_id = w.subject_id and (w.finish_id is null or i.finish_id = w.finish_id)) end, 0)::integer
 from wishlist.want w join wishlist.list l on l.id = w.list_id where w.id = p_want_id;
$$;

drop function wishlist.hunt_matches(uuid[], text);
create function wishlist.hunt_matches(p_list_ids uuid[], p_language text) returns table (list_id uuid, want_id uuid, card_id uuid, mode text, kind text,
 finish_id smallint, quantity integer, remaining integer)
language sql stable security definer set search_path = '' as $$
 with lists as (
  select l.id, l.collection_id from wishlist.list l join wishlist.member m on m.list_id = l.id and m.user_id = auth.uid()
  where p_list_ids is null or l.id = any(p_list_ids)
 ), wants as (
  select w.*, l.collection_id, case when w.mode = 'need' then w.quantity - wishlist.want_owned(w.id) else w.quantity end as left_to_find
  from wishlist.want w join lists l on l.id = w.list_id
  where w.mode is not null and (w.mode = 'collect' and l.collection_id is not null or w.mode in ('need', 'upgrade') and w.quantity > 0)
 ), open_wants as (
  select * from wants w where w.mode <> 'need' or w.left_to_find > 0
 ), candidates as (
  select w.list_id, w.id as want_id, w.card_id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, w.left_to_find
  from open_wants w where w.target_kind = 'card'
  union all
  select w.list_id, w.id, c.id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, w.left_to_find
  from open_wants w join catalog.card_subject cs on cs.subject_id = w.subject_id join catalog.card c on c.id = cs.card_id and c.language = p_language and c.source_listed
  where w.target_kind = 'subject'
  union all
  select w.list_id, w.id, c.id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, w.left_to_find
  from open_wants w join catalog.card_trait ct on ct.trait_id = w.trait_id join catalog.card c on c.id = ct.card_id and c.language = p_language and c.source_listed
  where w.target_kind = 'trait'
  union all
  select w.list_id, w.id, c.id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, w.left_to_find
  from open_wants w join catalog.card c on c.set_id = w.set_id and c.source_listed
  where w.target_kind = 'set'
 )
 select k.list_id, k.want_id, k.card_id, k.mode, k.target_kind, k.finish_id, k.quantity,
  case k.mode when 'collect' then 1 else k.left_to_find end
 from candidates k
 where (k.finish_id is null or k.target_kind = 'card'
        or exists (select 1 from catalog.card_finish cf where cf.card_id = k.card_id and cf.finish_id = k.finish_id and cf.listed))
  and (k.mode <> 'collect' or not exists (select 1 from collection.item i where i.collection_id = k.collection_id and i.card_id = k.card_id and i.quantity > 0
   and (k.finish_id is null or i.finish_id = k.finish_id)));
$$;

create or replace function public.wishlist_hunt(p_list_ids uuid[] default null, p_language text default 'en', p_after uuid default null, p_limit integer default 200) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_limit integer := least(greatest(coalesce(p_limit, 200), 1), 500); v_result jsonb;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to hunt'; end if;
 if not exists (select 1 from catalog.language l where l.code = p_language) then raise exception 'Unknown language.'; end if;
 with m as materialized (select * from wishlist.hunt_matches(p_list_ids, p_language)),
  page as (select array(select distinct x.card_id from m x where p_after is null or x.card_id > p_after order by x.card_id limit v_limit) as ids)
 select jsonb_build_object('cards', catalog.card_payload((select p.ids from page p)),
  'matches', coalesce((select jsonb_agg(jsonb_build_object('cardId', y.card_id, 'listId', y.list_id, 'wantId', y.want_id, 'mode', y.mode, 'kind', y.kind,
    'finish', wishlist.finish_code(y.finish_id), 'quantity', y.quantity, 'remaining', y.remaining) order by y.card_id, y.list_id, y.want_id)
    from m y where y.card_id = any(((select p.ids from page p))::uuid[])), '[]'::jsonb),
  'next', case when cardinality((select p.ids from page p)) = v_limit then to_jsonb(((select p.ids from page p))[v_limit]) else 'null'::jsonb end)
 into v_result;
 return v_result;
end;
$$;

-- ---------------------------------------------------------------- "Got it" and accepted finds
-- Records that a card matching a want is now in the owner's hands. Returns whether it was added to the collection and how many are left to find.
create function wishlist.apply_found(p_want_id uuid, p_card_id uuid, p_finish_id smallint, p_operation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_want wishlist.want%rowtype; v_list wishlist.list%rowtype; v_finish text; v_added boolean := false; v_remaining integer;
begin
 select * into v_want from wishlist.want w where w.id = p_want_id for update;
 select * into v_list from wishlist.list l where l.id = v_want.list_id;
 if v_list.collection_id is not null and collection.permission(v_list.collection_id) = 'owner' then
  select f.code into v_finish from catalog.finish f where f.id = coalesce(p_finish_id, v_want.finish_id,
   (select cf.finish_id from catalog.card_finish cf where cf.card_id = p_card_id and cf.listed order by cf.finish_id limit 1));
  if v_finish is null then raise check_violation using message = 'This card has no finish to add'; end if;
  perform public.collection_adjust_item(v_list.collection_id, p_card_id, v_finish, 1, p_operation_id);
  v_added := true;
 end if;
 if v_want.mode = 'upgrade' or (v_want.mode = 'need' and not v_added) then
  update wishlist.want w set quantity = w.quantity - 1, mode = case when w.quantity = 1 then null else w.mode end,
   quantity_version = w.quantity_version + 1, version = w.version + case when w.quantity = 1 then 1 else 0 end, updated_at = now()
  where w.id = v_want.id returning w.quantity into v_remaining;
 elsif v_want.mode = 'need' then
  v_remaining := greatest(v_want.quantity - wishlist.want_owned(v_want.id), 0);
 end if;
 return jsonb_build_object('addedToCollection', v_added, 'finish', v_finish, 'remaining', v_remaining);
end;
$$;

create function public.wishlist_found(p_list_id uuid, p_want_id uuid, p_card_id uuid, p_finish text, p_operation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_request jsonb; v_prev wishlist.operation%rowtype; v_want wishlist.want%rowtype; v_finish smallint; v_result jsonb;
begin
 if p_operation_id is null or p_want_id is null or p_card_id is null then raise check_violation using message = 'Invalid details'; end if;
 perform wishlist.lock_write(p_list_id, p_operation_id);
 v_request := jsonb_build_object('want', p_want_id, 'card', p_card_id, 'finish', nullif(p_finish, ''));
 select * into v_prev from wishlist.operation o where o.operation_id = p_operation_id;
 if found then
  if v_prev.list_id <> p_list_id or v_prev.user_id <> auth.uid() or v_prev.kind <> 'found' or v_prev.request <> v_request then
   raise integrity_constraint_violation using message = 'Operation ID was already used for a different request';
  end if;
  return v_prev.result;
 end if;
 select * into v_want from wishlist.want w where w.id = p_want_id and w.list_id = p_list_id;
 if not found or v_want.mode is null or (v_want.mode <> 'collect' and v_want.quantity < 1) then raise check_violation using message = 'This target is no longer wanted. Refresh Hunt.'; end if;
 if (v_want.target_kind = 'card' and v_want.card_id <> p_card_id)
  or (v_want.target_kind = 'subject' and not exists (select 1 from catalog.card_subject cs where cs.card_id = p_card_id and cs.subject_id = v_want.subject_id))
  or (v_want.target_kind = 'trait' and not exists (select 1 from catalog.card_trait ct where ct.card_id = p_card_id and ct.trait_id = v_want.trait_id))
  or (v_want.target_kind = 'set' and not exists (select 1 from catalog.card c where c.id = p_card_id and c.set_id = v_want.set_id))
  then raise check_violation using message = 'This card does not match the want'; end if;
 if nullif(p_finish, '') is not null then
  select f.id into v_finish from catalog.finish f join catalog.card c on c.game_id = f.game_id where c.id = p_card_id and f.code = p_finish;
  if v_finish is null or not exists (select 1 from catalog.card_finish cf where cf.card_id = p_card_id and cf.finish_id = v_finish) then raise check_violation using message = 'This card does not come in that finish'; end if;
  if v_want.finish_id is not null and v_want.finish_id <> v_finish then raise check_violation using message = 'This want is for another finish'; end if;
 end if;
 v_result := wishlist.apply_found(p_want_id, p_card_id, v_finish, p_operation_id) || jsonb_build_object('cardId', p_card_id, 'wantId', p_want_id);
 insert into wishlist.operation(operation_id, list_id, user_id, kind, request, result) values (p_operation_id, p_list_id, auth.uid(), 'found', v_request, v_result);
 return v_result;
end;
$$;

-- Accepting a find is the same as "Got it": the card joins the collection (when the reviewer can edit it) and the want is updated once.
create or replace function public.wishlist_review_find(p_id uuid, p_decision text, p_feedback text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_list uuid; v_find wishlist.find%rowtype; v_want wishlist.want%rowtype; v_result jsonb; v_remaining integer; v_name text;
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
  select * into v_want from wishlist.want w where w.id = v_find.want_id;
  if not found or v_want.mode is null or (v_want.mode <> 'collect' and v_want.quantity < 1) then
   raise exception 'This target is already collected or removed. Decline the find instead; no quantity was changed.';
  end if;
  v_result := wishlist.apply_found(v_want.id, v_find.card_id, v_find.finish_id, v_find.id);
  v_remaining := (v_result->>'remaining')::integer;
 end if;
 v_name := left(coalesce(accounts.display_name(auth.uid()), 'A list owner'), 120);
 update wishlist.find f set status = p_decision, feedback = btrim(coalesce(p_feedback, '')), reviewed_by = auth.uid(), reviewer_name = v_name,
  reviewed_at = now(), sender_seen_at = null, remaining_after = v_remaining where f.id = p_id;
 return jsonb_build_object('id', p_id, 'status', p_decision, 'alreadyReviewed', false, 'reviewerName', v_name, 'remaining', v_remaining,
  'addedToCollection', coalesce((v_result->>'addedToCollection')::boolean, false));
end;
$$;

-- ---------------------------------------------------------------- finds inbox per game
drop function public.wishlist_find_inbox();
create function public.wishlist_find_inbox(p_game text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read find notifications'; end if;
 return (
  with inbox as (
   select f.*, l.name as list_name, l.marker, case when f.status = 'pending' then 'received' else 'feedback' end as entry_kind
   from wishlist.find f join wishlist.member m on m.list_id = f.list_id and m.user_id = auth.uid() join wishlist.list l on l.id = f.list_id
   where (p_game is null or l.game_id = p_game)
    and ((f.status = 'pending' and m.permission = 'owner') or (f.status <> 'pending' and f.sender_id = auth.uid() and f.sender_seen_at is null)))
  select jsonb_build_object('pendingCount', count(*) filter (where i.entry_kind = 'received'), 'feedbackCount', count(*) filter (where i.entry_kind = 'feedback'),
   'items', coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.entry_kind, 'listId', i.list_id, 'listName', i.list_name, 'marker', i.marker,
     'cardId', i.card_id, 'cardExternalId', c.external_id, 'setExternalId', s.external_id, 'cardName', c.name, 'setName', s.name, 'number', c.collector_number,
     'image', c.image_url, 'finderName', i.finder_name,
     'targetLabel', case when w.target_kind = 'trait' then 'Collect · ' || coalesce(tl.label, tr.label)
       when w.target_kind = 'set' then 'Collect · ' || ws.name
       when i.subject_id is not null then coalesce(sl.name, sub.name)
       else 'Exact card · ' || coalesce(fin.label, 'Any finish') end,
     'note', i.note, 'createdAt', i.created_at, 'status', i.status, 'feedback', i.feedback, 'reviewerName', i.reviewer_name, 'reviewedAt', i.reviewed_at,
     'remaining', i.remaining_after) order by case when i.entry_kind = 'received' then 0 else 1 end, i.created_at, i.id), '[]'::jsonb))
  from inbox i join catalog.card c on c.id = i.card_id join catalog.card_set s on s.id = c.set_id
  left join wishlist.want w on w.id = i.want_id
  left join catalog.trait tr on tr.id = w.trait_id left join catalog.trait_label tl on tl.trait_id = tr.id and tl.language = c.language
  left join catalog.card_set ws on ws.id = w.set_id
  left join catalog.subject sub on sub.id = i.subject_id left join catalog.subject_label sl on sl.subject_id = sub.id and sl.language = c.language
  left join catalog.finish fin on fin.id = i.finish_id);
end;
$$;

-- The Pokémon screens only see Pokémon finds.
create or replace function public.hunt_find_inbox() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb := public.wishlist_find_inbox('pokemon');
begin
 return jsonb_set(v, '{items}', coalesce((select jsonb_agg(((i - 'cardExternalId') - 'setExternalId') || jsonb_build_object('cardId', i->'cardExternalId', 'setId', i->'setExternalId') order by t.n)
  from jsonb_array_elements(v->'items') with ordinality t(i, n)), '[]'::jsonb));
end;
$$;

revoke all on function public.wishlist_found(uuid, uuid, uuid, text, uuid), public.wishlist_find_inbox(text) from public, anon, authenticated;
grant execute on function public.wishlist_found(uuid, uuid, uuid, text, uuid), public.wishlist_find_inbox(text) to authenticated;
revoke all on all functions in schema wishlist from public, anon, authenticated;
notify pgrst, 'reload schema';
commit;
