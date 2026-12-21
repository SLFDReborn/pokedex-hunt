-- Catalogue read API (step 2 after phase 1 of docs/DATA_MODEL.md). Apply after 013. Additive: new RPCs and a richer catalog_info.
-- All functions require a signed-in user. The catalogue is shared, read-only reference data.
begin;

-- Canonical card JSON used by every read RPC. Localised names/labels fall back to the canonical English text.
create function catalog.card_payload(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id', c.id, 'externalId', c.external_id, 'game', c.game_id, 'provider', c.provider_id, 'language', c.language,
  'setId', s.id, 'setExternalId', s.external_id, 'setCode', s.code, 'setName', s.name,
  'collectorNumber', c.collector_number, 'name', c.name, 'illustrator', c.illustrator,
  'imageUrl', c.image_url, 'imageRevision', c.image_revision, 'sourceListed', c.source_listed,
  'rarity', case when r.id is null then null else jsonb_build_object('code', r.code, 'label', r.label, 'tier', r.tier, 'rank', r.rank) end,
  'finishes', coalesce((select jsonb_agg(f.code order by f.id) from catalog.card_finish cf join catalog.finish f on f.id = cf.finish_id
    where cf.card_id = c.id and cf.listed), '[]'::jsonb),
  'traits', coalesce((select jsonb_agg(jsonb_build_object('type', tt.code, 'code', t.code, 'label', coalesce(tl.label, t.label)) order by tt.code, t.code)
    from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id join catalog.trait_type tt on tt.id = t.trait_type_id
    left join catalog.trait_label tl on tl.trait_id = t.id and tl.language = c.language where ct.card_id = c.id), '[]'::jsonb),
  'subjects', coalesce((select jsonb_agg(jsonb_build_object('id', sub.id, 'kind', sub.kind, 'code', sub.code, 'sortKey', sub.sort_key, 'name', coalesce(sl.name, sub.name))
    order by sub.sort_key nulls last, sub.code)
    from catalog.card_subject cs join catalog.subject sub on sub.id = cs.subject_id
    left join catalog.subject_label sl on sl.subject_id = sub.id and sl.language = c.language where cs.card_id = c.id), '[]'::jsonb),
  'attributes', c.attributes) order by array_position(p_ids, c.id)), '[]'::jsonb)
 from catalog.card c join catalog.card_set s on s.id = c.set_id left join catalog.rarity r on r.id = c.rarity_id
 where c.id = any(p_ids);
$$;

create function public.catalog_search(
 p_game text, p_language text default 'en', p_query text default '', p_set_ids uuid[] default null, p_number text default '',
 p_subject_id uuid default null, p_trait_ids integer[] default null, p_rarity_tiers text[] default null,
 p_include_retired boolean default true, p_limit integer default 24, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
 v_term text := catalog.fold_text(coalesce(p_query, ''));
 v_like text; v_number text := regexp_replace(catalog.fold_text(split_part(coalesce(p_number, ''), '/', 1)), '^0+(?=[0-9])', '');
 v_limit integer := least(greatest(coalesce(p_limit, 24), 1), 500); v_offset integer := greatest(coalesce(p_offset, 0), 0);
 v_subjects uuid[] := '{}'; v_traits integer[] := coalesce(array(select distinct t from unnest(p_trait_ids) t), '{}'); v_result jsonb;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read the catalogue.'; end if;
 if not exists (select 1 from catalog.game g where g.id = p_game) then raise exception 'Unknown game.'; end if;
 if not exists (select 1 from catalog.language l where l.code = p_language) then raise exception 'Unknown language.'; end if;
 v_like := '%' || replace(replace(replace(v_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
 if v_term <> '' then
  v_subjects := coalesce(array(select s.id from catalog.subject s
   left join catalog.subject_label sl on sl.subject_id = s.id and sl.language = p_language
   where s.game_id = p_game and (catalog.fold_text(coalesce(sl.name, s.name)) like v_like
    or (s.kind = 'species' and v_term ~ '^[0-9]+$' and s.sort_key::text = ltrim(v_term, '0')))), '{}');
 end if;
 with matched as materialized (
  select c.id, c.collector_number, s.release_date, s.external_id as set_external
  from catalog.card c join catalog.card_set s on s.id = c.set_id
  where c.game_id = p_game and c.language = p_language
   and (p_include_retired or c.source_listed)
   and (p_set_ids is null or c.set_id = any(p_set_ids))
   and (v_number = '' or regexp_replace(catalog.fold_text(c.collector_number), '^0+(?=[0-9])', '') = v_number)
   and (p_subject_id is null or exists (select 1 from catalog.card_subject cs where cs.card_id = c.id and cs.subject_id = p_subject_id))
   and (cardinality(v_traits) = 0 or (select count(*) from catalog.card_trait ct where ct.card_id = c.id and ct.trait_id = any(v_traits)) = cardinality(v_traits))
   and (coalesce(cardinality(p_rarity_tiers), 0) = 0 or exists (select 1 from catalog.rarity r where r.id = c.rarity_id and r.tier = any(p_rarity_tiers)))
   and (v_term = ''
    or ((p_game <> 'pokemon' or v_term !~ '^[0-9]+$') and c.search_text like v_like)
    or exists (select 1 from catalog.card_subject cs where cs.card_id = c.id and cs.subject_id = any(v_subjects)))
 ), ordered as (
  select m.id, row_number() over (order by m.release_date desc nulls last, m.set_external,
   nullif(left(regexp_replace(m.collector_number, '\D', '', 'g'), 15), '')::bigint nulls last, m.collector_number, m.id) as rn
  from matched m)
 select jsonb_build_object('total', (select count(*) from ordered),
  'cards', catalog.card_payload(array(select o.id from ordered o where o.rn > v_offset and o.rn <= v_offset + v_limit order by o.rn)))
 into v_result;
 return v_result;
end;
$$;

create function public.catalog_cards_by_ids(p_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read the catalogue.'; end if;
 return catalog.card_payload(coalesce((select array_agg(x.id) from (
  select t.id from unnest(p_ids) with ordinality t(id, n) where t.id is not null group by t.id order by min(t.n) limit 500) x), '{}'));
end;
$$;

-- Maps previous text IDs (e.g. 'base1-4', 'lorcana:lorcanajson:en:1') to current card IDs for old backups and offline queues.
create function public.catalog_resolve_aliases(p_aliases text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read the catalogue.'; end if;
 return coalesce((select jsonb_object_agg(a.alias, a.card_id) from catalog.card_alias a
  where a.alias = any(array(select distinct x from unnest(p_aliases) x limit 1000))), '{}'::jsonb);
end;
$$;

create function public.catalog_subjects(p_game text, p_language text default 'en', p_kind text default null, p_query text default '',
 p_limit integer default 100, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
 v_term text := catalog.fold_text(coalesce(p_query, '')); v_like text;
 v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500); v_offset integer := greatest(coalesce(p_offset, 0), 0); v_result jsonb;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read the catalogue.'; end if;
 if not exists (select 1 from catalog.game g where g.id = p_game) then raise exception 'Unknown game.'; end if;
 if not exists (select 1 from catalog.language l where l.code = p_language) then raise exception 'Unknown language.'; end if;
 v_like := '%' || replace(replace(replace(v_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
 with listed as materialized (
  select s.id, s.kind, s.code, s.sort_key, coalesce(sl.name, s.name) as name
  from catalog.subject s left join catalog.subject_label sl on sl.subject_id = s.id and sl.language = p_language
  where s.game_id = p_game and (p_kind is null or s.kind = p_kind)
   and (v_term = '' or catalog.fold_text(coalesce(sl.name, s.name)) like v_like or (s.kind = 'species' and v_term ~ '^[0-9]+$' and s.sort_key::text = ltrim(v_term, '0')))),
 page as (select l.* from listed l order by l.sort_key nulls last, l.name, l.id limit v_limit offset v_offset)
 select jsonb_build_object('total', (select count(*) from listed),
  'subjects', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'code', p.code, 'sortKey', p.sort_key, 'name', p.name,
    'cardCount', (select count(*) from catalog.card_subject cs join catalog.card c on c.id = cs.card_id where cs.subject_id = p.id and c.language = p_language))
    order by p.sort_key nulls last, p.name, p.id) from page p), '[]'::jsonb))
 into v_result;
 return v_result;
end;
$$;

create function public.catalog_traits(p_game text, p_language text default 'en') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read the catalogue.'; end if;
 if not exists (select 1 from catalog.game g where g.id = p_game) then raise exception 'Unknown game.'; end if;
 if not exists (select 1 from catalog.language l where l.code = p_language) then raise exception 'Unknown language.'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('type', tt.code, 'label', tt.label, 'traits', coalesce((
   select jsonb_agg(jsonb_build_object('id', t.id, 'code', t.code, 'label', coalesce(tl.label, t.label),
     'cardCount', (select count(*) from catalog.card_trait ct join catalog.card c on c.id = ct.card_id where ct.trait_id = t.id and c.language = p_language))
    order by t.code)
   from catalog.trait t left join catalog.trait_label tl on tl.trait_id = t.id and tl.language = p_language where t.trait_type_id = tt.id), '[]'::jsonb))
  order by tt.code) from catalog.trait_type tt where tt.game_id = p_game), '[]'::jsonb);
end;
$$;

-- Set details needed by pickers (release date, printed total, series, symbol/logo) alongside the administrator fields.
create or replace function public.catalog_info(p_game text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_admin boolean;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read the catalogue.'; end if;
 v_admin := catalog.is_admin();
 return jsonb_build_object(
  'admin', v_admin,
  'sets', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'game', s.game_id, 'provider', s.provider_id, 'language', s.language,
    'externalId', s.external_id, 'code', s.code, 'name', s.name, 'releaseDate', s.release_date, 'printedTotal', s.printed_total,
    'seriesName', ser.name, 'attributes', s.attributes, 'sourceTotal', s.source_total, 'cardCount', coalesce(n.cards, 0),
    'sourceListed', s.source_listed, 'importedAt', s.imported_at) order by s.game_id, s.language, s.release_date nulls last, s.external_id)
   from catalog.card_set s left join catalog.series ser on ser.id = s.series_id
   left join (select c.set_id, count(*) cards from catalog.card c group by c.set_id) n on n.set_id = s.id
   where p_game is null or s.game_id = p_game), '[]'::jsonb),
  'revisions', coalesce((select jsonb_agg(jsonb_build_object('game', r.game_id, 'language', r.language, 'revision', r.revision, 'updatedAt', r.updated_at)
   order by r.game_id, r.language) from catalog.dataset_revision r where p_game is null or r.game_id = p_game), '[]'::jsonb),
  'cardCount', (select count(*) from catalog.card c where p_game is null or c.game_id = p_game),
  'unreviewedRarities', case when v_admin then coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'game', r.game_id, 'label', r.label) order by r.game_id, r.rank)
   from catalog.rarity r where not r.reviewed and (p_game is null or r.game_id = p_game)), '[]'::jsonb) else '[]'::jsonb end);
end;
$$;

revoke all on function catalog.card_payload(uuid[]) from public, anon, authenticated;
revoke all on function public.catalog_search(text, text, text, uuid[], text, uuid, integer[], text[], boolean, integer, integer),
 public.catalog_cards_by_ids(uuid[]), public.catalog_resolve_aliases(text[]),
 public.catalog_subjects(text, text, text, text, integer, integer), public.catalog_traits(text, text) from public, anon, authenticated;
grant execute on function public.catalog_search(text, text, text, uuid[], text, uuid, integer[], text[], boolean, integer, integer),
 public.catalog_cards_by_ids(uuid[]), public.catalog_resolve_aliases(text[]),
 public.catalog_subjects(text, text, text, text, integer, integer), public.catalog_traits(text, text) to authenticated;

notify pgrst, 'reload schema';
commit;
