-- Image supplements (stage 4e of docs/DATA_MODEL.md). Apply after 032. Additive; safe to apply before or after the client deploy.
--  * catalog_set_images: a catalogue administrator fills in missing card images of an existing set from a second source. Only cards whose image
--    is still null are touched (an existing image is never overwritten); a card is found by its collector number exactly, else by the number
--    without leading zeros when both are plain digits ('001' finds '1'). Images must be https links on an allow-listed host.
begin;

create function public.catalog_set_images(p_game text, p_provider text, p_language text, p_set_external_id text, p_images jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_set_ext text := btrim(coalesce(p_set_external_id, ''));
 v_set_id uuid; v_item jsonb; v_number text; v_url text; v_host text; v_ids uuid[]; v_changed integer;
 v_updated integer := 0; v_had integer := 0; v_unmatched integer := 0; v_cards integer := 0;
begin
 if not catalog.is_admin() then raise insufficient_privilege using message = 'Catalogue administrator required.'; end if;
 if not exists (select 1 from catalog.provider p where p.id = p_provider and p.game_id = p_game) then raise exception 'Unknown game or provider.'; end if;
 if not exists (select 1 from catalog.language l where l.code = p_language) then raise exception 'Unknown language.'; end if;
 select s.id into v_set_id from catalog.card_set s
 where s.game_id = p_game and s.provider_id = p_provider and s.language = p_language and s.external_id = v_set_ext;
 if v_set_id is null then raise exception 'Unknown set.'; end if;
 if jsonb_typeof(p_images) is distinct from 'array' then raise exception 'Images must be an array.'; end if;
 if jsonb_array_length(p_images) > 1000 then raise exception 'Too many images: at most 1000 per call.'; end if;

 for v_item in select value from jsonb_array_elements(p_images) loop
  if jsonb_typeof(v_item) is distinct from 'object' or jsonb_typeof(v_item->'number') is distinct from 'string' or jsonb_typeof(v_item->'url') is distinct from 'string'
   then raise exception 'Each image needs a text number and a text url.'; end if;
  v_number := btrim(v_item->>'number'); v_url := v_item->>'url';
  if v_number = '' or char_length(v_number) > 40 then raise exception 'Invalid card number "%".', left(v_number, 40); end if;
  if v_url !~ '^https://' or v_url ~ '[[:space:][:cntrl:]]' then raise exception 'Image URL for card % must be an https link.', v_number; end if;
  if char_length(v_url) > 500 then raise exception 'Image URL for card % is longer than 500 characters.', v_number; end if;
  v_host := lower(substring(v_url from '^https://([^/?#]*)'));
  if v_host not in ('tcgplayer-cdn.tcgplayer.com', 'images.pokemontcg.io') then
   raise exception 'Image host "%" is not allowed (card %).', left(v_host, 80), v_number; end if;
 end loop;

 perform pg_advisory_xact_lock(hashtextextended('catalog-import:' || p_provider || ':' || p_language || ':' || v_set_ext, 0));

 for v_item in select value from jsonb_array_elements(p_images) loop
  v_number := btrim(v_item->>'number'); v_url := v_item->>'url';
  select array_agg(c.id) into v_ids from catalog.card c where c.set_id = v_set_id and c.collector_number = v_number;
  if v_ids is null and v_number ~ '^[0-9]+$' then
   select array_agg(c.id) into v_ids from catalog.card c where c.set_id = v_set_id and c.collector_number ~ '^[0-9]+$'
    and regexp_replace(c.collector_number, '^0+(?=[0-9])', '') = regexp_replace(v_number, '^0+(?=[0-9])', '');
  end if;
  if v_ids is null then v_unmatched := v_unmatched + 1; continue; end if;
  with filled as (
   update catalog.card c set image_url = v_url, image_revision = now()::text, updated_at = now()
   where c.id = any(v_ids) and c.image_url is null returning 1)
  select count(*) into v_changed from filled;
  if v_changed > 0 then v_updated := v_updated + 1; v_cards := v_cards + v_changed; else v_had := v_had + 1; end if;
 end loop;

 if v_cards > 0 then
  insert into catalog.dataset_revision(game_id, language, revision) values (p_game, p_language, 1)
  on conflict (game_id, language) do update set revision = catalog.dataset_revision.revision + 1, updated_at = now();
 end if;
 insert into catalog.import_run(game_id, provider_id, language, scope, status, cards_updated, requested_by, finished_at)
 values (p_game, p_provider, p_language, 'images:' || v_set_ext, 'succeeded', v_cards, auth.uid(), now());
 return jsonb_build_object('updated', v_updated, 'alreadyHadImage', v_had, 'unmatched', v_unmatched);
end;
$$;

revoke all on function public.catalog_set_images(text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.catalog_set_images(text, text, text, text, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
