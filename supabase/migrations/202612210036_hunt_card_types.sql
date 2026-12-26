-- Hunt card types. Apply after 035 (and 024). Additive; apply BEFORE deploying the client that filters Hunt by energy type.
begin;

-- Hunt cards carry their energy types so the Hunt energy filter and icons work (same shape as catalog-pokemon-read.js).
create or replace function wishlist.legacy_card_json(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id', c.external_id, 'name', c.name, 'localId', c.collector_number, 'setId', s.external_id,
  'dexIds', coalesce((select jsonb_agg(sub.code::integer order by sub.sort_key) from catalog.card_subject cs join catalog.subject sub on sub.id = cs.subject_id
    where cs.card_id = c.id and sub.kind = 'species' and sub.sort_key between 1 and 1025), '[]'::jsonb),
  'rarity', coalesce(r.label, 'Unknown'), 'image', c.image_url, 'source', 'tcgdex', 'language', c.language,
  'category', coalesce((select case t.code when 'pokemon' then 'Pokemon' when 'trainer' then 'Trainer' when 'energy' then 'Energy' else t.label end
    from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id join catalog.trait_type tt on tt.id = t.trait_type_id and tt.code = 'card_kind'
    where ct.card_id = c.id limit 1), 'Unknown'),
  'variants', coalesce((select jsonb_object_agg(case f.code when 'first_edition' then 'firstEdition' when 'w_promo' then 'wPromo' else f.code end, true)
    from catalog.card_finish cf join catalog.finish f on f.id = cf.finish_id where cf.card_id = c.id and cf.listed), '{}'::jsonb),
  'illustrator', c.illustrator, 'imageRevision', c.image_revision, 'sourceListed', c.source_listed)
  || coalesce((select jsonb_build_object('types', jsonb_agg(coalesce(tl.label, t.label) order by t.code))
    from catalog.card_trait ct join catalog.trait t on t.id = ct.trait_id join catalog.trait_type tt on tt.id = t.trait_type_id and tt.code = 'pokemon_type'
    left join catalog.trait_label tl on tl.trait_id = t.id and tl.language = c.language where ct.card_id = c.id), '{}'::jsonb)
  order by c.external_id), '[]'::jsonb)
 from catalog.card c join catalog.card_set s on s.id = c.set_id left join catalog.rarity r on r.id = c.rarity_id where c.id = any(p_ids);
$$;

notify pgrst, 'reload schema';
commit;
