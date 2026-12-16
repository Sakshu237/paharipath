-- PahariPath: photos / scans of signed PAPER host agreements (Dec 2026).
-- Run once in Supabase → SQL Editor → Run. Safe to re-run.
--
-- Admin only. Files live in the private host-verification bucket; this table
-- just remembers which file belongs to which stay. Hosts can never read it:
-- no host API touches this table and only admins have a read rule.
begin;

create table if not exists public.host_paper_agreements (
  id           bigint generated always as identity primary key,
  stay_id      bigint not null references public.stays(id) on delete cascade,
  file_ref     text   not null unique check (file_ref like 'host-verification/paper-%'),
  signed_on    date,
  note         text   check (note is null or char_length(note) <= 300),
  uploaded_by  text,
  uploaded_at  timestamptz not null default now()
);
create index if not exists host_paper_agreements_stay_idx on public.host_paper_agreements(stay_id);

alter table public.host_paper_agreements enable row level security;

drop policy if exists "admin reads paper agreements" on public.host_paper_agreements;
create policy "admin reads paper agreements" on public.host_paper_agreements
  for select to authenticated using (public.is_admin());

commit;

select count(*) as paper_copies from public.host_paper_agreements;
