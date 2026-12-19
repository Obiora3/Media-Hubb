-- ═══════════════════════════════════════════════════════════════════
--  Migration 029 — Link MPOs, ROs and invoices to partners by ID
--  Run in Supabase SQL Editor (idempotent — safe to re-run).
--
--  Adds client_id (→ clients) to mpos, ros and invoices, fills it from the
--  existing name text, and keeps it filled on every insert/edit via
--  triggers. The text columns (client, agency) are left untouched.
--
--  Matching rules (case- and space-insensitive), first match wins:
--    1. MPO agency text = a registered Agency's name     → that agency
--    2. RO/invoice whose MPO is already linked           → the MPO's partner
--    3. client text = a Client or Agency partner's name  → that partner
--    4. client text = a brand under exactly one agency   → that agency
--  Two or more candidates at any rule = 'ambiguous' and is left unlinked
--  for a person to decide. Vendors are never matched.
--
--  The last statement prints a summary: total / linked / unlinked per table.
--  Re-check any time with:   select * from client_link_summary;
--  List what is unlinked:    select * from client_link_issues;
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. Columns ───────────────────────────────────────────────────────────────
alter table mpos     add column if not exists client_id uuid references clients on delete set null;
alter table ros      add column if not exists client_id uuid references clients on delete set null;
alter table invoices add column if not exists client_id uuid references clients on delete set null;
create index if not exists mpos_client_id_idx     on mpos (client_id);
create index if not exists ros_client_id_idx      on ros (client_id);
create index if not exists invoices_client_id_idx on invoices (client_id);

-- ── 2. Matcher ───────────────────────────────────────────────────────────────
-- Returns the matched partner (or null) and why: agency | name | brand |
-- ambiguous | no-match | empty.
create or replace function public.match_client_id(p_workspace uuid, p_agency text, p_client text)
returns table (client_id uuid, reason text)
language plpgsql stable
set search_path = public
as $$
declare
  v_agency text := lower(btrim(coalesce(p_agency, '')));
  v_client text := lower(btrim(coalesce(p_client, '')));
  v_ids    uuid[];
begin
  if v_agency = '' and v_client = '' then
    return query select null::uuid, 'empty'::text; return;
  end if;

  -- Rule 1: agency text names a registered agency
  if v_agency <> '' then
    select array_agg(c.id) into v_ids from clients c
    where c.workspace_id = p_workspace and c.type = 'Agency' and lower(btrim(c.name)) = v_agency;
    if cardinality(v_ids) = 1 then return query select v_ids[1], 'agency'::text; return; end if;
    if cardinality(v_ids) > 1 then return query select null::uuid, 'ambiguous'::text; return; end if;
  end if;

  if v_client <> '' then
    -- Rule 3: client text names a Client or Agency partner
    select array_agg(c.id) into v_ids from clients c
    where c.workspace_id = p_workspace and c.type in ('Client', 'Agency') and lower(btrim(c.name)) = v_client;
    if cardinality(v_ids) = 1 then return query select v_ids[1], 'name'::text; return; end if;
    if cardinality(v_ids) > 1 then return query select null::uuid, 'ambiguous'::text; return; end if;

    -- Rule 4: client text is a brand under exactly one agency
    select array_agg(distinct c.id) into v_ids from clients c
    cross join lateral jsonb_array_elements(case when jsonb_typeof(c.brands) = 'array' then c.brands else '[]'::jsonb end) b
    where c.workspace_id = p_workspace and c.type = 'Agency'
      and lower(btrim(coalesce(b->>'name', ''))) = v_client;
    if cardinality(v_ids) = 1 then return query select v_ids[1], 'brand'::text; return; end if;
    if cardinality(v_ids) > 1 then return query select null::uuid, 'ambiguous'::text; return; end if;
  end if;

  return query select null::uuid, 'no-match'::text;
end;
$$;

-- ── 3. Keep client_id filled on insert / edit ────────────────────────────────
-- Re-matches when the row is new and unlinked, or when its name text (or MPO
-- link) changed while client_id itself was not set explicitly. A client_id
-- set by hand is never overwritten unless the names change afterwards.
create or replace function public.mpos_set_client_id()
returns trigger language plpgsql set search_path = public as $$
begin
  if (tg_op = 'INSERT' and new.client_id is null)
     or (tg_op = 'UPDATE'
         and (new.client is distinct from old.client or new.agency is distinct from old.agency)
         and new.client_id is not distinct from old.client_id) then
    select m.client_id into new.client_id from match_client_id(new.workspace_id, new.agency, new.client) m;
  end if;
  return new;
end;
$$;

-- ROs and invoices: inherit from their MPO first, then match by name.
create or replace function public.ros_set_client_id()
returns trigger language plpgsql set search_path = public as $$
begin
  if (tg_op = 'INSERT' and new.client_id is null)
     or (tg_op = 'UPDATE'
         and (new.client is distinct from old.client or new.mpo_id is distinct from old.mpo_id)
         and new.client_id is not distinct from old.client_id) then
    new.client_id := null;
    if coalesce(new.mpo_id::text, '') <> '' then
      select p.client_id into new.client_id from mpos p
      where p.id::text = new.mpo_id::text and p.workspace_id = new.workspace_id;
    end if;
    if new.client_id is null then
      select m.client_id into new.client_id from match_client_id(new.workspace_id, '', new.client) m;
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.invoices_set_client_id()
returns trigger language plpgsql set search_path = public as $$
begin
  if (tg_op = 'INSERT' and new.client_id is null)
     or (tg_op = 'UPDATE'
         and (new.client is distinct from old.client or new.mpo_ref is distinct from old.mpo_ref)
         and new.client_id is not distinct from old.client_id) then
    new.client_id := null;
    if coalesce(new.mpo_ref::text, '') <> '' then
      select p.client_id into new.client_id from mpos p
      where p.id::text = new.mpo_ref::text and p.workspace_id = new.workspace_id;
    end if;
    if new.client_id is null then
      select m.client_id into new.client_id from match_client_id(new.workspace_id, '', new.client) m;
    end if;
  end if;
  return new;
end;
$$;

-- When an MPO gets linked, its still-unlinked ROs and invoices follow it.
create or replace function public.mpos_propagate_client_id()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.client_id is not null and new.client_id is distinct from old.client_id then
    update ros      set client_id = new.client_id where mpo_id::text  = new.id::text and client_id is null and workspace_id = new.workspace_id;
    update invoices set client_id = new.client_id where mpo_ref::text = new.id::text and client_id is null and workspace_id = new.workspace_id;
  end if;
  return null;
end;
$$;

drop trigger if exists mpos_set_client_id on mpos;
create trigger mpos_set_client_id before insert or update on mpos
  for each row execute function public.mpos_set_client_id();

drop trigger if exists ros_set_client_id on ros;
create trigger ros_set_client_id before insert or update on ros
  for each row execute function public.ros_set_client_id();

drop trigger if exists invoices_set_client_id on invoices;
create trigger invoices_set_client_id before insert or update on invoices
  for each row execute function public.invoices_set_client_id();

drop trigger if exists mpos_propagate_client_id on mpos;
create trigger mpos_propagate_client_id after update of client_id on mpos
  for each row execute function public.mpos_propagate_client_id();

-- ── 4. Backfill existing rows (only rows not linked yet) ─────────────────────
update mpos p set client_id = (select m.client_id from match_client_id(p.workspace_id, p.agency, p.client) m)
where p.client_id is null
  and exists (select 1 from match_client_id(p.workspace_id, p.agency, p.client) m where m.client_id is not null);

update ros r set client_id = p.client_id
from mpos p
where r.client_id is null and coalesce(r.mpo_id::text, '') <> '' and p.id::text = r.mpo_id::text
  and p.workspace_id = r.workspace_id and p.client_id is not null;
update ros r set client_id = (select m.client_id from match_client_id(r.workspace_id, '', r.client) m)
where r.client_id is null
  and exists (select 1 from match_client_id(r.workspace_id, '', r.client) m where m.client_id is not null);

update invoices i set client_id = p.client_id
from mpos p
where i.client_id is null and coalesce(i.mpo_ref::text, '') <> '' and p.id::text = i.mpo_ref::text
  and p.workspace_id = i.workspace_id and p.client_id is not null;
update invoices i set client_id = (select m.client_id from match_client_id(i.workspace_id, '', i.client) m)
where i.client_id is null
  and exists (select 1 from match_client_id(i.workspace_id, '', i.client) m where m.client_id is not null);

-- ── 5. Tracking views (respect RLS: each user sees only their workspace) ─────
create or replace view client_link_issues with (security_invoker = true) as
  select 'mpos'::text as table_name, p.id::text as row_id, p.workspace_id,
         p.campaign as label, p.client as client_text, p.agency as agency_text, m.reason
  from mpos p cross join lateral match_client_id(p.workspace_id, p.agency, p.client) m
  where p.client_id is null
  union all
  select 'ros', r.id::text, r.workspace_id, r.campaign, r.client, '', m.reason
  from ros r cross join lateral match_client_id(r.workspace_id, '', r.client) m
  where r.client_id is null
  union all
  select 'invoices', i.id::text, i.workspace_id, coalesce(nullif(i.mpo_ref::text, ''), 'invoice'), i.client, '', m.reason
  from invoices i cross join lateral match_client_id(i.workspace_id, '', i.client) m
  where i.client_id is null;

create or replace view client_link_summary with (security_invoker = true) as
  select 'mpos'::text as table_name, count(*) as total, count(client_id) as linked, count(*) - count(client_id) as unlinked from mpos
  union all
  select 'ros', count(*), count(client_id), count(*) - count(client_id) from ros
  union all
  select 'invoices', count(*), count(client_id), count(*) - count(client_id) from invoices;

notify pgrst, 'reload schema';

-- ── 6. Result: how many rows are linked ──────────────────────────────────────
select s.table_name, s.total, s.linked, s.unlinked,
       (select count(*) from client_link_issues i where i.table_name = s.table_name and i.reason = 'ambiguous') as ambiguous,
       (select count(*) from client_link_issues i where i.table_name = s.table_name and i.reason = 'no-match')  as no_match,
       (select count(*) from client_link_issues i where i.table_name = s.table_name and i.reason = 'empty')     as empty_name
from client_link_summary s;
