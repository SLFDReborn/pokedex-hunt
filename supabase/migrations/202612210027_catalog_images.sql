-- Representative images (follows 026). Characters, sets, inks and card types have no artwork of their own, so screens show a card that
-- stands for them: the newest card with that character, franchise, ink or type, and the first card of a set. Wants returned by
-- wishlist_get and the lists returned by catalog_subjects and catalog_traits carry that image.
begin;

create function catalog.subject_image(p_subject uuid) returns text
language sql stable security definer set search_path = '' as $$
 select c.image_url from catalog.card_subject cs join catalog.card c on c.id = cs.card_id join catalog.card_set s on s.id = c.set_id
 where cs.subject_id = p_subject and c.source_listed and c.image_url is not null
 order by s.release_date desc nulls last, c.collector_number limit 1;
$$;
create function catalog.trait_image(p_trait integer) returns text
language sql stable security definer set search_path = '' as $$
 select c.image_url from catalog.card_trait ct join catalog.card c on c.id = ct.card_id join catalog.card_set s on s.id = c.set_id
 where ct.trait_id = p_trait and c.source_listed and c.image_url is not null
 order by s.release_date desc nulls last, c.collector_number limit 1;
$$;
create function catalog.set_image(p_set uuid) returns text
language sql stable security definer set search_path = '' as $$
 select c.image_url from catalog.card c where c.set_id = p_set and c.source_listed and c.image_url is not null
 order by nullif(left(regexp_replace(c.collector_number, '\D', '', 'g'), 15), '')::bigint nulls last, c.collector_number limit 1;
$$;

create or replace function public.catalog_subjects(p_game text, p_language text default 'en', p_kind text default null, p_query text default '',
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
    'cardCount', (select count(*) from catalog.card_subject cs join catalog.card c on c.id = cs.card_id where cs.subject_id = p.id and c.language = p_language),
    'image', catalog.subject_image(p.id))
    order by p.sort_key nulls last, p.name, p.id) from page p), '[]'::jsonb))
 into v_result;
 return v_result;
end;
$$;

create or replace function public.catalog_traits(p_game text, p_language text default 'en') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read the catalogue.'; end if;
 if not exists (select 1 from catalog.game g where g.id = p_game) then raise exception 'Unknown game.'; end if;
 if not exists (select 1 from catalog.language l where l.code = p_language) then raise exception 'Unknown language.'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('type', tt.code, 'label', tt.label, 'traits', coalesce((
   select jsonb_agg(jsonb_build_object('id', t.id, 'code', t.code, 'label', coalesce(tl.label, t.label),
     'cardCount', (select count(*) from catalog.card_trait ct join catalog.card c on c.id = ct.card_id where ct.trait_id = t.id and c.language = p_language),
     'image', catalog.trait_image(t.id))
    order by t.code)
   from catalog.trait t left join catalog.trait_label tl on tl.trait_id = t.id and tl.language = p_language where t.trait_type_id = tt.id), '[]'::jsonb))
  order by tt.code) from catalog.trait_type tt where tt.game_id = p_game), '[]'::jsonb);
end;
$$;

-- wishlist_get calls this by name, so replacing it gives every want its image.
create or replace function wishlist.want_label(p_want wishlist.want) returns jsonb
language sql stable security definer set search_path = '' as $$
 select coalesce(case p_want.target_kind
  when 'card' then (select jsonb_build_object('label', c.name, 'detail', s.code || ' · ' || c.collector_number, 'image', c.image_url)
   from catalog.card c join catalog.card_set s on s.id = c.set_id where c.id = p_want.card_id)
  when 'subject' then (select jsonb_build_object('label', coalesce(sl.name, sub.name), 'detail', case sub.kind when 'species' then 'Species' else 'Character' end,
    'image', catalog.subject_image(sub.id))
   from catalog.subject sub left join catalog.subject_label sl on sl.subject_id = sub.id and sl.language = 'en' where sub.id = p_want.subject_id)
  when 'trait' then (select jsonb_build_object('label', coalesce(tl.label, t.label), 'detail', tt.label, 'image', catalog.trait_image(t.id))
   from catalog.trait t join catalog.trait_type tt on tt.id = t.trait_type_id left join catalog.trait_label tl on tl.trait_id = t.id and tl.language = 'en' where t.id = p_want.trait_id)
  when 'set' then (select jsonb_build_object('label', s.name, 'detail', 'Set ' || s.code, 'image', catalog.set_image(s.id)) from catalog.card_set s where s.id = p_want.set_id) end, '{}'::jsonb);
$$;

revoke all on function catalog.subject_image(uuid), catalog.trait_image(integer), catalog.set_image(uuid) from public, anon, authenticated;
revoke all on all functions in schema wishlist from public, anon, authenticated;
notify pgrst, 'reload schema';
commit;
