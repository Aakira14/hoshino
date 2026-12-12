-- Hoshino Migration 0006: System messages + expiry fallback
-- Run AFTER 0005 has been successfully applied.
-- Additive only — never modifies previously applied migrations.
--
-- What this adds:
--   1. 'system' message type for in-chat setting-change notices.
--   2. Trigger that inserts a system notice when disappearing settings change.
--   3. run_expiry_cleanup() RPC as a pg_cron-independent fallback for
--      Supabase Edge Function / Supabase Cron scheduling.

begin;

-- ═══════════════════════════════════════════════════════════════════════════
-- PART 1 — Fail fast if 0005 has not been applied
-- ═══════════════════════════════════════════════════════════════════════════

do $$
begin
  if to_regclass('public.conversation_disappearing_settings') is null then
    raise exception
      'conversation_disappearing_settings is missing. Apply 0005_disappearing_delete_lock.sql first.';
  end if;
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- PART 2 — Widen messages_payload_check to allow 'system' type
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.messages
  drop constraint if exists messages_payload_check;

alter table public.messages
  add constraint messages_payload_check check (
    -- Plain text message
    (
      message_type = 'text'
      and body is not null
      and length(trim(body)) > 0
      and length(body) <= 4000
      and sticker_path is null
    )
    or
    -- Sticker message (path-whitelist enforced)
    (
      message_type = 'sticker'
      and body is null
      and sticker_path is not null
      and sticker_path ~ '^/(stickers/items|avatars)/[A-Za-z0-9._-]+$'
      and sticker_path not like '%/..'
      and sticker_path not like '%/.'
    )
    or
    -- Soft-deleted tombstone (body/sticker cleared by delete_message_for_everyone RPC)
    (
      message_type = 'deleted'
      and body is null
      and sticker_path is null
      and deleted_at is not null
    )
    or
    -- System notice (inserted only by SECURITY DEFINER trigger, never by clients)
    (
      message_type = 'system'
      and body is not null
      and length(trim(body)) > 0
      and length(body) <= 500
      and sticker_path is null
    )
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- PART 3 — Trigger: insert system notice when disappearing settings change
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function hoshino_private.notify_disappearing_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_notice     text;
  v_duration   text;
begin
  -- Build a human-readable duration string
  if new.duration_seconds < 3600 then
    v_duration := (new.duration_seconds / 60)::int::text || ' minute';
    if (new.duration_seconds / 60)::int <> 1 then v_duration := v_duration || 's'; end if;
  elsif new.duration_seconds < 86400 then
    v_duration := (new.duration_seconds / 3600)::int::text || ' hour';
    if (new.duration_seconds / 3600)::int <> 1 then v_duration := v_duration || 's'; end if;
  else
    v_duration := (new.duration_seconds / 86400)::int::text || ' day';
    if (new.duration_seconds / 86400)::int <> 1 then v_duration := v_duration || 's'; end if;
  end if;

  if new.mode = 'off' then
    v_notice := '⏱ Disappearing messages turned off. New messages will be kept permanently.';
  elsif new.mode = 'after_send' then
    v_notice := '⏱ Disappearing messages on — messages delete ' || v_duration || ' after sending.';
  elsif new.mode = 'after_seen' then
    v_notice := '⏱ Disappearing messages on — messages delete ' || v_duration || ' after first seen.';
  else
    v_notice := '⏱ Disappearing message settings changed.';
  end if;

  -- Insert as a system message (sender_id NULL = no user attribution)
  insert into public.messages (
    conversation_id,
    sender_id,
    message_type,
    body
  ) values (
    new.conversation_id,
    null,
    'system',
    v_notice
  );

  return new;
end;
$$;

-- Only the postgres role (trigger owner) may execute this function.
-- No client can call it directly — triggers are not callable via RPC.
revoke all on function hoshino_private.notify_disappearing_change()
  from public, anon, authenticated;

drop trigger if exists hoshino_disappearing_change_notice
  on public.conversation_disappearing_settings;

create trigger hoshino_disappearing_change_notice
  after insert or update on public.conversation_disappearing_settings
  for each row execute function hoshino_private.notify_disappearing_change();

-- ═══════════════════════════════════════════════════════════════════════════
-- PART 4 — Expiry fallback RPC for Edge Function / Supabase Cron
-- ═══════════════════════════════════════════════════════════════════════════
-- Calling convention:
--   From a Supabase Edge Function using the service-role key:
--     await supabase.rpc('run_expiry_cleanup')
--   Or via Supabase Cron (Dashboard → Database → Cron Jobs):
--     select public.run_expiry_cleanup();
--
-- No GRANT to authenticated or anon — only the postgres / service role
-- can invoke this. The SECURITY DEFINER owner is the postgres superuser.

create or replace function public.run_expiry_cleanup()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Reuse the private cleanup function already defined in 0005
  perform hoshino_private.delete_expired_messages();
end;
$$;

-- Revoke from all client roles — only called by scheduled service-role jobs
revoke all on function public.run_expiry_cleanup()
  from public, anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- PART 5 — Realtime: publish messages table (already done in 0002,
--           but guard against missing publication for system messages)
-- ═══════════════════════════════════════════════════════════════════════════
-- System messages are INSERT events on public.messages.
-- The existing supabase_realtime publication on messages covers them.
-- No additional publication change needed.

commit;
