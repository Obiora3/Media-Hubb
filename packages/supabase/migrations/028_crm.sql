-- ═══════════════════════════════════════════════════════════════════
--  Migration 028 — CRM: contacts, deals, activities + 'crm' permission
--  Run in Supabase SQL Editor (idempotent — safe to re-run).
--
--  All three tables hang off clients (partners). Read access is
--  workspace-wide; writes are limited to admin and manager. Deals and
--  activities are created now so later CRM steps (pipeline, tasks) need
--  no further schema change.
-- ═══════════════════════════════════════════════════════════════════

-- Workspace isolation uses my_workspace_id() from 002_rls_policies.sql, like
-- every other table in this project.

-- ── contacts ─────────────────────────────────────────────────────────────────
create table if not exists contacts (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  client_id    uuid not null references clients on delete cascade,
  name         text not null,
  role         text not null default '',
  email        text not null default '',
  phone        text not null default '',
  is_primary   boolean not null default false,
  notes        text not null default '',
  created_by   uuid references profiles on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists contacts_workspace_idx on contacts (workspace_id);
create index if not exists contacts_client_idx    on contacts (client_id);

-- ── deals ────────────────────────────────────────────────────────────────────
create table if not exists deals (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null references workspaces on delete cascade,
  client_id      uuid not null references clients on delete cascade,
  contact_id     uuid references contacts on delete set null,
  title          text not null,
  brand          text not null default '',
  value          numeric(18,4) not null default 0,
  currency       text not null default 'NGN'
                   check (currency in ('NGN', 'USD', 'GBP', 'EUR', 'GHS', 'KES')),
  stage          text not null default 'lead'
                   check (stage in ('lead', 'qualified', 'proposal', 'negotiation', 'won', 'lost')),
  probability    integer not null default 10 check (probability between 0 and 100),
  expected_close date,
  owner_id       uuid references profiles on delete set null,
  mpo_id         uuid references mpos on delete set null,
  lost_reason    text not null default '',
  notes          text not null default '',
  created_at     timestamptz not null default now()
);
create index if not exists deals_workspace_idx on deals (workspace_id);
create index if not exists deals_client_idx    on deals (client_id);

-- ── activities ───────────────────────────────────────────────────────────────
create table if not exists activities (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  client_id    uuid references clients  on delete cascade,
  deal_id      uuid references deals    on delete cascade,
  contact_id   uuid references contacts on delete set null,
  type         text not null default 'note'
                 check (type in ('call', 'meeting', 'email', 'note', 'task')),
  subject      text not null default '',
  notes        text not null default '',
  due_at       timestamptz,
  done_at      timestamptz,
  owner_id     uuid references profiles on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists activities_workspace_idx on activities (workspace_id);
create index if not exists activities_client_idx    on activities (client_id);
create index if not exists activities_deal_idx      on activities (deal_id);

-- ── Row level security ───────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['contacts', 'deals', 'activities'] loop
    execute format('alter table %I enable row level security', t);

    execute format('drop policy if exists "%s: read own workspace" on %I', t, t);
    execute format($p$create policy "%s: read own workspace" on %I for select
                      using (workspace_id = public.my_workspace_id())$p$, t, t);

    execute format('drop policy if exists "%s: insert admin or manager" on %I', t, t);
    execute format($p$create policy "%s: insert admin or manager" on %I for insert
                      with check (workspace_id = public.my_workspace_id()
                        and exists (select 1 from public.profiles where id = auth.uid() and role in ('admin','manager')))$p$, t, t);

    execute format('drop policy if exists "%s: update admin or manager" on %I', t, t);
    execute format($p$create policy "%s: update admin or manager" on %I for update
                      using (workspace_id = public.my_workspace_id()
                        and exists (select 1 from public.profiles where id = auth.uid() and role in ('admin','manager')))
                      with check (workspace_id = public.my_workspace_id())$p$, t, t);

    execute format('drop policy if exists "%s: delete admin or manager" on %I', t, t);
    execute format($p$create policy "%s: delete admin or manager" on %I for delete
                      using (workspace_id = public.my_workspace_id()
                        and exists (select 1 from public.profiles where id = auth.uid() and role in ('admin','manager')))$p$, t, t);
  end loop;
end $$;

-- ── Realtime (useSupabaseTable subscribes to row changes) ───────────────────
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['contacts', 'deals', 'activities'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
      ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- ── 'crm' permission ─────────────────────────────────────────────────────────
-- Same lists as migration 025, plus 'crm' for admin, manager and viewer.
-- Keep in sync with ROLE_PERMISSIONS in packages/web/src/App.tsx and
-- packages/web/src/hooks/useAuth.ts.
create or replace function public.role_permissions(v_role text)
returns text[]
language sql
immutable
as $$
  select case v_role
    when 'admin' then array[
      'dashboard','mpo','clients','crm','finance','budgets','revenue-target','reports','calendar',
      'analytics','reminders','users','audit','invoice-wf','settings','dataviz','feed',
      'production','portal'
    ]::text[]
    when 'manager' then array[
      'dashboard','mpo','clients','crm','finance','budgets','revenue-target','reports','calendar',
      'analytics','reminders','audit','invoice-wf','feed'
    ]::text[]
    when 'viewer' then array[
      'dashboard','mpo','clients','crm','revenue-target','calendar','feed'
    ]::text[]
    when 'client' then array[
      'dashboard','revenue-target'
    ]::text[]
    else array['dashboard','mpo','clients','crm','revenue-target','calendar','feed']::text[]
  end;
$$;

-- Backfill existing users (the enforce_role_permissions trigger recomputes too).
update public.profiles
set permissions = public.role_permissions(role)
where role in ('admin', 'manager', 'viewer', 'client');

-- Make the API see the new tables straight away.
notify pgrst, 'reload schema';
