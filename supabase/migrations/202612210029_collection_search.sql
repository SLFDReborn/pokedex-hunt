-- Collections for every game (stage 3, step 5 of docs/DATA_MODEL.md). Apply after 028. Additive.
--  * collection_get now says which game each item belongs to, so a screen for one game ignores (and never overwrites) the other game's cards.
--  * collection_search browses the catalogue of one game against a collection: owned cards, cards still missing, or everything, with the same
--    filters as catalog_search (set, name or species, number, card type, rarity group), the owned quantity per finish and a summary.
--    Pokémon has too many cards to download as one snapshot, so the Pokémon Collection tab reads it page by page.
begin;

create or replace function public.collection_get(p_collection_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_permission text;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 v_permission := collection.permission(p_collection_id);
 if v_permission is null then raise insufficient_privilege using message = 'This collection is unavailable'; end if;
 return (select jsonb_build_object('id', c.id, 'name', c.name, 'permission', v_permission, 'revision', c.revision,
  'items', coalesce((select jsonb_agg(jsonb_build_object('cardId', i.card_id, 'game', cd.game_id, 'finish', f.code, 'quantity', i.quantity, 'version', i.version) order by i.card_id, f.id)
   from collection.item i join catalog.finish f on f.id = i.finish_id join catalog.card cd on cd.id = i.card_id
   where i.collection_id = c.id and i.quantity > 0), '[]'::jsonb))
  from collection.collection c where c.id = p_collection_id);
end;
$$;

create function public.collection_search(
 p_collection_id uuid, p_game text, p_language text default 'en', p_ownership text default 'owned', p_query text default '',
 p_set_ids uuid[] default null, p_number text default '', p_trait_ids integer[] default null, p_rarity_tiers text[] default null,
 p_limit integer default 24, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
 v_permission text; v_term text := catalog.fold_text(coalesce(p_query, '')); v_like text;
 v_number text := regexp_replace(catalog.fold_text(split_part(coalesce(p_number, ''), '/', 1)), '^0+(?=[0-9])', '');
 v_limit integer := least(greatest(coalesce(p_limit, 24), 1), 500); v_offset integer := greatest(coalesce(p_offset, 0), 0);
 v_subjects uuid[] := '{}'; v_traits integer[] := coalesce(array(select distinct t from unnest(p_trait_ids) t), '{}'); v_result jsonb;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 v_permission := collection.permission(p_collection_id);
 if v_permission is null then raise insufficient_privilege using message = 'This collection is unavailable'; end if;
 if p_ownership is null or p_ownership not in ('owned', 'missing', 'all') then raise exception 'Unknown ownership filter.'; end if;
 if not exists (select 1 from catalog.game g where g.id = p_game) then raise exception 'Unknown game.'; end if;
 if not exists (select 1 from catalog.language l where l.code = p_language) then raise exception 'Unknown language.'; end if;
 v_like := '%' || replace(replace(replace(v_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
 if v_term <> '' then
  v_subjects := coalesce(array(select s.id from catalog.subject s
   left join catalog.subject_label sl on sl.subject_id = s.id and sl.language = p_language
   where s.game_id = p_game and (catalog.fold_text(coalesce(sl.name, s.name)) like v_like
    or (s.kind = 'species' and v_term ~ '^[0-9]+$' and s.sort_key::text = ltrim(v_term, '0')))), '{}');
 end if;
 with own as materialized (
  select i.card_id, sum(i.quantity)::integer as copies
  from collection.item i join catalog.card c on c.id = i.card_id
  where i.collection_id = p_collection_id and i.quantity > 0 and c.game_id = p_game group by i.card_id
 ), matched as materialized (
  select c.id, c.collector_number, s.release_date, s.external_id as set_external
  from catalog.card c join catalog.card_set s on s.id = c.set_id left join own on own.card_id = c.id
  where c.game_id = p_game and c.language = p_language
   and case p_ownership when 'owned' then own.card_id is not null when 'missing' then own.card_id is null and c.source_listed else c.source_listed end
   and (p_set_ids is null or c.set_id = any(p_set_ids))
   and (v_number = '' or regexp_replace(catalog.fold_text(c.collector_number), '^0+(?=[0-9])', '') = v_number)
   and (cardinality(v_traits) = 0 or (select count(*) from catalog.card_trait ct where ct.card_id = c.id and ct.trait_id = any(v_traits)) = cardinality(v_traits))
   and (coalesce(cardinality(p_rarity_tiers), 0) = 0 or exists (select 1 from catalog.rarity r where r.id = c.rarity_id and r.tier = any(p_rarity_tiers)))
   and (v_term = ''
    or ((p_game <> 'pokemon' or v_term !~ '^[0-9]+$') and c.search_text like v_like)
    or exists (select 1 from catalog.card_subject cs where cs.card_id = c.id and cs.subject_id = any(v_subjects)))
 ), ordered as (
  select m.id, row_number() over (order by m.release_date desc nulls last, m.set_external,
   nullif(left(regexp_replace(m.collector_number, '\D', '', 'g'), 15), '')::bigint nulls last, m.collector_number, m.id) as rn
  from matched m)
 select jsonb_build_object('revision', (select c.revision from collection.collection c where c.id = p_collection_id), 'permission', v_permission,
  'total', (select count(*) from ordered),
  'summary', jsonb_build_object('copies', coalesce((select sum(copies) from own), 0), 'cards', (select count(*) from own)),
  'cards', coalesce((select jsonb_agg(p.value || jsonb_build_object('owned', coalesce((select jsonb_object_agg(f.code, i.quantity)
     from collection.item i join catalog.finish f on f.id = i.finish_id
     where i.collection_id = p_collection_id and i.card_id = (p.value->>'id')::uuid and i.quantity > 0), '{}'::jsonb)) order by p.n)
    from jsonb_array_elements(catalog.card_payload(array(select o.id from ordered o where o.rn > v_offset and o.rn <= v_offset + v_limit order by o.rn))) with ordinality p(value, n)),
   '[]'::jsonb))
 into v_result;
 return v_result;
end;
$$;

revoke all on function public.collection_search(uuid, text, text, text, text, uuid[], text, integer[], text[], integer, integer) from public, anon, authenticated;
grant execute on function public.collection_search(uuid, text, text, text, text, uuid[], text, integer[], text[], integer, integer) to authenticated;

notify pgrst, 'reload schema';
commit;
