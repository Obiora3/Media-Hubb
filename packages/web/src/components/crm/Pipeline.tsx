import { useMemo, useState } from "react";
import {
  STAGES, STAGE_COLOR, STAGE_LABEL, isOpen, money, sumByCurrency,
  type CrmClient, type Deal, type Stage,
} from "./types";

const today = () => new Date().toISOString().slice(0, 10);

export function Pipeline({ deals, clientById, canEdit, canCreateMpo, onOpen, onMove, onCreateMpo, onViewMpo, onOpenClient }: {
  deals: Deal[];
  clientById: Map<string, CrmClient>;
  canEdit: boolean;
  canCreateMpo: boolean;
  onOpen: (d: Deal) => void;
  onMove: (d: Deal, stage: Stage) => void;
  onCreateMpo: (d: Deal) => void;
  onViewMpo: (mpoId: string) => void;
  onOpenClient: (clientId: string) => void;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<Stage | null>(null);

  const byStage = useMemo(() => {
    const m = new Map<Stage, Deal[]>(STAGES.map(s => [s, []]));
    deals.forEach(d => m.get(d.stage)!.push(d));
    m.forEach(list => list.sort((a, b) => (a.expectedClose || "9999").localeCompare(b.expectedClose || "9999")));
    return m;
  }, [deals]);

  const open = deals.filter(isOpen);
  const month = today().slice(0, 7);
  const closed = deals.filter(d => !isOpen(d));
  const wonThisMonth = deals.filter(d => d.stage === "won" && (d.expectedClose || d.createdAt).slice(0, 7) === month);
  const winRate = closed.length ? Math.round(100 * closed.filter(d => d.stage === "won").length / closed.length) : null;

  const drop = (stage: Stage) => {
    const d = deals.find(x => x.id === dragId);
    setDragId(null); setOverStage(null);
    if (d && d.stage !== stage) onMove(d, stage);
  };

  return (
    <div>
      <div className="stat-grid" style={{ marginBottom: 16 }}>
        <div className="stat-card"><div className="stat-label">Open pipeline</div><div className="stat-value" style={{ fontSize: 16 }}>{sumByCurrency(open, d => d.value, d => d.currency)}</div><div className="stat-sub">{open.length} open deal{open.length === 1 ? "" : "s"}</div></div>
        <div className="stat-card"><div className="stat-label">Weighted pipeline</div><div className="stat-value" style={{ fontSize: 16 }}>{sumByCurrency(open, d => d.value * d.probability / 100, d => d.currency)}</div><div className="stat-sub">value × probability</div></div>
        <div className="stat-card"><div className="stat-label">Won this month</div><div className="stat-value" style={{ fontSize: 16 }}>{sumByCurrency(wonThisMonth, d => d.value, d => d.currency)}</div><div className="stat-sub">{wonThisMonth.length} deal{wonThisMonth.length === 1 ? "" : "s"}</div></div>
        <div className="stat-card"><div className="stat-label">Win rate</div><div className="stat-value">{winRate === null ? "—" : `${winRate}%`}</div><div className="stat-sub">of {closed.length} closed</div></div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: `repeat(${STAGES.length}, minmax(210px, 1fr))`, gap: 10, overflowX: "auto", paddingBottom: 8 }}>
        {STAGES.map(stage => {
          const list = byStage.get(stage)!;
          const isOver = overStage === stage && dragId !== null;
          return (
            <div key={stage}
              onDragOver={e => { if (!canEdit || !dragId) return; e.preventDefault(); setOverStage(stage); }}
              onDragLeave={() => setOverStage(s => (s === stage ? null : s))}
              onDrop={e => { e.preventDefault(); drop(stage); }}
              style={{ background: isOver ? "var(--brand-light)" : "var(--bg3)", borderRadius: 10, padding: 8, minHeight: 240, transition: "background .15s", outline: isOver ? "2px dashed var(--brand)" : "none" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "2px 4px 8px", borderBottom: `2px solid ${STAGE_COLOR[stage]}`, marginBottom: 8 }}>
                <span style={{ fontWeight: 700, fontSize: 12, color: STAGE_COLOR[stage], textTransform: "uppercase", letterSpacing: ".05em" }}>{STAGE_LABEL[stage]}</span>
                <span className="badge badge-gray">{list.length}</span>
              </div>
              <div style={{ fontSize: 11, color: "var(--text3)", margin: "0 4px 8px" }}>{list.length ? sumByCurrency(list, d => d.value, d => d.currency) : "—"}</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {list.map(d => {
                  const client = clientById.get(d.clientId);
                  const overdue = isOpen(d) && d.expectedClose && d.expectedClose < today();
                  return (
                    <div key={d.id} className="card" draggable={canEdit}
                      onDragStart={e => { setDragId(d.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", d.id); }}
                      onDragEnd={() => { setDragId(null); setOverStage(null); }}
                      onClick={() => onOpen(d)}
                      style={{ padding: 10, margin: 0, cursor: canEdit ? "grab" : "pointer", opacity: dragId === d.id ? 0.5 : 1 }}>
                      <div style={{ fontWeight: 600, fontSize: 13, color: "var(--text)", marginBottom: 2 }}>{d.title}</div>
                      <button className="btn-ghost" style={{ border: 0, background: "none", padding: 0, fontSize: 11, color: "var(--text2)", cursor: "pointer", textAlign: "left" }}
                        onClick={e => { e.stopPropagation(); if (client) onOpenClient(client.id); }}>
                        {client?.name ?? "Unknown company"}{d.brand ? ` · ${d.brand}` : ""}
                      </button>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 6, fontSize: 12 }}>
                        <span style={{ fontWeight: 600 }}>{money(d.value, d.currency)}</span>
                        {isOpen(d) && <span style={{ color: "var(--text3)" }}>{d.probability}%</span>}
                      </div>
                      {d.expectedClose && <div style={{ fontSize: 11, marginTop: 4, color: overdue ? "#A32D2D" : "var(--text3)" }}>{overdue ? "⚠ " : ""}Close {d.expectedClose}</div>}
                      {d.stage === "lost" && d.lostReason && <div style={{ fontSize: 11, marginTop: 4, color: "var(--text3)", fontStyle: "italic" }}>{d.lostReason}</div>}
                      {d.stage === "won" && (
                        <div style={{ marginTop: 8 }} onClick={e => e.stopPropagation()}>
                          {d.mpoId
                            ? <button className="btn btn-sm" style={{ width: "100%" }} onClick={() => onViewMpo(d.mpoId)}>✓ View MPO</button>
                            : canCreateMpo && <button className="btn btn-sm btn-primary" style={{ width: "100%" }} onClick={() => onCreateMpo(d)}>+ Create MPO</button>}
                        </div>
                      )}
                    </div>
                  );
                })}
                {list.length === 0 && <div style={{ fontSize: 11, color: "var(--text3)", textAlign: "center", padding: "16px 0" }}>{canEdit ? "Drop deals here" : "No deals"}</div>}
              </div>
            </div>
          );
        })}
      </div>
      {canEdit && <div style={{ fontSize: 11, color: "var(--text3)", marginTop: 4 }}>Drag cards between columns to change stage. Click a card to edit.</div>}
    </div>
  );
}
