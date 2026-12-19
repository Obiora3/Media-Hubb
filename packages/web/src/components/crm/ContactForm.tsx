import { useState } from "react";
import { FF, Modal } from "@/components/ui";
import type { ContactInput, CrmClient } from "./types";

const EMPTY: ContactInput = { clientId: "", name: "", role: "", email: "", phone: "", isPrimary: false, notes: "" };

export function ContactForm({ initial, clients, lockClient, onSave, onClose }: {
  initial?: Partial<ContactInput> | null;
  clients: CrmClient[];
  /** Hide the company picker (when adding from a client profile). */
  lockClient?: boolean;
  onSave: (c: ContactInput) => Promise<void> | void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<ContactInput>({ ...EMPTY, ...(initial ?? {}) });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const isEdit = !!initial?.name;
  const set = <K extends keyof ContactInput>(k: K, v: ContactInput[K]) => setForm(f => ({ ...f, [k]: v }));

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!form.name.trim()) e.name = "Required";
    if (!form.clientId) e.clientId = "Choose a company";
    if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) e.email = "Invalid email";
    setErrs(e);
    if (Object.keys(e).length) return;
    setSaving(true);
    try { await onSave(form); } finally { setSaving(false); }
  };

  const sorted = [...clients].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <Modal title={isEdit ? "Edit Contact" : "Add Contact"} onClose={onClose}>
      {!lockClient && (
        <FF id="ct-client" label="Company" required err={errs.clientId}>
          <select id="ct-client" className={`form-input ${errs.clientId ? "error" : ""}`} value={form.clientId} onChange={e => set("clientId", e.target.value)}>
            <option value="">Select…</option>
            {sorted.map(c => <option key={c.id} value={c.id}>{c.name} ({c.type})</option>)}
          </select>
        </FF>
      )}
      <FF id="ct-name" label="Full name" required err={errs.name}>
        <input id="ct-name" className={`form-input ${errs.name ? "error" : ""}`} value={form.name} onChange={e => set("name", e.target.value)} autoFocus />
      </FF>
      <div className="form-grid">
        <FF id="ct-role" label="Job title / role">
          <input id="ct-role" className="form-input" value={form.role} onChange={e => set("role", e.target.value)} placeholder="e.g. Brand Manager" />
        </FF>
        <FF id="ct-phone" label="Phone">
          <input id="ct-phone" className="form-input" value={form.phone} onChange={e => set("phone", e.target.value)} />
        </FF>
      </div>
      <FF id="ct-email" label="Email" err={errs.email}>
        <input id="ct-email" type="email" className={`form-input ${errs.email ? "error" : ""}`} value={form.email} onChange={e => set("email", e.target.value)} />
      </FF>
      <FF id="ct-notes" label="Notes">
        <textarea id="ct-notes" className="form-input" rows={3} value={form.notes} onChange={e => set("notes", e.target.value)} />
      </FF>
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, margin: "4px 0 8px" }}>
        <input type="checkbox" checked={form.isPrimary} onChange={e => set("isPrimary", e.target.checked)} />
        Primary contact for this company
      </label>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={submit} disabled={saving}>{saving ? "Saving…" : isEdit ? "Save" : "Add"}</button>
      </div>
    </Modal>
  );
}
