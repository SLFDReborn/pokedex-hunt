-- Wishlist and collection schemas (phase 3a of docs/DATA_MODEL.md): tables, guards and helpers. No data and no RPCs yet.
-- Apply after 014. Additive: legacy lists, wants, finds and Lorcana inventory remain authoritative until the cut-over.
begin;

create schema collection;
create schema wishlist;
revoke all on schema collection, wishlist from public, anon, authenticated;

-- ---------------------------------------------------------------- collection: what we own (all games)
create table collection.collection (
 id uuid primary key default gen_random_uuid(),
 name text not null check (char_length(name) between 1 and 80),
 owner_id uuid references auth.users(id) on delete set null,
 revision bigint not null default 0 check (revision >= 0),   -- bumped by bulk operations
 created_at timestamptz not null default now()
);
create table collection.member (
 collection_id uuid not null references collection.collection(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 permission text not null check (permission in ('owner', 'viewer')),
 created_at timestamptz not null default now(),
 primary key (collection_id, user_id)
);
create table collection.invite (
 id uuid primary key default gen_random_uuid(),
 collection_id uuid not null references collection.collection(id) on delete cascade,
 email text not null check (char_length(email) between 3 and 254 and email = lower(email)),
 permission text not null default 'owner' check (permission in ('owner', 'viewer')),
 invited_by uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default (now() + interval '30 days'),
 accepted_at timestamptz,
 accepted_by uuid references auth.users(id) on delete set null
);
-- Total owned copies per printing and finish. Zero rows are retained as sync tombstones.
create table collection.item (
 collection_id uuid not null references collection.collection(id) on delete cascade,
 card_id uuid not null,
 finish_id smallint not null,
 quantity integer not null default 0 check (quantity between 0 and 9999),
 version bigint not null default 1 check (version >= 1),
 updated_at timestamptz not null default now(),
 primary key (collection_id, card_id, finish_id),
 foreign key (card_id, finish_id) references catalog.card_finish (card_id, finish_id)
);
create index collection_item_owned on collection.item (card_id, finish_id) where quantity > 0;
create table collection.operation (
 operation_id uuid primary key,
 collection_id uuid not null references collection.collection(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 kind text not null, request jsonb not null, result jsonb not null,
 created_at timestamptz not null default now()
);
-- Which legacy Lorcana inventory produced a collection, and the legacy revision last copied.
create table collection.legacy_inventory (
 list_id uuid primary key,
 collection_id uuid not null unique references collection.collection(id) on delete cascade,
 legacy_revision bigint not null
);

-- ---------------------------------------------------------------- wishlist: lists, sharing and wants
create table wishlist.list (
 id uuid primary key default gen_random_uuid(),
 name text not null check (char_length(name) between 1 and 80),
 marker text not null default 'LST' check (marker ~ '^[A-Z]{1,3}$'),
 owner_id uuid references auth.users(id) on delete set null,
 collection_id uuid references collection.collection(id) on delete set null,   -- "compare against this collection"
 created_at timestamptz not null default now()
);
create table wishlist.member (
 list_id uuid not null references wishlist.list(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 permission text not null check (permission in ('owner', 'viewer')),
 created_at timestamptz not null default now(),
 primary key (list_id, user_id)
);
create table wishlist.invite (
 id uuid primary key default gen_random_uuid(),
 list_id uuid not null references wishlist.list(id) on delete cascade,
 email text not null check (char_length(email) between 3 and 254 and email = lower(email)),
 permission text not null default 'owner' check (permission in ('owner', 'viewer')),
 invited_by uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default (now() + interval '30 days'),
 accepted_at timestamptz,
 accepted_by uuid references auth.users(id) on delete set null
);

-- One want per target and finish: need/upgrade on a card or subject, collect on a subject, trait or set.
-- A null mode with quantity 0 is a retained tombstone so queued offline edits keep their versions.
create table wishlist.want (
 id uuid primary key default gen_random_uuid(),
 list_id uuid not null references wishlist.list(id) on delete cascade,
 mode text check (mode in ('need', 'upgrade', 'collect')),
 target_kind text not null check (target_kind in ('card', 'subject', 'trait', 'set')),
 card_id uuid references catalog.card(id),
 subject_id uuid references catalog.subject(id),
 trait_id integer references catalog.trait(id),
 set_id uuid references catalog.card_set(id),
 finish_id smallint references catalog.finish(id),   -- null = any finish
 quantity integer not null default 0,
 version bigint not null default 1 check (version >= 1),
 quantity_version bigint not null default 1 check (quantity_version >= 1),
 updated_at timestamptz not null default now(),
 foreign key (card_id, finish_id) references catalog.card_finish (card_id, finish_id),
 check (num_nonnulls(card_id, subject_id, trait_id, set_id) = 1),
 check ((target_kind = 'card') = (card_id is not null) and (target_kind = 'subject') = (subject_id is not null)
  and (target_kind = 'trait') = (trait_id is not null) and (target_kind = 'set') = (set_id is not null)),
 check (mode is null or (target_kind = 'card' and mode in ('need', 'upgrade')) or target_kind = 'subject'
  or (target_kind in ('trait', 'set') and mode = 'collect')),
 check ((mode is null and quantity = 0) or (mode in ('need', 'upgrade') and quantity between 1 and 999) or (mode = 'collect' and quantity = 0))
);
create unique index want_card on wishlist.want (list_id, card_id, coalesce(finish_id, 0)) where card_id is not null;
create unique index want_subject on wishlist.want (list_id, subject_id, coalesce(finish_id, 0)) where subject_id is not null;
create unique index want_trait on wishlist.want (list_id, trait_id, coalesce(finish_id, 0)) where trait_id is not null;
create unique index want_set on wishlist.want (list_id, set_id, coalesce(finish_id, 0)) where set_id is not null;
create index want_by_subject on wishlist.want (subject_id) where subject_id is not null;
create index want_by_card on wishlist.want (card_id) where card_id is not null;

-- A viewer's "I found one" report for an owner to accept or decline.
create table wishlist.find (
 id uuid primary key,
 list_id uuid not null references wishlist.list(id) on delete cascade,
 sender_id uuid references auth.users(id) on delete set null,
 finder_name text not null,
 want_id uuid references wishlist.want(id) on delete set null,
 card_id uuid not null references catalog.card(id),
 subject_id uuid references catalog.subject(id),   -- set when the find answers a species/character want
 finish_id smallint references catalog.finish(id),
 note text not null default '' check (char_length(note) <= 1000),
 status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
 feedback text not null default '' check (char_length(feedback) <= 1000),
 reviewed_by uuid references auth.users(id) on delete set null,
 reviewer_name text,
 reviewed_at timestamptz,
 sender_seen_at timestamptz,
 remaining_after integer,
 created_at timestamptz not null default now()
);
create unique index find_pending_target on wishlist.find (sender_id, list_id, card_id, coalesce(subject_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(finish_id, 0)) where status = 'pending';
create index find_inbox on wishlist.find (list_id, created_at, id) where status = 'pending';
create index find_feedback on wishlist.find (sender_id, reviewed_at, id) where status <> 'pending' and sender_seen_at is null;

create table wishlist.operation (
 operation_id uuid primary key,
 list_id uuid not null references wishlist.list(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 kind text not null, request jsonb not null, result jsonb not null,
 created_at timestamptz not null default now()
);

-- Cut-over switch and the report of legacy rows that could not be represented.
create table wishlist.migration_state (key text primary key, value jsonb not null default '{}', updated_at timestamptz not null default now());
create table wishlist.migration_exception (
 id bigint generated always as identity primary key,
 kind text not null, list_id uuid, legacy_key text, reason text not null, payload jsonb not null default '{}',
 created_at timestamptz not null default now()
);

do $$
declare t text;
begin
 foreach t in array array['collection.collection', 'collection.member', 'collection.invite', 'collection.item', 'collection.operation', 'collection.legacy_inventory',
  'wishlist.list', 'wishlist.member', 'wishlist.invite', 'wishlist.want', 'wishlist.find', 'wishlist.operation', 'wishlist.migration_state', 'wishlist.migration_exception'] loop
  execute format('alter table %s enable row level security', t);
 end loop;
end $$;
revoke all on all tables in schema collection from public, anon, authenticated;
revoke all on all tables in schema wishlist from public, anon, authenticated;

-- ---------------------------------------------------------------- helpers
create function wishlist.permission(p_list_id uuid, p_user_id uuid default auth.uid()) returns text
language sql stable security definer set search_path = '' as $$
 select m.permission from wishlist.member m where m.list_id = p_list_id and m.user_id = p_user_id;
$$;
create function collection.permission(p_collection_id uuid, p_user_id uuid default auth.uid()) returns text
language sql stable security definer set search_path = '' as $$
 select m.permission from collection.member m where m.collection_id = p_collection_id and m.user_id = p_user_id;
$$;

-- Same lock order as the legacy functions: parent row, membership, optional operation, then per-resource serialization.
create function wishlist.lock_write(p_list_id uuid, p_operation_id uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to edit a list'; end if;
 perform 1 from wishlist.list l where l.id = p_list_id for key share;
 if not found then raise insufficient_privilege using message = 'This list is unavailable'; end if;
 perform 1 from wishlist.member m where m.list_id = p_list_id and m.user_id = auth.uid() and m.permission = 'owner' for share;
 if not found then raise insufficient_privilege using message = 'You cannot edit this list'; end if;
 if p_operation_id is not null then perform pg_advisory_xact_lock(hashtextextended('want-operation:' || p_operation_id::text, 0)); end if;
 perform pg_advisory_xact_lock(hashtextextended('list-writes:' || p_list_id::text, 0));
end;
$$;
create function collection.lock_write(p_collection_id uuid, p_operation_id uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if auth.uid() is null then raise insufficient_privilege using message = 'Sign in to edit a collection'; end if;
 perform 1 from collection.collection c where c.id = p_collection_id for key share;
 if not found then raise insufficient_privilege using message = 'This collection is unavailable'; end if;
 perform 1 from collection.member m where m.collection_id = p_collection_id and m.user_id = auth.uid() and m.permission = 'owner' for share;
 if not found then raise insufficient_privilege using message = 'You cannot edit this collection'; end if;
 if p_operation_id is not null then perform pg_advisory_xact_lock(hashtextextended('collection-operation:' || p_operation_id::text, 0)); end if;
 perform pg_advisory_xact_lock(hashtextextended('collection-writes:' || p_collection_id::text, 0));
end;
$$;

-- ---------------------------------------------------------------- guards
-- Never leave a list or collection without an owner, including operator and Auth-user cascades.
create function wishlist.keep_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if old.permission <> 'owner' then
  if tg_op = 'UPDATE' then return new; end if;
  return old;
 end if;
 if tg_op = 'UPDATE' and new.permission = 'owner' and new.list_id = old.list_id then return new; end if;
 perform 1 from wishlist.list l where l.id = old.list_id for update;
 if found and not exists (select 1 from wishlist.member m where m.list_id = old.list_id and m.permission = 'owner' and m.user_id <> old.user_id)
  then raise check_violation using message = 'Transfer ownership before removing the final owner or deleting their account'; end if;
 if tg_op = 'UPDATE' then return new; end if;
 return old;
end;
$$;
create trigger keep_owner before delete or update of permission, list_id on wishlist.member
 for each row execute function wishlist.keep_owner();
create function collection.keep_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if old.permission <> 'owner' then
  if tg_op = 'UPDATE' then return new; end if;
  return old;
 end if;
 if tg_op = 'UPDATE' and new.permission = 'owner' and new.collection_id = old.collection_id then return new; end if;
 perform 1 from collection.collection c where c.id = old.collection_id for update;
 if found and not exists (select 1 from collection.member m where m.collection_id = old.collection_id and m.permission = 'owner' and m.user_id <> old.user_id)
  then raise check_violation using message = 'Transfer ownership before removing the final owner or deleting their account'; end if;
 if tg_op = 'UPDATE' then return new; end if;
 return old;
end;
$$;
create trigger keep_owner before delete or update of permission, collection_id on collection.member
 for each row execute function collection.keep_owner();

-- Restricted test identities (migration 010) stay confined to their registered sample lists, never to collections.
create function wishlist.guard_test_membership() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_pair private.test_pairs%rowtype;
begin
 select p.* into v_pair from private.test_sample_lists s join private.test_pairs p using (tester_id) where s.list_id = new.list_id;
 if found then
  if new.user_id not in (v_pair.tester_id, v_pair.test_user_id) then
   raise insufficient_privilege using message = 'Sample lists can only be shared with the paired tester';
  end if;
 elsif exists (select 1 from private.test_pairs where test_user_id = new.user_id) then
  raise insufficient_privilege using message = 'Test identities can only join registered sample lists';
 end if;
 return new;
end;
$$;
create trigger guard_test_membership before insert or update on wishlist.member
 for each row execute function wishlist.guard_test_membership();
create function wishlist.guard_test_invitation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if exists (select 1 from private.test_sample_lists where list_id = new.list_id)
  or exists (select 1 from private.test_pairs p join auth.users u on u.id = p.test_user_id where lower(u.email) = new.email)
  then raise insufficient_privilege using message = 'Sample sharing requires the registered pair'; end if;
 return new;
end;
$$;
create trigger guard_test_invitation before insert or update on wishlist.invite
 for each row execute function wishlist.guard_test_invitation();
create function wishlist.mark_test_list() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if exists (select 1 from private.test_sample_lists where list_id = new.id) and left(new.name, 7) <> '[TEST] ' then
  new.name := '[TEST] ' || left(new.name, 73);
 end if;
 return new;
end;
$$;
create trigger mark_test_list before update of name on wishlist.list
 for each row execute function wishlist.mark_test_list();
create function collection.guard_test_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if exists (select 1 from private.test_pairs where test_user_id = new.user_id) then
  raise insufficient_privilege using message = 'Test identities cannot join collections';
 end if;
 return new;
end;
$$;
create function collection.guard_test_invite() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if exists (select 1 from private.test_pairs p join auth.users u on u.id = p.test_user_id where lower(u.email) = new.email) then
  raise insufficient_privilege using message = 'Test identities cannot join collections';
 end if;
 return new;
end;
$$;
create trigger guard_test_member before insert or update on collection.member for each row execute function collection.guard_test_member();
create trigger guard_test_invite before insert or update on collection.invite for each row execute function collection.guard_test_invite();

revoke all on all functions in schema collection from public, anon, authenticated;
revoke all on all functions in schema wishlist from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
