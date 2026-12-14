-- Run once in Supabase → SQL editor (Dec 2026).
-- Records who brought each host application, from links like
-- paharipath.in/for-hosts?by=shiv  (field visits by the cofounder).
alter table public.partner_applications add column if not exists source text;
