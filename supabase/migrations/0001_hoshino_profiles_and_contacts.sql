-- Hoshino account foundation
-- Run this once in Supabase Dashboard -> SQL Editor.
-- Email addresses and passwords remain in Supabase Auth; the public profiles table does not expose them.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null,
  avatar_path text not null default '/avatars/penguin.jpg',
  mood text not null default 'Just exploring',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_username_format check (username ~ '^[a-z0-9_]{3,20}$')
);

create unique index if not exists profiles_username_lower_unique
  on public.profiles (lower(username));

create table if not exists public.contacts (
  user_id uuid not null references public.profiles(id) on delete cascade,
  contact_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, contact_id),
  constraint contacts_no_self check (user_id <> contact_id)
);

alter table public.profiles enable row level security;
alter table public.contacts enable row level security;

drop policy if exists "Authenticated users can discover public profiles" on public.profiles;
create policy "Authenticated users can discover public profiles"
  on public.profiles for select
  to authenticated
  using (true);

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
  on public.profiles for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "Users can read their own contacts" on public.contacts;
create policy "Users can read their own contacts"
  on public.contacts for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can add their own contacts" on public.contacts;
create policy "Users can add their own contacts"
  on public.contacts for insert
  to authenticated
  with check (auth.uid() = user_id and auth.uid() <> contact_id);

drop policy if exists "Users can remove their own contacts" on public.contacts;
create policy "Users can remove their own contacts"
  on public.contacts for delete
  to authenticated
  using (auth.uid() = user_id);

grant usage on schema public to authenticated;

grant select on public.profiles to authenticated;

grant update (username, avatar_path, mood)
on public.profiles to authenticated;

grant select, insert, delete
on public.contacts to authenticated;

create or replace function public.handle_new_hoshino_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  chosen_username text;
  chosen_avatar text;
  chosen_mood text;
begin
  chosen_username := lower(trim(coalesce(new.raw_user_meta_data ->> 'username', '')));

  if chosen_username !~ '^[a-z0-9_]{3,20}$' then
    chosen_username := 'star_' || substr(replace(new.id::text, '-', ''), 1, 12);
  end if;

  chosen_avatar := coalesce(new.raw_user_meta_data ->> 'avatar_path', '/avatars/penguin.jpg');
  if chosen_avatar !~ '^/(avatars|stickers/items)/[A-Za-z0-9._-]+$' then
    chosen_avatar := '/avatars/penguin.jpg';
  end if;

  chosen_mood := left(coalesce(new.raw_user_meta_data ->> 'mood', 'Just exploring'), 40);

  insert into public.profiles (id, username, avatar_path, mood)
  values (new.id, chosen_username, chosen_avatar, chosen_mood);

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_hoshino on auth.users;
create trigger on_auth_user_created_hoshino
  after insert on auth.users
  for each row execute procedure public.handle_new_hoshino_user();

create or replace function public.set_profile_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_hoshino_profile_updated_at on public.profiles;
create trigger set_hoshino_profile_updated_at
  before update on public.profiles
  for each row execute procedure public.set_profile_updated_at();
