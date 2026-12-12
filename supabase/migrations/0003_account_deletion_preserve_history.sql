-- Hoshino Milestone: Account deletion with preserved, anonymized chat history
-- Run this migration AFTER 0002_direct_messaging.sql has been successfully applied.
-- It is additive/surgical: it does not delete existing conversations or messages.
-- A deleted participant becomes a NULL membership/sender row rendered as "Deleted account".

begin;

-- Fail clearly if the direct-messaging migration has not been applied.
do $$
begin
  if to_regclass('public.conversations') is null
     or to_regclass('public.conversation_members') is null
     or to_regclass('public.messages') is null then
    raise exception 'Hoshino direct-messaging tables are missing. Apply 0002_direct_messaging.sql before this migration.';
  end if;
end;
$$;

-- -------------------------------------------------------------------
-- 1. Keep a tombstone membership row when an auth user is deleted.
-- The old composite primary key cannot contain NULL user_id, so replace
-- it with a surrogate id and a partial unique index for active members.
-- -------------------------------------------------------------------

alter table public.conversation_members
  add column if not exists id uuid;

update public.conversation_members
set id = gen_random_uuid()
where id is null;

alter table public.conversation_members
  alter column id set default gen_random_uuid(),
  alter column id set not null;

alter table public.conversation_members
  drop constraint if exists conversation_members_pkey;

alter table public.conversation_members
  drop constraint if exists conversation_members_user_id_fkey;

alter table public.conversation_members
  alter column user_id drop not null;

alter table public.conversation_members
  add constraint conversation_members_pkey primary key (id);

alter table public.conversation_members
  add constraint conversation_members_user_id_fkey
  foreign key (user_id)
  references auth.users(id)
  on delete set null;

create unique index if not exists idx_conversation_members_active_unique
  on public.conversation_members (conversation_id, user_id)
  where user_id is not null;

-- -------------------------------------------------------------------
-- 2. Preserve messages and conversations when an account is deleted.
-- -------------------------------------------------------------------

alter table public.messages
  alter column sender_id drop not null;

alter table public.messages
  drop constraint if exists messages_sender_id_fkey;

alter table public.messages
  add constraint messages_sender_id_fkey
  foreign key (sender_id)
  references auth.users(id)
  on delete set null;

alter table public.conversations
  drop constraint if exists conversations_created_by_fkey;

alter table public.conversations
  add constraint conversations_created_by_fkey
  foreign key (created_by)
  references auth.users(id)
  on delete set null;

-- -------------------------------------------------------------------
-- 3. Anonymize the direct-pair key before the auth user is deleted.
-- This prevents the deleted user's UUID remaining inside direct_key.
-- The conversation itself and its messages remain available to the
-- surviving participant.
-- -------------------------------------------------------------------

create or replace function hoshino_private.anonymize_deleted_user_conversations()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.conversations c
  set direct_key = 'deleted:' || c.id::text
  where c.created_by = old.id
     or exists (
       select 1
       from public.conversation_members cm
       where cm.conversation_id = c.id
         and cm.user_id = old.id
     );

  return old;
end;
$$;

revoke all on function hoshino_private.anonymize_deleted_user_conversations() from public;
revoke all on function hoshino_private.anonymize_deleted_user_conversations() from anon;
revoke all on function hoshino_private.anonymize_deleted_user_conversations() from authenticated;

drop trigger if exists hoshino_anonymize_conversations_before_user_delete on auth.users;
create trigger hoshino_anonymize_conversations_before_user_delete
before delete on auth.users
for each row
execute function hoshino_private.anonymize_deleted_user_conversations();

-- -------------------------------------------------------------------
-- 4. Prevent sending new messages in an archived one-to-one chat.
-- A conversation is active only while it has exactly two non-deleted
-- membership rows. The existing membership helper remains unchanged.
-- -------------------------------------------------------------------

create or replace function hoshino_private.is_active_direct_conversation(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select count(*) = 2
  from public.conversation_members cm
  where cm.conversation_id = p_conversation_id
    and cm.user_id is not null;
$$;

revoke all on function hoshino_private.is_active_direct_conversation(uuid) from public;
revoke all on function hoshino_private.is_active_direct_conversation(uuid) from anon;
revoke all on function hoshino_private.is_active_direct_conversation(uuid) from authenticated;
grant usage on schema hoshino_private to authenticated;
grant execute on function hoshino_private.is_active_direct_conversation(uuid) to authenticated;

drop policy if exists "Members can insert messages" on public.messages;
create policy "Active members can insert messages"
  on public.messages for insert
  to authenticated
  with check (
    sender_id = auth.uid()
    and hoshino_private.is_conversation_member(conversation_id)
    and hoshino_private.is_active_direct_conversation(conversation_id)
  );

-- -------------------------------------------------------------------
-- 5. Allow surviving participants to mark preserved messages from a
-- deleted sender as delivered/seen. IS DISTINCT FROM treats NULL as a
-- different sender; ordinary <> would evaluate to NULL/false here.
-- -------------------------------------------------------------------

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
  set delivered_at = coalesce(m.delivered_at, now())
  where m.id = p_message_id
    and m.delivered_at is null
    and m.sender_id is distinct from v_me
    and hoshino_private.is_conversation_member(m.conversation_id);
end;
$$;

revoke all on function public.mark_message_delivered(uuid) from public;
revoke all on function public.mark_message_delivered(uuid) from anon;
grant execute on function public.mark_message_delivered(uuid) to authenticated;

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
    seen_at = coalesce(m.seen_at, now()),
    delivered_at = coalesce(m.delivered_at, now())
  where m.conversation_id = p_conversation_id
    and m.sender_id is distinct from v_me
    and m.seen_at is null;
end;
$$;

revoke all on function public.mark_conversation_seen(uuid) from public;
revoke all on function public.mark_conversation_seen(uuid) from anon;
grant execute on function public.mark_conversation_seen(uuid) to authenticated;

commit;

-- Expected deletion behavior:
-- * public.profiles row is removed by its existing ON DELETE CASCADE FK.
-- * public.contacts rows are removed by their existing profile FKs.
-- * conversation_members.user_id becomes NULL (the tombstone is retained).
-- * messages.sender_id becomes NULL (message content is retained).
-- * conversations.created_by becomes NULL and direct_key is anonymized.
-- * surviving participants can read old messages, but cannot send new ones
--   into a conversation with fewer than two active members.
