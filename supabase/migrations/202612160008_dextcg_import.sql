-- Atomic, repeatable merge of exact-card wants. No new tables.
begin;
create function public.import_exact_card_wants(p_list_id uuid,p_cards jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_row jsonb;
 v_card public.catalogue_cards%rowtype;
 v_old public.exact_card_wants%rowtype;
 v_quantity integer;
 v_language text;
 v_variant text;
 v_added integer:=0;
 v_increased integer:=0;
 v_unchanged integer:=0;
begin
 if auth.uid() is null then raise exception 'Sign in to import cards.'; end if;
 perform 1 from public.list_members m where m.list_id=p_list_id and m.user_id=auth.uid() and m.permission='owner' for share;
 if not found then raise exception 'Only a current owner can import into this list.'; end if;
 if jsonb_typeof(p_cards) is distinct from 'array' then raise exception 'Cards must be an array.'; end if;
 if jsonb_array_length(p_cards)>5000 then raise exception 'Import at most 5,000 card variants at a time.'; end if;
 if (select count(distinct (c->>'cardId',c->>'language',c->>'variant')) from jsonb_array_elements(p_cards) c)<>jsonb_array_length(p_cards)
  then raise exception 'Combine duplicate card variants before importing.'; end if;
 -- Serialize imports for a list. Stable ordering and row locks also protect
 -- overlapping updates by other owners; MAX makes retries safe.
 perform pg_advisory_xact_lock(hashtextextended('dextcg-import:'||p_list_id::text,0));
 for v_row in select c from jsonb_array_elements(p_cards) c order by c->>'cardId',c->>'language',c->>'variant' loop
  if coalesce(v_row->>'quantity','') !~ '^[0-9]{1,3}$' or coalesce(v_row->>'priority','') not in ('red','orange') then raise exception 'Invalid quantity or status.'; end if;
  v_quantity:=(v_row->>'quantity')::integer;
  v_language:=v_row->>'language';v_variant:=v_row->>'variant';
  if v_quantity<1 or v_language is distinct from 'en' or v_variant is null or char_length(v_variant) not between 1 and 40 or v_variant<>lower(btrim(v_variant))
   then raise exception 'Only English wants with a valid variant and quantity can be imported.'; end if;
  select * into v_card from public.catalogue_cards c where c.id=v_row->>'cardId';
  if not found then raise exception 'A card is no longer available in the shared catalogue. Preview the import again.'; end if;
  -- Lock existing rows; the upsert also handles a direct add racing a new row.
  select * into v_old from public.exact_card_wants w where w.list_id=p_list_id and w.card_id=v_card.id and w.language=v_language and w.variant=v_variant for update;
  if not found or v_old.quantity=0 then v_added:=v_added+1;
  elsif v_old.quantity<v_quantity then v_increased:=v_increased+1;
  else v_unchanged:=v_unchanged+1;end if;
  insert into public.exact_card_wants as w(list_id,card_id,set_id,collector_number,card_name,language,variant,priority,quantity)
  values(p_list_id,v_card.id,v_card.set_id,v_card.collector_number,v_card.name,v_language,v_variant,v_row->>'priority',v_quantity)
  on conflict(list_id,card_id,language,variant) do update set
   quantity=greatest(w.quantity,excluded.quantity),priority=coalesce(w.priority,excluded.priority),
   version=w.version+case when w.priority is null then 1 else 0 end,
   quantity_version=w.quantity_version+case when w.quantity<excluded.quantity then 1 else 0 end,
   updated_at=case when w.quantity<excluded.quantity or w.priority is null then now() else w.updated_at end;
 end loop;
 return jsonb_build_object('added',v_added,'increased',v_increased,'unchanged',v_unchanged);
end;
$$;
revoke all on function public.import_exact_card_wants(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.import_exact_card_wants(uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
