-- In-app Hunt notifications. Apply after migration 006.
begin;

create table public.hunt_finds (
 id uuid primary key,
 list_id uuid not null references public.shopping_lists(id) on delete cascade,
 sender_id uuid references auth.users(id) on delete set null,
 finder_name text not null,
 card_id text not null,
 card_name text not null,
 set_id text not null,
 collector_number text not null,
 image_url text,
 target_kind text not null check(target_kind in ('species','exact')),
 dex_number integer not null default 0,
 language text not null default 'en',
 variant text not null default 'standard',
 target_label text not null,
 note text not null default '' check(char_length(note)<=1000),
 status text not null default 'pending' check(status in ('pending','accepted','declined')),
 feedback text not null default '' check(char_length(feedback)<=1000),
 reviewed_by uuid references auth.users(id) on delete set null,
 reviewer_name text,
 reviewed_at timestamptz,
 sender_seen_at timestamptz,
 remaining_after integer,
 created_at timestamptz not null default now(),
 check((target_kind='species' and dex_number between 1 and 1025) or (target_kind='exact' and dex_number=0))
);
create unique index hunt_finds_pending_target on public.hunt_finds(sender_id,list_id,card_id,target_kind,dex_number,language,variant) where status='pending';
create index hunt_finds_inbox on public.hunt_finds(list_id,created_at,id) where status='pending';
create index hunt_finds_feedback on public.hunt_finds(sender_id,reviewed_at,id) where status<>'pending' and sender_seen_at is null;
alter table public.hunt_finds enable row level security;
-- All access is through scoped functions, including reads. No client table writes.
revoke all on public.hunt_finds from public,anon,authenticated;

create function public.submit_hunt_find(
 p_id uuid,p_list_id uuid,p_card_id text,p_target_kind text,
 p_dex_number integer default 0,p_language text default 'en',p_variant text default 'standard',p_note text default ''
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_user uuid := auth.uid();
 v_card public.catalogue_cards%rowtype;
 v_exact public.exact_card_wants%rowtype;
 v_existing public.hunt_finds%rowtype;
 v_name text;
 v_target text;
 v_language text := lower(btrim(coalesce(p_language,'en')));
 v_variant text := lower(btrim(coalesce(p_variant,'standard')));
 v_note text := btrim(coalesce(p_note,''));
begin
 if v_user is null then raise exception 'Sign in to report a find.'; end if;
 perform 1 from public.list_members m where m.list_id=p_list_id and m.user_id=v_user and m.permission='viewer' for share;
 if not found then raise exception 'You must currently view this list to notify its owners. Owners can record finds directly.'; end if;
 if p_id is null or p_card_id is null or p_target_kind is null or p_target_kind not in ('species','exact')
  or char_length(v_note)>1000 or char_length(v_language) not between 2 and 12 or char_length(v_variant) not between 1 and 40
  or p_dex_number is null or (p_target_kind='species' and p_dex_number not between 1 and 1025) or (p_target_kind='exact' and p_dex_number<>0)
  then raise exception 'Invalid find details.'; end if;
 -- Serialize retries of one request ID, including across different target choices.
 perform pg_advisory_xact_lock(hashtextextended('hunt-find:'||p_id::text,0));
 select * into v_existing from public.hunt_finds f where f.id=p_id;
 if found then
  if v_existing.sender_id is distinct from v_user or v_existing.list_id<>p_list_id or v_existing.card_id<>p_card_id
   or v_existing.target_kind<>p_target_kind or v_existing.dex_number<>p_dex_number or v_existing.language<>v_language or v_existing.variant<>v_variant
   then raise exception 'This request ID belongs to another find.'; end if;
  return jsonb_build_object('id',v_existing.id,'status',v_existing.status,'duplicate',true);
 end if;
 select * into v_card from public.catalogue_cards c where c.id=p_card_id;
 if p_target_kind='species' then
  if v_card.id is null or v_language<>'en' or v_variant<>'standard' then raise exception 'Choose an English card from the shared catalogue.'; end if;
  if not exists(select 1 from public.catalogue_card_pokemon cp where cp.card_id=p_card_id and cp.dex_number=p_dex_number)
   then raise exception 'This card does not match the selected Pokémon.'; end if;
  perform 1 from public.species_wants w where w.list_id=p_list_id and w.dex_number=p_dex_number and w.quantity>0 and w.priority is not null;
  if not found then raise exception 'This Pokémon is no longer wanted. Refresh Hunt.'; end if;
  select 'Pokémon #'||p_dex_number::text||coalesce(' · '||p.name,'') into v_target from public.catalogue_pokemon p where p.dex_number=p_dex_number;
  v_target:=coalesce(v_target,'Pokémon #'||p_dex_number::text);
 else
  select * into v_exact from public.exact_card_wants w where w.list_id=p_list_id and w.card_id=p_card_id
   and w.language=v_language and w.variant=v_variant and w.quantity>0 and w.priority is not null;
  if not found then raise exception 'This exact card is no longer wanted. Refresh Hunt.'; end if;
  v_target:='Exact card · '||upper(v_language)||' · '||v_variant;
 end if;
 select left(coalesce(nullif(u.raw_user_meta_data->>'full_name',''),nullif(u.raw_user_meta_data->>'name',''),'A collector'),120)
 into v_name from auth.users u where u.id=v_user;
 insert into public.hunt_finds(id,list_id,sender_id,finder_name,card_id,card_name,set_id,collector_number,image_url,target_kind,dex_number,language,variant,target_label,note)
 values(p_id,p_list_id,v_user,coalesce(v_name,'A collector'),p_card_id,coalesce(v_card.name,v_exact.card_name),coalesce(v_card.set_id,v_exact.set_id),
  coalesce(v_card.collector_number,v_exact.collector_number),v_card.data->>'image',p_target_kind,p_dex_number,v_language,v_variant,v_target,v_note)
 on conflict do nothing returning * into v_existing;
 if not found then
  select * into v_existing from public.hunt_finds f where f.sender_id=v_user and f.list_id=p_list_id and f.card_id=p_card_id
   and f.target_kind=p_target_kind and f.dex_number=p_dex_number and f.language=v_language and f.variant=v_variant and f.status='pending';
  if not found then raise exception 'This find changed while being sent. Please retry.'; end if;
  return jsonb_build_object('id',v_existing.id,'status',v_existing.status,'duplicate',true);
 end if;
 return jsonb_build_object('id',v_existing.id,'status',v_existing.status,'duplicate',false);
end;
$$;

create function public.hunt_find_inbox() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise exception 'Sign in to read find notifications.'; end if;
 return (
  with inbox as (
   select f.*,l.name list_name,l.marker,
    case when f.status='pending' then 'received' else 'feedback' end entry_kind
   from public.hunt_finds f
   join public.list_members m on m.list_id=f.list_id and m.user_id=auth.uid()
   join public.shopping_lists l on l.id=f.list_id
   where (f.status='pending' and m.permission='owner')
    or (f.status<>'pending' and f.sender_id=auth.uid() and f.sender_seen_at is null)
  )
  select jsonb_build_object('pendingCount',count(*) filter(where entry_kind='received'),'feedbackCount',count(*) filter(where entry_kind='feedback'),
   'items',coalesce(jsonb_agg(jsonb_build_object(
    'id',i.id,'kind',i.entry_kind,'listId',i.list_id,'listName',i.list_name,'marker',i.marker,
    'cardId',i.card_id,'cardName',i.card_name,'setId',i.set_id,'number',i.collector_number,'image',i.image_url,
    'finderName',i.finder_name,'targetLabel',i.target_label,'note',i.note,'createdAt',i.created_at,
    'status',i.status,'feedback',i.feedback,'reviewerName',i.reviewer_name,'reviewedAt',i.reviewed_at,'remaining',i.remaining_after
   ) order by case when i.entry_kind='received' then 0 else 1 end,i.created_at,i.id),'[]'::jsonb)) from inbox i
 );
end;
$$;

create function public.review_hunt_find(p_id uuid,p_decision text,p_feedback text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
 v_find public.hunt_finds%rowtype;
 v_remaining integer;
 v_name text;
begin
 if auth.uid() is null then raise exception 'Sign in to review a find.'; end if;
 if p_decision is null or p_decision not in ('accepted','declined') or char_length(coalesce(p_feedback,''))>1000 then raise exception 'Invalid review.'; end if;
 select * into v_find from public.hunt_finds f where f.id=p_id for update;
 if not found then raise exception 'This find is no longer available.'; end if;
 perform 1 from public.list_members m where m.list_id=v_find.list_id and m.user_id=auth.uid() and m.permission='owner' for share;
 if not found then raise exception 'Only a current owner of this list can review the find.'; end if;
 -- The first owner decision wins. Retries and concurrent reviews never deduct twice.
 if v_find.status<>'pending' then
  return jsonb_build_object('id',v_find.id,'status',v_find.status,'alreadyReviewed',true,'reviewerName',v_find.reviewer_name,'remaining',v_find.remaining_after);
 end if;
 if p_decision='accepted' then
  if v_find.target_kind='species' then
   update public.species_wants w set quantity=w.quantity-1,
    priority=case when w.quantity=1 then null else w.priority end,
    quantity_version=w.quantity_version+1,version=w.version+case when w.quantity=1 then 1 else 0 end,updated_at=now()
   where w.list_id=v_find.list_id and w.dex_number=v_find.dex_number and w.quantity>0 and w.priority is not null returning w.quantity into v_remaining;
  else
   update public.exact_card_wants w set quantity=w.quantity-1,
    priority=case when w.quantity=1 then null else w.priority end,
    quantity_version=w.quantity_version+1,version=w.version+case when w.quantity=1 then 1 else 0 end,updated_at=now()
   where w.list_id=v_find.list_id and w.card_id=v_find.card_id and w.language=v_find.language and w.variant=v_find.variant
    and w.quantity>0 and w.priority is not null returning w.quantity into v_remaining;
  end if;
  if not found then raise exception 'This target is already collected or removed. Decline the find instead; no quantity was changed.'; end if;
 end if;
 select left(coalesce(nullif(u.raw_user_meta_data->>'full_name',''),nullif(u.raw_user_meta_data->>'name',''),'A list owner'),120)
 into v_name from auth.users u where u.id=auth.uid();
 update public.hunt_finds f set status=p_decision,feedback=btrim(coalesce(p_feedback,'')),reviewed_by=auth.uid(),reviewer_name=coalesce(v_name,'A list owner'),
  reviewed_at=now(),sender_seen_at=null,remaining_after=v_remaining where f.id=p_id;
 return jsonb_build_object('id',p_id,'status',p_decision,'alreadyReviewed',false,'reviewerName',v_name,'remaining',v_remaining);
end;
$$;

create function public.read_hunt_find_feedback(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise exception 'Sign in to read feedback.'; end if;
 update public.hunt_finds f set sender_seen_at=coalesce(f.sender_seen_at,now())
 where f.id=p_id and f.sender_id=auth.uid() and f.status<>'pending'
  and exists(select 1 from public.list_members m where m.list_id=f.list_id and m.user_id=auth.uid());
 if not found then raise exception 'This feedback is no longer available.'; end if;
end;
$$;

revoke all on function public.submit_hunt_find(uuid,uuid,text,text,integer,text,text,text),public.hunt_find_inbox(),public.review_hunt_find(uuid,text,text),public.read_hunt_find_feedback(uuid) from public,anon,authenticated;
grant execute on function public.submit_hunt_find(uuid,uuid,text,text,integer,text,text,text),public.hunt_find_inbox(),public.review_hunt_find(uuid,text,text),public.read_hunt_find_feedback(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
