-- Card variants (stage 4f of docs/DATA_MODEL.md). Apply after 033. Additive; apply BEFORE deploying the client that calls it.
-- A "variant" is a printing with exactly the same art as another (a reprint or a promo). Different art (Enchanted, Epic, Iconic, another artist) is never a
-- variant. Variants share a catalog.card_family; a card without a family is alone.
--  * catalog_link_families: a catalogue administrator replaces the family assignment of one game, provider and language from groups of card IDs.
--  * catalog_snapshot and catalog.card_payload expose the family ('family' / 'familyId').
--  * wishlist.list.variants: 'grouped' (default) means owning any printing of a card's family satisfies a want for it; 'all' is the master-set
--    behaviour where every printing counts separately. wishlist_set_variants changes it; wishlist_get and wishlist_list_mine return it.
--  * Need, Hunt, Collect, "Got it" and a viewer's find follow the list's setting. Cards without a family (all Pokémon cards) behave as before.
begin;

-- ---------------------------------------------------------------- linking printings
create function public.catalog_link_families(p_game text, p_provider text, p_language text, p_groups jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_unknown text; v_duplicate text; v_all uuid[]; v_old uuid[]; v_row record; v_family uuid; v_changed integer := 0; v_cleared integer := 0; v_n integer;
 v_groups integer;
begin
 if not catalog.is_admin() then raise insufficient_privilege using message = 'Catalogue administrator required.'; end if;
 if not exists (select 1 from catalog.provider p where p.id = p_provider and p.game_id = p_game) then raise exception 'Unknown game or provider.'; end if;
 if not exists (select 1 from catalog.language l where l.code = p_language) then raise exception 'Unknown language.'; end if;
 if jsonb_typeof(p_groups) is distinct from 'array' then raise exception 'Groups must be an array.'; end if;
 v_groups := jsonb_array_length(p_groups);
 if v_groups > 5000 then raise exception 'Too many groups: at most 5000 per call.'; end if;
 if exists (select 1 from jsonb_array_elements(p_groups) g
  where case when jsonb_typeof(g.value) is distinct from 'array' then true when jsonb_array_length(g.value) not between 2 and 20 then true
   else exists (select 1 from jsonb_array_elements(g.value) e where jsonb_typeof(e.value) is distinct from 'string') end)
  then raise exception 'Each group needs 2 to 20 card IDs.'; end if;
 select e.value #>> '{}' into v_duplicate from jsonb_array_elements(p_groups) g, jsonb_array_elements(g.value) e
 group by e.value #>> '{}' having count(*) > 1 limit 1;
 if v_duplicate is not null then raise exception 'Card % is in more than one group.', left(v_duplicate, 80); end if;

 -- Same lock family as set imports, so linking waits for (and holds back) an import of any set of this catalogue.
 perform pg_advisory_xact_lock(hashtextextended('catalog-import:' || p_provider || ':' || p_language || ':' || s.external_id, 0))
 from (select x.external_id from catalog.card_set x where x.game_id = p_game and x.provider_id = p_provider and x.language = p_language order by x.external_id) s;

 select e.value #>> '{}' into v_unknown from jsonb_array_elements(p_groups) g, jsonb_array_elements(g.value) e
 where not exists (select 1 from catalog.card c where c.game_id = p_game and c.provider_id = p_provider and c.language = p_language and c.external_id = e.value #>> '{}')
 limit 1;
 if v_unknown is not null then raise exception 'Unknown card %.', left(v_unknown, 80); end if;

 select coalesce(array_agg(c.id), '{}') into v_all from jsonb_array_elements(p_groups) g, jsonb_array_elements(g.value) e
 join catalog.card c on c.game_id = p_game and c.provider_id = p_provider and c.language = p_language and c.external_id = e.value #>> '{}';
 select coalesce(array_agg(distinct c.family_id), '{}') into v_old from catalog.card c
 where c.game_id = p_game and c.provider_id = p_provider and c.language = p_language and c.family_id is not null;

 -- A group keeps the family its members already share when that is exactly one family nobody earlier in this call has reused.
 for v_row in
  with members as (
   select g.n as grp, c.id as card_id, c.family_id
   from jsonb_array_elements(p_groups) with ordinality g(value, n), jsonb_array_elements(g.value) e
   join catalog.card c on c.game_id = p_game and c.provider_id = p_provider and c.language = p_language and c.external_id = e.value #>> '{}'
  ), per_group as (
   select m.grp, array_agg(m.card_id) as ids, case when count(distinct m.family_id) = 1 then (array_agg(m.family_id) filter (where m.family_id is not null))[1] end as family
   from members m group by m.grp
  )
  select p.grp, p.ids, case when p.family is not null and row_number() over (partition by p.family order by p.grp) = 1 then p.family end as family
  from per_group p order by p.grp
 loop
  v_family := v_row.family;
  if v_family is null then insert into catalog.card_family default values returning id into v_family; end if;
  update catalog.card c set family_id = v_family, updated_at = now() where c.id = any(v_row.ids) and c.family_id is distinct from v_family;
  get diagnostics v_n = row_count; v_changed := v_changed + v_n;
 end loop;

 update catalog.card c set family_id = null, updated_at = now()
 where c.game_id = p_game and c.provider_id = p_provider and c.language = p_language and c.family_id is not null
  and not exists (select 1 from unnest(v_all) x(id) where x.id = c.id);
 get diagnostics v_cleared = row_count; v_changed := v_changed + v_cleared;

 delete from catalog.card_family f where f.id = any(v_old) and not exists (select 1 from catalog.card c where c.family_id = f.id);

 if v_changed > 0 then
  insert into catalog.dataset_revision(game_id, language, revision) values (p_game, p_language, 1)
  on conflict (game_id, language) do update set revision = catalog.dataset_revision.revision + 1, updated_at = now();
 end if;
 insert into catalog.import_run(game_id, provider_id, language, scope, status, cards_updated, requested_by, finished_at)
 values (p_game, p_provider, p_language, 'families', 'succeeded', v_changed, auth.uid(), now());
 return jsonb_build_object('groups', v_groups, 'cards', cardinality(v_all), 'cleared', v_cleared, 'changed', v_changed);
end;
$$;

-- ---------------------------------------------------------------- the family in catalogue reads
create or replace function catalog.card_payload(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id', c.id, 'externalId', c.external_id, 'game', c.game_id, 'provider', c.provider_id, 'language', c.language,
  'setId', s.id, 'setExternalId', s.external_id, 'setCode', s.code, 'setName', s.name,
  'collectorNumber', c.collector_number, 'name', c.name, 'illustrator', c.illustrator,
  'imageUrl', c.image_url, 'imageRevision', c.image_revision, 'sourceListed', c.source_listed, 'familyId', c.family_id,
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
    'sourceListed', c.source_listed, 'family', c.family_id) order by s.external_id, c.collector_number, c.id)
   from catalog.card c join catalog.card_set s on s.id = c.set_id left join catalog.rarity r on r.id = c.rarity_id
   where c.game_id = p_game and c.language = p_language and (p_set_ids is null or c.set_id = any(p_set_ids))), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------- wishlists: grouped or all printings
alter table wishlist.list add column variants text not null default 'grouped' check (variants in ('grouped', 'all'));

create function public.wishlist_set_variants(p_list_id uuid, p_variants text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to change list settings'; end if;
 if p_variants is null or p_variants not in ('grouped', 'all') then raise check_violation using message = 'Variants must be grouped or all'; end if;
 perform wishlist.lock_write(p_list_id);
 update wishlist.list l set variants = p_variants where l.id = p_list_id;
 return jsonb_build_object('id', p_list_id, 'variants', p_variants);
end;
$$;

create or replace function public.wishlist_list_mine(p_game text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to read your lists'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'marker', l.marker, 'permission', m.permission, 'ownerId', l.owner_id,
   'collectionId', l.collection_id, 'gameId', l.game_id, 'variants', l.variants, 'isSample', exists (select 1 from private.test_sample_lists s where s.list_id = l.id))
  order by case when m.permission = 'owner' then 0 else 1 end, m.created_at, l.name)
  from wishlist.member m join wishlist.list l on l.id = m.list_id where m.user_id = auth.uid() and (p_game is null or l.game_id = p_game)), '[]'::jsonb);
end;
$$;

create or replace function public.wishlist_get(p_list_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_permission text;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a list'; end if;
 v_permission := wishlist.permission(p_list_id);
 if v_permission is null then raise insufficient_privilege using message = 'This list is unavailable'; end if;
 return (select jsonb_build_object('id', l.id, 'name', l.name, 'marker', l.marker, 'permission', v_permission, 'collectionId', l.collection_id, 'gameId', l.game_id,
  'variants', l.variants,
  'wants', coalesce((select jsonb_agg(wishlist.want_json(w) || wishlist.want_label(w) order by w.target_kind, w.updated_at, w.id) from wishlist.want w where w.list_id = l.id), '[]'::jsonb))
  from wishlist.list l where l.id = p_list_id);
end;
$$;

-- Copies of the linked collection that count towards a want. In a grouped list an exact-card want counts every printing of the card's family.
create or replace function wishlist.want_owned(p_want_id uuid) returns integer
language sql stable security definer set search_path = '' as $$
 select coalesce(case w.target_kind
  when 'card' then (select sum(i.quantity) from collection.item i where i.collection_id = l.collection_id and (w.finish_id is null or i.finish_id = w.finish_id)
   and (i.card_id = w.card_id or (l.variants = 'grouped' and exists (select 1 from catalog.card a join catalog.card b on b.family_id = a.family_id
    where a.id = w.card_id and b.id = i.card_id))))
  when 'subject' then (select sum(i.quantity) from collection.item i join catalog.card_subject cs on cs.card_id = i.card_id
   where i.collection_id = l.collection_id and cs.subject_id = w.subject_id and (w.finish_id is null or i.finish_id = w.finish_id)) end, 0)::integer
 from wishlist.want w join wishlist.list l on l.id = w.list_id where w.id = p_want_id;
$$;

create or replace function wishlist.hunt_matches(p_list_ids uuid[], p_language text) returns table (list_id uuid, want_id uuid, card_id uuid, mode text, kind text,
 finish_id smallint, quantity integer, remaining integer)
language sql stable security definer set search_path = '' as $$
 with lists as (
  select l.id, l.collection_id, l.variants from wishlist.list l join wishlist.member m on m.list_id = l.id and m.user_id = auth.uid()
  where p_list_ids is null or l.id = any(p_list_ids)
 ), wants as (
  select w.*, l.collection_id, l.variants, case when w.mode = 'need' then w.quantity - wishlist.want_owned(w.id) else w.quantity end as left_to_find
  from wishlist.want w join lists l on l.id = w.list_id
  where w.mode is not null and (w.mode = 'collect' and l.collection_id is not null or w.mode in ('need', 'upgrade') and w.quantity > 0)
 ), open_wants as (
  select * from wants w where w.mode <> 'need' or w.left_to_find > 0
 ), candidates as (
  select w.list_id, w.id as want_id, w.card_id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, w.left_to_find, w.variants
  from open_wants w where w.target_kind = 'card'
  union all
  select w.list_id, w.id, b.id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, w.left_to_find, w.variants
  from open_wants w join catalog.card a on a.id = w.card_id join catalog.card b on b.family_id = a.family_id and b.id <> a.id
  where w.target_kind = 'card' and w.variants = 'grouped'
   and (w.finish_id is null or exists (select 1 from catalog.card_finish cf where cf.card_id = b.id and cf.finish_id = w.finish_id and cf.listed))
  union all
  select w.list_id, w.id, c.id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, w.left_to_find, w.variants
  from open_wants w join catalog.card_subject cs on cs.subject_id = w.subject_id join catalog.card c on c.id = cs.card_id and c.language = p_language and c.source_listed
  where w.target_kind = 'subject'
  union all
  select w.list_id, w.id, c.id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, w.left_to_find, w.variants
  from open_wants w join catalog.card_trait ct on ct.trait_id = w.trait_id join catalog.card c on c.id = ct.card_id and c.language = p_language and c.source_listed
  where w.target_kind = 'trait'
  union all
  select w.list_id, w.id, c.id, w.mode, w.target_kind, w.finish_id, w.quantity, w.collection_id, w.left_to_find, w.variants
  from open_wants w join catalog.card c on c.set_id = w.set_id and c.source_listed
  where w.target_kind = 'set'
 )
 select k.list_id, k.want_id, k.card_id, k.mode, k.target_kind, k.finish_id, k.quantity,
  case k.mode when 'collect' then 1 else k.left_to_find end
 from candidates k
 where (k.finish_id is null or k.target_kind = 'card'
        or exists (select 1 from catalog.card_finish cf where cf.card_id = k.card_id and cf.finish_id = k.finish_id and cf.listed))
  and (k.mode <> 'collect' or not exists (select 1 from collection.item i where i.collection_id = k.collection_id and i.quantity > 0
   and (k.finish_id is null or i.finish_id = k.finish_id)
   and (i.card_id = k.card_id or (k.variants = 'grouped' and exists (select 1 from catalog.card a join catalog.card b on b.family_id = a.family_id
    where a.id = k.card_id and b.id = i.card_id)))));
$$;

-- "Got it" for a card want in a grouped list may name any printing of the want card's family.
create or replace function public.wishlist_found(p_list_id uuid, p_want_id uuid, p_card_id uuid, p_finish text, p_operation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_request jsonb; v_prev wishlist.operation%rowtype; v_want wishlist.want%rowtype; v_finish smallint; v_result jsonb; v_variants text;
begin
 if p_operation_id is null or p_want_id is null or p_card_id is null then raise check_violation using message = 'Invalid details'; end if;
 perform wishlist.lock_write(p_list_id, p_operation_id);
 v_request := jsonb_build_object('want', p_want_id, 'card', p_card_id, 'finish', nullif(p_finish, ''));
 select * into v_prev from wishlist.operation o where o.operation_id = p_operation_id;
 if found then
  if v_prev.list_id <> p_list_id or v_prev.user_id <> auth.uid() or v_prev.kind <> 'found' or v_prev.request <> v_request then
   raise integrity_constraint_violation using message = 'Operation ID was already used for a different request';
  end if;
  return v_prev.result;
 end if;
 select l.variants into v_variants from wishlist.list l where l.id = p_list_id;
 select * into v_want from wishlist.want w where w.id = p_want_id and w.list_id = p_list_id;
 if not found or v_want.mode is null or (v_want.mode <> 'collect' and v_want.quantity < 1) then raise check_violation using message = 'This target is no longer wanted. Refresh Hunt.'; end if;
 if (v_want.target_kind = 'card' and v_want.card_id <> p_card_id
   and not (v_variants = 'grouped' and exists (select 1 from catalog.card a join catalog.card b on b.family_id = a.family_id where a.id = v_want.card_id and b.id = p_card_id)))
  or (v_want.target_kind = 'subject' and not exists (select 1 from catalog.card_subject cs where cs.card_id = p_card_id and cs.subject_id = v_want.subject_id))
  or (v_want.target_kind = 'trait' and not exists (select 1 from catalog.card_trait ct where ct.card_id = p_card_id and ct.trait_id = v_want.trait_id))
  or (v_want.target_kind = 'set' and not exists (select 1 from catalog.card c where c.id = p_card_id and c.set_id = v_want.set_id))
  then raise check_violation using message = 'This card does not match the want'; end if;
 if nullif(p_finish, '') is not null then
  select f.id into v_finish from catalog.finish f join catalog.card c on c.game_id = f.game_id where c.id = p_card_id and f.code = p_finish;
  if v_finish is null or not exists (select 1 from catalog.card_finish cf where cf.card_id = p_card_id and cf.finish_id = v_finish) then raise check_violation using message = 'This card does not come in that finish'; end if;
  if v_want.finish_id is not null and v_want.finish_id <> v_finish then raise check_violation using message = 'This want is for another finish'; end if;
 end if;
 v_result := wishlist.apply_found(p_want_id, p_card_id, v_finish, p_operation_id) || jsonb_build_object('cardId', p_card_id, 'wantId', p_want_id);
 insert into wishlist.operation(operation_id, list_id, user_id, kind, request, result) values (p_operation_id, p_list_id, auth.uid(), 'found', v_request, v_result);
 return v_result;
end;
$$;

-- A viewer's find follows the same matching rule as "Got it".
create or replace function public.wishlist_submit_find(p_id uuid, p_list_id uuid, p_card_id uuid, p_want_id uuid, p_note text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_user uuid := auth.uid(); v_note text := btrim(coalesce(p_note, '')); v_want wishlist.want%rowtype; v_existing wishlist.find%rowtype; v_name text; v_variants text;
begin
 if v_user is null then raise insufficient_privilege using message = 'Sign in to report a find'; end if;
 if wishlist.permission(p_list_id, v_user) is distinct from 'viewer' then
  raise insufficient_privilege using message = 'You must currently view this list to notify its owners. Owners can record finds directly.';
 end if;
 if p_id is null or p_card_id is null or p_want_id is null or char_length(v_note) > 1000 then raise check_violation using message = 'Invalid find details'; end if;
 -- Serialize retries of one request ID, including across different targets.
 perform pg_advisory_xact_lock(hashtextextended('hunt-find:' || p_id::text, 0));
 select * into v_existing from wishlist.find f where f.id = p_id;
 if found then
  if v_existing.sender_id is distinct from v_user or v_existing.list_id <> p_list_id or v_existing.card_id <> p_card_id or v_existing.want_id is distinct from p_want_id
   then raise integrity_constraint_violation using message = 'This request ID belongs to another find'; end if;
  return jsonb_build_object('id', v_existing.id, 'status', v_existing.status, 'duplicate', true);
 end if;
 select l.variants into v_variants from wishlist.list l where l.id = p_list_id;
 select * into v_want from wishlist.want w where w.id = p_want_id and w.list_id = p_list_id;
 if not found or v_want.mode is null then raise check_violation using message = 'This target is no longer wanted. Refresh Hunt.'; end if;
 if v_want.mode <> 'collect' and v_want.quantity < 1 then raise check_violation using message = 'This target is no longer wanted. Refresh Hunt.'; end if;
 if v_want.target_kind = 'card' and v_want.card_id <> p_card_id
  and not (v_variants = 'grouped' and exists (select 1 from catalog.card a join catalog.card b on b.family_id = a.family_id where a.id = v_want.card_id and b.id = p_card_id))
  then raise check_violation using message = 'This card does not match the want'; end if;
 if v_want.target_kind = 'subject' and not exists (select 1 from catalog.card_subject cs where cs.card_id = p_card_id and cs.subject_id = v_want.subject_id)
  then raise check_violation using message = 'This card does not match the selected subject'; end if;
 if v_want.target_kind = 'trait' and not exists (select 1 from catalog.card_trait ct where ct.card_id = p_card_id and ct.trait_id = v_want.trait_id)
  then raise check_violation using message = 'This card does not match the want'; end if;
 if v_want.target_kind = 'set' and not exists (select 1 from catalog.card c where c.id = p_card_id and c.set_id = v_want.set_id)
  then raise check_violation using message = 'This card does not match the want'; end if;
 v_name := left(coalesce(accounts.display_name(v_user), 'A collector'), 120);
 insert into wishlist.find(id, list_id, sender_id, finder_name, want_id, card_id, subject_id, finish_id, note)
 values (p_id, p_list_id, v_user, v_name, v_want.id, p_card_id, v_want.subject_id, v_want.finish_id, v_note)
 on conflict do nothing returning * into v_existing;
 if not found then
  select * into v_existing from wishlist.find f where f.sender_id = v_user and f.list_id = p_list_id and f.card_id = p_card_id
   and coalesce(f.subject_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(v_want.subject_id, '00000000-0000-0000-0000-000000000000'::uuid)
   and coalesce(f.finish_id, 0) = coalesce(v_want.finish_id, 0) and f.status = 'pending';
  if not found then raise exception 'This find changed while being sent. Please retry.'; end if;
  return jsonb_build_object('id', v_existing.id, 'status', v_existing.status, 'duplicate', true);
 end if;
 return jsonb_build_object('id', v_existing.id, 'status', v_existing.status, 'duplicate', false);
end;
$$;

revoke all on function public.catalog_link_families(text, text, text, jsonb), public.wishlist_set_variants(uuid, text) from public, anon, authenticated;
grant execute on function public.catalog_link_families(text, text, text, jsonb), public.wishlist_set_variants(uuid, text) to authenticated;
revoke all on all functions in schema wishlist from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
