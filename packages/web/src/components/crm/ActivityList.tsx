import {
  ACTIVITY_ICON, activityWhen, fmtDateTime, isOverdue, isTodo,
  type Activity, type Contact, type CrmClient, type Deal,
} from "./types";

export function ActivityList({ activities, clientById, dealById, contactById, canEdit, showClient = true, empty = "No activities", onToggle, onOpen, onOpenClient }: {
  activities: Activity[];
  clientById: Map<string, CrmClient>;
  dealById: Map<string, Deal>;
  contactById: Map<string, Contact>;
  canEdit: boolean;
  showClient?: boolean;
  empty?: string;
  onToggle: (a: Activity) => void;
  onOpen: (a: Activity) => void;
  onOpenClient?: (clientId: string) => void;
}) {
  if (activities.length === 0) return <div style={{ fontSize: 12, color: "var(--text3)", fontStyle: "italic", padding: "10px 0" }}>{empty}</div>;
  const now = Date.now();
  return (
    <div>
      {activities.map(a => {
        const todo = isTodo(a);
        const overdue = isOverdue(a, now);
        const client = clientById.get(a.clientId);
        const deal = dealById.get(a.dealId);
        const contact = contactById.get(a.contactId);
        const meta = [showClient && client?.name, deal && `Deal: ${deal.title}`, contact?.name].filter(Boolean);
        return (
          <div key={a.id} style={{ display: "flex", alignItems: "flex-start", gap: 10, padding: "10px 0", borderBottom: "var(--border)" }}>
            {todo || a.type === "task" ? (
              <input type="checkbox" checked={!todo} disabled={!canEdit} onChange={() => onToggle(a)}
                aria-label={todo ? `Mark "${a.subject}" done` : `Reopen "${a.subject}"`} style={{ marginTop: 6, cursor: canEdit ? "pointer" : "default" }} />
            ) : <span style={{ width: 13 }} />}
            <div style={{ width: 28, height: 28, borderRadius: 8, background: overdue ? "#FCEBEB" : "var(--bg3)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, flexShrink: 0 }}>{ACTIVITY_ICON[a.type]}</div>
            <div style={{ flex: 1, minWidth: 0, cursor: canEdit ? "pointer" : "default" }} onClick={() => canEdit && onOpen(a)}>
              <div style={{ fontSize: 13, fontWeight: 500, color: "var(--text)", textDecoration: !todo && a.type === "task" ? "line-through" : "none", opacity: !todo && a.type === "task" ? 0.7 : 1 }}>{a.subject}</div>
              {meta.length > 0 && (
                <div style={{ fontSize: 11, color: "var(--text3)", marginTop: 2 }}>
                  {showClient && client && onOpenClient
                    ? <><button style={{ border: 0, background: "none", padding: 0, color: "var(--brand)", cursor: "pointer", fontSize: 11 }} onClick={e => { e.stopPropagation(); onOpenClient(client.id); }}>{client.name}</button>{meta.length > 1 ? " · " + meta.slice(1).join(" · ") : ""}</>
                    : meta.join(" · ")}
                </div>
              )}
              {a.notes && <div style={{ fontSize: 12, color: "var(--text2)", marginTop: 4, whiteSpace: "pre-wrap" }}>{a.notes}</div>}
            </div>
            <div style={{ fontSize: 11, whiteSpace: "nowrap", textAlign: "right", color: overdue ? "#A32D2D" : "var(--text3)", fontWeight: overdue ? 600 : 400 }}>
              {todo ? (a.dueAt ? `${overdue ? "Overdue · " : "Due "}${fmtDateTime(a.dueAt)}` : "No due date") : fmtDateTime(activityWhen(a))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
