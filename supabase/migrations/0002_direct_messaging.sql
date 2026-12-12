-- Hoshino Milestone 4: Direct Messaging
-- Run this once in Supabase Dashboard -> SQL Editor after 0001 has been applied.
-- Do NOT modify 0001. This migration is additive only.

-- ─────────────────────────────────────────────
-- TABLES
-- ─────────────────────────────────────────────

create table if not exists public.conversations (
  id          uuid        primary key default gen_random_uuid(),
  direct_key  text        unique not null,
  created_by  uuid        references auth.users(id),
  created_at  timestamptz not null default now()
);

create table if not exists public.conversation_members (
  conversation_id uuid        not null references public.conversations(id) on delete cascade,
  user_id         uuid        not null references auth.users(id) on delete cascade,
  joined_at       timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create table if not exists public.messages (
  id              uuid        primary key default gen_random_uuid(),
  conversation_id uuid        not null references public.conversations(id) on delete cascade,
  sender_id       uuid        not null references auth.users(id),
  message_type    text        not null,
  body            text,
  sticker_path    text,
  created_at      timestamptz not null default now(),
  delivered_at    timestamptz,
  seen_at         timestamptz,
  constraint messages_payload_check check (
  (
    message_type = 'text'
    and body is not null
    and length(trim(body)) > 0
    and length(body) <= 4000
    and sticker_path is null
  )
  or
  (
    message_type = 'sticker'
    and body is null
    and sticker_path is not null
    and sticker_path ~ '^/(stickers/items|avatars)/[A-Za-z0-9._-]+$'
    and sticker_path not like '%/..'
    and sticker_path not like '%/.'
  )
  )
);

-- ─────────────────────────────────────────────
-- INDEXES
-- ─────────────────────────────────────────────

create index if not exists idx_conv_members_user
  on public.conversation_members (user_id);

create index if not exists idx_conv_members_conv
  on public.conversation_members (conversation_id);

create index if not exists idx_messages_conv_created
  on public.messages (conversation_id, created_at desc);

create index if not exists idx_messages_conv_id
  on public.messages (conversation_id);

-- ─────────────────────────────────────────────
-- PRIVATE HELPER SCHEMA
-- ─────────────────────────────────────────────

create schema if not exists hoshino_private;

-- Revoke all public access to the private schema
revoke all on schema hoshino_private from public;
revoke all on schema hoshino_private from anon;
revoke all on schema hoshino_private from authenticated;
grant usage on schema hoshino_private to authenticated;

-- Helper: is the current user a member of a given conversation?
-- SECURITY DEFINER so it can bypass RLS on conversation_members without
-- creating recursive policy loops.
create or replace function hoshino_private.is_conversation_member(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.conversation_members cm
    where cm.conversation_id = p_conversation_id
      and cm.user_id = auth.uid()
  );
$$;

-- Only authenticated role may call this helper
revoke all on function hoshino_private.is_conversation_member(uuid) from public;
revoke all on function hoshino_private.is_conversation_member(uuid) from anon;
grant execute on function hoshino_private.is_conversation_member(uuid) to authenticated;

-- ─────────────────────────────────────────────
-- ROW LEVEL SECURITY
-- ─────────────────────────────────────────────

alter table public.conversations        enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages             enable row level security;

-- CONVERSATIONS
drop policy if exists "Members can read their conversations" on public.conversations;
create policy "Members can read their conversations"
  on public.conversations for select
  to authenticated
  using (hoshino_private.is_conversation_member(id));

-- No direct INSERT/UPDATE/DELETE on conversations from clients.
-- All conversation creation goes through the create_direct_conversation RPC.

-- CONVERSATION_MEMBERS
drop policy if exists "Members can read membership of their conversations" on public.conversation_members;
create policy "Members can read membership of their conversations"
  on public.conversation_members for select
  to authenticated
  using (hoshino_private.is_conversation_member(conversation_id));

-- No direct INSERT/UPDATE/DELETE on conversation_members from clients.

-- MESSAGES: read
drop policy if exists "Members can read messages in their conversations" on public.messages;
create policy "Members can read messages in their conversations"
  on public.messages for select
  to authenticated
  using (hoshino_private.is_conversation_member(conversation_id));

-- MESSAGES: insert (sender must be the authenticated user and a member)
drop policy if exists "Members can insert messages" on public.messages;
create policy "Members can insert messages"
  on public.messages for insert
  to authenticated
  with check (
    sender_id = auth.uid()
    and hoshino_private.is_conversation_member(conversation_id)
  );

-- No direct UPDATE/DELETE on messages from clients.
-- Delivery and seen updates go through secure RPCs.

-- ─────────────────────────────────────────────
-- GRANTS
-- ─────────────────────────────────────────────

-- Remove default and existing client permissions
revoke all privileges on table
  public.conversations,
  public.conversation_members,
  public.messages
from public, anon, authenticated;

grant usage on schema public to authenticated;

-- Conversation access
grant select on
  public.conversations,
  public.conversation_members,
  public.messages
to authenticated;

-- Allow only the necessary message columns to be inserted.
-- IDs, timestamps and delivery/read statuses remain server-controlled.
grant insert (
  conversation_id,
  sender_id,
  message_type,
  body,
  sticker_path
)
on public.messages to authenticated;

-- ─────────────────────────────────────────────
-- RPC: create_direct_conversation
-- ─────────────────────────────────────────────

create or replace function public.create_direct_conversation(p_other_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me            uuid;
  v_direct_key    text;
  v_conv_id       uuid;
begin
  -- Require authentication
  v_me := auth.uid();
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  -- Reject self-messaging
  if v_me = p_other_user_id then
    raise exception 'Cannot message yourself' using errcode = '22023';
  end if;

  -- Verify recipient profile exists
  if not exists (
    select 1 from public.profiles where id = p_other_user_id
  ) then
    raise exception 'Recipient not found' using errcode = '22023';
  end if;

  -- Verify the current user has added the recipient as a contact
  if not exists (
    select 1 from public.contacts
    where user_id = v_me and contact_id = p_other_user_id
  ) then
    raise exception 'Recipient is not in your contacts' using errcode = '22023';
  end if;

  -- Deterministic pair key: smaller UUID first
  if v_me < p_other_user_id then
    v_direct_key := v_me::text || ':' || p_other_user_id::text;
  else
    v_direct_key := p_other_user_id::text || ':' || v_me::text;
  end if;

  -- Return existing conversation if one already exists
  select id into v_conv_id
  from public.conversations
  where direct_key = v_direct_key;

  if v_conv_id is not null then
    return v_conv_id;
  end if;

  -- Create new conversation (handle race condition with ON CONFLICT)
  insert into public.conversations (direct_key, created_by)
  values (v_direct_key, v_me)
  on conflict (direct_key) do nothing
  returning id into v_conv_id;

  -- If another concurrent request won the race, fetch the existing id
  if v_conv_id is null then
    select id into v_conv_id
    from public.conversations
    where direct_key = v_direct_key;
  end if;

  -- Add both members (ignore if already present)
  insert into public.conversation_members (conversation_id, user_id)
  values (v_conv_id, v_me)
  on conflict do nothing;

  insert into public.conversation_members (conversation_id, user_id)
  values (v_conv_id, p_other_user_id)
  on conflict do nothing;

  return v_conv_id;
end;
$$;

revoke all on function public.create_direct_conversation(uuid) from public;
revoke all on function public.create_direct_conversation(uuid) from anon;
grant execute on function public.create_direct_conversation(uuid) to authenticated;

-- ─────────────────────────────────────────────
-- RPC: mark_message_delivered
-- ─────────────────────────────────────────────

create or replace function public.mark_message_delivered(p_message_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid;
begin
  v_me := auth.uid();
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  update public.messages m
  set delivered_at = now()
  where m.id = p_message_id
    and m.delivered_at is null
    and m.sender_id <> v_me
    and hoshino_private.is_conversation_member(m.conversation_id);
end;
$$;

revoke all on function public.mark_message_delivered(uuid) from public;
revoke all on function public.mark_message_delivered(uuid) from anon;
grant execute on function public.mark_message_delivered(uuid) to authenticated;

-- ─────────────────────────────────────────────
-- RPC: mark_conversation_seen
-- ─────────────────────────────────────────────

create or replace function public.mark_conversation_seen(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid;
begin
  v_me := auth.uid();
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  if not hoshino_private.is_conversation_member(p_conversation_id) then
    raise exception 'Not a member of this conversation' using errcode = '42501';
  end if;

  update public.messages m
  set
    seen_at      = coalesce(m.seen_at, now()),
    delivered_at = coalesce(m.delivered_at, now())
  where m.conversation_id = p_conversation_id
    and m.sender_id <> v_me
    and m.seen_at is null;
end;
$$;

revoke all on function public.mark_conversation_seen(uuid) from public;
revoke all on function public.mark_conversation_seen(uuid) from anon;
grant execute on function public.mark_conversation_seen(uuid) to authenticated;

-- ─────────────────────────────────────────────
-- REALTIME
-- ─────────────────────────────────────────────

-- Add messages to the realtime publication if not already present.
-- The DO block prevents a duplicate-publication error.
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
end;
$$;

-- Also publish conversation_members so the recipient's UI can react
-- when a new conversation is created for them.
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'conversation_members'
  ) then
    alter publication supabase_realtime add table public.conversation_members;
  end if;
end;
$$;
