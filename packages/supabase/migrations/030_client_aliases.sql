-- ═══════════════════════════════════════════════════════════════════
--  Migration 030 — Partner name aliases + looser name matching
--  Run AFTER 029_client_links.sql, in the Supabase SQL Editor.
--  Idempotent — safe to re-run.
--
--  1. client_aliases: extra spellings that mean a partner, e.g.
--     "Algorithm/QvtMedia" → Algorithm Media. Used by match_client_id for
--     agency and client names, so future MPOs with these spellings link too.
--  2. Name matching now ignores spaces and punctuation as well as case
--     ("MediaReach" = "MEDIA REACH"). A row that names an agency we cannot
--     match is no longer linked to another agency through its brand.
--  3. Registers 4 agencies that existed only as MPO text, with the brands
--     seen on their MPOs.
--  4. ROs and invoices that belong to an MPO now always follow that MPO.
--  5. Links rows that are still unlinked and prints the new counts.
--
--  Decisions recorded here (2026-12-19):
--    Algorithm/QvtMedia, Algorithm/QVT Media → Algorithm Media
--    All Seasons Zenith, All Season Zenith   → ALL SEAZONS ZENITH
--    PHD MEDIA                               → PHD
--    MediaReach                              → MEDIA REACH
--    Universal Mccan / MCCAN                 → Universal McCann (new)
--    Media Perspectives, Brand Eye, Scout Media → new agencies
--  Deliberately NOT mapped (left for a person to decide):
--    MediaFuse Dentsu / Media Fuse / MediaFuse, SHUTTABOX/MAXI
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. Alias table ───────────────────────────────────────────────────────────
create table if not exists client_aliases (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  client_id    uuid not null references clients on delete cascade,
  alias        text not null,
  created_at   timestamptz not null default now()
);

-- Compact form used for all name comparisons: lower-case letters and digits only.
create or replace function public.name_key(p text)
returns text language sql immutable as $$
  select regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]', '', 'g')
$$;

create unique index if not exists client_aliases_key_idx on client_aliases (workspace_id, public.name_key(alias));
create index if not exists client_aliases_client_idx on client_aliases (client_id);

alter table client_aliases enable row level security;
drop policy if exists "client_aliases: read own workspace" on client_aliases;
create policy "client_aliases: read own workspace" on client_aliases for select
  using (workspace_id = public.my_workspace_id());
drop policy if exists "client_aliases: write admin or manager" on client_aliases;
create policy "client_aliases: write admin or manager" on client_aliases for all
  using (workspace_id = public.my_workspace_id()
         and exists (select 1 from public.profiles where id = auth.uid() and role in ('admin','manager')))
  with check (workspace_id = public.my_workspace_id());

-- ── 2. Matcher: compact names + aliases ──────────────────────────────────────
-- Same rules and return values as 029; a partner now matches by its name OR
-- any of its aliases, compared with name_key().
create or replace function public.match_client_id(p_workspace uuid, p_agency text, p_client text)
returns table (client_id uuid, reason text)
language plpgsql stable
set search_path = public
as $$
declare
  v_agency text := name_key(p_agency);
  v_client text := name_key(p_client);
  v_ids    uuid[];
begin
  if v_agency = '' and v_client = '' then
    return query select null::uuid, 'empty'::text; return;
  end if;

  -- Rule 1: agency text names a registered agency (by name or alias)
  if v_agency <> '' then
    select array_agg(distinct c.id) into v_ids from clients c
    where c.workspace_id = p_workspace and c.type = 'Agency'
      and (name_key(c.name) = v_agency
           or exists (select 1 from client_aliases a where a.client_id = c.id and name_key(a.alias) = v_agency));
    if cardinality(v_ids) = 1 then return query select v_ids[1], 'agency'::text; return; end if;
    if cardinality(v_ids) > 1 then return query select null::uuid, 'ambiguous'::text; return; end if;
  end if;

  if v_client <> '' then
    -- Rule 3: client text names a Client or Agency partner (by name or alias)
    select array_agg(distinct c.id) into v_ids from clients c
    where c.workspace_id = p_workspace and c.type in ('Client', 'Agency')
      and (name_key(c.name) = v_client
           or exists (select 1 from client_aliases a where a.client_id = c.id and name_key(a.alias) = v_client));
    if cardinality(v_ids) = 1 then return query select v_ids[1], 'name'::text; return; end if;
    if cardinality(v_ids) > 1 then return query select null::uuid, 'ambiguous'::text; return; end if;

    -- Rule 4: client text is a brand under exactly one agency. Skipped when the
    -- row names an agency we could not match: linking it to a different agency
    -- just because that agency lists the brand would override the row's own
    -- agency (e.g. a "MediaFuse" MPO for a brand MEDIA REACH also handles).
    if v_agency <> '' then
      return query select null::uuid, 'no-match'::text; return;
    end if;
    select array_agg(distinct c.id) into v_ids from clients c
    cross join lateral jsonb_array_elements(case when jsonb_typeof(c.brands) = 'array' then c.brands else '[]'::jsonb end) b
    where c.workspace_id = p_workspace and c.type = 'Agency'
      and name_key(b->>'name') = v_client;
    if cardinality(v_ids) = 1 then return query select v_ids[1], 'brand'::text; return; end if;
    if cardinality(v_ids) > 1 then return query select null::uuid, 'ambiguous'::text; return; end if;
  end if;

  return query select null::uuid, 'no-match'::text;
end;
$$;

-- ── 2b. ROs / invoices follow their MPO ──────────────────────────────────────
-- A row that belongs to an existing MPO takes that MPO's partner — or stays
-- unlinked with it — and is never matched by name on its own. Only ROs and
-- invoices without an MPO are matched by name. (029 fell back to name
-- matching, which could link an RO differently from its MPO.)
create or replace function public.ros_set_client_id()
returns trigger language plpgsql set search_path = public as $$
declare v_has_mpo boolean := false;
begin
  if (tg_op = 'INSERT' and new.client_id is null)
     or (tg_op = 'UPDATE'
         and (new.client is distinct from old.client or new.mpo_id is distinct from old.mpo_id)
         and new.client_id is not distinct from old.client_id) then
    new.client_id := null;
    if coalesce(new.mpo_id::text, '') <> '' then
      select true, p.client_id into v_has_mpo, new.client_id from mpos p
      where p.id::text = new.mpo_id::text and p.workspace_id = new.workspace_id;
    end if;
    if not coalesce(v_has_mpo, false) then
      select m.client_id into new.client_id from match_client_id(new.workspace_id, '', new.client) m;
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.invoices_set_client_id()
returns trigger language plpgsql set search_path = public as $$
declare v_has_mpo boolean := false;
begin
  if (tg_op = 'INSERT' and new.client_id is null)
     or (tg_op = 'UPDATE'
         and (new.client is distinct from old.client or new.mpo_ref is distinct from old.mpo_ref)
         and new.client_id is not distinct from old.client_id) then
    new.client_id := null;
    if coalesce(new.mpo_ref::text, '') <> '' then
      select true, p.client_id into v_has_mpo, new.client_id from mpos p
      where p.id::text = new.mpo_ref::text and p.workspace_id = new.workspace_id;
    end if;
    if not coalesce(v_has_mpo, false) then
      select m.client_id into new.client_id from match_client_id(new.workspace_id, '', new.client) m;
    end if;
  end if;
  return new;
end;
$$;

-- Issues view: ROs / invoices with an MPO report their MPO's reason.
create or replace view client_link_issues with (security_invoker = true) as
  select 'mpos'::text as table_name, p.id::text as row_id, p.workspace_id,
         p.campaign as label, p.client as client_text, p.agency as agency_text, m.reason
  from mpos p cross join lateral match_client_id(p.workspace_id, p.agency, p.client) m
  where p.client_id is null
  union all
  select 'ros', r.id::text, r.workspace_id, r.campaign, r.client, coalesce(p.agency, ''), m.reason
  from ros r
  left join mpos p on p.id::text = r.mpo_id::text and p.workspace_id = r.workspace_id
  cross join lateral match_client_id(r.workspace_id, coalesce(p.agency, ''), coalesce(p.client, r.client)) m
  where r.client_id is null
  union all
  select 'invoices', i.id::text, i.workspace_id, coalesce(nullif(i.mpo_ref::text, ''), 'invoice'), i.client, coalesce(p.agency, ''), m.reason
  from invoices i
  left join mpos p on p.id::text = i.mpo_ref::text and p.workspace_id = i.workspace_id
  cross join lateral match_client_id(i.workspace_id, coalesce(p.agency, ''), coalesce(p.client, i.client)) m
  where i.client_id is null;

-- ── 3. Register missing agencies (once per workspace whose MPOs use them) ────
-- Brands come from the client names on that agency's MPOs, de-duplicated.
with wanted(name, alias_key) as (values
  ('Universal McCann',   'universalmccan'),
  ('Media Perspectives', 'mediaperspectives'),
  ('Brand Eye',          'brandeye'),
  ('Scout Media',        'scoutmedia')
),
per_ws as (
  select p.workspace_id, w.name,
         (select jsonb_agg(jsonb_build_object('name', b.brand, 'industry', '', 'contact', '', 'email', '') order by b.brand)
          from (select min(btrim(p2.client)) as brand from mpos p2
                where p2.workspace_id = p.workspace_id and name_key(p2.agency) = w.alias_key and btrim(p2.client) <> ''
                group by name_key(p2.client)) b) as brands
  from mpos p join wanted w on name_key(p.agency) = w.alias_key
  group by p.workspace_id, w.name, w.alias_key
)
insert into clients (workspace_id, name, type, industry, status, brands)
select ws.workspace_id, ws.name, 'Agency', 'Media', 'active', coalesce(ws.brands, '[]'::jsonb)
from per_ws ws
where not exists (select 1 from clients c where c.workspace_id = ws.workspace_id and name_key(c.name) = name_key(ws.name));

-- ── 4. Aliases for the agreed spellings ──────────────────────────────────────
insert into client_aliases (workspace_id, client_id, alias)
select c.workspace_id, c.id, v.alias
from (values
  ('Algorithm Media',    'Algorithm/QvtMedia'),
  ('Algorithm Media',    'Algorithm/QVT Media'),
  ('ALL SEAZONS ZENITH', 'All Seasons Zenith'),
  ('ALL SEAZONS ZENITH', 'All Season Zenith'),
  ('PHD',                'PHD MEDIA'),
  ('MEDIA REACH',        'MediaReach'),
  ('Universal McCann',   'Universal Mccan')
) as v(partner, alias)
join clients c on c.type = 'Agency' and name_key(c.name) = name_key(v.partner)
on conflict (workspace_id, (public.name_key(alias))) do nothing;

-- ── 5. Link rows that are still unlinked ─────────────────────────────────────
-- Linking an MPO also links its unlinked ROs/invoices (trigger from 029).
update mpos p set client_id = (select m.client_id from match_client_id(p.workspace_id, p.agency, p.client) m)
where p.client_id is null
  and exists (select 1 from match_client_id(p.workspace_id, p.agency, p.client) m where m.client_id is not null);

update ros r set client_id = p.client_id
from mpos p
where r.client_id is null and coalesce(r.mpo_id::text, '') <> '' and p.id::text = r.mpo_id::text
  and p.workspace_id = r.workspace_id and p.client_id is not null;
update ros r set client_id = (select m.client_id from match_client_id(r.workspace_id, '', r.client) m)
where r.client_id is null
  and not exists (select 1 from mpos p where p.id::text = r.mpo_id::text and p.workspace_id = r.workspace_id)
  and exists (select 1 from match_client_id(r.workspace_id, '', r.client) m where m.client_id is not null);

update invoices i set client_id = p.client_id
from mpos p
where i.client_id is null and coalesce(i.mpo_ref::text, '') <> '' and p.id::text = i.mpo_ref::text
  and p.workspace_id = i.workspace_id and p.client_id is not null;
update invoices i set client_id = (select m.client_id from match_client_id(i.workspace_id, '', i.client) m)
where i.client_id is null
  and not exists (select 1 from mpos p where p.id::text = i.mpo_ref::text and p.workspace_id = i.workspace_id)
  and exists (select 1 from match_client_id(i.workspace_id, '', i.client) m where m.client_id is not null);

notify pgrst, 'reload schema';

-- ── 6. Result ────────────────────────────────────────────────────────────────
select s.table_name, s.total, s.linked, s.unlinked,
       (select count(*) from client_link_issues i where i.table_name = s.table_name and i.reason = 'ambiguous') as ambiguous,
       (select count(*) from client_link_issues i where i.table_name = s.table_name and i.reason = 'no-match')  as no_match,
       (select count(*) from client_link_issues i where i.table_name = s.table_name and i.reason = 'empty')     as empty_name
from client_link_summary s;
