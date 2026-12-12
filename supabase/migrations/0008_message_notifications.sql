-- Message notifications trigger
create or replace function public.notify_message_recipients()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid;
begin
  for v_member in
    select cm.user_id
    from public.conversation_members cm
    where cm.conversation_id = new.conversation_id
      and cm.user_id <> new.sender_id
  loop
    insert into public.notifications (recipient_id, actor_id, type, related_id)
    values (v_member, new.sender_id, 'message', new.conversation_id);
  end loop;
  return new;
end;
$$;

drop trigger if exists on_message_created_notify on public.messages;
create trigger on_message_created_notify
  after insert on public.messages
  for each row execute procedure public.notify_message_recipients();

-- realtime already enabled for notifications
