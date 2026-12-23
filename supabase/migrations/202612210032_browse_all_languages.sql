-- Browse every language at once (stage 4c of docs/DATA_MODEL.md). Apply after 031. Additive; safe to apply before or after the client deploy, but the client expects it.
--  * collection_search: a null (or empty) language now means all languages; a language still filters as before. Cards are listed oldest set first
--    and, inside a set, in card-number order. The text query also finds cards by franchise (Lorcana story) and, without a language, by any
--    language's name of a Pokémon species or Lorcana character.
--  * catalog_snapshot: each card also carries its release date, franchise, card kind and subtypes, so the Lorcana screens can browse and sort without more calls.
begin;

create or replace function public.collection_search(
 p_collection_id uuid, p_game text, p_language text default 'en', p_ownership text default 'owned', p_query text default '',
 p_set_ids uuid[] default null, p_number text default '', p_trait_ids integer[] default null, p_rarity_tiers text[] default null,
 p_limit integer default 24, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
 v_permission text; v_term text := catalog.fold_text(coalesce(p_query, '')); v_like text; v_language text := nullif(btrim(coalesce(p_language, '')), '');
 v_number text := regexp_replace(catalog.fold_text(split_part(coalesce(p_number, ''), '/', 1)), '^0+(?=[0-9])', '');
 v_limit integer := least(greatest(coalesce(p_limit, 24), 1), 500); v_offset integer := greatest(coalesce(p_offset, 0), 0);
 v_subjects uuid[] := '{}'; v_franchises integer[] := '{}';
 v_traits integer[] := coalesce(array(select distinct t from unnest(p_trait_ids) t), '{}'); v_result jsonb;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 v_permission := collection.permission(p_collection_id);
 if v_permission is null then raise insufficient_privilege using message = 'This collection is unavailable'; end if;
 if p_ownership is null or p_ownership not in ('owned', 'missing', 'all') then raise exception 'Unknown ownership filter.'; end if;
 if not exists (select 1 from catalog.game g where g.id = p_game) then raise exception 'Unknown game.'; end if;
 if v_language is not null and not exists (select 1 from catalog.language l where l.code = v_language) then raise exception 'Unknown language.'; end if;
 v_like := '%' || replace(replace(replace(v_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
 if v_term <> '' then
  v_subjects := coalesce(array(select s.id from catalog.subject s
   where s.game_id = p_game and (
    case when v_language is null
     then catalog.fold_text(s.name) like v_like
      or exists (select 1 from catalog.subject_label sl where sl.subject_id = s.id and catalog.fold_text(sl.name) like v_like)
     else catalog.fold_text(coalesce((select sl.name from catalog.subject_label sl where sl.subject_id = s.id and sl.language = v_language), s.name)) like v_like end
    or (s.kind = 'species' and v_term ~ '^[0-9]+$' and s.sort_key::text = ltrim(v_term, '0')))), '{}');
  v_franchises := coalesce(array(select t.id from catalog.trait t join catalog.trait_type tt on tt.id = t.trait_type_id
   where tt.game_id = p_game and tt.code = 'franchise' and (catalog.fold_text(t.label) like v_like
    or exists (select 1 from catalog.trait_label tl where tl.trait_id = t.id and (v_language is null or tl.language = v_language) and catalog.fold_text(tl.label) like v_like))), '{}');
 end if;
 with own as materialized (
  select i.card_id, sum(i.quantity)::integer as copies
  from collection.item i join catalog.card c on c.id = i.card_id
  where i.collection_id = p_collection_id and i.quantity > 0 and c.game_id = p_game group by i.card_id
 ), matched as materialized (
  select c.id, c.collector_number, s.release_date, s.external_id as set_external
  from catalog.card c join catalog.card_set s on s.id = c.set_id left join own on own.card_id = c.id
  where c.game_id = p_game and (v_language is null or c.language = v_language)
   and case p_ownership when 'owned' then own.card_id is not null when 'missing' then own.card_id is null and c.source_listed else c.source_listed end
   and (p_set_ids is null or c.set_id = any(p_set_ids))
   and (v_number = '' or regexp_replace(catalog.fold_text(c.collector_number), '^0+(?=[0-9])', '') = v_number)
   and (cardinality(v_traits) = 0 or (select count(*) from catalog.card_trait ct where ct.card_id = c.id and ct.trait_id = any(v_traits)) = cardinality(v_traits))
   and (coalesce(cardinality(p_rarity_tiers), 0) = 0 or exists (select 1 from catalog.rarity r where r.id = c.rarity_id and r.tier = any(p_rarity_tiers)))
   and (v_term = ''
    or ((p_game <> 'pokemon' or v_term !~ '^[0-9]+$') and c.search_text like v_like)
    or exists (select 1 from catalog.card_subject cs where cs.card_id = c.id and cs.subject_id = any(v_subjects))
    or (cardinality(v_franchises) > 0 and exists (select 1 from catalog.card_trait ct where ct.card_id = c.id and ct.trait_id = any(v_franchises))))
 ), ordered as (
  select m.id, row_number() over (order by m.release_date nulls last, m.set_external,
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

create or replace function public.catalog_snapshot(p_game text, p_language text default 'en', p_set_ids uuid[] default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_count bigint;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read the catalogue'; end if;
 if not exists (select 1 from catalog.game g where g.id = p_game) then raise exception 'Unknown game.'; end if;
 if not exists (select 1 from catalog.language l where l.code = p_language) then raise exception 'Unknown language.'; end if;
 select count(*) into v_count from catalog.card c where c.game_id = p_game and c.language = p_language and (p_set_ids is null or c.set_id = any(p_set_ids));
 if v_count > 20000 then raise exception 'This catalogue is too large for one snapshot; request it by set.'; end if;
 return jsonb_build_object('game', p_game, 'language', p_language,
  'revision', coalesce((select r.revision from catalog.dataset_revision r where r.game_id = p_game and r.language = p_language), 0),
  'generatedOn', (select r.updated_at from catalog.dataset_revision r where r.game_id = p_game and r.language = p_language),
  'cards', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'externalId', c.external_id, 'name', c.name, 'setCode', s.code, 'setName', s.name,
    'setExternalId', s.external_id, 'releaseDate', s.release_date, 'number', c.collector_number, 'identifier', c.attributes->>'identifier', 'image', c.image_url,
    'rarity', r.label, 'rarityTier', r.tier,
    'ink', coalesce((select jsonb_agg(t.label order by t.code) from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id
      join catalog.trait_type tt on tt.id = t.trait_type_id where ct.card_id = c.id and tt.game_id = c.game_id and tt.code = 'ink'), '[]'::jsonb),
    'franchise', coalesce((select jsonb_agg(t.label order by t.code) from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id
      join catalog.trait_type tt on tt.id = t.trait_type_id where ct.card_id = c.id and tt.game_id = c.game_id and tt.code = 'franchise'), '[]'::jsonb),
    'kind', (select t.label from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id
      join catalog.trait_type tt on tt.id = t.trait_type_id where ct.card_id = c.id and tt.game_id = c.game_id and tt.code = 'card_kind' order by t.code limit 1),
    'subtypes', coalesce((select jsonb_agg(t.label order by t.code) from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id
      join catalog.trait_type tt on tt.id = t.trait_type_id where ct.card_id = c.id and tt.game_id = c.game_id and tt.code = 'subtype'), '[]'::jsonb),
    'finishes', coalesce((select jsonb_agg(f.code order by f.id) from catalog.card_finish cf join catalog.finish f on f.id = cf.finish_id where cf.card_id = c.id), '[]'::jsonb),
    'dreamborn', (select x.ref from catalog.card_external_ref x where x.card_id = c.id and x.system = 'dreamborn' limit 1),
    'sourceListed', c.source_listed) order by s.external_id, c.collector_number, c.id)
   from catalog.card c join catalog.card_set s on s.id = c.set_id left join catalog.rarity r on r.id = c.rarity_id
   where c.game_id = p_game and c.language = p_language and (p_set_ids is null or c.set_id = any(p_set_ids))), '[]'::jsonb));
end;
$$;

revoke all on function public.collection_search(uuid, text, text, text, text, uuid[], text, integer[], text[], integer, integer),
 public.catalog_snapshot(text, text, uuid[]) from public, anon, authenticated;
grant execute on function public.collection_search(uuid, text, text, text, text, uuid[], text, integer[], text[], integer, integer),
 public.catalog_snapshot(text, text, uuid[]) to authenticated;

notify pgrst, 'reload schema';
commit;
