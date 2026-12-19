// CRM → Data links: tracks how many MPOs, ROs and invoices are linked to a
// partner by ID (migration 029) and lets admins/managers link the rest.
import { useMemo, useState } from "react";
import { money, suggestClients, type AuditFn, type CrmClient, type DbRow, type MatchReason, type TableApi, type ToastFn } from "./types";

type Kind = "mpos" | "ros" | "invoices";
const KIND_LABEL: Record<Kind, string> = { mpos: "MPOs", ros: "Release Orders", invoices: "Invoices" };
const ENTITY: Record<Kind, string> = { mpos: "MPO", ros: "RO", invoices: "Invoice" };
const REASON_TEXT: Record<MatchReason, string> = {
  agency: "Matches agency", name: "Matches partner name", brand: "Matches an agency's brand",
  ambiguous: "Several partners match — choose one", "no-match": "No partner with this name", empty: "No client name",
  "follows-mpo": "Follows its MPO — link the MPO instead",
};

const s = (v: unknown) => (v == null ? "" : String(v));
const real = (rows: DbRow[]) => rows.filter(r => !String(r.id).startsWith("__temp__"));

function describe(kind: Kind, r: DbRow) {
  if (kind === "mpos") return { title: s(r.campaign) || "Untitled MPO", sub: [s(r.start_date), s(r.status)].filter(Boolean).join(" · "), client: s(r.client), agency: s(r.agency) };
  if (kind === "ros") return { title: s(r.campaign) || "Untitled RO", sub: [s(r.campaign_month), s(r.status)].filter(Boolean).join(" · "), client: s(r.client), agency: "" };
  return { title: `Invoice ${money(Number(r.amount) || 0, s(r.currency) || "NGN")}`, sub: [s(r.due_date) && `due ${s(r.due_date)}`, s(r.mpo_ref) && `MPO ${s(r.mpo_ref).slice(0, 8)}`].filter(Boolean).join(" · "), client: s(r.client), agency: "" };
}

export function LinkCheck({ rows, apis, clients, canEdit, toast, addAudit }: {
  rows: Record<Kind, DbRow[]>;
  apis: Record<Kind, TableApi>;
  clients: CrmClient[];
  canEdit: boolean;
  toast: ToastFn;
  addAudit: AuditFn;
}) {
  const [kind, setKind] = useState<Kind>("mpos");
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const partners = useMemo(() => clients.filter(c => c.type !== "Vendor").sort((a, b) => a.name.localeCompare(b.name)), [clients]);
  const partnerName = useMemo(() => new Map(clients.map(c => [c.id, c.name])), [clients]);

  const all = useMemo(() => ({ mpos: real(rows.mpos), ros: real(rows.ros), invoices: real(rows.invoices) }), [rows]);
  // Rows loaded without a client_id field mean migration 029 has not been run.
  const migrated = (["mpos", "ros", "invoices"] as Kind[]).every(k => all[k].length === 0 || all[k].some(r => "client_id" in r));

  const stats = useMemo(() => (["mpos", "ros", "invoices"] as Kind[]).map(k => {
    const total = all[k].length;
    const linked = all[k].filter(r => !!r.client_id).length;
    return { kind: k, total, linked, unlinked: total - linked };
  }), [all]);

  const mpoIds = useMemo(() => new Set(all.mpos.map(m => String(m.id))), [all]);
  const unlinked = useMemo(() => all[kind].filter(r => !r.client_id).map(r => {
    const d = describe(kind, r);
    // ROs / invoices that belong to an MPO follow it (migration 030): suggest linking the MPO.
    const mpoRef = kind === "ros" ? s(r.mpo_id) : kind === "invoices" ? s(r.mpo_ref) : "";
    if (mpoRef && mpoIds.has(mpoRef)) return { row: r, ...d, ids: [] as string[], reason: "follows-mpo" as const };
    return { row: r, ...d, ...suggestClients(clients, d.agency, d.client) };
  }), [all, kind, clients, mpoIds]);
  const confident = unlinked.filter(u => u.ids.length === 1);

  const link = async (k: Kind, r: DbRow, clientId: string, quiet = false) => {
    const ok = await apis[k].update(r.id, { client_id: clientId });
    if (!ok) { if (!quiet) toast(`Could not link ${ENTITY[k]}`, "error"); return false; }
    const d = describe(k, r);
    addAudit("updated", ENTITY[k], r.id, `Linked ${ENTITY[k]} "${d.title}" (${d.client || "no name"}) to ${partnerName.get(clientId) ?? "partner"}`, "update");
    if (!quiet) toast(`Linked to ${partnerName.get(clientId) ?? "partner"}`);
    return true;
  };

  const autoLink = async () => {
    if (!confident.length || !confirm(`Link ${confident.length} ${KIND_LABEL[kind]} to their single matching partner?`)) return;
    setBusy(true);
    let done = 0;
    for (const u of confident) if (await link(kind, u.row, u.ids[0], true)) done++;
    setBusy(false);
    toast(done === confident.length ? `Linked ${done} ${KIND_LABEL[kind]}` : `Linked ${done} of ${confident.length} — some failed`, done === confident.length ? "success" : "error");
  };

  if (!migrated) {
    return (
      <div className="card" style={{ background: "#FAEEDA", color: "#854F0B", fontSize: 13 }}>
        Partner links are not set up yet. Run migration <code>029_client_links.sql</code> in the Supabase SQL Editor, then reload this page.
      </div>
    );
  }

  const totalUnlinked = stats.reduce((a, x) => a + x.unlinked, 0);
  return (
    <div>
      <div className="card" style={{ marginBottom: 16, background: totalUnlinked ? "#FFF4E5" : "#EAF3DE", color: totalUnlinked ? "#854F0B" : "#3B6D11", fontSize: 13, fontWeight: 600 }}>
        {totalUnlinked
          ? `⚠ ${totalUnlinked} record${totalUnlinked === 1 ? " is" : "s are"} not linked to a partner yet. Link them below so they show on the right CRM profile and reports.`
          : "✓ Every MPO, release order and invoice is linked to a partner."}
      </div>

      <div className="stat-grid" style={{ marginBottom: 16 }}>
        {stats.map(x => (
          <div key={x.kind} className="stat-card" style={{ cursor: "pointer", outline: kind === x.kind ? "2px solid var(--brand)" : "none" }} onClick={() => setKind(x.kind)}>
            <div className="stat-label">{KIND_LABEL[x.kind]}</div>
            <div className="stat-value">{x.linked}<span style={{ fontSize: 13, color: "var(--text3)", fontWeight: 400 }}> / {x.total} linked</span></div>
            <div className="stat-sub" style={{ color: x.unlinked ? "#A32D2D" : "#3B6D11" }}>{x.unlinked ? `${x.unlinked} unlinked` : x.total ? "all linked ✓" : "none yet"}</div>
            <div style={{ height: 6, background: "var(--bg3)", borderRadius: 99, marginTop: 6, overflow: "hidden" }}>
              <div style={{ height: "100%", width: `${x.total ? (100 * x.linked) / x.total : 100}%`, background: x.unlinked ? "#854F0B" : "#3B6D11" }} />
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="card-header">
          <div className="tabs" style={{ marginBottom: 0 }}>
            {(["mpos", "ros", "invoices"] as Kind[]).map(k => {
              const n = stats.find(x => x.kind === k)!.unlinked;
              return <button key={k} className={`tab ${kind === k ? "active" : ""}`} onClick={() => setKind(k)}>Unlinked {KIND_LABEL[k]} ({n})</button>;
            })}
          </div>
          {canEdit && confident.length > 0 && (
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={autoLink}>{busy ? "Linking…" : `Auto-link ${confident.length} confident match${confident.length === 1 ? "" : "es"}`}</button>
          )}
        </div>
        <div className="table-wrap"><table>
          <thead><tr><th>Record</th><th>Client text</th>{kind === "mpos" && <th>Agency text</th>}<th>Finding</th><th>Link to partner</th></tr></thead>
          <tbody>{unlinked.length === 0 ? <tr className="empty-row"><td colSpan={kind === "mpos" ? 5 : 4}>All {KIND_LABEL[kind]} are linked ✓</td></tr>
            : unlinked.map(u => {
              const id = String(u.row.id);
              const sel = choice[id] ?? (u.ids.length === 1 ? u.ids[0] : "");
              const suggested = new Set(u.ids);
              return (
                <tr key={id}>
                  <td><div style={{ fontWeight: 500 }}>{u.title}</div>{u.sub && <div style={{ fontSize: 11, color: "var(--text3)" }}>{u.sub}</div>}</td>
                  <td>{u.client || <span style={{ color: "var(--text3)" }}>—</span>}</td>
                  {kind === "mpos" && <td>{u.agency || <span style={{ color: "var(--text3)" }}>—</span>}</td>}
                  <td style={{ fontSize: 12, color: u.ids.length === 1 ? "#3B6D11" : u.reason === "ambiguous" ? "#854F0B" : "#A32D2D" }}>
                    {REASON_TEXT[u.reason]}{u.ids.length === 1 && `: ${partnerName.get(u.ids[0])}`}
                  </td>
                  <td>
                    {canEdit ? (
                      <div style={{ display: "flex", gap: 6 }}>
                        <select className="form-input" style={{ minWidth: 160, padding: "4px 8px" }} value={sel} aria-label={`Partner for ${u.title}`}
                          onChange={e => setChoice(c => ({ ...c, [id]: e.target.value }))}>
                          <option value="">Choose partner…</option>
                          {u.ids.length > 0 && <optgroup label="Suggested">{partners.filter(p => suggested.has(p.id)).map(p => <option key={p.id} value={p.id}>{p.name} ({p.type})</option>)}</optgroup>}
                          <optgroup label="All partners">{partners.filter(p => !suggested.has(p.id)).map(p => <option key={p.id} value={p.id}>{p.name} ({p.type})</option>)}</optgroup>
                        </select>
                        <button className="btn btn-sm btn-primary" disabled={!sel} onClick={() => link(kind, u.row, sel)}>Link</button>
                      </div>
                    ) : <span style={{ fontSize: 12, color: "var(--text3)" }}>Admin or manager can link</span>}
                  </td>
                </tr>
              );
            })}</tbody>
        </table></div>
        <div style={{ fontSize: 11, color: "var(--text3)", marginTop: 8 }}>
          New and edited records are linked automatically. If a name has no partner, add the partner (or the brand under its agency) on the Partners page, then use Auto-link here.
          {kind === "mpos" && " Linking an MPO also links its release orders and invoices that are still unlinked."}
        </div>
      </div>
    </div>
  );
}
