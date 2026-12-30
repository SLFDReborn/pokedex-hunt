-- Fix for 044: Supabase rejects an UPDATE without a WHERE clause (pg-safeupdate is loaded for API sessions, also inside functions), so every suggested fill
-- and coverage preview failed with "UPDATE requires a WHERE clause". Only collection.alloc_pool changes; 044 itself now carries the same fix, so a fresh
-- database that applies 044 and then this file ends in the same state. Apply after 044.
begin;

create or replace function collection.alloc_pool(p_collection_id uuid, p_own uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 update pg_temp._dem d set nkeys = (select count(*) from pg_temp._cand c where c.did = d.did) where d.did is not null;
 insert into pg_temp._pool(card, finish, left_n)
 select i.card_id, i.finish_id, greatest(i.quantity - coalesce(rs.n, 0) - coalesce(own.n, 0), 0)
 from collection.item i
 left join (select a.card_id, a.finish_id, sum(a.quantity)::integer n from collection.assignment a join collection.requirement r on r.id = a.requirement_id join collection.container c on c.id = r.container_id
   where c.collection_id = p_collection_id and c.active group by 1, 2) rs on rs.card_id = i.card_id and rs.finish_id = i.finish_id
 left join (select a.card_id, a.finish_id, sum(a.quantity)::integer n from collection.assignment a join collection.requirement r on r.id = a.requirement_id
   where p_own is not null and r.container_id = p_own group by 1, 2) own on own.card_id = i.card_id and own.finish_id = i.finish_id
 where i.collection_id = p_collection_id and i.quantity > 0 and exists (select 1 from pg_temp._cand c where c.card = i.card_id and c.finish = i.finish_id);
end;
$$;

revoke all on all functions in schema collection from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
