-- Deck state per collection: which published decks are owned and (later) the decks people build. Apply after 036.
-- Additive. Apply BEFORE deploying the client that shows the Decks tabs; older clients ignore it, and the new client degrades
-- gracefully (deck ownership stays read-only) while the functions are missing.
-- The state is one small JSON document per collection, saved with the same revision + operation ID rules as the inventory.
begin;

create table collection.deck_state (
 collection_id uuid primary key references collection.collection(id) on delete cascade,
 revision bigint not null default 0 check (revision >= 0),
 state jsonb not null check (jsonb_typeof(state) = 'object'),
 updated_at timestamptz not null default now()
);
create table collection.deck_operation (
 operation_id uuid primary key,
 collection_id uuid not null references collection.collection(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 expected_revision bigint not null,
 state jsonb not null,
 created_at timestamptz not null default now()
);
alter table collection.deck_state enable row level security;
alter table collection.deck_operation enable row level security;
revoke all on collection.deck_state, collection.deck_operation from public, anon, authenticated;

-- Any member may read; the revision and state of a collection without saved decks are the empty defaults.
create function public.collection_decks_get(p_collection_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_row collection.deck_state%rowtype;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view decks'; end if;
 if collection.permission(p_collection_id) is null then raise insufficient_privilege using message = 'This collection is unavailable'; end if;
 select * into v_row from collection.deck_state s where s.collection_id = p_collection_id;
 if not found then return jsonb_build_object('revision', 0, 'state', jsonb_build_object('ownedProducts', '{}'::jsonb, 'decks', '[]'::jsonb)); end if;
 return jsonb_build_object('revision', v_row.revision, 'state', v_row.state);
end;
$$;

-- Owners replace the whole document. The revision the caller loaded must still be current, so a concurrent edit fails with a
-- serialization error instead of being overwritten; retrying the same operation returns the stored result.
create function public.collection_decks_save(p_collection_id uuid, p_expected_revision bigint, p_operation_id uuid, p_state jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_previous collection.deck_operation%rowtype; v_revision bigint; v_owned jsonb; v_bad text;
begin
 if p_operation_id is null or p_expected_revision is null or p_expected_revision < 0 then raise check_violation using message = 'Invalid deck revision or operation'; end if;
 perform collection.lock_write(p_collection_id, p_operation_id);
 if jsonb_typeof(p_state) is distinct from 'object' then raise check_violation using message = 'Invalid deck state'; end if;
 if (select count(*) from jsonb_object_keys(p_state)) <> 2 or not (p_state ? 'ownedProducts') or not (p_state ? 'decks')
  or jsonb_typeof(p_state->'ownedProducts') is distinct from 'object'
  or jsonb_typeof(p_state->'decks') is distinct from 'array'
  then raise check_violation using message = 'Invalid deck state'; end if;
 if length(p_state::text) > 300000 then raise check_violation using message = 'Deck state is too large'; end if;
 v_owned := p_state->'ownedProducts';
 if (select count(*) from jsonb_object_keys(v_owned)) > 200 then raise check_violation using message = 'Too many owned decks'; end if;
 select string_agg(e.key, ', ') into v_bad from jsonb_each(v_owned) e
  where e.key !~ '^[A-Za-z0-9._-]{1,40}$' or jsonb_typeof(e.value) is distinct from 'string' or (e.value #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(T[0-9:.]+Z)?$';
 if v_bad is not null then raise check_violation using message = 'Invalid owned deck: ' || left(v_bad, 80); end if;
 if jsonb_array_length(p_state->'decks') > 100 or exists (select 1 from jsonb_array_elements(p_state->'decks') d where jsonb_typeof(d) is distinct from 'object')
  then raise check_violation using message = 'Invalid decks'; end if;

 select * into v_previous from collection.deck_operation o where o.operation_id = p_operation_id;
 if found then
  if v_previous.collection_id <> p_collection_id or v_previous.user_id <> auth.uid() or v_previous.expected_revision <> p_expected_revision or v_previous.state <> p_state then
   raise integrity_constraint_violation using message = 'Operation ID was already used for a different request';
  end if;
  return public.collection_decks_get(p_collection_id);
 end if;
 select s.revision into v_revision from collection.deck_state s where s.collection_id = p_collection_id;
 v_revision := coalesce(v_revision, 0);
 if v_revision <> p_expected_revision then raise serialization_failure using message = 'Decks changed on another device. Refresh and review your edit again'; end if;
 insert into collection.deck_state as s (collection_id, revision, state) values (p_collection_id, v_revision + 1, p_state)
 on conflict (collection_id) do update set revision = excluded.revision, state = excluded.state, updated_at = now();
 insert into collection.deck_operation (operation_id, collection_id, user_id, expected_revision, state)
 values (p_operation_id, p_collection_id, auth.uid(), p_expected_revision, p_state);
 return public.collection_decks_get(p_collection_id);
end;
$$;

revoke all on function public.collection_decks_get(uuid), public.collection_decks_save(uuid, bigint, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.collection_decks_get(uuid), public.collection_decks_save(uuid, bigint, uuid, jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
