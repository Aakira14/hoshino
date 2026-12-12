-- Hoshino friend requests and notifications
-- Additive migration. Run after 0006.

create table if not exists public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted','rejected','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint friend_requests_no_self check (sender_id <> receiver_id)
);

create unique index if not exists friend_requests_pending_unique
  on public.friend_requests (sender_id, receiver_id)
  where status = 'pending';

create index if not exists idx_friend_requests_receiver
  on public.friend_requests (receiver_id, status);

create index if not exists idx_friend_requests_sender
  on public.friend_requests (sender_id, status);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  type text not null check (type in ('message','friend_request','friend_accepted','friend_rejected')),
  related_id uuid,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_recipient
  on public.notifications (recipient_id, created_at desc);

alter table public.friend_requests enable row level security;
alter table public.notifications enable row level security;

-- RLS friend_requests
drop policy if exists "Participants can read friend requests" on public.friend_requests;
create policy "Participants can read friend requests"
  on public.friend_requests for select
  to authenticated
  using (auth.uid() = sender_id or auth.uid() = receiver_id);

-- No direct client writes; use RPCs
revoke all privileges on table public.friend_requests, public.notifications from public, anon, authenticated;
grant usage on schema public to authenticated;
grant select on public.friend_requests, public.notifications to authenticated;

-- RPC send friend request
create or replace function public.send_friend_request(p_receiver_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid;
  v_req uuid;
begin
  v_me := auth.uid();
  if v_me is null then raise exception 'Not authenticated' using errcode='28000'; end if;
  if v_me = p_receiver_id then raise exception 'Cannot request yourself' using errcode='22023'; end if;
  if not exists (select 1 from public.profiles where id = p_receiver_id) then
    raise exception 'User not found' using errcode='22023';
  end if;
  -- prevent if already accepted contact
  if exists (select 1 from public.contacts where user_id=v_me and contact_id=p_receiver_id) then
    raise exception 'Already contacts' using errcode='22023';
  end if;
  -- prevent duplicate pending
  if exists (select 1 from public.friend_requests where sender_id=v_me and receiver_id=p_receiver_id and status='pending') then
    raise exception 'Request already pending' using errcode='22023';
  end if;
  insert into public.friend_requests (sender_id, receiver_id)
  values (v_me, p_receiver_id)
  returning id into v_req;
  insert into public.notifications (recipient_id, actor_id, type, related_id)
  values (p_receiver_id, v_me, 'friend_request', v_req);
  return v_req;
end;
$$;

-- RPC respond friend request
create or replace function public.respond_friend_request(p_request_id uuid, p_accept boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid;
  v_sender uuid;
  v_receiver uuid;
begin
  v_me := auth.uid();
  if v_me is null then raise exception 'Not authenticated' using errcode='28000'; end if;
  select sender_id, receiver_id into v_sender, v_receiver
  from public.friend_requests where id = p_request_id and status='pending';
  if v_receiver is null or v_receiver <> v_me then
    raise exception 'Not authorized' using errcode='42501';
  end if;
  if p_accept then
    update public.friend_requests set status='accepted', updated_at=now() where id=p_request_id;
    insert into public.contacts (user_id, contact_id) values (v_sender, v_receiver) on conflict do nothing;
    insert into public.contacts (user_id, contact_id) values (v_receiver, v_sender) on conflict do nothing;
    insert into public.notifications (recipient_id, actor_id, type, related_id)
    values (v_sender, v_receiver, 'friend_accepted', p_request_id);
  else
    update public.friend_requests set status='rejected', updated_at=now() where id=p_request_id;
    insert into public.notifications (recipient_id, actor_id, type, related_id)
    values (v_sender, v_receiver, 'friend_rejected', p_request_id);
  end if;
end;
$$;

-- RPC mark notification read
create or replace function public.mark_notification_read(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated' using errcode='28000'; end if;
  update public.notifications set is_read=true
  where id=p_id and recipient_id=auth.uid();
end;
$$;

create or replace function public.mark_all_notifications_read()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated' using errcode='28000'; end if;
  update public.notifications set is_read=true where recipient_id=auth.uid() and is_read=false;
end;
$$;

revoke all on function public.send_friend_request(uuid) from public;
revoke all on function public.respond_friend_request(uuid, boolean) from public;
revoke all on function public.mark_notification_read(uuid) from public;
revoke all on function public.mark_all_notifications_read() from public;
grant execute on function public.send_friend_request(uuid) to authenticated;
grant execute on function public.respond_friend_request(uuid, boolean) to authenticated;
grant execute on function public.mark_notification_read(uuid) to authenticated;
grant execute on function public.mark_all_notifications_read() to authenticated;

-- RLS notifications: recipient only
drop policy if exists "Recipients read notifications" on public.notifications;
create policy "Recipients read notifications"
  on public.notifications for select
  to authenticated
  using (auth.uid() = recipient_id);

-- realtime
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='friend_requests') then
    alter publication supabase_realtime add table public.friend_requests;
  end if;
end;
$$;
