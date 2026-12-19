-- Restricted real Auth identities and disposable sample lists. Apply after 009.
begin;

create table private.test_pairs (
 tester_id uuid primary key references auth.users(id),
 test_user_id uuid not null unique references auth.users(id),
 active boolean not null default true,
 run_id uuid not null default gen_random_uuid(),
 check (tester_id <> test_user_id)
);
create table private.test_sample_lists (
 list_id uuid primary key references public.shopping_lists(id) on delete cascade,
 tester_id uuid not null references private.test_pairs(tester_id),
 slot text not null check (slot in ('tester','partner')),
 unique(tester_id,slot)
);
revoke all on private.test_pairs, private.test_sample_lists from public, anon, authenticated;

create function private.provision_test_pair(p_tester uuid,p_test_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 -- Provisioning is operator-only and serialized, including cross-role reuse.
 perform pg_advisory_xact_lock(hashtextextended('provision-test-pair',0));
 if p_tester is null or p_test_user is null or p_tester=p_test_user
  or (select count(*) from auth.users where id in (p_tester,p_test_user) and email_confirmed_at is not null)<>2
  then raise check_violation using message='Choose two distinct confirmed Auth users'; end if;
 if exists(select 1 from private.test_pairs where tester_id in(p_tester,p_test_user) or test_user_id in(p_tester,p_test_user))
  then raise check_violation using message='An account is already paired'; end if;
 if exists(select 1 from public.list_members where user_id=p_test_user)
  or exists(select 1 from public.shopping_lists where owner_id=p_test_user)
  or exists(select 1 from private.catalogue_admins where user_id=p_test_user)
  or exists(select 1 from public.list_invites i join auth.users u on lower(u.email)=i.email where u.id=p_test_user and i.accepted_at is null)
  then raise check_violation using message='Use a new test identity without lists, invitations or administrator access'; end if;
 insert into private.test_pairs(tester_id,test_user_id) values(p_tester,p_test_user);
end;
$$;
revoke all on function private.provision_test_pair(uuid,uuid) from public,anon,authenticated;

create function private.guard_test_membership() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_pair private.test_pairs%rowtype;
begin
 select p.* into v_pair from private.test_sample_lists s join private.test_pairs p using(tester_id) where s.list_id=new.list_id;
 if found then
  if new.user_id not in(v_pair.tester_id,v_pair.test_user_id) then
   raise insufficient_privilege using message='Sample lists can only be shared with the paired tester';
  end if;
 elsif exists(select 1 from private.test_pairs where test_user_id=new.user_id) then
  raise insufficient_privilege using message='Test identities can only join registered sample lists';
 end if;
 return new;
end;
$$;
create trigger guard_test_membership before insert or update on public.list_members
 for each row execute function private.guard_test_membership();

create function private.guard_test_invitation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 -- Known pair members are added immediately by the ordinary invitation RPC.
 if exists(select 1 from private.test_sample_lists where list_id=new.list_id)
  or exists(select 1 from private.test_pairs p join auth.users u on u.id=p.test_user_id where lower(u.email)=new.email)
  then raise insufficient_privilege using message='Sample sharing requires the registered pair'; end if;
 return new;
end;
$$;
create trigger guard_test_invitation before insert or update on public.list_invites
 for each row execute function private.guard_test_invitation();

create function private.mark_test_list() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if exists(select 1 from private.test_sample_lists where list_id=new.id) and left(new.name,7)<>'[TEST] ' then
  new.name := '[TEST] ' || left(new.name,73);
 end if;
 return new;
end;
$$;
create trigger mark_test_list before update of name on public.shopping_lists
 for each row execute function private.mark_test_list();
revoke all on function private.guard_test_membership(),private.guard_test_invitation(),private.mark_test_list() from public,anon,authenticated;

create function public.test_account_status() returns jsonb
language sql stable security definer set search_path = '' as $$
 select coalesce((select jsonb_build_object('enabled',true,'isTestIdentity',p.test_user_id=auth.uid(),
  'runId',p.run_id,'lists',coalesce((select jsonb_agg(jsonb_build_object('listId',l.id,'name',l.name,'marker',l.marker,
   'cardName',w.card_name,'setId',w.set_id,'cardId',w.card_id))
   from private.test_sample_lists s join public.shopping_lists l on l.id=s.list_id
   left join lateral(select card_name,set_id,card_id from public.exact_card_wants where list_id=l.id order by card_id limit 1) w on true
   where s.tester_id=p.tester_id),'[]'::jsonb))
  from private.test_pairs p where p.active and auth.uid() in(p.tester_id,p.test_user_id)), '{"enabled":false}'::jsonb);
$$;

create function public.reset_test_samples(p_expected_run uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_pair private.test_pairs%rowtype; v_card public.catalogue_cards%rowtype;
 v_dex integer; v_id uuid; v_slot text; v_owner uuid; v_viewer uuid;
begin
 select * into v_pair from private.test_pairs where active and auth.uid() in(tester_id,test_user_id) for update;
 if not found then raise insufficient_privilege using message='Only a registered tester can reset sample data'; end if;
 if p_expected_run is distinct from v_pair.run_id then
  raise serialization_failure using message='Sample data changed. Refresh before resetting again'; end if;
 select c.* into v_card from public.catalogue_cards c
 where c.data->>'language'='en' and coalesce(c.data->>'sourceListed','true')<>'false'
  and exists(select 1 from public.catalogue_card_pokemon cp where cp.card_id=c.id)
 order by c.id limit 1;
 if not found then raise check_violation using message='Import an English Pokemon set before creating samples'; end if;
 select min(dex_number) into v_dex from public.catalogue_card_pokemon where card_id=v_card.id;
 -- Delete registered IDs only. Cascades clear sample wants and social reports.
 -- New IDs prevent old queues and operation receipts from touching the new run.
 delete from public.shopping_lists where id in(select list_id from private.test_sample_lists where tester_id=v_pair.tester_id);
 foreach v_slot in array array['tester','partner'] loop
  v_id:=gen_random_uuid();
  v_owner:=case when v_slot='tester' then v_pair.tester_id else v_pair.test_user_id end;
  v_viewer:=case when v_slot='tester' then v_pair.test_user_id else v_pair.tester_id end;
  insert into public.shopping_lists(id,name,marker,owner_id) values(v_id,
   case when v_slot='tester' then '[TEST] Your wishlist' else '[TEST] Partner wishlist' end,
   case when v_slot='tester' then 'TST' else 'PAL' end,v_owner);
  insert into private.test_sample_lists(list_id,tester_id,slot) values(v_id,v_pair.tester_id,v_slot);
  insert into public.list_members(list_id,user_id,permission) values(v_id,v_owner,'owner'),(v_id,v_viewer,'viewer');
  insert into public.species_wants(list_id,dex_number,priority,quantity,version) values(v_id,v_dex,'red',2,1);
  insert into public.exact_card_wants(list_id,card_id,set_id,collector_number,card_name,language,variant,priority,quantity)
   values(v_id,v_card.id,v_card.set_id,v_card.collector_number,v_card.name,'en','standard','orange',2);
 end loop;
 update private.test_pairs set run_id=gen_random_uuid() where tester_id=v_pair.tester_id;
 return public.test_account_status();
end;
$$;
revoke all on function public.test_account_status(),public.reset_test_samples(uuid) from public,anon,authenticated;
grant execute on function public.test_account_status(),public.reset_test_samples(uuid) to authenticated;

-- Preserve v2 for installed clients; v3 marks samples without exposing the registry.
create function public.list_my_lists_v3()
returns table(list_id uuid,name text,marker text,permission text,owner_id uuid,is_sample boolean)
language sql stable security definer set search_path = '' as $$
 select l.id,l.name,l.marker,m.permission,l.owner_id,exists(select 1 from private.test_sample_lists s where s.list_id=l.id)
 from public.list_members m join public.shopping_lists l on l.id=m.list_id
 where m.user_id=auth.uid()
 order by case when m.permission='owner' then 0 else 1 end,m.created_at,l.name;
$$;
revoke all on function public.list_my_lists_v3() from public,anon,authenticated;
grant execute on function public.list_my_lists_v3() to authenticated;
notify pgrst,'reload schema';
commit;
