-- Run once in Supabase Dashboard > SQL Editor.

create extension if not exists pgcrypto;

create table if not exists public.rooms (
  code        text primary key check (code ~ '^[A-Z0-9]{6,12}$'),
  live_text   text not null default '',
  locked      boolean not null default false,
  host_token  text not null,
  created_at  timestamptz not null default now()
);

create table if not exists public.clips (
  id         uuid primary key default gen_random_uuid(),
  room       text not null references public.rooms(code) on delete cascade,
  kind       text not null check (kind in ('text','image','file')),
  content    text,
  file_path  text,
  file_name  text,
  file_size  bigint,
  mime       text,
  created_at timestamptz not null default now()
);
create index if not exists clips_room_idx on public.clips(room, created_at desc);

alter table public.rooms enable row level security;
alter table public.clips enable row level security;

-- Column-level privileges: anon can never read host_token, can only edit live_text.
revoke all on public.rooms from anon, authenticated;
grant select (code, live_text, locked, created_at) on public.rooms to anon, authenticated;
grant update (live_text) on public.rooms to anon, authenticated;
grant select, insert, delete on public.clips to anon, authenticated;

drop policy if exists rooms_read on public.rooms;
create policy rooms_read on public.rooms for select using (true);
drop policy if exists rooms_write_text on public.rooms;
create policy rooms_write_text on public.rooms for update using (not locked) with check (not locked);

drop policy if exists clips_read on public.clips;
create policy clips_read on public.clips for select using (true);
drop policy if exists clips_insert on public.clips;
create policy clips_insert on public.clips for insert
  with check (exists (select 1 from public.rooms r where r.code = room and not r.locked));
drop policy if exists clips_delete on public.clips;
create policy clips_delete on public.clips for delete
  using (exists (select 1 from public.rooms r where r.code = room and not r.locked));

-- Room creation / locking go through functions so host_token stays secret.
create or replace function public.create_room(p_code text, p_token text)
returns void language sql security definer set search_path = public as $$
  insert into public.rooms(code, host_token) values (upper(p_code), p_token);
$$;

create or replace function public.set_room_lock(p_code text, p_token text, p_locked boolean)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update public.rooms set locked = p_locked where code = upper(p_code) and host_token = p_token;
  return found;
end $$;

grant execute on function public.create_room(text, text) to anon, authenticated;
grant execute on function public.set_room_lock(text, text, boolean) to anon, authenticated;

-- Realtime
alter publication supabase_realtime add table public.rooms;
alter publication supabase_realtime add table public.clips;
alter table public.rooms replica identity full;
alter table public.clips replica identity full;

-- Storage bucket: 50 MB per file, public read (paths are random UUIDs).
insert into storage.buckets (id, name, public, file_size_limit)
values ('clips', 'clips', true, 52428800)
on conflict (id) do update set file_size_limit = 52428800, public = true;

drop policy if exists clips_obj_insert on storage.objects;
create policy clips_obj_insert on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'clips');
drop policy if exists clips_obj_read on storage.objects;
create policy clips_obj_read on storage.objects for select to anon, authenticated
  using (bucket_id = 'clips');
drop policy if exists clips_obj_delete on storage.objects;
create policy clips_obj_delete on storage.objects for delete to anon, authenticated
  using (bucket_id = 'clips');

