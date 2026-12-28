-- Pokémon Characters (species) and decks. Apply after 038.
-- Additive: collection_decks_save keeps its signature (its helper collection.deck_is_valid now also accepts Pokémon decks) and three read
-- functions are new. Apply BEFORE deploying the client that shows the Pokémon Characters and Decks tabs.
--  * A collection holds the cards of every game, so its deck document holds the decks of every game. A Pokémon deck names its cards by
--    catalogue card UUID: {id, game:'pokemon', name, description, addedAt, updatedAt, owned, cover:[<=2 card ids], entries:[{cardId, finish, quantity}]}.
--  * collection_species: every Pokémon species with its card count and how many of those cards the collection holds.
--  * collection_species_cards: the cards of one species, like collection_search, for the species page.
--  * collection_cards: given card ids, the cards with the copies owned (the cards of a deck).
begin;

create or replace function collection.deck_is_valid(d jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare e jsonb; v_total integer := 0; v_keys text[] := '{}'; v_game text; v_key text; v_card text;
begin
 if jsonb_typeof(d) is distinct from 'object' then return false; end if;
 if (d - array['id', 'game', 'name', 'description', 'addedAt', 'updatedAt', 'owned', 'cover', 'entries']) <> '{}'::jsonb then return false; end if;
 if jsonb_typeof(d->'id') is distinct from 'string' or (d->>'id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
 v_game := d->>'game';
 if jsonb_typeof(d->'game') is distinct from 'string' or v_game not in ('lorcana', 'pokemon') then return false; end if;
 v_key := case v_game when 'pokemon' then 'cardId' else 'externalId' end;
 v_card := case v_game when 'pokemon' then '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' else '^[0-9]{1,9}$' end;
 if jsonb_typeof(d->'name') is distinct from 'string' or char_length(btrim(d->>'name')) not between 1 and 80 or (d->>'name') <> btrim(d->>'name') then return false; end if;
 if jsonb_typeof(d->'description') is distinct from 'string' or char_length(d->>'description') > 500 then return false; end if;
 if jsonb_typeof(d->'addedAt') is distinct from 'string' or (d->>'addedAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$' then return false; end if;
 if jsonb_typeof(d->'updatedAt') is distinct from 'string' or (d->>'updatedAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$' then return false; end if;
 if jsonb_typeof(d->'owned') is distinct from 'boolean' then return false; end if;
 if jsonb_typeof(d->'cover') is distinct from 'array' or jsonb_array_length(d->'cover') > 2 then return false; end if;
 if exists (select 1 from jsonb_array_elements(d->'cover') c where jsonb_typeof(c) is distinct from 'string' or (c #>> '{}') !~ v_card) then return false; end if;
 if (select count(distinct c) from jsonb_array_elements(d->'cover') c) <> jsonb_array_length(d->'cover') then return false; end if;
 if jsonb_typeof(d->'entries') is distinct from 'array' or jsonb_array_length(d->'entries') > 60 then return false; end if;
 for e in select value from jsonb_array_elements(d->'entries') loop
  if jsonb_typeof(e) is distinct from 'object' or (e - array[v_key, 'finish', 'quantity']) <> '{}'::jsonb then return false; end if;
  if jsonb_typeof(e->v_key) is distinct from 'string' or (e->>v_key) !~ v_card then return false; end if;
  if jsonb_typeof(e->'finish') is distinct from 'string' then return false; end if;
  if v_game = 'lorcana' and (e->>'finish') not in ('normal', 'foil', 'any') then return false; end if;
  if v_game = 'pokemon' and (e->>'finish') !~ '^(any|[a-z0-9_]{1,20})$' then return false; end if;
  if jsonb_typeof(e->'quantity') is distinct from 'number' or (e->>'quantity') !~ '^[1-9][0-9]?$' or (e->>'quantity')::integer > 60 then return false; end if;
  if ((e->>v_key) || '|' || (e->>'finish')) = any (v_keys) then return false; end if;
  v_keys := v_keys || ((e->>v_key) || '|' || (e->>'finish'));
  v_total := v_total + (e->>'quantity')::integer;
 end loop;
 return v_total <= 60;
end;
$$;

-- Every species with cards, how many cards that is and how many the collection holds (one count per card, in any finish). One language, or all
-- of them when p_language is null. Cards that the source does not list count only when the collection holds them.
create function public.collection_species(p_collection_id uuid, p_language text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_language text := nullif(btrim(coalesce(p_language, '')), ''); v_result jsonb;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 if collection.permission(p_collection_id) is null then raise insufficient_privilege using message = 'This collection is unavailable'; end if;
 if v_language is not null and not exists (select 1 from catalog.language l where l.code = v_language) then raise exception 'Unknown language.'; end if;
 with own as materialized (
  select distinct i.card_id from collection.item i where i.collection_id = p_collection_id and i.quantity > 0
 ), counted as (
  select cs.subject_id, count(*)::integer as cards, count(own.card_id)::integer as owned
  from catalog.card c join catalog.card_subject cs on cs.card_id = c.id join catalog.subject s on s.id = cs.subject_id and s.kind = 'species'
  left join own on own.card_id = c.id
  where c.game_id = 'pokemon' and (v_language is null or c.language = v_language) and (c.source_listed or own.card_id is not null)
  group by cs.subject_id)
 select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'code', s.code, 'sortKey', s.sort_key,
   'name', coalesce((select sl.name from catalog.subject_label sl where sl.subject_id = s.id and sl.language = coalesce(v_language, 'en')), s.name),
   'cardCount', n.cards, 'ownedCount', n.owned, 'image', catalog.subject_image(s.id)) order by s.sort_key nulls last, s.name, s.id), '[]'::jsonb)
 into v_result
 from counted n join catalog.subject s on s.id = n.subject_id;
 return v_result;
end;
$$;

-- The cards of one species: p_ownership 'all' (cards the source lists, plus any owned), 'owned' or 'missing'. Oldest set first, like collection_search.
create function public.collection_species_cards(p_collection_id uuid, p_subject_id uuid, p_language text default null, p_ownership text default 'all',
 p_limit integer default 48, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_language text := nullif(btrim(coalesce(p_language, '')), ''); v_permission text;
 v_limit integer := least(greatest(coalesce(p_limit, 48), 1), 500); v_offset integer := greatest(coalesce(p_offset, 0), 0); v_result jsonb;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 v_permission := collection.permission(p_collection_id);
 if v_permission is null then raise insufficient_privilege using message = 'This collection is unavailable'; end if;
 if p_ownership is null or p_ownership not in ('owned', 'missing', 'all') then raise exception 'Unknown ownership filter.'; end if;
 if v_language is not null and not exists (select 1 from catalog.language l where l.code = v_language) then raise exception 'Unknown language.'; end if;
 with own as materialized (
  select i.card_id from collection.item i where i.collection_id = p_collection_id and i.quantity > 0 group by i.card_id
 ), matched as materialized (
  select c.id, c.collector_number, s.release_date, s.external_id as set_external
  from catalog.card c join catalog.card_set s on s.id = c.set_id join catalog.card_subject cs on cs.card_id = c.id and cs.subject_id = p_subject_id
  left join own on own.card_id = c.id
  where c.game_id = 'pokemon' and (v_language is null or c.language = v_language)
   and case p_ownership when 'owned' then own.card_id is not null when 'missing' then own.card_id is null and c.source_listed else (c.source_listed or own.card_id is not null) end
 ), ordered as (
  select m.id, row_number() over (order by m.release_date nulls last, m.set_external,
   nullif(left(regexp_replace(m.collector_number, '\D', '', 'g'), 15), '')::bigint nulls last, m.collector_number, m.id) as rn
  from matched m)
 select jsonb_build_object('permission', v_permission, 'total', (select count(*) from ordered),
  'cards', coalesce((select jsonb_agg(p.value || jsonb_build_object('owned', coalesce((select jsonb_object_agg(f.code, i.quantity)
     from collection.item i join catalog.finish f on f.id = i.finish_id
     where i.collection_id = p_collection_id and i.card_id = (p.value->>'id')::uuid and i.quantity > 0), '{}'::jsonb)) order by p.n)
    from jsonb_array_elements(catalog.card_payload(array(select o.id from ordered o where o.rn > v_offset and o.rn <= v_offset + v_limit order by o.rn))) with ordinality p(value, n)),
   '[]'::jsonb))
 into v_result;
 return v_result;
end;
$$;

-- Cards by id (at most 120, in the order asked) with the copies owned per finish: what a deck page shows.
create function public.collection_cards(p_collection_id uuid, p_card_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[] := coalesce(array(select distinct t from unnest(p_card_ids) t where t is not null), '{}'); v_result jsonb;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 if collection.permission(p_collection_id) is null then raise insufficient_privilege using message = 'This collection is unavailable'; end if;
 if cardinality(v_ids) > 120 then raise exception 'Ask for at most 120 cards at a time.'; end if;
 select jsonb_build_object('cards', coalesce(jsonb_agg(p.value || jsonb_build_object('owned', coalesce((select jsonb_object_agg(f.code, i.quantity)
     from collection.item i join catalog.finish f on f.id = i.finish_id
     where i.collection_id = p_collection_id and i.card_id = (p.value->>'id')::uuid and i.quantity > 0), '{}'::jsonb)) order by p.n), '[]'::jsonb))
 into v_result
 from jsonb_array_elements(catalog.card_payload(v_ids)) with ordinality p(value, n);
 return v_result;
end;
$$;

revoke all on function collection.deck_is_valid(jsonb) from public, anon, authenticated;
revoke all on function public.collection_species(uuid, text), public.collection_species_cards(uuid, uuid, text, text, integer, integer), public.collection_cards(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.collection_species(uuid, text), public.collection_species_cards(uuid, uuid, text, text, integer, integer), public.collection_cards(uuid, uuid[]) to authenticated;
notify pgrst, 'reload schema';
commit;
