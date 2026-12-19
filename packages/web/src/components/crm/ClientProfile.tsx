import { useMemo, type CSSProperties, type ReactNode } from "react";
import { SBadge } from "@/components/ui";
import {
  STAGE_COLOR, STAGE_LABEL, belongsTo, isOpen, matchNames, money, sumByCurrency as byCurrency,
  type Contact, type CrmClient, type CrmInvoice, type CrmMpo, type Deal,
} from "./types";

const label: CSSProperties = { fontSize: 10, fontWeight: 600, color: "var(--text3)", textTransform: "uppercase", letterSpacing: ".05em", marginBottom: 2 };

export function ClientProfile({ client, contacts, deals, activityPanel, mpos, receivables, canEdit, onBack, onAddContact, onEditContact, onDeleteContact, onMakePrimary, onNewDeal, onOpenDeal, onLogActivity }: {
  client: CrmClient;
  contacts: Contact[];
  deals: Deal[];
  /** Activity timeline, rendered by the CRM page so it shares its handlers. */
  activityPanel: ReactNode;
  mpos: CrmMpo[];
  receivables: CrmInvoice[];
  canEdit: boolean;
  onBack: () => void;
  onAddContact: () => void;
  onEditContact: (c: Contact) => void;
  onDeleteContact: (c: Contact) => void;
  onMakePrimary: (c: Contact) => void;
  onNewDeal: () => void;
  onOpenDeal: (d: Deal) => void;
  onLogActivity: () => void;
}) {
  const sortedDeals = useMemo(
    () => [...deals].sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || (a.expectedClose || "9999").localeCompare(b.expectedClose || "9999")),
    [deals]);
  const openDeals = deals.filter(isOpen);
  const names = useMemo(() => matchNames(client), [client]);
  const clientMpos = useMemo(
    () => mpos.filter(m => belongsTo(client.id, names, m))
      .sort((a, b) => (b.start || "").localeCompare(a.start || "")),
    [mpos, names, client.id]);
  const clientInvoices = useMemo(
    () => receivables.filter(r => belongsTo(client.id, names, r)).sort((a, b) => (b.due || "").localeCompare(a.due || "")),
    [receivables, names, client.id]);

  const mpoValue = byCurrency(clientMpos, m => Number(m.total || m.amount || 0), m => m.currency);
  const outstanding = byCurrency(clientInvoices, r => Math.max(0, Number(r.amount || 0) - Number(r.paid || 0)), r => r.currency);
  const overdue = clientInvoices.filter(r => r.status === "overdue").length;

  const details: [string, string | undefined][] = [
    ["Industry", client.industry], ["Email", client.email], ["Phone", client.phone],
    ["Website", client.website], ["Address", client.address],
  ];

  return (
    <div>
      <button className="btn btn-sm btn-ghost" onClick={onBack} style={{ marginBottom: 12 }}>← Back</button>

      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
          <div style={{ width: 52, height: 52, borderRadius: 12, background: "var(--brand)", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 800, fontSize: 18, flexShrink: 0 }}>
            {client.name.slice(0, 2).toUpperCase()}
          </div>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontWeight: 700, fontSize: 17, color: "var(--text)" }}>{client.name}</div>
            <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
              <span className="badge badge-purple">{client.type}</span>
              {client.status && <SBadge s={client.status} />}
            </div>
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(180px,1fr))", gap: "10px 20px", fontSize: 12, marginTop: 14 }}>
          {details.filter(([, v]) => v).map(([l, v]) => (
            <div key={l}><div style={label}>{l}</div><div style={{ color: "var(--text)", wordBreak: "break-word" }}>{v}</div></div>
          ))}
        </div>
        {(client.brands ?? []).length > 0 && (
          <div style={{ marginTop: 12, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <span style={label}>Brands:</span>
            {(client.brands ?? []).map((b, i) => <span key={i} className="badge badge-gray">{b.name}</span>)}
          </div>
        )}
      </div>

      <div className="stat-grid" style={{ marginBottom: 16 }}>
        <div className="stat-card"><div className="stat-label">Open pipeline</div><div className="stat-value" style={{ fontSize: 16 }}>{byCurrency(openDeals, d => d.value, d => d.currency)}</div><div className="stat-sub">{openDeals.length} open deal{openDeals.length === 1 ? "" : "s"} · {contacts.length} contact{contacts.length === 1 ? "" : "s"}</div></div>
        <div className="stat-card"><div className="stat-label">MPOs</div><div className="stat-value">{clientMpos.length}</div><div className="stat-sub">{mpoValue}</div></div>
        <div className="stat-card"><div className="stat-label">Invoices</div><div className="stat-value">{clientInvoices.length}</div><div className="stat-sub">{overdue ? `${overdue} overdue` : "none overdue"}</div></div>
        <div className="stat-card"><div className="stat-label">Outstanding</div><div className="stat-value" style={{ fontSize: 16 }}>{outstanding}</div></div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <span className="card-title">Contacts</span>
          {canEdit && <button className="btn btn-sm btn-primary" onClick={onAddContact}>+ Add Contact</button>}
        </div>
        {contacts.length === 0 ? (
          <div style={{ fontSize: 12, color: "var(--text3)", fontStyle: "italic", padding: "8px 0" }}>
            No contacts yet.{client.contactPerson ? ` Partner record lists ${client.contactPerson}${client.contactRole ? ` (${client.contactRole})` : ""}.` : ""}
          </div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Name</th><th>Role</th><th>Email</th><th>Phone</th><th></th></tr></thead>
            <tbody>{contacts.map(c => (
              <tr key={c.id}>
                <td><span style={{ fontWeight: 500 }}>{c.name}</span>{c.isPrimary && <span className="badge badge-green" style={{ marginLeft: 6 }}>primary</span>}</td>
                <td style={{ color: "var(--text2)" }}>{c.role || "—"}</td>
                <td style={{ fontSize: 12 }}>{c.email ? <a href={`mailto:${c.email}`} style={{ color: "inherit" }}>{c.email}</a> : "—"}</td>
                <td style={{ fontSize: 12 }}>{c.phone ? <a href={`tel:${c.phone}`} style={{ color: "inherit" }}>{c.phone}</a> : "—"}</td>
                <td><div className="action-row">{canEdit && <>
                  {!c.isPrimary && <button className="btn btn-sm btn-ghost" onClick={() => onMakePrimary(c)}>★ Primary</button>}
                  <button className="btn btn-sm btn-edit" onClick={() => onEditContact(c)}>✎ Edit</button>
                  <button className="btn btn-sm btn-ghost" style={{ color: "#A32D2D" }} aria-label={`Delete ${c.name}`} onClick={() => onDeleteContact(c)}>✕</button>
                </>}</div></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <span className="card-title">Deals ({deals.length})</span>
          {canEdit && <button className="btn btn-sm btn-primary" onClick={onNewDeal}>+ New Deal</button>}
        </div>
        <div className="table-wrap"><table>
          <thead><tr><th>Deal</th><th>Stage</th><th>Value</th><th>Probability</th><th>Expected close</th></tr></thead>
          <tbody>{sortedDeals.length === 0 ? <tr className="empty-row"><td colSpan={5}>No deals yet</td></tr>
            : sortedDeals.map(d => (
              <tr key={d.id} style={{ cursor: canEdit ? "pointer" : "default" }} onClick={() => onOpenDeal(d)}>
                <td><span style={{ fontWeight: 500 }}>{d.title}</span>{d.brand && <span style={{ color: "var(--text3)", fontSize: 12 }}> · {d.brand}</span>}{d.stage === "won" && d.mpoId && <span className="badge badge-blue" style={{ marginLeft: 6 }}>MPO linked</span>}</td>
                <td><span className="badge" style={{ background: "var(--bg3)", color: STAGE_COLOR[d.stage] }}>{STAGE_LABEL[d.stage]}</span></td>
                <td>{money(d.value, d.currency)}</td>
                <td style={{ color: "var(--text2)" }}>{isOpen(d) ? `${d.probability}%` : "—"}</td>
                <td style={{ fontSize: 12 }}>{d.expectedClose || "—"}</td>
              </tr>
            ))}</tbody>
        </table></div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <span className="card-title">Activity</span>
          {canEdit && <button className="btn btn-sm btn-primary" onClick={onLogActivity}>+ Log Activity</button>}
        </div>
        {activityPanel}
      </div>

      <div className="grid2">
        <div className="card">
          <div className="card-header"><span className="card-title">MPOs ({clientMpos.length})</span></div>
          <div className="table-wrap"><table>
            <thead><tr><th>Campaign</th><th>Period</th><th>Value</th><th>Status</th></tr></thead>
            <tbody>{clientMpos.length === 0 ? <tr className="empty-row"><td colSpan={4}>No MPOs for this partner</td></tr>
              : clientMpos.slice(0, 15).map(m => (
                <tr key={m.id}>
                  <td style={{ fontWeight: 500 }}>{m.campaign || "—"}</td>
                  <td style={{ fontSize: 12, color: "var(--text2)" }}>{m.start || "—"}{m.end ? ` → ${m.end}` : ""}</td>
                  <td>{money(Number(m.total || m.amount || 0), m.currency)}</td>
                  <td>{m.status && <SBadge s={m.status} />}</td>
                </tr>
              ))}</tbody>
          </table></div>
        </div>
        <div className="card">
          <div className="card-header"><span className="card-title">Invoices ({clientInvoices.length})</span></div>
          <div className="table-wrap"><table>
            <thead><tr><th>Due</th><th>Amount</th><th>Paid</th><th>Status</th></tr></thead>
            <tbody>{clientInvoices.length === 0 ? <tr className="empty-row"><td colSpan={4}>No invoices for this partner</td></tr>
              : clientInvoices.slice(0, 15).map(r => (
                <tr key={r.id}>
                  <td style={{ fontSize: 12 }}>{r.due || "—"}</td>
                  <td>{money(r.amount, r.currency)}</td>
                  <td style={{ color: "var(--text2)" }}>{money(r.paid, r.currency)}</td>
                  <td>{r.status && <SBadge s={r.status} />}</td>
                </tr>
              ))}</tbody>
          </table></div>
        </div>
      </div>
      <div style={{ fontSize: 11, color: "var(--text3)", marginTop: 8 }}>
        MPOs and invoices are matched by their partner link, or by partner/brand name where not yet linked (see CRM → Data links).
      </div>
    </div>
  );
}
