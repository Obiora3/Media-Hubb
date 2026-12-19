import { useState } from "react";
import { FF, Modal } from "@/components/ui";
import {
  ACTIVITY_ICON, ACTIVITY_LABEL, ACTIVITY_TYPES, fromLocalInput, toLocalInput,
  type ActivityInput, type ActivityType, type Contact, type CrmClient, type Deal,
} from "./types";

export const EMPTY_ACTIVITY: ActivityInput = {
  clientId: "", dealId: "", contactId: "", type: "task", subject: "", notes: "", dueAt: "", doneAt: "",
};

const SUBJECT_HINT: Record<ActivityType, string> = {
  call: "e.g. Discussed Q3 flight plan", meeting: "e.g. Media plan presentation", email: "e.g. Sent rate card",
  note: "e.g. Client prefers prime-time slots", task: "e.g. Send revised proposal",
};

/** Default due time for a new to-do: tomorrow at 10:00. */
const tomorrow10 = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0); return d.toISOString(); };

export function ActivityForm({ initial, isEdit, clients, contacts, deals, lockClient, onSave, onDelete, onClose }: {
  initial: Partial<ActivityInput>;
  isEdit: boolean;
  clients: CrmClient[];
  contacts: Contact[];
  deals: Deal[];
  lockClient?: boolean;
  onSave: (a: ActivityInput) => Promise<void> | void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const start: ActivityInput = { ...EMPTY_ACTIVITY, ...initial };
  const [form, setForm] = useState<ActivityInput>(start);
  // "todo" = scheduled / open; "done" = logged as already happened.
  const [status, setStatus] = useState<"todo" | "done">(isEdit ? (start.doneAt ? "done" : "todo") : start.type === "task" ? "todo" : "done");
  const [when, setWhen] = useState(toLocalInput(
    (isEdit ? (start.doneAt || start.dueAt) : "") || (status === "todo" ? tomorrow10() : new Date().toISOString())));
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof ActivityInput>(k: K, v: ActivityInput[K]) => setForm(f => ({ ...f, [k]: v }));

  const setType = (type: ActivityType) => {
    setForm(f => ({ ...f, type }));
    if (!isEdit) {
      const s = type === "task" ? "todo" : "done";
      setStatus(s);
      setWhen(toLocalInput(s === "todo" ? tomorrow10() : new Date().toISOString()));
    }
  };

  const clientContacts = contacts.filter(c => c.clientId === form.clientId);
  const clientDeals = deals.filter(d => d.clientId === form.clientId);

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!form.subject.trim()) e.subject = "Required";
    if (!form.clientId) e.clientId = "Choose a company";
    if (status === "todo" && !when) e.when = "Set a due date";
    setErrs(e);
    if (Object.keys(e).length) return;
    const ts = fromLocalInput(when);
    const data: ActivityInput = status === "done"
      ? { ...form, doneAt: ts || new Date().toISOString(), dueAt: form.dueAt }
      : { ...form, dueAt: ts, doneAt: "" };
    setSaving(true);
    try { await onSave(data); } finally { setSaving(false); }
  };

  const sortedClients = [...clients].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <Modal title={isEdit ? "Edit Activity" : "Log Activity"} onClose={onClose}>
      <div role="radiogroup" aria-label="Activity type" style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
        {ACTIVITY_TYPES.map(t => (
          <button key={t} role="radio" aria-checked={form.type === t} className={`btn btn-sm ${form.type === t ? "btn-primary" : ""}`} onClick={() => setType(t)}>
            {ACTIVITY_ICON[t]} {ACTIVITY_LABEL[t]}
          </button>
        ))}
      </div>
      <FF id="ac-subject" label="Subject" required err={errs.subject}>
        <input id="ac-subject" className={`form-input ${errs.subject ? "error" : ""}`} value={form.subject} onChange={e => set("subject", e.target.value)} placeholder={SUBJECT_HINT[form.type]} autoFocus />
      </FF>
      {!lockClient && (
        <FF id="ac-client" label="Company" required err={errs.clientId}>
          <select id="ac-client" className={`form-input ${errs.clientId ? "error" : ""}`} value={form.clientId} onChange={e => setForm(f => ({ ...f, clientId: e.target.value, dealId: "", contactId: "" }))}>
            <option value="">Select…</option>
            {sortedClients.map(c => <option key={c.id} value={c.id}>{c.name} ({c.type})</option>)}
          </select>
        </FF>
      )}
      <div className="form-grid">
        <FF id="ac-deal" label="Deal">
          <select id="ac-deal" className="form-input" value={form.dealId} onChange={e => set("dealId", e.target.value)} disabled={!form.clientId}>
            <option value="">—</option>
            {clientDeals.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}
          </select>
        </FF>
        <FF id="ac-contact" label="Contact">
          <select id="ac-contact" className="form-input" value={form.contactId} onChange={e => set("contactId", e.target.value)} disabled={!form.clientId}>
            <option value="">—</option>
            {clientContacts.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </FF>
      </div>
      <div className="form-grid">
        <FF id="ac-status" label="Status">
          <select id="ac-status" className="form-input" value={status} onChange={e => setStatus(e.target.value as "todo" | "done")}>
            <option value="todo">To do (follow up)</option>
            <option value="done">Done (log it)</option>
          </select>
        </FF>
        <FF id="ac-when" label={status === "todo" ? "Due" : "When"} required={status === "todo"} err={errs.when}>
          <input id="ac-when" type="datetime-local" className={`form-input ${errs.when ? "error" : ""}`} value={when} onChange={e => setWhen(e.target.value)} />
        </FF>
      </div>
      <FF id="ac-notes" label="Notes">
        <textarea id="ac-notes" className="form-input" rows={3} value={form.notes} onChange={e => set("notes", e.target.value)} />
      </FF>
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        {onDelete && <button className="btn btn-ghost" style={{ color: "#A32D2D" }} onClick={onDelete}>Delete</button>}
        <div style={{ flex: 1 }} />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={submit} disabled={saving}>{saving ? "Saving…" : isEdit ? "Save" : status === "todo" ? "Add follow-up" : "Log activity"}</button>
      </div>
    </Modal>
  );
}
