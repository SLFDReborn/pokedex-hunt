begin;

-- Qualify shopping_lists.owner_id so it cannot be confused with the
-- owner_id output column declared by RETURNS TABLE.
create or replace function public.create_shopping_list(p_name text)
returns table (list_id uuid, name text, permission text, owner_id uuid)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_name text := btrim(p_name);
  v_list_id uuid := gen_random_uuid();
begin
  if v_user_id is null then
    raise insufficient_privilege using message = 'Sign in to create a list';
  end if;
  if v_name is null or char_length(v_name) < 1 or char_length(v_name) > 80 then
    raise check_violation using message = 'List name must be between 1 and 80 characters';
  end if;
  if (
    select count(*)
    from public.shopping_lists owned_list
    where owned_list.owner_id = v_user_id
  ) >= 20 then
    raise program_limit_exceeded using message = 'List limit reached';
  end if;

  insert into public.shopping_lists(id, name, owner_id)
  values (v_list_id, v_name, v_user_id);

  insert into public.list_members(list_id, user_id, permission)
  values (v_list_id, v_user_id, 'owner');

  return query select v_list_id, v_name, 'owner'::text, v_user_id;
end;
$$;

revoke all on function public.create_shopping_list(text) from public, anon, authenticated;
grant execute on function public.create_shopping_list(text) to authenticated;

commit;
