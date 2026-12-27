-- Decks people build: the deck state document now checks every custom deck. Apply after 037.
-- Additive (one helper function; collection_decks_save is replaced in place with the same signature and grants). Apply BEFORE deploying the
-- client that builds decks: until then the server only checks that each deck is an object (the client validates the rest).
begin;

-- {id, game, name, description, addedAt, updatedAt, owned, cover, entries:[{externalId, finish, quantity}]}: at most 60 cards in all.
create function collection.deck_is_valid(d jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare e jsonb; v_total integer := 0; v_keys text[] := '{}';
begin
 if jsonb_typeof(d) is distinct from 'object' then return false; end if;
 if (d - array['id', 'game', 'name', 'description', 'addedAt', 'updatedAt', 'owned', 'cover', 'entries']) <> '{}'::jsonb then return false; end if;
 if jsonb_typeof(d->'id') is distinct from 'string' or (d->>'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
 if d->'game' is distinct from '"lorcana"'::jsonb then return false; end if;
 if jsonb_typeof(d->'name') is distinct from 'string' or char_length(btrim(d->>'name')) not between 1 and 80 or (d->>'name') <> btrim(d->>'name') then return false; end if;
 if jsonb_typeof(d->'description') is distinct from 'string' or char_length(d->>'description') > 500 then return false; end if;
 if jsonb_typeof(d->'addedAt') is distinct from 'string' or (d->>'addedAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$' then return false; end if;
 if jsonb_typeof(d->'updatedAt') is distinct from 'string' or (d->>'updatedAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$' then return false; end if;
 if jsonb_typeof(d->'owned') is distinct from 'boolean' then return false; end if;
 if jsonb_typeof(d->'cover') is distinct from 'array' or jsonb_array_length(d->'cover') > 2 then return false; end if;
 if exists (select 1 from jsonb_array_elements(d->'cover') c where jsonb_typeof(c) is distinct from 'string' or (c #>> '{}') !~ '^[0-9]{1,9}$') then return false; end if;
 if (select count(distinct c) from jsonb_array_elements(d->'cover') c) <> jsonb_array_length(d->'cover') then return false; end if;
 if jsonb_typeof(d->'entries') is distinct from 'array' or jsonb_array_length(d->'entries') > 60 then return false; end if;
 for e in select value from jsonb_array_elements(d->'entries') loop
  if jsonb_typeof(e) is distinct from 'object' or (e - array['externalId', 'finish', 'quantity']) <> '{}'::jsonb then return false; end if;
  if jsonb_typeof(e->'externalId') is distinct from 'string' or (e->>'externalId') !~ '^[0-9]{1,9}$' then return false; end if;
  if jsonb_typeof(e->'finish') is distinct from 'string' or (e->>'finish') not in ('normal', 'foil', 'any') then return false; end if;
  if jsonb_typeof(e->'quantity') is distinct from 'number' or (e->>'quantity') !~ '^[1-9][0-9]?$' or (e->>'quantity')::integer > 60 then return false; end if;
  if ((e->>'externalId') || '|' || (e->>'finish')) = any (v_keys) then return false; end if;
  v_keys := v_keys || ((e->>'externalId') || '|' || (e->>'finish'));
  v_total := v_total + (e->>'quantity')::integer;
 end loop;
 return v_total <= 60;
end;
$$;

create or replace function public.collection_decks_save(p_collection_id uuid, p_expected_revision bigint, p_operation_id uuid, p_state jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_previous collection.deck_operation%rowtype; v_revision bigint; v_owned jsonb; v_bad text; v_deck jsonb;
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
 if jsonb_array_length(p_state->'decks') > 100 then raise check_violation using message = 'A collection holds at most 100 decks'; end if;
 for v_deck in select value from jsonb_array_elements(p_state->'decks') loop
  if not collection.deck_is_valid(v_deck) then raise check_violation using message = 'Invalid deck'; end if;
 end loop;
 if (select count(distinct d->>'id') from jsonb_array_elements(p_state->'decks') d) <> jsonb_array_length(p_state->'decks') then raise check_violation using message = 'Duplicate deck'; end if;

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

revoke all on function collection.deck_is_valid(jsonb) from public, anon, authenticated;
notify pgrst, 'reload schema';
commit;
