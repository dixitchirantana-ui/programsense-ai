-- Run this in Supabase SQL Editor before enabling SUPABASE_* variables.
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  team_key text not null,
  title text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, team_key),
  unique (id, owner_id)
);

create table if not exists public.project_snapshots (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null,
  reporting_period text not null,
  intelligence jsonb,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  foreign key (project_id, owner_id) references public.projects(id, owner_id) on delete cascade
);
create index if not exists project_snapshots_owner_project_created_idx
  on public.project_snapshots (owner_id, project_id, created_at desc);

create table if not exists public.source_files (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null,
  filename text not null,
  object_path text not null unique,
  created_at timestamptz not null default now(),
  foreign key (project_id, owner_id) references public.projects(id, owner_id) on delete cascade
);

alter table public.projects enable row level security;
alter table public.project_snapshots enable row level security;
alter table public.source_files enable row level security;
create policy "Owners manage projects" on public.projects for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "Owners manage snapshots" on public.project_snapshots for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "Owners manage source file metadata" on public.source_files for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

insert into storage.buckets (id, name, public)
values ('programsense-source-files', 'programsense-source-files', false)
on conflict (id) do nothing;
create policy "Owners access own ProgramSense files" on storage.objects for all
using (bucket_id = 'programsense-source-files' and (storage.foldername(name))[1] = auth.uid()::text)
with check (bucket_id = 'programsense-source-files' and (storage.foldername(name))[1] = auth.uid()::text);
