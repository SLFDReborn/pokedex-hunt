-- collection_cards keeps the order asked. Apply after 039. Additive: same signature and grants, only the body changes.
-- Migration 039 de-duplicated the requested ids with "select distinct", which sorts them by UUID, so catalog.card_payload (which orders by
-- array_position over its input) returned the cards in UUID order instead of the order asked. A deck page shows cards in the order of the deck.
begin;

create or replace function public.collection_cards(p_collection_id uuid, p_card_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[] := coalesce(array(select u.t from unnest(p_card_ids) with ordinality u(t, n) where u.t is not null group by u.t order by min(u.n)), '{}'); v_result jsonb;
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to view a collection'; end if;
 if collection.permission(p_collection_id) is null then raise insufficient_privilege using message = 'This collection is unavailable'; end if;
 if cardinality(v_ids) > 120 then raise exception 'Ask for at most 120 cards at a time.'; end if;
 select jsonb_build_object('cards', coalesce(jsonb_agg(p.value || jsonb_build_object('owned', coalesce((select jsonb_object_agg(f.code, i.quantity)
     from collection.item i join catalog.finish f on f.id = i.finish_id
     where i.collection_id = p_collection_id and i.card_id = (p.value->>'id')::uuid and i.quantity > 0), '{}'::jsonb)) order by p.n), '[]'::jsonb))
 into v_result
 from jsonb_array_elements(catalog.card_payload(v_ids)) with ordinality p(value, n);
 return v_result;
end;
$$;

revoke all on function public.collection_cards(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.collection_cards(uuid, uuid[]) to authenticated;

notify pgrst, 'reload schema';
commit;
