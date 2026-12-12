-- Hoshino Milestone 5: Bulk delivery acknowledgement RPC

begin;

-- No direct UPDATE permission is granted to authenticated users.
-- The SECURITY DEFINER RPC handles updates securely.

create or replace function public.mark_conversation_delivered(
  p_conversation_id uuid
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
    raise exception 'Not authenticated'
      using errcode = '28000';
  end if;

  if not hoshino_private.is_conversation_member(p_conversation_id) then
    raise exception 'Not a member of this conversation'
      using errcode = '42501';
  end if;

  update public.messages m
  set delivered_at = coalesce(m.delivered_at, now())
  where m.conversation_id = p_conversation_id
    and m.delivered_at is null
    and m.sender_id is distinct from v_me;

end;
$$;

revoke all on function
  public.mark_conversation_delivered(uuid)
from public;

revoke all on function
  public.mark_conversation_delivered(uuid)
from anon;

grant execute on function
  public.mark_conversation_delivered(uuid)
to authenticated;

commit;
