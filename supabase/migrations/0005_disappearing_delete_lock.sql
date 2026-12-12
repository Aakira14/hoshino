-- Hoshino Milestone 6: Disappearing messages, message deletion, chat lock
-- Run AFTER 0004 has been applied.
-- Additive only — never modifies previously applied migrations.

begin;

-- ═══════════════════════════════════════════════════════════════════════════
-- PART 1 — DISAPPEARING MESSAGES
-- ═══════════════════════════════════════════════════════════════════════════

-- 1a. Add expires_at to messages
alter table public.messages
  add column if not exists expires_at timestamptz;

create index if not exists idx_messages_expires_at
  on public.messages (expires_at)
  where expires_at is not null;

-- 1b. Conversation-level disappearing-message settings
create table if not exists public.conversation_disappearing_settings (
  conversation_id uuid    primary key references public.conversations(id) on delete cascade,
  mode            text    not null default 'off',
  duration_seconds int    not null default 86400,
  enabled_by      uuid    references auth.users(id) on delete set null,
  updated_at      timestamptz not null default now(),
  constraint cds_mode_check check (mode in ('off','after_send','after_seen')),
  constraint cds_duration_check check (duration_seconds >= 60 and duration_seconds <= 2592000)
);

alter table public.conversation_disappearing_settings enable row level security;

drop policy if exists "Members can read disappearing settings" on public.conversation_disappearing_settings;
create policy "Members can read disappearing settings"
  on public.conversation_disappearing_settings for select
  to authenticated
  using (hoshino_private.is_conversation_member(conversation_id));

-- No direct INSERT/UPDATE — all changes go through the RPC below.

grant select on public.conversation_disappearing_settings to authenticated;

-- 1c. Trigger: set expires_at on INSERT for after_send mode
create or replace function hoshino_private.set_message_expiry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings record;
begin
  -- Only act on real (non-deleted, non-tombstone) messages
  if new.message_type not in ('text','sticker') then
    return new;
  end if;

  select mode, duration_seconds
  into v_settings
  from public.conversation_disappearing_settings
  where conversation_id = new.conversation_id;

  if not found then
    return new;
  end if;

  if v_settings.mode = 'after_send' then
    new.expires_at := now() + (v_settings.duration_seconds || ' seconds')::interval;
  end if;
  -- after_seen: expires_at stays NULL until mark_conversation_seen fires

  return new;
end;
$$;

drop trigger if exists hoshino_set_message_expiry on public.messages;
create trigger hoshino_set_message_expiry
  before insert on public.messages
  for each row execute function hoshino_private.set_message_expiry();

-- 1d. RPC: set_disappearing_messages — only conversation members may call
create or replace function public.set_disappearing_messages(
  p_conversation_id uuid,
  p_mode            text,
  p_duration_seconds int
)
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

  if p_mode not in ('off','after_send','after_seen') then
    raise exception 'Invalid mode' using errcode = '22023';
  end if;

  if p_mode <> 'off' and (p_duration_seconds < 60 or p_duration_seconds > 2592000) then
    raise exception 'Duration must be between 60 and 2592000 seconds' using errcode = '22023';
  end if;

  insert into public.conversation_disappearing_settings
    (conversation_id, mode, duration_seconds, enabled_by, updated_at)
  values
    (p_conversation_id, p_mode, coalesce(p_duration_seconds, 86400), v_me, now())
  on conflict (conversation_id) do update
    set mode             = excluded.mode,
        duration_seconds = excluded.duration_seconds,
        enabled_by       = excluded.enabled_by,
        updated_at       = now();
end;
$$;

revoke all on function public.set_disappearing_messages(uuid,text,int) from public, anon;
grant execute on function public.set_disappearing_messages(uuid,text,int) to authenticated;

-- 1e. Update mark_conversation_seen to set expires_at for after_seen mode
create or replace function public.mark_conversation_seen(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me      uuid;
  v_settings record;
begin
  v_me := auth.uid();
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  if not hoshino_private.is_conversation_member(p_conversation_id) then
    raise exception 'Not a member of this conversation' using errcode = '42501';
  end if;

  -- Fetch disappearing settings once
  select mode, duration_seconds
  into v_settings
  from public.conversation_disappearing_settings
  where conversation_id = p_conversation_id;

  update public.messages m
  set
    seen_at      = coalesce(m.seen_at, now()),
    delivered_at = coalesce(m.delivered_at, now()),
    -- Set expires_at only once, only for after_seen mode, only when first seen
    expires_at   = case
      when v_settings.mode = 'after_seen' and m.expires_at is null and m.seen_at is null
        then now() + (v_settings.duration_seconds || ' seconds')::interval
      else m.expires_at
    end
  where m.conversation_id = p_conversation_id
    and m.sender_id is distinct from v_me
    and m.seen_at is null;
end;
$$;

revoke all on function public.mark_conversation_seen(uuid) from public, anon;
grant execute on function public.mark_conversation_seen(uuid) to authenticated;

-- 1f. Cleanup function — deletes physically expired messages
create or replace function hoshino_private.delete_expired_messages()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.messages
  where expires_at is not null
    and expires_at <= now();
end;
$$;

revoke all on function hoshino_private.delete_expired_messages() from public, anon, authenticated;

-- 1g. Schedule cleanup via pg_cron if available (runs every minute)
-- Note: uses $outer$ tag to avoid a dollar-quote collision with the inner SQL string.
do $outer$
begin
  if exists (
    select 1 from pg_extension where extname = 'pg_cron'
  ) then
    perform cron.schedule(
      'hoshino-expire-messages',
      '* * * * *',
      'select hoshino_private.delete_expired_messages()'
    );
  end if;
end;
$outer$;

-- ═══════════════════════════════════════════════════════════════════════════
-- PART 2 — MESSAGE DELETION
-- ═══════════════════════════════════════════════════════════════════════════

-- 2a. Add soft-delete columns to messages
alter table public.messages
  add column if not exists deleted_at  timestamptz,
  add column if not exists deleted_by  uuid references auth.users(id) on delete set null;

-- 2b. Widen message_type constraint to include 'deleted'
alter table public.messages
  drop constraint if exists messages_payload_check;

alter table public.messages
  add constraint messages_payload_check check (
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
    or
    (
      message_type = 'deleted'
      and body is null
      and sticker_path is null
      and deleted_at is not null
    )
  );

-- 2c. Per-user message hide table (Delete for me)
create table if not exists public.message_user_deletions (
  message_id  uuid not null references public.messages(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  deleted_at  timestamptz not null default now(),
  primary key (message_id, user_id)
);

alter table public.message_user_deletions enable row level security;

drop policy if exists "Users can manage their own message deletions" on public.message_user_deletions;
create policy "Users can manage their own message deletions"
  on public.message_user_deletions for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert on public.message_user_deletions to authenticated;

create index if not exists idx_mud_user
  on public.message_user_deletions (user_id);

-- 2d. RPC: delete_message_for_me
create or replace function public.delete_message_for_me(p_message_id uuid)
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

  -- Verify the user is a member of the conversation this message belongs to
  if not exists (
    select 1 from public.messages m
    where m.id = p_message_id
      and hoshino_private.is_conversation_member(m.conversation_id)
  ) then
    raise exception 'Message not found or not accessible' using errcode = '42501';
  end if;

  insert into public.message_user_deletions (message_id, user_id)
  values (p_message_id, v_me)
  on conflict do nothing;
end;
$$;

revoke all on function public.delete_message_for_me(uuid) from public, anon;
grant execute on function public.delete_message_for_me(uuid) to authenticated;

-- 2e. RPC: delete_message_for_everyone (sender only, soft tombstone)
create or replace function public.delete_message_for_everyone(p_message_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid;
  v_msg record;
begin
  v_me := auth.uid();
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  select id, sender_id, conversation_id, message_type, deleted_at, expires_at
  into v_msg
  from public.messages
  where id = p_message_id;

  if not found then
    raise exception 'Message not found' using errcode = '42501';
  end if;

  -- Must be the original sender
  if v_msg.sender_id is distinct from v_me then
    raise exception 'You can only delete your own messages' using errcode = '42501';
  end if;

  -- Must be a conversation member
  if not hoshino_private.is_conversation_member(v_msg.conversation_id) then
    raise exception 'Not a member of this conversation' using errcode = '42501';
  end if;

  -- Already deleted
  if v_msg.message_type = 'deleted' or v_msg.deleted_at is not null then
    raise exception 'Message already deleted' using errcode = '22023';
  end if;

  -- Already expired
  if v_msg.expires_at is not null and v_msg.expires_at <= now() then
    raise exception 'Message has already expired' using errcode = '22023';
  end if;

  update public.messages
  set
    message_type  = 'deleted',
    body          = null,
    sticker_path  = null,
    deleted_at    = now(),
    deleted_by    = v_me,
    expires_at    = null
  where id = p_message_id;
end;
$$;

revoke all on function public.delete_message_for_everyone(uuid) from public, anon;
grant execute on function public.delete_message_for_everyone(uuid) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- PART 3 — CHAT LOCK (per-user conversation preference)
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.user_conversation_settings (
  user_id         uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  is_locked       boolean not null default false,
  updated_at      timestamptz not null default now(),
  primary key (user_id, conversation_id)
);

alter table public.user_conversation_settings enable row level security;

drop policy if exists "Users can manage their own conversation settings" on public.user_conversation_settings;
create policy "Users can manage their own conversation settings"
  on public.user_conversation_settings for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update on public.user_conversation_settings to authenticated;

-- RPC: set_chat_lock
create or replace function public.set_chat_lock(
  p_conversation_id uuid,
  p_locked          boolean
)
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

  insert into public.user_conversation_settings (user_id, conversation_id, is_locked, updated_at)
  values (v_me, p_conversation_id, p_locked, now())
  on conflict (user_id, conversation_id) do update
    set is_locked  = excluded.is_locked,
        updated_at = now();
end;
$$;

revoke all on function public.set_chat_lock(uuid,boolean) from public, anon;
grant execute on function public.set_chat_lock(uuid,boolean) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- PART 4 — REALTIME: publish new tables
-- ═══════════════════════════════════════════════════════════════════════════

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'conversation_disappearing_settings'
  ) then
    alter publication supabase_realtime add table public.conversation_disappearing_settings;
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'message_user_deletions'
  ) then
    alter publication supabase_realtime add table public.message_user_deletions;
  end if;
end;
$$;

commit;
