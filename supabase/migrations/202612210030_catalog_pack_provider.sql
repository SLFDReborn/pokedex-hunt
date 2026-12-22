-- Second Pokémon data source (stage 4 of docs/DATA_MODEL.md). Apply after 029. Additive.
--  * Provider 'ptcgdb' (the open PTCG-database project, built from pokemon-card.com data): Japanese and Chinese sets that TCGdex does not carry.
--    Its sets and cards live next to TCGdex's in the same language, under their own provider, so IDs never collide.
--  * Japanese rarity symbols (C, U, R, RR, SR, AR, SAR, UR, …) with tiers, as aliases of that provider, so the rarity filter works for them.
--  * catalog_index tells each set's provider, so the admin panel never imports a pack over a TCGdex set.
begin;

insert into catalog.provider(id, game_id, name, attribution) values
 ('ptcgdb', 'pokemon', 'PTCG-database', 'Card metadata from the open PTCG-database project (https://github.com/type-null/PTCG-database), derived from pokemon-card.com; card images remain the property of their owners.');

with src(ord, label, tier) as (values
 (1,'C','common'),(2,'U','uncommon'),(3,'R','rare'),(4,'RR','premium'),(5,'RRR','premium'),(6,'SR','premium'),(7,'AR','premium'),
 (8,'S','premium'),(9,'SS','premium'),(10,'TR','premium'),(11,'PR','promo'),(12,'Prism Star','premium'),(13,'K','premium'),
 (14,'SAR','secret'),(15,'UR','secret'),(16,'HR','secret'),(17,'SSR','secret'),(18,'CHR','secret'),(19,'CSR','secret'),
 (20,'MUR','secret'),(21,'MA','premium'),(22,'Holo','rare')),
 ins as (insert into catalog.rarity(game_id, code, rank, tier, label)
  select 'pokemon', 'jp_' || catalog.slug(label), 1000 + ord, tier, label from src
  on conflict (game_id, code) do nothing returning id, label)
insert into catalog.rarity_alias(provider_id, raw_value, rarity_id) select 'ptcgdb', label, id from ins;

create or replace function public.catalog_index(p_game text, p_language text default 'en') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read the catalogue.'; end if;
 if not exists (select 1 from catalog.game g where g.id = p_game) then raise exception 'Unknown game.'; end if;
 if not exists (select 1 from catalog.language l where l.code = p_language) then raise exception 'Unknown language.'; end if;
 return jsonb_build_object(
  'admin', catalog.is_admin(), 'game', p_game, 'language', p_language,
  'revision', coalesce((select r.revision from catalog.dataset_revision r where r.game_id = p_game and r.language = p_language), 0),
  'cardCount', (select count(*) from catalog.card c where c.game_id = p_game and c.language = p_language),
  'sets', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'externalId', s.external_id, 'providerId', s.provider_id, 'code', s.code, 'name', s.name,
    'releaseDate', s.release_date, 'printedTotal', s.printed_total, 'seriesExternalId', ser.external_id, 'seriesName', ser.name,
    'attributes', s.attributes, 'sourceTotal', s.source_total, 'cardCount', coalesce(n.cards, 0), 'sourceListed', s.source_listed,
    'importedAt', s.imported_at) order by s.release_date nulls last, s.external_id)
   from catalog.card_set s left join catalog.series ser on ser.id = s.series_id
   left join (select c.set_id, count(*) cards from catalog.card c group by c.set_id) n on n.set_id = s.id
   where s.game_id = p_game and s.language = p_language), '[]'::jsonb),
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

notify pgrst, 'reload schema';
commit;
