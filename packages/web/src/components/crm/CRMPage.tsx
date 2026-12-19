import { useEffect, useMemo, useState } from "react";
import { Modal, RoleGuard } from "@/components/ui";
import { ContactForm } from "./ContactForm";
import { ClientProfile } from "./ClientProfile";
import { DealForm } from "./DealForm";
import { Pipeline } from "./Pipeline";
import { ActivityForm } from "./ActivityForm";
import { ActivityList } from "./ActivityList";
import { LinkCheck } from "./LinkCheck";
import {
  ACTIVITY_LABEL, STAGE_LABEL, STAGE_PROB, activityWhen, fromActivity, fromContact, fromDeal, isOverdue, isTodo, money,
  toActivity, toContact, toDeal,
  type Activity, type ActivityInput, type AuditFn, type Contact, type ContactInput, type CrmClient, type CrmInvoice, type CrmMpo,
  type CrmUser, type DbRow, type Deal, type DealInput, type Stage, type TableApi, type ToastFn,
} from "./types";

export type CrmTab = "pipeline" | "activities" | "accounts" | "contacts" | "links";
type Tab = CrmTab;
type ActivityFilter = "open" | "overdue" | "today" | "week" | "done" | "all";

interface Props {
  clients: CrmClient[];
  contacts: DbRow[];
  contactsLoading: boolean;
  contactsApi: TableApi & { refresh?: () => void };
  deals: DbRow[];
  dealsApi: TableApi & { refresh?: () => void };
  activities: DbRow[];
  activitiesApi: TableApi & { refresh?: () => void };
  /** Raw MPO / RO / invoice rows and their table APIs, for the Data links tab. */
  linkRows: { mpos: DbRow[]; ros: DbRow[]; invoices: DbRow[] };
  linkApis: { mpos: TableApi; ros: TableApi; invoices: TableApi };
  mpos: CrmMpo[];
  receivables: CrmInvoice[];
  user: CrmUser;
  defaultCurrency: string;
  toast: ToastFn;
  addAudit: AuditFn;
  /** Set by other pages (e.g. Partners → Profile, Reminders) to open a client's profile or a tab. */
  focus: { clientId?: string; tab?: CrmTab; ts: number } | null;
  onFocusConsumed: () => void;
  /** Opens the MPO form prefilled from a won deal; App links the new MPO back to the deal. */
  onCreateMpo: (deal: Deal, client: CrmClient | undefined) => void;
  onViewMpo: (mpoId: string) => void;
}

export function CRMPage(props: Props) {
  return <RoleGuard user={props.user} require="crm"><CRMContent {...props} /></RoleGuard>;
}

type DealFormState = { editing: Deal | null; initial: Partial<DealInput> };

function CRMContent({
  clients, contacts: contactRows, contactsLoading, contactsApi, deals: dealRows, dealsApi, activities: activityRows, activitiesApi, linkRows, linkApis,
  mpos, receivables, user, defaultCurrency, toast, addAudit, focus, onFocusConsumed, onCreateMpo, onViewMpo,
}: Props) {
  const [tab, setTab] = useState<Tab>("pipeline");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [profileId, setProfileId] = useState<string | null>(null);
  const [contactForm, setContactForm] = useState<{ editing: Contact | null; initial: Partial<ContactInput>; lockClient: boolean } | null>(null);
  const [dealForm, setDealForm] = useState<DealFormState | null>(null);
  const [wonPrompt, setWonPrompt] = useState<Deal | null>(null);
  const [activityForm, setActivityForm] = useState<{ editing: Activity | null; initial: Partial<ActivityInput>; lockClient: boolean } | null>(null);
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>("open");
  // Matches RLS on the CRM tables (migration 028): only admin and manager may write.
  const canEdit = user.role === "admin" || user.role === "manager";
  const canCreateMpo = canEdit && user.permissions.includes("mpo");

  useEffect(() => {
    if (!focus) return;
    if (focus.tab) { setTab(focus.tab); setProfileId(null); }
    if (focus.clientId) setProfileId(focus.clientId);
    onFocusConsumed();
  }, [focus, onFocusConsumed]);

  const contacts = useMemo(() => contactRows.map(toContact), [contactRows]);
  const deals = useMemo(() => dealRows.map(toDeal), [dealRows]);
  const activities = useMemo(() => activityRows.map(toActivity), [activityRows]);
  const dealById = useMemo(() => new Map(deals.map(d => [d.id, d])), [deals]);
  const contactById = useMemo(() => new Map(contacts.map(c => [c.id, c])), [contacts]);
  const activitiesByClient = useMemo(() => {
    const m = new Map<string, Activity[]>();
    activities.forEach(a => { const l = m.get(a.clientId) ?? []; l.push(a); m.set(a.clientId, l); });
    return m;
  }, [activities]);
  const clientById = useMemo(() => new Map(clients.map(c => [c.id, c])), [clients]);
  const contactsByClient = useMemo(() => {
    const m = new Map<string, Contact[]>();
    contacts.forEach(c => { const l = m.get(c.clientId) ?? []; l.push(c); m.set(c.clientId, l); });
    m.forEach(l => l.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name)));
    return m;
  }, [contacts]);
  const dealsByClient = useMemo(() => {
    const m = new Map<string, Deal[]>();
    deals.forEach(d => { const l = m.get(d.clientId) ?? []; l.push(d); m.set(d.clientId, l); });
    return m;
  }, [deals]);

  const q = search.trim().toLowerCase();
  const typeOk = (clientId: string) => typeFilter === "all" || clientById.get(clientId)?.type === typeFilter;
  const accounts = useMemo(() => clients
    .filter(c => typeFilter === "all" || c.type === typeFilter)
    .filter(c => !q || `${c.name} ${c.industry ?? ""} ${(contactsByClient.get(c.id) ?? []).map(x => x.name).join(" ")}`.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name)), [clients, typeFilter, q, contactsByClient]);
  const contactList = useMemo(() => contacts
    .filter(c => typeOk(c.clientId))
    .filter(c => !q || `${c.name} ${c.role} ${c.email} ${c.phone} ${clientById.get(c.clientId)?.name ?? ""}`.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name)), [contacts, typeFilter, q, clientById]); // eslint-disable-line react-hooks/exhaustive-deps
  const dealList = useMemo(() => deals
    .filter(d => typeOk(d.clientId))
    .filter(d => !q || `${d.title} ${d.brand} ${clientById.get(d.clientId)?.name ?? ""}`.toLowerCase().includes(q)),
    [deals, typeFilter, q, clientById]); // eslint-disable-line react-hooks/exhaustive-deps
  const activityList = useMemo(() => {
    const now = Date.now();
    const endOfToday = new Date(); endOfToday.setHours(23, 59, 59, 999);
    const due = (a: Activity) => (a.dueAt ? new Date(a.dueAt).getTime() : Infinity);
    const keep = (a: Activity) => {
      switch (activityFilter) {
        case "open": return isTodo(a);
        case "overdue": return isOverdue(a, now);
        case "today": return isTodo(a) && due(a) <= endOfToday.getTime();
        case "week": return isTodo(a) && due(a) <= now + 7 * 864e5;
        case "done": return !isTodo(a);
        default: return true;
      }
    };
    const list = activities
      .filter(a => typeOk(a.clientId))
      .filter(keep)
      .filter(a => !q || `${a.subject} ${a.notes} ${clientById.get(a.clientId)?.name ?? ""} ${dealById.get(a.dealId)?.title ?? ""}`.toLowerCase().includes(q));
    // To-dos soonest first; logged history newest first.
    return activityFilter === "done" || activityFilter === "all"
      ? list.sort((a, b) => activityWhen(b).localeCompare(activityWhen(a)))
      : list.sort((a, b) => (a.dueAt || "9999").localeCompare(b.dueAt || "9999"));
  }, [activities, activityFilter, typeFilter, q, clientById, dealById]); // eslint-disable-line react-hooks/exhaustive-deps
  const overdueCount = useMemo(() => activities.filter(a => isOverdue(a)).length, [activities]);
  // Records not yet linked to a partner by ID (only meaningful once migration 029 has run).
  const unlinkedCount = useMemo(() => (["mpos", "ros", "invoices"] as const)
    .reduce((n, k) => n + linkRows[k].filter(r => "client_id" in r && !r.client_id && !String(r.id).startsWith("__temp__")).length, 0), [linkRows]);

  // ── Contact mutations ─────────────────────────────────────────────────────
  /** Clears the primary flag on a company's other contacts so there is only ever one. */
  const clearOtherPrimaries = async (clientId: string, keepId: string | null) => {
    const others = (contactsByClient.get(clientId) ?? []).filter(c => c.isPrimary && c.id !== keepId);
    await Promise.all(others.map(c => contactsApi.update(c.id, { is_primary: false })));
  };

  const saveContact = async (data: ContactInput) => {
    const editing = contactForm?.editing ?? null;
    const company = clientById.get(data.clientId)?.name ?? "";
    if (editing) {
      const ok = await contactsApi.update(editing.id, fromContact(data));
      if (!ok) { toast("Could not save contact — see the notice at the top of the page", "error"); return; }
      if (data.isPrimary) await clearOtherPrimaries(data.clientId, editing.id);
      addAudit("updated", "Contact", editing.id, `Updated contact ${data.name} (${company})`, "update");
      toast("Contact updated");
    } else {
      const row = await contactsApi.insert({ ...fromContact(data), created_by: user.id });
      if (!row) { toast("Could not add contact — see the notice at the top of the page", "error"); return; }
      if (data.isPrimary) await clearOtherPrimaries(data.clientId, row.id);
      addAudit("created", "Contact", row.id, `Added contact ${data.name} (${company})`, "create");
      toast("Contact added");
    }
    setContactForm(null);
  };

  const deleteContact = async (c: Contact) => {
    if (!canEdit || !confirm(`Delete contact ${c.name}?`)) return;
    const ok = await contactsApi.remove(c.id);
    if (!ok) { toast("Could not delete contact", "error"); return; }
    addAudit("deleted", "Contact", c.id, `Deleted contact ${c.name} (${clientById.get(c.clientId)?.name ?? ""})`, "delete");
    toast("Contact deleted", "error");
  };

  const makePrimary = async (c: Contact) => {
    const ok = await contactsApi.update(c.id, { is_primary: true });
    if (!ok) { toast("Could not update contact", "error"); return; }
    await clearOtherPrimaries(c.clientId, c.id);
    toast(`${c.name} is now the primary contact`);
  };

  const openAddContact = (clientId = "", lockClient = false) =>
    setContactForm({ editing: null, initial: { clientId, isPrimary: !!clientId && !(contactsByClient.get(clientId)?.length) }, lockClient });
  const openEditContact = (c: Contact) => setContactForm({ editing: c, initial: c, lockClient: false });

  // ── Deal mutations ───────────────────────────────────────────────────────
  const dealLabel = (d: { title: string; clientId: string }) => `${d.title} (${clientById.get(d.clientId)?.name ?? ""})`;

  const saveDeal = async (data: DealInput) => {
    const editing = dealForm?.editing ?? null;
    if (editing) {
      const ok = await dealsApi.update(editing.id, fromDeal(data));
      if (!ok) { toast("Could not save deal — see the notice at the top of the page", "error"); return; }
      const detail = editing.stage !== data.stage ? `${dealLabel(data)}: ${STAGE_LABEL[editing.stage]} → ${STAGE_LABEL[data.stage]}` : `Updated deal ${dealLabel(data)}`;
      addAudit("updated", "Deal", editing.id, detail, editing.stage !== data.stage ? "workflow" : "update");
      toast("Deal updated");
      setDealForm(null);
      if (data.stage === "won" && editing.stage !== "won" && !data.mpoId) setWonPrompt({ ...editing, ...data });
    } else {
      const row = await dealsApi.insert({ ...fromDeal(data), owner_id: user.id });
      if (!row) { toast("Could not create deal — see the notice at the top of the page", "error"); return; }
      addAudit("created", "Deal", row.id, `Created deal ${dealLabel(data)} · ${money(data.value, data.currency)}`, "create");
      toast("Deal created");
      setDealForm(null);
      if (data.stage === "won" && !data.mpoId) setWonPrompt(toDeal(row));
    }
  };

  const moveDeal = async (d: Deal, stage: Stage) => {
    let lostReason = d.lostReason;
    if (stage === "lost") {
      const r = prompt(`Why was "${d.title}" lost? (optional)`, d.lostReason);
      if (r === null) return; // cancelled
      lostReason = r;
    }
    const ok = await dealsApi.update(d.id, { stage, probability: STAGE_PROB[stage], lost_reason: stage === "lost" ? lostReason : "" });
    if (!ok) { toast("Could not move deal", "error"); return; }
    addAudit("updated", "Deal", d.id, `${dealLabel(d)}: ${STAGE_LABEL[d.stage]} → ${STAGE_LABEL[stage]}`, "workflow");
    if (stage === "won" && !d.mpoId) setWonPrompt({ ...d, stage, probability: 100 });
    else toast(`Moved to ${STAGE_LABEL[stage]}`);
  };

  const deleteDeal = async (d: Deal) => {
    if (!confirm(`Delete deal "${d.title}"?`)) return;
    const ok = await dealsApi.remove(d.id);
    if (!ok) { toast("Could not delete deal", "error"); return; }
    addAudit("deleted", "Deal", d.id, `Deleted deal ${dealLabel(d)}`, "delete");
    toast("Deal deleted", "error");
    setDealForm(null);
  };

  const openNewDeal = (clientId = "") => setDealForm({ editing: null, initial: { clientId } });
  const openDeal = (d: Deal) => {
    if (!canEdit) return;
    setDealForm({ editing: d, initial: d });
  };
  const createMpo = (d: Deal) => { setWonPrompt(null); onCreateMpo(d, clientById.get(d.clientId)); };

  // ── Activity mutations ───────────────────────────────────────────────────
  const activityLabel = (a: { type: Activity["type"]; subject: string; clientId: string }) =>
    `${ACTIVITY_LABEL[a.type]} "${a.subject}" (${clientById.get(a.clientId)?.name ?? ""})`;

  const saveActivity = async (data: ActivityInput) => {
    const editing = activityForm?.editing ?? null;
    if (editing) {
      const ok = await activitiesApi.update(editing.id, fromActivity(data));
      if (!ok) { toast("Could not save activity — see the notice at the top of the page", "error"); return; }
      addAudit("updated", "Activity", editing.id, `Updated ${activityLabel(data)}`, "update");
      toast("Activity updated");
    } else {
      const row = await activitiesApi.insert({ ...fromActivity(data), owner_id: user.id });
      if (!row) { toast("Could not save activity — see the notice at the top of the page", "error"); return; }
      const todo = !data.doneAt;
      addAudit("created", "Activity", row.id, `${todo ? "Scheduled" : "Logged"} ${activityLabel(data)}`, todo ? "reminder" : "create");
      toast(todo ? "Follow-up added" : "Activity logged");
    }
    setActivityForm(null);
  };

  const toggleActivity = async (a: Activity) => {
    if (!canEdit) return;
    const doneAt = a.doneAt ? null : new Date().toISOString();
    const ok = await activitiesApi.update(a.id, { done_at: doneAt });
    if (!ok) { toast("Could not update activity", "error"); return; }
    addAudit("updated", "Activity", a.id, `${doneAt ? "Completed" : "Reopened"} ${activityLabel(a)}`, "workflow");
    toast(doneAt ? "Marked done" : "Reopened");
  };

  const deleteActivity = async (a: Activity) => {
    if (!confirm(`Delete "${a.subject}"?`)) return;
    const ok = await activitiesApi.remove(a.id);
    if (!ok) { toast("Could not delete activity", "error"); return; }
    addAudit("deleted", "Activity", a.id, `Deleted ${activityLabel(a)}`, "delete");
    toast("Activity deleted", "error");
    setActivityForm(null);
  };

  const openNewActivity = (initial: Partial<ActivityInput> = {}, lockClient = false) => setActivityForm({ editing: null, initial, lockClient });
  const openActivity = (a: Activity) => { if (canEdit) setActivityForm({ editing: a, initial: a, lockClient: false }); };

  // ── Modals and notices ───────────────────────────────────────────────────
  const modals = <>
    {contactForm && <ContactForm initial={contactForm.initial} clients={clients} lockClient={contactForm.lockClient} onSave={saveContact} onClose={() => setContactForm(null)} />}
    {dealForm && (
      <DealForm initial={dealForm.initial} isEdit={!!dealForm.editing} clients={clients} contacts={contacts} mpos={mpos}
        defaultCurrency={defaultCurrency} onSave={saveDeal} onClose={() => setDealForm(null)}
        onDelete={dealForm.editing ? () => deleteDeal(dealForm.editing!) : undefined} />
    )}
    {activityForm && (
      <ActivityForm initial={activityForm.initial} isEdit={!!activityForm.editing} clients={clients} contacts={contacts} deals={deals}
        lockClient={activityForm.lockClient} onSave={saveActivity} onClose={() => setActivityForm(null)}
        onDelete={activityForm.editing ? () => deleteActivity(activityForm.editing!) : undefined} />
    )}
    {wonPrompt && (
      <Modal title="🎉 Deal won" onClose={() => setWonPrompt(null)}>
        <p style={{ fontSize: 14, margin: "0 0 6px" }}><strong>{wonPrompt.title}</strong> · {money(wonPrompt.value, wonPrompt.currency)}</p>
        <p style={{ fontSize: 13, color: "var(--text2)", margin: "0 0 16px" }}>
          {canCreateMpo ? "Create the MPO now? The form opens prefilled with the client, brand, campaign and currency, and the new MPO is linked back to this deal." : "Ask an admin or manager to create the MPO for this deal."}
        </p>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button className="btn" onClick={() => setWonPrompt(null)}>Later</button>
          {canCreateMpo && <button className="btn btn-primary" onClick={() => createMpo(wonPrompt)}>+ Create MPO</button>}
        </div>
      </Modal>
    )}
  </>;

  const apiError = contactsApi.error || dealsApi.error || activitiesApi.error;
  const errorNotice = apiError && (
    <div className="card" style={{ marginBottom: 16, background: "#FAEEDA", color: "#854F0B", fontSize: 13, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
      <div style={{ flex: 1, minWidth: 240 }}>
        <strong>CRM database error:</strong> {apiError}
        {/schema cache|does not exist|relation/i.test(apiError) && (
          <div style={{ marginTop: 4 }}>
            The CRM tables are not visible to the API. In the Supabase SQL Editor, make sure <code>028_crm.sql</code> has been run, then run <code>notify pgrst, 'reload schema';</code> and click Retry.
          </div>
        )}
        {/row-level security/i.test(apiError) && <div style={{ marginTop: 4 }}>Your account is not allowed to make this change (admin or manager only).</div>}
      </div>
      <button className="btn btn-sm" onClick={() => { contactsApi.refresh?.(); dealsApi.refresh?.(); activitiesApi.refresh?.(); }}>Retry</button>
    </div>
  );

  // ── Profile view ─────────────────────────────────────────────────────────
  const profileClient = profileId ? clientById.get(profileId) : undefined;
  if (profileClient) {
    return (
      <div>
        {modals}
        {errorNotice}
        <ClientProfile
          client={profileClient}
          contacts={contactsByClient.get(profileClient.id) ?? []}
          deals={dealsByClient.get(profileClient.id) ?? []}
          activityPanel={
            <ActivityList
              activities={[...(activitiesByClient.get(profileClient.id) ?? [])].sort((a, b) => Number(isTodo(b)) - Number(isTodo(a)) || (isTodo(a) ? (a.dueAt || "9999").localeCompare(b.dueAt || "9999") : activityWhen(b).localeCompare(activityWhen(a))))}
              clientById={clientById} dealById={dealById} contactById={contactById} canEdit={canEdit} showClient={false}
              empty="No activity yet — log a call, meeting or note, or add a follow-up."
              onToggle={toggleActivity} onOpen={openActivity} />
          }
          onLogActivity={() => openNewActivity({ clientId: profileClient.id }, true)}
          mpos={mpos}
          receivables={receivables}
          canEdit={canEdit}
          onBack={() => setProfileId(null)}
          onAddContact={() => openAddContact(profileClient.id, true)}
          onEditContact={openEditContact}
          onDeleteContact={deleteContact}
          onMakePrimary={makePrimary}
          onNewDeal={() => openNewDeal(profileClient.id)}
          onOpenDeal={openDeal}
        />
      </div>
    );
  }

  // ── List views ───────────────────────────────────────────────────────────
  const tabLabel: Record<Tab, string> = {
    links: `Data links${unlinkedCount ? ` (${unlinkedCount})` : ""}`,
    pipeline: `Pipeline (${deals.length})`, activities: `Activities${overdueCount ? ` (${overdueCount} overdue)` : ""}`, accounts: `Accounts (${clients.length})`, contacts: `Contacts (${contacts.length})`,
  };
  return (
    <div>
      {modals}
      {errorNotice}
      <div className="card" style={tab === "pipeline" || tab === "links" ? { marginBottom: 16 } : undefined}>
        <div className="card-header" style={tab === "pipeline" || tab === "links" ? { marginBottom: 0 } : undefined}>
          <div className="tabs" style={{ marginBottom: 0 }}>
            {(["pipeline", "activities", "accounts", "contacts", "links"] as Tab[]).map(t => (
              <button key={t} className={`tab ${tab === t ? "active" : ""}`} onClick={() => setTab(t)}>{tabLabel[t]}</button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <select className="form-input" style={{ width: "auto", padding: "4px 8px" }} value={typeFilter} onChange={e => setTypeFilter(e.target.value)} aria-label="Filter by partner type">
              <option value="all">All types</option><option>Client</option><option>Agency</option><option>Vendor</option>
            </select>
            <div className="search-bar"><span style={{ color: "var(--text3)" }}>⌕</span><input placeholder="Search…" value={search} onChange={e => setSearch(e.target.value)} /></div>
            {canEdit && (tab === "pipeline"
              ? <button className="btn btn-primary" onClick={() => openNewDeal()}>+ New Deal</button>
              : tab === "activities"
                ? <button className="btn btn-primary" onClick={() => openNewActivity()}>+ Log Activity</button>
                : <button className="btn btn-primary" onClick={() => openAddContact()}>+ Add Contact</button>)}
          </div>
        </div>

        {tab === "activities" && (
          <div>
            <div className="tabs" style={{ margin: "4px 0 8px" }}>
              {([["open", "To do"], ["overdue", `Overdue${overdueCount ? ` (${overdueCount})` : ""}`], ["today", "Due today"], ["week", "Next 7 days"], ["done", "Done"], ["all", "All"]] as [ActivityFilter, string][]).map(([f, l]) => (
                <button key={f} className={`tab ${activityFilter === f ? "active" : ""}`} onClick={() => setActivityFilter(f)}>{l}</button>
              ))}
            </div>
            <ActivityList activities={activityList} clientById={clientById} dealById={dealById} contactById={contactById} canEdit={canEdit}
              empty={activityFilter === "open" ? "No open follow-ups 🎉" : "No activities match"}
              onToggle={toggleActivity} onOpen={openActivity} onOpenClient={setProfileId} />
          </div>
        )}

        {tab === "accounts" && (
          <div className="table-wrap"><table>
            <thead><tr><th>Company</th><th>Type</th><th>Industry</th><th>Primary contact</th><th>Contacts</th><th>Open deals</th><th></th></tr></thead>
            <tbody>{accounts.length === 0 ? <tr className="empty-row"><td colSpan={7}>No partners yet — add them on the Partners page</td></tr>
              : accounts.map(c => {
                const list = contactsByClient.get(c.id) ?? [];
                const primary = list.find(x => x.isPrimary) ?? list[0];
                const openDeals = (dealsByClient.get(c.id) ?? []).filter(d => d.stage !== "won" && d.stage !== "lost").length;
                return (
                  <tr key={c.id} style={{ cursor: "pointer" }} onClick={() => setProfileId(c.id)}>
                    <td><div style={{ display: "flex", alignItems: "center", gap: 8 }}><div className="avatar">{c.name.slice(0, 2).toUpperCase()}</div><span style={{ fontWeight: 500 }}>{c.name}</span></div></td>
                    <td><span className={`badge ${c.type === "Client" ? "badge-purple" : c.type === "Vendor" ? "badge-blue" : "badge-green"}`}>{c.type}</span></td>
                    <td style={{ color: "var(--text2)" }}>{c.industry || "—"}</td>
                    <td>{primary ? <>{primary.name}{primary.role && <span style={{ color: "var(--text3)", fontSize: 12 }}> · {primary.role}</span>}</> : <span style={{ color: "var(--text3)" }}>{c.contactPerson || c.contact || "—"}</span>}</td>
                    <td>{list.length}</td>
                    <td>{openDeals || "—"}</td>
                    <td><button className="btn btn-sm" onClick={e => { e.stopPropagation(); setProfileId(c.id); }}>Open →</button></td>
                  </tr>
                );
              })}</tbody>
          </table></div>
        )}

        {tab === "contacts" && (
          <div className="table-wrap"><table>
            <thead><tr><th>Name</th><th>Company</th><th>Role</th><th>Email</th><th>Phone</th><th></th></tr></thead>
            <tbody>{contactsLoading && contacts.length === 0 ? <tr className="empty-row"><td colSpan={6}>Loading…</td></tr>
              : contactList.length === 0 ? <tr className="empty-row"><td colSpan={6}>{contacts.length ? "No contacts match" : "No contacts yet"}</td></tr>
              : contactList.map(c => {
                const company = clientById.get(c.clientId);
                return (
                  <tr key={c.id}>
                    <td><span style={{ fontWeight: 500 }}>{c.name}</span>{c.isPrimary && <span className="badge badge-green" style={{ marginLeft: 6 }}>primary</span>}</td>
                    <td>{company ? <button className="btn btn-sm btn-ghost" style={{ padding: "2px 6px" }} onClick={() => setProfileId(company.id)}>{company.name}</button> : "—"}</td>
                    <td style={{ color: "var(--text2)" }}>{c.role || "—"}</td>
                    <td style={{ fontSize: 12 }}>{c.email ? <a href={`mailto:${c.email}`} style={{ color: "inherit" }}>{c.email}</a> : "—"}</td>
                    <td style={{ fontSize: 12 }}>{c.phone || "—"}</td>
                    <td><div className="action-row">{canEdit && <>
                      <button className="btn btn-sm btn-edit" onClick={() => openEditContact(c)}>✎ Edit</button>
                      <button className="btn btn-sm btn-ghost" style={{ color: "#A32D2D" }} aria-label={`Delete ${c.name}`} onClick={() => deleteContact(c)}>✕</button>
                    </>}</div></td>
                  </tr>
                );
              })}</tbody>
          </table></div>
        )}
      </div>

      {tab === "links" && (
        <LinkCheck rows={linkRows} apis={linkApis} clients={clients} canEdit={canEdit} toast={toast} addAudit={addAudit} />
      )}

      {tab === "pipeline" && (
        <Pipeline deals={dealList} clientById={clientById} canEdit={canEdit} canCreateMpo={canCreateMpo}
          onOpen={openDeal} onMove={moveDeal} onCreateMpo={createMpo} onViewMpo={onViewMpo} onOpenClient={setProfileId} />
      )}
    </div>
  );
}
