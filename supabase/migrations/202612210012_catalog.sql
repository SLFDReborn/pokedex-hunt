-- Multi-game catalogue (phase 1 of docs/DATA_MODEL.md). Additive: no existing table, function or ID changes.
-- Apply after migrations 001-011. Existing Pokemon tables stay authoritative until the client cut-over;
-- catalog.sync_pokemon_from_legacy mirrors them (idempotent) so the new catalogue is complete and re-runnable.
begin;

create schema catalog;
revoke all on schema catalog from public, anon, authenticated;
grant usage on schema catalog to authenticated;

-- ---------------------------------------------------------------- lookups
create table catalog.game (id text primary key, name text not null);
create table catalog.provider (
 id text primary key, game_id text not null references catalog.game, name text not null, attribution text not null);
create table catalog.language (
 code text primary key check (code ~ '^[a-z]{2}(-[A-Za-z]{2,4})?$'), name text not null);
create table catalog.finish (
 id smallint generated always as identity primary key,
 game_id text not null references catalog.game, code text not null check (code ~ '^[a-z0-9_]{1,40}$'), label text not null,
 unique (game_id, code));
create table catalog.rarity (
 id smallint generated always as identity primary key,
 game_id text not null references catalog.game, code text not null check (code ~ '^[a-z0-9_]{1,60}$'),
 rank smallint not null, label text not null,
 tier text not null check (tier in ('common','uncommon','rare','premium','secret','promo','unknown')),
 -- false for values created by an import until an administrator confirms the tier (even if it stays 'unknown').
 reviewed boolean not null default true,
 unique (game_id, code));
create table catalog.rarity_alias (
 provider_id text not null references catalog.provider, raw_value text not null,
 rarity_id smallint not null references catalog.rarity, primary key (provider_id, raw_value));

-- ---------------------------------------------------------------- sets and cards
create table catalog.series (
 id uuid primary key default gen_random_uuid(),
 game_id text not null references catalog.game, provider_id text not null references catalog.provider,
 external_id text not null, name text not null,
 unique (provider_id, external_id));

-- A set edition in one language. A Japanese and an English set are separate rows.
create table catalog.card_set (
 id uuid primary key default gen_random_uuid(),
 game_id text not null references catalog.game,
 provider_id text not null references catalog.provider,
 language text not null references catalog.language,
 external_id text not null,
 series_id uuid references catalog.series,
 code text not null, name text not null,
 release_date date, printed_total integer check (printed_total is null or printed_total >= 0),
 source_total integer not null check (source_total >= 0),
 source_listed boolean not null default true,
 attributes jsonb not null default '{}' check (jsonb_typeof(attributes) = 'object'),
 imported_at timestamptz not null default now(),
 unique (provider_id, language, external_id),
 unique (id, language));

-- The same card across languages. Populated only when a link is verified; unused for now.
create table catalog.card_family (id uuid primary key default gen_random_uuid());

-- One language-specific printing: the thing a person can own or want.
create table catalog.card (
 id uuid primary key default gen_random_uuid(),
 game_id text not null references catalog.game,
 provider_id text not null references catalog.provider,
 language text not null references catalog.language,
 set_id uuid not null,
 external_id text not null check (char_length(external_id) between 1 and 120),
 collector_number text not null check (char_length(collector_number) between 1 and 40),
 name text not null check (char_length(name) between 1 and 200),
 search_text text not null,
 rarity_id smallint references catalog.rarity,
 illustrator text,
 image_url text check (image_url is null or image_url ~ '^https://'),
 image_revision text,
 family_id uuid references catalog.card_family,
 source_listed boolean not null default true,
 attributes jsonb not null default '{}' check (jsonb_typeof(attributes) = 'object'),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 foreign key (set_id, language) references catalog.card_set (id, language),
 unique (provider_id, language, external_id),
 unique (id, game_id));
create index card_by_set_number on catalog.card (set_id, collector_number);
create index card_by_family on catalog.card (family_id) where family_id is not null;

-- Which finishes exist for a printing. Rows are never deleted: listed=false when upstream drops one.
create table catalog.card_finish (
 card_id uuid not null references catalog.card, finish_id smallint not null references catalog.finish,
 listed boolean not null default true, primary key (card_id, finish_id));

-- ---------------------------------------------------------------- subjects and traits
create table catalog.subject (
 id uuid primary key default gen_random_uuid(),
 game_id text not null references catalog.game,
 kind text not null check (kind in ('species','character')),
 code text not null check (char_length(code) between 1 and 120),
 sort_key integer, name text not null,
 unique (game_id, kind, code));
create table catalog.subject_label (
 subject_id uuid not null references catalog.subject, language text not null references catalog.language,
 name text not null, primary key (subject_id, language));
create table catalog.card_subject (
 card_id uuid not null references catalog.card, subject_id uuid not null references catalog.subject,
 primary key (card_id, subject_id));
create index card_subject_by_subject on catalog.card_subject (subject_id, card_id);

create table catalog.trait_type (
 id smallint generated always as identity primary key,
 game_id text not null references catalog.game, code text not null check (code ~ '^[a-z0-9_]{1,40}$'), label text not null,
 unique (game_id, code));
create table catalog.trait (
 id integer generated always as identity primary key,
 trait_type_id smallint not null references catalog.trait_type,
 code text not null check (char_length(code) between 1 and 120), label text not null,
 unique (trait_type_id, code));
create table catalog.trait_label (
 trait_id integer not null references catalog.trait, language text not null references catalog.language,
 label text not null, primary key (trait_id, language));
create table catalog.card_trait (
 card_id uuid not null references catalog.card, trait_id integer not null references catalog.trait,
 primary key (card_id, trait_id));
create index card_trait_by_trait on catalog.card_trait (trait_id, card_id);

-- ---------------------------------------------------------------- references, aliases, imports
create table catalog.card_external_ref (
 card_id uuid not null references catalog.card, system text not null, ref text not null,
 primary key (system, ref));
create index card_external_ref_by_card on catalog.card_external_ref (card_id);
-- Previous text IDs ('base1-4', 'lorcana:lorcanajson:en:1') stay resolvable for queues, backups and receipts.
create table catalog.card_alias (alias text primary key, card_id uuid not null references catalog.card);
create index card_alias_by_card on catalog.card_alias (card_id);

create table catalog.import_run (
 id bigint generated always as identity primary key,
 game_id text not null references catalog.game, provider_id text not null references catalog.provider,
 language text references catalog.language, scope text not null,
 status text not null check (status in ('running','succeeded','failed')),
 cards_added integer not null default 0, cards_updated integer not null default 0, cards_retired integer not null default 0,
 warnings jsonb not null default '[]',
 requested_by uuid references auth.users on delete set null,
 started_at timestamptz not null default now(), finished_at timestamptz);
-- Clients cache the catalogue per (game, language) and refresh when this changes.
create table catalog.dataset_revision (
 game_id text not null references catalog.game, language text not null references catalog.language,
 revision bigint not null default 0, updated_at timestamptz not null default now(),
 primary key (game_id, language));

-- ---------------------------------------------------------------- helpers
create function catalog.slug(p_text text) returns text
language sql immutable strict set search_path = '' as $$
 select coalesce(nullif(btrim(regexp_replace(lower(p_text), '[^a-z0-9]+', '_', 'g'), '_'), ''), 'x' || substr(md5(p_text), 1, 10));
$$;

-- Unicode-aware search key: compatibility-normalized, accent-folded, punctuation removed. Native scripts stay intact.
create function catalog.fold_text(p_text text) returns text
language sql immutable strict set search_path = '' as $$
 select regexp_replace(lower(translate(normalize(p_text, nfkc),
  'éèêëáàâäíìîïóòôöúùûüñçÉÈÊËÁÀÂÄÍÌÎÏÓÒÔÖÚÙÛÜÑÇ', 'eeeeaaaaiiiioooouuuunceeeeaaaaiiiioooouuuunc')),
  '[\s''’".,:;!?()\[\]/&·-]+', '', 'g');
$$;

create function catalog.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
 select exists(select 1 from private.catalogue_admins a where a.user_id = auth.uid());
$$;

-- ---------------------------------------------------------------- seed data
insert into catalog.game(id, name) values ('pokemon', 'Pokémon TCG'), ('lorcana', 'Disney Lorcana');
insert into catalog.provider(id, game_id, name, attribution) values
 ('tcgdex', 'pokemon', 'TCGdex', 'Card metadata and scans from TCGdex (https://tcgdex.dev).'),
 ('lorcanajson', 'lorcana', 'LorcanaJSON', 'Card metadata from LorcanaJSON (https://lorcanajson.org); card images remain the property of their owners.');
insert into catalog.language(code, name) values
 ('en', 'English'), ('fr', 'Français'), ('de', 'Deutsch'), ('it', 'Italiano'), ('es', 'Español'), ('pt', 'Português'),
 ('nl', 'Nederlands'), ('ja', '日本語'), ('ko', '한국어'), ('zh-tw', '繁體中文'), ('zh-cn', '简体中文');
insert into catalog.finish(game_id, code, label) values
 ('pokemon', 'normal', 'Normal'), ('pokemon', 'reverse', 'Reverse holo'), ('pokemon', 'holo', 'Holo'),
 ('pokemon', 'first_edition', 'First edition'), ('pokemon', 'w_promo', 'W promo'),
 ('lorcana', 'normal', 'Regular'), ('lorcana', 'foil', 'Foil');

-- Provisional tiers: curate with catalog_update_rarity. New raw values are created as 'unknown' by imports.
with src(ord, raw, tier) as (values
 (1,'None','unknown'),(2,'Common','common'),(3,'One Diamond','common'),(4,'Uncommon','uncommon'),(5,'Two Diamond','uncommon'),
 (6,'Rare','rare'),(7,'Rare Holo','rare'),(8,'Holo Rare','rare'),(9,'Three Diamond','rare'),(10,'Promo','promo'),
 (11,'Classic Collection','premium'),(12,'Rare PRIME','premium'),(13,'LEGEND','premium'),(14,'Rare Holo LV.X','premium'),
 (15,'Amazing Rare','premium'),(16,'Radiant Rare','premium'),(17,'Double rare','premium'),(18,'Holo Rare V','premium'),
 (19,'Holo Rare VMAX','premium'),(20,'Holo Rare VSTAR','premium'),(21,'Full Art Trainer','premium'),(22,'Pikachu Rare','premium'),
 (23,'RGB Rare','premium'),(24,'Futuristic Rare','premium'),(25,'Mega Attack Rare','premium'),(26,'ACE SPEC Rare','premium'),
 (27,'Shiny rare','premium'),(28,'Shiny rare V','premium'),(29,'Shiny rare VMAX','premium'),(30,'Ultra Rare','premium'),
 (31,'Illustration rare','premium'),(32,'Four Diamond','premium'),(33,'One Star','premium'),(34,'One Shiny','premium'),
 (35,'Two Shiny','secret'),(36,'Two Star','secret'),(37,'Three Star','secret'),(38,'Special illustration rare','secret'),
 (39,'Hyper rare','secret'),(40,'Secret Rare','secret'),(41,'Shiny Ultra Rare','secret'),(42,'Black White Rare','secret'),
 (43,'Mega Hyper Rare','secret'),(44,'Crown','secret')),
 ins as (insert into catalog.rarity(game_id, code, rank, tier, label)
  select 'pokemon', catalog.slug(raw), ord, tier, raw from src returning id, label)
insert into catalog.rarity_alias(provider_id, raw_value, rarity_id) select 'tcgdex', label, id from ins;
with src(ord, raw, tier) as (values
 (1,'Common','common'),(2,'Uncommon','uncommon'),(3,'Rare','rare'),(4,'Super Rare','rare'),(5,'Legendary','premium'),
 (6,'Epic','premium'),(7,'Enchanted','secret'),(8,'Iconic','secret'),(9,'Special','promo')),
 ins as (insert into catalog.rarity(game_id, code, rank, tier, label)
  select 'lorcana', catalog.slug(raw), ord, tier, raw from src returning id, label)
insert into catalog.rarity_alias(provider_id, raw_value, rarity_id) select 'lorcanajson', label, id from ins;

insert into catalog.trait_type(game_id, code, label) values
 ('pokemon', 'card_kind', 'Card kind'), ('pokemon', 'pokemon_type', 'Pokémon type'), ('pokemon', 'stage', 'Stage'),
 ('pokemon', 'rule_box', 'Rule box'), ('pokemon', 'trainer_kind', 'Trainer kind'), ('pokemon', 'energy_class', 'Energy class'),
 ('lorcana', 'card_kind', 'Card kind'), ('lorcana', 'subtype', 'Subtype'), ('lorcana', 'ink', 'Ink'), ('lorcana', 'franchise', 'Franchise');
insert into catalog.trait(trait_type_id, code, label)
select t.id, v.code, v.label from (values
 ('pokemon','card_kind','pokemon','Pokémon'), ('pokemon','card_kind','trainer','Trainer'), ('pokemon','card_kind','energy','Energy'),
 ('pokemon','pokemon_type','grass','Grass'), ('pokemon','pokemon_type','fire','Fire'), ('pokemon','pokemon_type','water','Water'),
 ('pokemon','pokemon_type','lightning','Lightning'), ('pokemon','pokemon_type','psychic','Psychic'), ('pokemon','pokemon_type','fighting','Fighting'),
 ('pokemon','pokemon_type','darkness','Darkness'), ('pokemon','pokemon_type','metal','Metal'), ('pokemon','pokemon_type','dragon','Dragon'),
 ('pokemon','pokemon_type','fairy','Fairy'), ('pokemon','pokemon_type','colorless','Colorless'),
 ('pokemon','energy_class','basic','Basic'), ('pokemon','energy_class','special','Special'),
 ('pokemon','trainer_kind','item','Item'), ('pokemon','trainer_kind','supporter','Supporter'),
 ('pokemon','trainer_kind','stadium','Stadium'), ('pokemon','trainer_kind','tool','Pokémon Tool'),
 ('lorcana','card_kind','character','Character'), ('lorcana','card_kind','action','Action'),
 ('lorcana','card_kind','item','Item'), ('lorcana','card_kind','location','Location'),
 ('lorcana','ink','amber','Amber'), ('lorcana','ink','amethyst','Amethyst'), ('lorcana','ink','emerald','Emerald'),
 ('lorcana','ink','ruby','Ruby'), ('lorcana','ink','sapphire','Sapphire'), ('lorcana','ink','steel','Steel')
) v(game, type_code, code, label) join catalog.trait_type t on t.game_id = v.game and t.code = v.type_code;

-- ---------------------------------------------------------------- legacy Pokemon mirror
-- Finishes derived from the legacy per-card variant flags; a card with none is treated as 'normal'.
create view catalog.legacy_pokemon_finish as
 select l.id as external_id, l.set_id, m.code as finish_code
 from public.catalogue_cards l
 join (values ('normal','normal'), ('reverse','reverse'), ('holo','holo'), ('firstEdition','first_edition'), ('wPromo','w_promo')) m(flag, code)
  on coalesce((l.data->'variants'->>m.flag) = 'true', false)
 union all
 select l.id, l.set_id, 'normal'
 from public.catalogue_cards l
 where not exists (select 1 from (values ('normal'), ('reverse'), ('holo'), ('firstEdition'), ('wPromo')) f(flag)
  where coalesce((l.data->'variants'->>f.flag) = 'true', false));

create function catalog.sync_pokemon_from_legacy(p_set_id text default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_count integer; v_kind smallint;
begin
 perform pg_advisory_xact_lock(hashtextextended('catalog-sync-pokemon', 0));
 insert into catalog.series(game_id, provider_id, external_id, name)
 select 'pokemon', 'tcgdex', s.id, s.name from public.catalogue_series s
 on conflict (provider_id, external_id) do update set name = excluded.name;

 insert into catalog.card_set(game_id, provider_id, language, external_id, series_id, code, name, release_date, printed_total,
  source_total, source_listed, attributes, imported_at)
 select 'pokemon', 'tcgdex', 'en', s.id, ser.id, s.code, s.name,
  case when s.data->>'date' ~ '^\d{4}-\d{2}-\d{2}$' then (s.data->>'date')::date end,
  case when s.data->>'official' ~ '^\d{1,9}$' then (s.data->>'official')::integer end,
  s.source_count, true,
  jsonb_strip_nulls(jsonb_build_object('symbol', s.data->'symbol', 'logo', s.data->'logo')), s.imported_at
 from public.catalogue_sets s
 left join catalog.series ser on ser.provider_id = 'tcgdex' and ser.external_id = s.series_id
 where p_set_id is null or s.id = p_set_id
 on conflict (provider_id, language, external_id) do update set series_id = excluded.series_id, code = excluded.code,
  name = excluded.name, release_date = excluded.release_date, printed_total = excluded.printed_total,
  source_total = excluded.source_total, attributes = excluded.attributes, imported_at = excluded.imported_at;

 -- Raw rarity strings not covered by the seed become 'unknown' tiers for an administrator to curate.
 with raws as (
  select distinct on (catalog.slug(l.rarity)) l.rarity as raw from public.catalogue_cards l
  where (p_set_id is null or l.set_id = p_set_id)
   and not exists (select 1 from catalog.rarity_alias a where a.provider_id = 'tcgdex' and a.raw_value = l.rarity)
   and not exists (select 1 from catalog.rarity r where r.game_id = 'pokemon' and r.code = catalog.slug(l.rarity))
  order by catalog.slug(l.rarity), l.rarity)
 insert into catalog.rarity(game_id, code, rank, tier, label, reviewed)
 select 'pokemon', catalog.slug(raw), coalesce((select max(rank) from catalog.rarity where game_id = 'pokemon'), 0) + row_number() over (order by raw), 'unknown', raw, false
 from raws;
 insert into catalog.rarity_alias(provider_id, raw_value, rarity_id)
 select distinct 'tcgdex', l.rarity, r.id from public.catalogue_cards l
 join catalog.rarity r on r.game_id = 'pokemon' and r.code = catalog.slug(l.rarity)
 where (p_set_id is null or l.set_id = p_set_id)
 on conflict do nothing;

 insert into catalog.card(game_id, provider_id, language, set_id, external_id, collector_number, name, search_text,
  rarity_id, illustrator, image_url, image_revision, source_listed, attributes)
 select 'pokemon', 'tcgdex', 'en', s.id, l.id, l.collector_number, l.name, catalog.fold_text(l.name),
  a.rarity_id, nullif(l.data->>'illustrator', ''), case when l.data->>'image' ~ '^https://' then l.data->>'image' end,
  l.data->>'imageRevision', coalesce((l.data->>'sourceListed') <> 'false', true), '{}'::jsonb
 from public.catalogue_cards l
 join catalog.card_set s on s.provider_id = 'tcgdex' and s.language = 'en' and s.external_id = l.set_id
 left join catalog.rarity_alias a on a.provider_id = 'tcgdex' and a.raw_value = l.rarity
 where p_set_id is null or l.set_id = p_set_id
 on conflict (provider_id, language, external_id) do update set set_id = excluded.set_id, collector_number = excluded.collector_number,
  name = excluded.name, search_text = excluded.search_text, rarity_id = excluded.rarity_id, illustrator = excluded.illustrator,
  image_url = excluded.image_url, image_revision = excluded.image_revision, source_listed = excluded.source_listed, updated_at = now();
 get diagnostics v_count = row_count;

 insert into catalog.card_alias(alias, card_id)
 select c.external_id, c.id from catalog.card c join catalog.card_set s on s.id = c.set_id
 where s.provider_id = 'tcgdex' and s.language = 'en' and (p_set_id is null or s.external_id = p_set_id)
 on conflict (alias) do nothing;

 insert into catalog.card_finish(card_id, finish_id, listed)
 select c.id, f.id, true from catalog.legacy_pokemon_finish lf
 join catalog.card_set s on s.provider_id = 'tcgdex' and s.language = 'en' and s.external_id = lf.set_id
 join catalog.card c on c.set_id = s.id and c.external_id = lf.external_id
 join catalog.finish f on f.game_id = 'pokemon' and f.code = lf.finish_code
 where p_set_id is null or lf.set_id = p_set_id
 on conflict (card_id, finish_id) do update set listed = true;
 update catalog.card_finish cf set listed = false
 from catalog.card c join catalog.card_set s on s.id = c.set_id, catalog.finish f
 where cf.card_id = c.id and cf.finish_id = f.id and cf.listed and s.provider_id = 'tcgdex' and s.language = 'en'
  and (p_set_id is null or s.external_id = p_set_id)
  and not exists (select 1 from catalog.legacy_pokemon_finish lf where lf.set_id = s.external_id and lf.external_id = c.external_id and lf.finish_code = f.code);

 -- Species subjects: every legacy species name plus any dex number referenced by a card.
 insert into catalog.subject(game_id, kind, code, sort_key, name)
 select 'pokemon', 'species', p.dex_number::text, p.dex_number, p.name from public.catalogue_pokemon p
 on conflict (game_id, kind, code) do update set name = excluded.name, sort_key = excluded.sort_key;
 insert into catalog.subject(game_id, kind, code, sort_key, name)
 select distinct 'pokemon', 'species', cp.dex_number::text, cp.dex_number, 'Pokémon #' || cp.dex_number from public.catalogue_card_pokemon cp
 on conflict (game_id, kind, code) do nothing;
 insert into catalog.subject_label(subject_id, language, name)
 select s.id, 'en', s.name from catalog.subject s where s.game_id = 'pokemon' and s.kind = 'species'
 on conflict (subject_id, language) do update set name = excluded.name;

 delete from catalog.card_subject cs using catalog.card c, catalog.card_set s
 where cs.card_id = c.id and s.id = c.set_id and s.provider_id = 'tcgdex' and s.language = 'en' and (p_set_id is null or s.external_id = p_set_id);
 insert into catalog.card_subject(card_id, subject_id)
 select c.id, sub.id from public.catalogue_card_pokemon cp
 join public.catalogue_cards l on l.id = cp.card_id
 join catalog.card_set s on s.provider_id = 'tcgdex' and s.language = 'en' and s.external_id = l.set_id
 join catalog.card c on c.set_id = s.id and c.external_id = l.id
 join catalog.subject sub on sub.game_id = 'pokemon' and sub.kind = 'species' and sub.code = cp.dex_number::text
 where p_set_id is null or l.set_id = p_set_id
 on conflict do nothing;

 -- The legacy tables only carry the broad category; richer traits arrive with the generic importer.
 select tt.id into v_kind from catalog.trait_type tt where tt.game_id = 'pokemon' and tt.code = 'card_kind';
 delete from catalog.card_trait ct using catalog.trait t, catalog.card c, catalog.card_set s
 where ct.trait_id = t.id and t.trait_type_id = v_kind and ct.card_id = c.id and s.id = c.set_id
  and s.provider_id = 'tcgdex' and s.language = 'en' and (p_set_id is null or s.external_id = p_set_id);
 insert into catalog.card_trait(card_id, trait_id)
 select c.id, t.id from public.catalogue_cards l
 join catalog.card_set s on s.provider_id = 'tcgdex' and s.language = 'en' and s.external_id = l.set_id
 join catalog.card c on c.set_id = s.id and c.external_id = l.id
 join catalog.trait t on t.trait_type_id = v_kind and t.code = case lower(l.category) when 'pokemon' then 'pokemon' when 'trainer' then 'trainer' when 'energy' then 'energy' end
 where p_set_id is null or l.set_id = p_set_id
 on conflict do nothing;

 insert into catalog.dataset_revision(game_id, language, revision) values ('pokemon', 'en', 1)
 on conflict (game_id, language) do update set revision = catalog.dataset_revision.revision + 1, updated_at = now();
 return v_count;
end;
$$;

-- ---------------------------------------------------------------- generic admin import
create function public.catalog_import_set(p_game text, p_provider text, p_language text, p_set jsonb, p_cards jsonb, p_expected_ids text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_set_ext text := btrim(coalesce(p_set->>'externalId', ''));
 v_count integer; v_set_id uuid; v_series_id uuid; v_run bigint;
 v_card jsonb; v_item jsonb; v_card_id uuid; v_inserted boolean;
 v_added integer := 0; v_updated integer := 0; v_retired integer := 0;
 v_warnings jsonb := '[]'; v_raw text; v_rarity smallint; v_code text; v_type smallint; v_trait integer; v_subject uuid;
 v_finishes text[]; v_unknown text[]; v_other uuid;
begin
 if not catalog.is_admin() then raise insufficient_privilege using message = 'Catalogue administrator required.'; end if;
 if not exists (select 1 from catalog.provider p where p.id = p_provider and p.game_id = p_game) then raise exception 'Unknown game or provider.'; end if;
 if not exists (select 1 from catalog.language l where l.code = p_language) then raise exception 'Unknown language.'; end if;
 if jsonb_typeof(p_set) is distinct from 'object' or v_set_ext = '' or char_length(v_set_ext) > 80
  or coalesce(btrim(p_set->>'code'), '') = '' or char_length(p_set->>'code') > 40 or coalesce(btrim(p_set->>'name'), '') = '' or char_length(p_set->>'name') > 200
  then raise exception 'Invalid set record.'; end if;
 if jsonb_typeof(p_cards) is distinct from 'array' then raise exception 'Cards must be an array.'; end if;
 v_count := jsonb_array_length(p_cards);
 if v_count = 0 or v_count > 3000 or cardinality(p_expected_ids) is distinct from v_count then raise exception 'Incomplete set: card count does not match the manifest.'; end if;
 if (select count(distinct value->>'externalId') from jsonb_array_elements(p_cards)) <> v_count
  or (select count(distinct x) from unnest(p_expected_ids) x) <> v_count
  or exists (select 1 from jsonb_array_elements(p_cards) c where jsonb_typeof(c.value) is distinct from 'object'
   or coalesce(c.value->>'externalId', '') = '' or not (c.value->>'externalId' = any(p_expected_ids)))
  then raise exception 'Invalid, duplicated, or mismatched card records.'; end if;

 perform pg_advisory_xact_lock(hashtextextended('catalog-import:' || p_provider || ':' || p_language || ':' || v_set_ext, 0));
 insert into catalog.import_run(game_id, provider_id, language, scope, status, requested_by)
 values (p_game, p_provider, p_language, 'set:' || v_set_ext, 'running', auth.uid()) returning id into v_run;

 if nullif(btrim(p_set->>'seriesExternalId'), '') is not null then
  insert into catalog.series(game_id, provider_id, external_id, name)
  values (p_game, p_provider, btrim(p_set->>'seriesExternalId'), coalesce(nullif(btrim(p_set->>'seriesName'), ''), btrim(p_set->>'seriesExternalId')))
  on conflict (provider_id, external_id) do update set name = excluded.name returning id into v_series_id;
 end if;
 insert into catalog.card_set(game_id, provider_id, language, external_id, series_id, code, name, release_date, printed_total, source_total, source_listed, attributes)
 values (p_game, p_provider, p_language, v_set_ext, v_series_id, btrim(p_set->>'code'), btrim(p_set->>'name'),
  case when p_set->>'releaseDate' ~ '^\d{4}-\d{2}-\d{2}' then left(p_set->>'releaseDate', 10)::date end,
  case when p_set->>'printedTotal' ~ '^\d{1,9}$' then (p_set->>'printedTotal')::integer end,
  v_count, true, case when jsonb_typeof(p_set->'attributes') = 'object' then p_set->'attributes' else '{}'::jsonb end)
 on conflict (provider_id, language, external_id) do update set series_id = excluded.series_id, code = excluded.code, name = excluded.name,
  release_date = excluded.release_date, printed_total = excluded.printed_total, source_total = excluded.source_total,
  source_listed = true, attributes = excluded.attributes, imported_at = now()
 returning id into v_set_id;
 if exists (select 1 from catalog.card c where c.provider_id = p_provider and c.language = p_language
  and c.external_id = any(p_expected_ids) and c.set_id <> v_set_id) then raise exception 'A card ID already belongs to a different set.'; end if;

 for v_card in select value from jsonb_array_elements(p_cards) loop
  if coalesce(btrim(v_card->>'name'), '') = '' or char_length(v_card->>'name') > 200
   or coalesce(btrim(v_card->>'collectorNumber'), '') = '' or char_length(v_card->>'collectorNumber') > 40
   or jsonb_typeof(v_card->'finishes') is distinct from 'array' or jsonb_array_length(v_card->'finishes') = 0
   then raise exception 'Invalid card record %.', v_card->>'externalId'; end if;
  foreach v_code in array array['traits', 'subjects', 'refs', 'aliases'] loop
   if v_card ? v_code and jsonb_typeof(v_card->v_code) is distinct from 'array' then raise exception 'Card % has an invalid %.', v_card->>'externalId', v_code; end if;
  end loop;
  if v_card ? 'attributes' and jsonb_typeof(v_card->'attributes') is distinct from 'object' then raise exception 'Card % has invalid attributes.', v_card->>'externalId'; end if;

  v_raw := nullif(btrim(v_card->>'rarity'), ''); v_rarity := null;
  if v_raw is not null then
   select a.rarity_id into v_rarity from catalog.rarity_alias a where a.provider_id = p_provider and a.raw_value = v_raw;
   if v_rarity is null then select r.id into v_rarity from catalog.rarity r where r.game_id = p_game and r.code = catalog.slug(v_raw); end if;
   if v_rarity is null then
    insert into catalog.rarity(game_id, code, rank, tier, label, reviewed)
    values (p_game, catalog.slug(v_raw), coalesce((select max(r.rank) from catalog.rarity r where r.game_id = p_game), 0) + 1, 'unknown', v_raw, false) returning id into v_rarity;
    v_warnings := v_warnings || to_jsonb('New rarity "' || v_raw || '" needs a tier.'::text);
   end if;
   insert into catalog.rarity_alias(provider_id, raw_value, rarity_id) values (p_provider, v_raw, v_rarity) on conflict do nothing;
  end if;

  insert into catalog.card(game_id, provider_id, language, set_id, external_id, collector_number, name, search_text, rarity_id,
   illustrator, image_url, image_revision, source_listed, attributes)
  values (p_game, p_provider, p_language, v_set_id, v_card->>'externalId', btrim(v_card->>'collectorNumber'), btrim(v_card->>'name'),
   catalog.fold_text(btrim(v_card->>'name')), v_rarity, nullif(btrim(v_card->>'illustrator'), ''),
   case when v_card->>'imageUrl' ~ '^https://' then v_card->>'imageUrl' end, nullif(v_card->>'imageRevision', ''),
   coalesce((v_card->>'sourceListed')::boolean, true), coalesce(v_card->'attributes', '{}'::jsonb))
  on conflict (provider_id, language, external_id) do update set set_id = excluded.set_id, collector_number = excluded.collector_number,
   name = excluded.name, search_text = excluded.search_text, rarity_id = excluded.rarity_id, illustrator = excluded.illustrator,
   image_revision = case when excluded.image_url is distinct from catalog.card.image_url
    then coalesce(excluded.image_revision, now()::text) else coalesce(excluded.image_revision, catalog.card.image_revision) end,
   image_url = excluded.image_url, source_listed = excluded.source_listed, attributes = excluded.attributes, updated_at = now()
  returning id, (xmax = 0) into v_card_id, v_inserted;
  if v_inserted then v_added := v_added + 1; else v_updated := v_updated + 1; end if;

  select array(select distinct jsonb_array_elements_text(v_card->'finishes')) into v_finishes;
  select array_agg(x) into v_unknown from unnest(v_finishes) x
  where not exists (select 1 from catalog.finish f where f.game_id = p_game and f.code = x);
  if v_unknown is not null then raise exception 'Unknown finish % on card %.', v_unknown, v_card->>'externalId'; end if;
  insert into catalog.card_finish(card_id, finish_id, listed)
  select v_card_id, f.id, true from catalog.finish f where f.game_id = p_game and f.code = any(v_finishes)
  on conflict (card_id, finish_id) do update set listed = true;
  update catalog.card_finish cf set listed = false
  from catalog.finish f where cf.card_id = v_card_id and f.id = cf.finish_id and not (f.code = any(v_finishes));

  delete from catalog.card_trait where card_id = v_card_id;
  for v_item in select value from jsonb_array_elements(coalesce(v_card->'traits', '[]'::jsonb)) loop
   select t.id into v_type from catalog.trait_type t where t.game_id = p_game and t.code = v_item->>'type';
   v_code := btrim(coalesce(v_item->>'code', ''));
   if v_type is null or v_code = '' or char_length(v_code) > 120 then raise exception 'Invalid trait on card %.', v_card->>'externalId'; end if;
   insert into catalog.trait(trait_type_id, code, label) values (v_type, v_code, coalesce(nullif(btrim(v_item->>'label'), ''), v_code))
   on conflict (trait_type_id, code) do nothing;
   select t.id into v_trait from catalog.trait t where t.trait_type_id = v_type and t.code = v_code;
   insert into catalog.trait_label(trait_id, language, label) values (v_trait, p_language, coalesce(nullif(btrim(v_item->>'label'), ''), v_code))
   on conflict (trait_id, language) do update set label = excluded.label;
   insert into catalog.card_trait(card_id, trait_id) values (v_card_id, v_trait) on conflict do nothing;
  end loop;

  delete from catalog.card_subject where card_id = v_card_id;
  for v_item in select value from jsonb_array_elements(coalesce(v_card->'subjects', '[]'::jsonb)) loop
   v_code := btrim(coalesce(v_item->>'code', ''));
   if coalesce(v_item->>'kind', '') not in ('species', 'character') or v_code = '' or char_length(v_code) > 120 or coalesce(btrim(v_item->>'name'), '') = ''
    then raise exception 'Invalid subject on card %.', v_card->>'externalId'; end if;
   insert into catalog.subject(game_id, kind, code, sort_key, name)
   values (p_game, v_item->>'kind', v_code, case when v_item->>'sortKey' ~ '^\d{1,9}$' then (v_item->>'sortKey')::integer end, btrim(v_item->>'name'))
   on conflict (game_id, kind, code) do update set sort_key = coalesce(excluded.sort_key, catalog.subject.sort_key),
    name = case when p_language = 'en' then excluded.name else catalog.subject.name end
   returning id into v_subject;
   insert into catalog.subject_label(subject_id, language, name) values (v_subject, p_language, btrim(v_item->>'name'))
   on conflict (subject_id, language) do update set name = excluded.name;
   insert into catalog.card_subject(card_id, subject_id) values (v_card_id, v_subject) on conflict do nothing;
  end loop;

  for v_item in select value from jsonb_array_elements(coalesce(v_card->'refs', '[]'::jsonb)) loop
   if coalesce(btrim(v_item->>'system'), '') = '' or coalesce(btrim(v_item->>'ref'), '') = '' then raise exception 'Invalid reference on card %.', v_card->>'externalId'; end if;
   select r.card_id into v_other from catalog.card_external_ref r where r.system = v_item->>'system' and r.ref = v_item->>'ref';
   if v_other is not null and v_other <> v_card_id then raise exception 'Reference % % already belongs to another card.', v_item->>'system', v_item->>'ref'; end if;
   insert into catalog.card_external_ref(card_id, system, ref) values (v_card_id, v_item->>'system', v_item->>'ref') on conflict do nothing;
  end loop;
  for v_code in select jsonb_array_elements_text(coalesce(v_card->'aliases', '[]'::jsonb)) loop
   select a.card_id into v_other from catalog.card_alias a where a.alias = v_code;
   if v_other is not null and v_other <> v_card_id then raise exception 'Alias % already belongs to another card.', v_code; end if;
   insert into catalog.card_alias(alias, card_id) values (v_code, v_card_id) on conflict do nothing;
  end loop;
 end loop;

 with gone as (update catalog.card set source_listed = false, updated_at = now()
  where set_id = v_set_id and source_listed and not (external_id = any(p_expected_ids)) returning 1)
 select count(*) into v_retired from gone;

 insert into catalog.dataset_revision(game_id, language, revision) values (p_game, p_language, 1)
 on conflict (game_id, language) do update set revision = catalog.dataset_revision.revision + 1, updated_at = now();
 update catalog.import_run set status = 'succeeded', cards_added = v_added, cards_updated = v_updated, cards_retired = v_retired,
  warnings = v_warnings, finished_at = now() where id = v_run;
 return jsonb_build_object('runId', v_run, 'setId', v_set_id, 'added', v_added, 'updated', v_updated, 'retired', v_retired, 'warnings', v_warnings);
end;
$$;

create function public.catalog_info(p_game text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_admin boolean;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read the catalogue.'; end if;
 v_admin := catalog.is_admin();
 return jsonb_build_object(
  'admin', v_admin,
  'sets', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'game', s.game_id, 'provider', s.provider_id, 'language', s.language,
    'externalId', s.external_id, 'code', s.code, 'name', s.name, 'sourceTotal', s.source_total, 'cardCount', coalesce(n.cards, 0),
    'sourceListed', s.source_listed, 'importedAt', s.imported_at) order by s.game_id, s.language, s.release_date nulls last, s.external_id)
   from catalog.card_set s left join (select c.set_id, count(*) cards from catalog.card c group by c.set_id) n on n.set_id = s.id
   where p_game is null or s.game_id = p_game), '[]'::jsonb),
  'revisions', coalesce((select jsonb_agg(jsonb_build_object('game', r.game_id, 'language', r.language, 'revision', r.revision, 'updatedAt', r.updated_at)
   order by r.game_id, r.language) from catalog.dataset_revision r where p_game is null or r.game_id = p_game), '[]'::jsonb),
  'cardCount', (select count(*) from catalog.card c where p_game is null or c.game_id = p_game),
  'unreviewedRarities', case when v_admin then coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'game', r.game_id, 'label', r.label) order by r.game_id, r.rank)
   from catalog.rarity r where not r.reviewed and (p_game is null or r.game_id = p_game)), '[]'::jsonb) else '[]'::jsonb end);
end;
$$;

create function public.catalog_update_rarity(p_rarity_id integer, p_tier text, p_rank integer default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_row catalog.rarity%rowtype;
begin
 if not catalog.is_admin() then raise insufficient_privilege using message = 'Catalogue administrator required.'; end if;
 if p_tier not in ('common','uncommon','rare','premium','secret','promo','unknown') then raise exception 'Unknown rarity tier.'; end if;
 if p_rank is not null and p_rank not between 0 and 32000 then raise exception 'Invalid rarity rank.'; end if;
 update catalog.rarity set tier = p_tier, rank = coalesce(p_rank, rank), reviewed = true where id = p_rarity_id returning * into v_row;
 if not found then raise exception 'Unknown rarity.'; end if;
 return jsonb_build_object('id', v_row.id, 'game', v_row.game_id, 'code', v_row.code, 'tier', v_row.tier, 'rank', v_row.rank);
end;
$$;

-- Temporary bridge: the Pokemon importer still writes the legacy tables; this mirrors a set (or everything) into catalog.*.
create function public.catalog_sync_pokemon_set(p_set_id text default null) returns integer
language plpgsql security definer set search_path = '' as $$
begin
 if not catalog.is_admin() then raise insufficient_privilege using message = 'Catalogue administrator required.'; end if;
 return catalog.sync_pokemon_from_legacy(p_set_id);
end;
$$;

-- ---------------------------------------------------------------- privileges
revoke all on all tables in schema catalog from public, anon, authenticated;
revoke all on all functions in schema catalog from public, anon, authenticated;
do $$
declare t text;
begin
 foreach t in array array['game', 'provider', 'language', 'finish', 'rarity', 'series', 'card_set', 'card_family', 'card', 'card_finish', 'subject',
  'subject_label', 'card_subject', 'trait_type', 'trait', 'trait_label', 'card_trait', 'card_external_ref', 'card_alias', 'dataset_revision'] loop
  execute format('alter table catalog.%I enable row level security', t);
  execute format('create policy %I on catalog.%I for select to authenticated using (true)', t || '_read', t);
  execute format('grant select on catalog.%I to authenticated', t);
 end loop;
end $$;
-- Administrative bookkeeping is reachable only through the security-definer RPCs.
alter table catalog.rarity_alias enable row level security;
alter table catalog.import_run enable row level security;
grant execute on function catalog.slug(text), catalog.fold_text(text) to authenticated;

revoke all on function public.catalog_import_set(text, text, text, jsonb, jsonb, text[]), public.catalog_info(text),
 public.catalog_update_rarity(integer, text, integer), public.catalog_sync_pokemon_set(text) from public, anon, authenticated;
grant execute on function public.catalog_import_set(text, text, text, jsonb, jsonb, text[]), public.catalog_info(text),
 public.catalog_update_rarity(integer, text, integer), public.catalog_sync_pokemon_set(text) to authenticated;

-- Mirror the current English Pokemon catalogue (empty on a fresh database).
select catalog.sync_pokemon_from_legacy();

notify pgrst, 'reload schema';
commit;
