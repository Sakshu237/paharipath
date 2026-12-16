-- PahariPath: signed host partner agreements (Dec 2026).
-- Run once in Supabase → SQL Editor → Run. Safe to re-run.
--
-- When a host accepts the agreement in Setup, the server saves a frozen copy of
-- everything that fills the agreement (owner, homestay, rooms, rates, founding
-- status) plus the typed signature, time and IP. Only the server (service role)
-- writes here; hosts read their own copy through /api/bookings (host-agreement-copy).
begin;

create table if not exists public.host_agreements (
  id            bigint generated always as identity primary key,
  agreement_no  text   not null unique,
  stay_id       bigint not null unique references public.stays(id) on delete cascade,
  host_email    text   not null,
  version       text   not null default '2026-12-13',
  details       jsonb  not null default '{}'::jsonb,
  signed_name   text   not null check (char_length(signed_name) between 3 and 100),
  signed_at     timestamptz not null default now(),
  signed_ip     text,
  user_agent    text,
  created_at    timestamptz not null default now()
);
create index if not exists host_agreements_email_idx on public.host_agreements(host_email);

alter table public.host_agreements enable row level security;

-- No browser access except admin reading. All writes go through the server.
drop policy if exists "admin reads agreements" on public.host_agreements;
create policy "admin reads agreements" on public.host_agreements
  for select to authenticated using (public.is_admin());

commit;

select count(*) as signed_agreements from public.host_agreements;
