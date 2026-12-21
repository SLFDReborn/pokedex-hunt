-- Catalogue index and lookup by provider ID (stage 2 of docs/DATA_MODEL.md). Apply after 022. Additive: two new read RPCs.
-- catalog_index returns what a screen needs before it can search one game in one language, in a single round trip.
-- catalog_cards_by_external_ids reloads cards a device already saved by their provider IDs (for example 'sv01-001').
begin;

create function public.catalog_index(p_game text, p_language text default 'en') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read the catalogue.'; end if;
 if not exists (select 1 from catalog.game g where g.id = p_game) then raise exception 'Unknown game.'; end if;
 if not exists (select 1 from catalog.language l where l.code = p_language) then raise exception 'Unknown language.'; end if;
 return jsonb_build_object(
  'admin', catalog.is_admin(), 'game', p_game, 'language', p_language,
  'revision', coalesce((select r.revision from catalog.dataset_revision r where r.game_id = p_game and r.language = p_language), 0),
  'cardCount', (select count(*) from catalog.card c where c.game_id = p_game and c.language = p_language),
  'sets', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'externalId', s.external_id, 'code', s.code, 'name', s.name,
    'releaseDate', s.release_date, 'printedTotal', s.printed_total, 'seriesExternalId', ser.external_id, 'seriesName', ser.name,
    'attributes', s.attributes, 'sourceTotal', s.source_total, 'cardCount', coalesce(n.cards, 0), 'sourceListed', s.source_listed,
    'importedAt', s.imported_at) order by s.release_date nulls last, s.external_id)
   from catalog.card_set s left join catalog.series ser on ser.id = s.series_id
   left join (select c.set_id, count(*) cards from catalog.card c group by c.set_id) n on n.set_id = s.id
   where s.game_id = p_game and s.language = p_language), '[]'::jsonb),
  -- Display names by kind and code, in the requested language with the canonical name as fallback.
  'subjects', coalesce((select jsonb_object_agg(k.kind, k.names) from (
    select sub.kind, jsonb_object_agg(sub.code, coalesce(sl.name, sub.name)) names
    from catalog.subject sub left join catalog.subject_label sl on sl.subject_id = sub.id and sl.language = p_language
    where sub.game_id = p_game group by sub.kind) k), '{}'::jsonb),
  'traits', coalesce((select jsonb_agg(jsonb_build_object('type', tt.code, 'label', tt.label, 'traits', coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'code', t.code, 'label', coalesce(tl.label, t.label)) order by t.code)
    from catalog.trait t left join catalog.trait_label tl on tl.trait_id = t.id and tl.language = p_language
    where t.trait_type_id = tt.id), '[]'::jsonb)) order by tt.code) from catalog.trait_type tt where tt.game_id = p_game), '[]'::jsonb),
  'rarities', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'code', r.code, 'label', r.label, 'tier', r.tier, 'rank', r.rank)
    order by r.rank) from catalog.rarity r where r.game_id = p_game), '[]'::jsonb));
end;
$$;

create function public.catalog_cards_by_external_ids(p_game text, p_language text, p_external_ids text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read the catalogue.'; end if;
 if not exists (select 1 from catalog.game g where g.id = p_game) then raise exception 'Unknown game.'; end if;
 if not exists (select 1 from catalog.language l where l.code = p_language) then raise exception 'Unknown language.'; end if;
 return catalog.card_payload(coalesce((select array_agg(x.id order by x.first_position) from (
  select c.id, min(t.n) first_position from unnest(p_external_ids) with ordinality t(external_id, n)
  join catalog.card c on c.game_id = p_game and c.language = p_language and c.external_id = t.external_id
  group by c.id order by min(t.n) limit 500) x), '{}'));
end;
$$;

revoke all on function public.catalog_index(text, text), public.catalog_cards_by_external_ids(text, text, text[]) from public, anon, authenticated;
grant execute on function public.catalog_index(text, text), public.catalog_cards_by_external_ids(text, text, text[]) to authenticated;

notify pgrst, 'reload schema';

commit;
