// CRM panels embedded in other pages (Dashboard, Revenue Target, Reminders).
// Money is converted to the workspace default currency by the caller-supplied
// `convert`, and formatted by `fmtMoney`, so these match the host page.
import { useMemo } from "react";
import {
  ACTIVITY_ICON, STAGE_COLOR, STAGE_LABEL, fmtDateTime, isOpen, isOverdue, isTodo, toActivity, toDeal,
  type Activity, type CrmClient, type DbRow, type Deal,
} from "./types";

type Convert = (amount: number, ccy: string) => number;
type FmtMoney = (n: number) => string;

const DAY = 864e5;

/** Open to-dos that are overdue or due within `days`, soonest first. */
export function dueFollowUps(activities: Activity[], days = 7, now = Date.now()) {
  return activities
    .filter(a => isTodo(a) && a.dueAt && new Date(a.dueAt).getTime() <= now + days * DAY)
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
}

// ── Dashboard ────────────────────────────────────────────────────────────────
export function CrmDashboardCard({ dealRows, activityRows, clientById, convert, fmtMoney, onOpenCrm }: {
  dealRows: DbRow[];
  activityRows: DbRow[];
  clientById: Map<string, CrmClient>;
  convert: Convert;
  fmtMoney: FmtMoney;
  onOpenCrm: () => void;
}) {
  const deals = useMemo(() => dealRows.map(toDeal), [dealRows]);
  const activities = useMemo(() => activityRows.map(toActivity), [activityRows]);
  if (!deals.length && !activities.length) return null;

  const open = deals.filter(isOpen);
  const month = new Date().toISOString().slice(0, 7);
  const pipeline = open.reduce((s, d) => s + convert(d.value, d.currency), 0);
  const weighted = open.reduce((s, d) => s + convert(d.value, d.currency) * d.probability / 100, 0);
  const won = deals.filter(d => d.stage === "won" && (d.expectedClose || d.createdAt).slice(0, 7) === month);
  const wonValue = won.reduce((s, d) => s + convert(d.value, d.currency), 0);
  const followUps = dueFollowUps(activities);
  const overdue = followUps.filter(a => isOverdue(a)).length;
  const closingSoon = [...open].filter(d => d.expectedClose).sort((a, b) => a.expectedClose.localeCompare(b.expectedClose)).slice(0, 4);

  const kpi = (label: string, value: string, sub?: string, color?: string) => (
    <div style={{ flex: 1, minWidth: 130 }}>
      <div style={{ fontSize: 11, color: "var(--text3)", marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 17, fontWeight: 700, color: color || "var(--text)" }}>{value}</div>
      {sub && <div style={{ fontSize: 10, color: "var(--text3)", marginTop: 1 }}>{sub}</div>}
    </div>
  );

  return (
    <div className="card">
      <div className="card-header">
        <span className="card-title">Sales Pipeline</span>
        <button className="btn btn-sm btn-primary" onClick={onOpenCrm}>Open CRM</button>
      </div>
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", paddingBottom: 12, borderBottom: "var(--border)" }}>
        {kpi("Open pipeline", fmtMoney(pipeline), `${open.length} open deal${open.length === 1 ? "" : "s"}`)}
        {kpi("Weighted", fmtMoney(weighted), "value × probability")}
        {kpi("Won this month", fmtMoney(wonValue), `${won.length} deal${won.length === 1 ? "" : "s"}`, "#3B6D11")}
        {kpi("Follow-ups due", String(followUps.length), overdue ? `${overdue} overdue` : "none overdue", overdue ? "#A32D2D" : undefined)}
      </div>
      <div className="grid2" style={{ marginTop: 12, marginBottom: 0 }}>
        <div>
          <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text2)", textTransform: "uppercase", letterSpacing: ".05em", marginBottom: 6 }}>Closing soon</div>
          {closingSoon.length === 0 ? <div style={{ fontSize: 12, color: "var(--text3)" }}>No open deals with a close date</div>
            : closingSoon.map(d => (
              <div key={d.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12, padding: "5px 0" }}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  <span style={{ color: STAGE_COLOR[d.stage], fontWeight: 600 }}>{STAGE_LABEL[d.stage]}</span> · {d.title}
                  <span style={{ color: "var(--text3)" }}> · {clientById.get(d.clientId)?.name ?? ""}</span>
                </span>
                <span style={{ whiteSpace: "nowrap", color: d.expectedClose < new Date().toISOString().slice(0, 10) ? "#A32D2D" : "var(--text3)" }}>{d.expectedClose}</span>
              </div>
            ))}
        </div>
        <div>
          <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text2)", textTransform: "uppercase", letterSpacing: ".05em", marginBottom: 6 }}>Next follow-ups</div>
          {followUps.length === 0 ? <div style={{ fontSize: 12, color: "var(--text3)" }}>Nothing due this week</div>
            : followUps.slice(0, 4).map(a => (
              <div key={a.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12, padding: "5px 0" }}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ACTIVITY_ICON[a.type]} {a.subject}<span style={{ color: "var(--text3)" }}> · {clientById.get(a.clientId)?.name ?? ""}</span></span>
                <span style={{ whiteSpace: "nowrap", color: isOverdue(a) ? "#A32D2D" : "var(--text3)" }}>{fmtDateTime(a.dueAt)}</span>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}

// ── Revenue Target ───────────────────────────────────────────────────────────
/**
 * Compares the year's remaining revenue gap with the weighted value of open
 * deals expected to close that year. Deals with no close date are shown apart.
 */
export function PipelineOutlook({ dealRows, year, target, booked, convert, fmtMoney }: {
  dealRows: DbRow[];
  year: number;
  target: number;
  booked: number;
  convert: Convert;
  fmtMoney: FmtMoney;
}) {
  const deals = useMemo(() => dealRows.map(toDeal), [dealRows]);
  const open = deals.filter(isOpen);
  if (!deals.length) return null;

  const inYear = (d: Deal) => d.expectedClose.startsWith(`${year}-`);
  const dated = open.filter(inYear);
  const undated = open.filter(d => !d.expectedClose);
  const weighted = dated.reduce((s, d) => s + convert(d.value, d.currency) * d.probability / 100, 0);
  const unweighted = dated.reduce((s, d) => s + convert(d.value, d.currency), 0);
  const undatedWeighted = undated.reduce((s, d) => s + convert(d.value, d.currency) * d.probability / 100, 0);
  const gap = Math.max(0, target - booked);
  const projected = booked + weighted;
  const coverage = gap > 0 ? Math.round(100 * weighted / gap) : null;
  const pct = (v: number) => (target > 0 ? Math.min(100, Math.max(0, 100 * v / target)) : 0);

  return (
    <div className="card">
      <div className="card-header">
        <span className="card-title">Pipeline Outlook — {year}</span>
        <span style={{ fontSize: 11, color: "var(--text3)" }}>Open CRM deals expected to close in {year}</span>
      </div>
      {target > 0 && (
        <div style={{ marginBottom: 14 }}>
          <div style={{ height: 14, background: "var(--bg3)", borderRadius: 99, overflow: "hidden", display: "flex" }} role="img"
            aria-label={`Booked ${Math.round(pct(booked))}% of target, weighted pipeline adds ${Math.round(pct(projected) - pct(booked))}%`}>
            <div style={{ width: `${pct(booked)}%`, background: "#3B6D11" }} />
            <div style={{ width: `${pct(projected) - pct(booked)}%`, background: "repeating-linear-gradient(45deg,#534AB7,#534AB7 6px,#7d76cf 6px,#7d76cf 12px)" }} />
          </div>
          <div style={{ display: "flex", gap: 16, fontSize: 11, color: "var(--text3)", marginTop: 6, flexWrap: "wrap" }}>
            <span><span className="legend-dot" style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: "#3B6D11", marginRight: 4 }} />Booked</span>
            <span><span className="legend-dot" style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: "#534AB7", marginRight: 4 }} />Weighted pipeline</span>
            <span style={{ marginLeft: "auto" }}>Target {fmtMoney(target)}</span>
          </div>
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(160px,1fr))", gap: 12 }}>
        <Metric label="Remaining gap" value={fmtMoney(gap)} sub={target > 0 ? `target ${fmtMoney(target)} − booked ${fmtMoney(booked)}` : "no target set"} />
        <Metric label="Weighted pipeline" value={fmtMoney(weighted)} sub={`${dated.length} deal${dated.length === 1 ? "" : "s"} · ${fmtMoney(unweighted)} unweighted`} />
        <Metric label="Gap coverage" value={coverage === null ? (target > 0 ? "Target met" : "—") : `${coverage}%`} sub="weighted pipeline ÷ gap"
          color={coverage === null ? "#3B6D11" : coverage >= 100 ? "#3B6D11" : coverage >= 50 ? "#854F0B" : "#A32D2D"} />
        <Metric label="Projected year-end" value={fmtMoney(projected)} sub={target > 0 ? `${Math.round(100 * projected / target)}% of target` : "booked + weighted"} />
      </div>
      {undated.length > 0 && (
        <div style={{ fontSize: 11, color: "var(--text3)", marginTop: 10 }}>
          {undated.length} open deal{undated.length === 1 ? "" : "s"} ({fmtMoney(undatedWeighted)} weighted) {undated.length === 1 ? "has" : "have"} no expected close date and {undated.length === 1 ? "is" : "are"} not counted.
        </div>
      )}
    </div>
  );
}

function Metric({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <div>
      <div style={{ fontSize: 11, color: "var(--text3)", marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 17, fontWeight: 700, color: color || "var(--text)" }}>{value}</div>
      {sub && <div style={{ fontSize: 10, color: "var(--text3)", marginTop: 1 }}>{sub}</div>}
    </div>
  );
}

// ── Reminders ────────────────────────────────────────────────────────────────
export function CrmFollowUps({ activityRows, clientById, canEdit, onOpen, onDone }: {
  activityRows: DbRow[];
  clientById: Map<string, CrmClient>;
  canEdit: boolean;
  onOpen: (clientId: string) => void;
  onDone: (id: string) => void;
}) {
  const items = useMemo(() => dueFollowUps(activityRows.map(toActivity)), [activityRows]);
  if (!items.length) return null;
  const overdue = items.filter(a => isOverdue(a));
  const soon = items.filter(a => !isOverdue(a));
  return (
    <div className="card">
      <div className="card-header">
        <span className="card-title">👥 CRM Follow-ups</span>
        <span style={{ fontSize: 12, color: "var(--text3)" }}>{overdue.length} overdue · {soon.length} due this week</span>
      </div>
      {[...overdue, ...soon].map(a => {
        const late = isOverdue(a);
        const client = clientById.get(a.clientId);
        return (
          <div key={a.id} style={{ display: "flex", alignItems: "flex-start", gap: 10, padding: "12px 0", borderBottom: "var(--border)" }}>
            <div style={{ width: 30, height: 30, borderRadius: 8, background: late ? "#FCEBEB" : "#FFF4E5", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, flexShrink: 0 }}>{ACTIVITY_ICON[a.type]}</div>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 500 }}>{a.subject}</div>
              <div style={{ fontSize: 11, color: late ? "#A32D2D" : "var(--text3)", marginTop: 2 }}>{client?.name ?? "—"} · {late ? "Overdue since" : "Due"} {fmtDateTime(a.dueAt)}</div>
            </div>
            {client && <button className="btn btn-sm" onClick={() => onOpen(client.id)}>Open</button>}
            {canEdit && <button className="btn btn-sm btn-primary" onClick={() => onDone(a.id)}>✓ Done</button>}
          </div>
        );
      })}
    </div>
  );
}
