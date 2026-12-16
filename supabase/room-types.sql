-- PahariPath: room types (Family Suite, Deluxe Room …) for stays that have more than one kind of room.
-- Run once in Supabase → SQL Editor → Run. Safe to re-run.
--
-- A stay with NO rows here works exactly as before (one price per stay).
-- A stay WITH rooms: guests pick a room type + how many rooms, and the price comes from the room.
begin;

create table if not exists public.stay_rooms (
  id               bigint generated always as identity primary key,
  stay_id          bigint not null references public.stays(id) on delete cascade,
  name             text   not null check (char_length(name) between 2 and 60),
  price            int    not null check (price between 100 and 100000),   -- per room per night (season)
  offseason_price  int             check (offseason_price is null or offseason_price between 100 and 100000),
  offseason_months int[]  not null default '{}',                           -- 1 = Jan … 12 = Dec
  max_guests       int    not null default 2 check (max_guests between 1 and 20),   -- per room
  room_count       int    not null default 1 check (room_count between 1 and 50),   -- how many of this type
  description      text            check (description is null or char_length(description) <= 600),
  photos           text[] not null default '{}',
  sort             int    not null default 0,
  active           boolean not null default true,
  created_at       timestamptz not null default now()
);
create index if not exists stay_rooms_stay_idx on public.stay_rooms(stay_id);

alter table public.stay_rooms enable row level security;

-- Everyone can see active room types (prices are public anyway). Admin sees all.
drop policy if exists "anyone reads active rooms" on public.stay_rooms;
create policy "anyone reads active rooms" on public.stay_rooms
  for select to anon, authenticated using (active or public.is_admin());

-- Only admin adds/edits/removes rooms and prices (hosts can't set prices — same rule as stays).
drop policy if exists "admin manages rooms" on public.stay_rooms;
create policy "admin manages rooms" on public.stay_rooms
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Which room a booking is for. Null = whole stay (old bookings / stays without rooms).
alter table public.bookings add column if not exists room_id    bigint references public.stay_rooms(id) on delete set null;
alter table public.bookings add column if not exists room_name  text;
alter table public.bookings add column if not exists room_count int not null default 1;

commit;

-- Check: should return 0 rows the first time (table ready, no rooms yet).
select count(*) as room_types from public.stay_rooms;
