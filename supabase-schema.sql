-- Run this in Supabase SQL Editor before enabling SUPABASE_* variables.
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  team_key text not null,
  title text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, team_key)
);
create unique index if not exists projects_id_owner_idx on public.projects(id, owner_id);

create table if not exists public.project_snapshots (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null,
  reporting_period text not null,
  intelligence jsonb,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  constraint project_snapshots_project_owner_fkey
    foreign key (project_id, owner_id) references public.projects(id, owner_id) on delete cascade
);
-- Upgrade tables left behind by an earlier/partial schema run.
alter table public.project_snapshots add column if not exists intelligence jsonb;
alter table public.project_snapshots add column if not exists summary jsonb;
update public.project_snapshots s
set summary = jsonb_build_object(
  'projectTitle', p.title,
  'openFlags', (select count(*) from jsonb_array_elements(coalesce(s.payload->'reviewFlags', '[]'::jsonb)) f where f->>'status' = 'Open'),
  'approved', coalesce((s.payload#>>'{humanHandoff,approved}')::boolean, false),
  'citationCoverage', nullif(s.payload#>>'{latestRun,citationCoverage}', '')::numeric,
  'netAnnualBenefit', nullif(s.payload#>>'{pilotMetrics,roi,netAnnualBenefit}', '')::numeric
)
from public.projects p
where s.project_id = p.id and s.owner_id = p.owner_id and s.summary is null;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.project_snapshots'::regclass
      and conname = 'project_snapshots_project_owner_fkey'
  ) then
    alter table public.project_snapshots drop constraint if exists project_snapshots_project_id_fkey;
    alter table public.project_snapshots
      add constraint project_snapshots_project_owner_fkey
      foreign key (project_id, owner_id) references public.projects(id, owner_id) on delete cascade;
  end if;
end $$;

create table if not exists public.report_versions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_by uuid not null references auth.users(id),
  version integer not null,
  title text not null,
  reporting_period text not null,
  report_html text not null,
  approved_at timestamptz,
  approved_by text,
  created_at timestamptz not null default now(),
  unique (project_id, version),
  constraint report_versions_project_owner_fkey foreign key (project_id, owner_id)
    references public.projects(id, owner_id) on delete cascade
);
create unique index if not exists report_versions_id_owner_idx on public.report_versions(id, owner_id);
create index if not exists report_versions_project_created_idx on public.report_versions(project_id, created_at desc);

create table if not exists public.report_shares (
  report_id uuid not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  access_level text not null default 'viewer' check (access_level = 'viewer'),
  created_at timestamptz not null default now(),
  primary key (report_id, recipient_id),
  constraint report_shares_report_owner_fkey foreign key (report_id, owner_id)
    references public.report_versions(id, owner_id) on delete cascade
);
create index if not exists report_shares_recipient_idx on public.report_shares(recipient_id, created_at desc);

create or replace function public.create_report_version(
  p_project_id uuid,
  p_reporting_period text,
  p_title text,
  p_report_html text,
  p_approved_at timestamptz,
  p_approved_by text
) returns setof public.report_versions
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_version integer;
  v_report public.report_versions;
begin
  select owner_id into v_owner from public.projects where id = p_project_id for update;
  if v_owner is distinct from auth.uid() then
    raise exception 'Project not found or not owned by the signed-in user';
  end if;
  select coalesce(max(version), 0) + 1 into v_version from public.report_versions where project_id = p_project_id;
  insert into public.report_versions (
    project_id, owner_id, created_by, version, title, reporting_period, report_html, approved_at, approved_by
  ) values (
    p_project_id, v_owner, auth.uid(), v_version, p_title, p_reporting_period, p_report_html, p_approved_at, p_approved_by
  ) returning * into v_report;
  return next v_report;
end;
$$;

create or replace function public.share_report_by_email(p_report_id uuid, p_recipient_email text)
returns uuid
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_owner uuid;
  v_recipient uuid;
begin
  select owner_id into v_owner from public.report_versions where id = p_report_id;
  if v_owner is distinct from auth.uid() then
    raise exception 'Only the report owner can share this report';
  end if;
  select id into v_recipient from auth.users where lower(email) = lower(trim(p_recipient_email)) limit 1;
  if v_recipient is null then
    raise exception 'No account exists for that email. The recipient must sign up first.';
  end if;
  if v_recipient = auth.uid() then
    raise exception 'Choose another account to share this report with';
  end if;
  insert into public.report_shares (report_id, owner_id, recipient_id, access_level)
  values (p_report_id, v_owner, v_recipient, 'viewer')
  on conflict (report_id, recipient_id) do nothing;
  return v_recipient;
end;
$$;
create index if not exists project_snapshots_owner_project_created_idx
  on public.project_snapshots (owner_id, project_id, created_at desc);

create table if not exists public.source_files (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null,
  filename text not null,
  object_path text not null unique,
  created_at timestamptz not null default now(),
  constraint source_files_project_owner_fkey
    foreign key (project_id, owner_id) references public.projects(id, owner_id) on delete cascade
);
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.source_files'::regclass
      and conname = 'source_files_project_owner_fkey'
  ) then
    alter table public.source_files drop constraint if exists source_files_project_id_fkey;
    alter table public.source_files
      add constraint source_files_project_owner_fkey
      foreign key (project_id, owner_id) references public.projects(id, owner_id) on delete cascade;
  end if;
end $$;

alter table public.projects enable row level security;
alter table public.project_snapshots enable row level security;
alter table public.source_files enable row level security;
alter table public.report_versions enable row level security;
alter table public.report_shares enable row level security;
grant usage on schema public to authenticated;
grant select, insert, update on public.projects to authenticated;
grant select, insert on public.project_snapshots to authenticated;
grant insert on public.source_files to authenticated;
grant select, insert on public.report_versions to authenticated;
grant select on public.report_shares to authenticated;
revoke all on function public.create_report_version(uuid, text, text, text, timestamptz, text) from public;
grant execute on function public.create_report_version(uuid, text, text, text, timestamptz, text) to authenticated;
revoke all on function public.share_report_by_email(uuid, text) from public;
grant execute on function public.share_report_by_email(uuid, text) to authenticated;
drop policy if exists "Owners manage projects" on public.projects;
create policy "Owners manage projects" on public.projects for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
drop policy if exists "Owners manage snapshots" on public.project_snapshots;
create policy "Owners manage snapshots" on public.project_snapshots for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
drop policy if exists "Owners manage source file metadata" on public.source_files;
create policy "Owners manage source file metadata" on public.source_files for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
drop policy if exists "Owners and recipients can read report versions" on public.report_versions;
create policy "Owners and recipients can read report versions" on public.report_versions for select
  using (auth.uid() = owner_id or exists (
    select 1 from public.report_shares rs where rs.report_id = id and rs.recipient_id = auth.uid()
  ));
drop policy if exists "Owners create report versions" on public.report_versions;
create policy "Owners create report versions" on public.report_versions for insert with check (auth.uid() = owner_id and auth.uid() = created_by);
drop policy if exists "Owners and recipients can read report shares" on public.report_shares;
create policy "Owners and recipients can read report shares" on public.report_shares for select
  using (auth.uid() = owner_id or auth.uid() = recipient_id);

insert into storage.buckets (id, name, public)
values ('programsense-source-files', 'programsense-source-files', false)
on conflict (id) do nothing;
drop policy if exists "Owners access own ProgramSense files" on storage.objects;
create policy "Owners access own ProgramSense files" on storage.objects for all
using (bucket_id = 'programsense-source-files' and (storage.foldername(name))[1] = auth.uid()::text)
with check (bucket_id = 'programsense-source-files' and (storage.foldername(name))[1] = auth.uid()::text);
