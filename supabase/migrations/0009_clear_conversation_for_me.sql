-- Clear conversation for current user (per-user hide of all existing messages)
-- Additive migration. Run after 0008.
-- Reuses the existing message_user_deletions table (0005): one row per
-- (message_id, user_id). Inserting rows here only hides messages from the
-- caller's own view; the messages themselves are untouched for everyone else.
-- Messages sent after this runs have no deletion row and appear normally.

create or replace function public.clear_conversation_for_me(p_conversation_id uuid)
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

  -- Verify the user is a member of this conversation
  if not hoshino_private.is_conversation_member(p_conversation_id) then
    raise exception 'Not a member of this conversation' using errcode = '42501';
  end if;

  insert into public.message_user_deletions (message_id, user_id)
  select m.id, v_me
  from public.messages m
  where m.conversation_id = p_conversation_id
  on conflict do nothing;
end;
$$;

revoke all on function public.clear_conversation_for_me(uuid) from public, anon;
grant execute on function public.clear_conversation_for_me(uuid) to authenticated;
