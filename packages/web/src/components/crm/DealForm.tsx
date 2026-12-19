import { useMemo, useState } from "react";
import { FF, Modal } from "@/components/ui";
import {
  CURRENCY_CODES, STAGES, STAGE_LABEL, STAGE_PROB, matchNames, money, nameIn,
  type Contact, type CrmClient, type CrmMpo, type DealInput, type Stage,
} from "./types";

export const EMPTY_DEAL: DealInput = {
  clientId: "", contactId: "", title: "", brand: "", value: 0, currency: "NGN",
  stage: "lead", probability: STAGE_PROB.lead, expectedClose: "", mpoId: "", lostReason: "", notes: "",
};

export function DealForm({ initial, isEdit, clients, contacts, mpos, defaultCurrency, onSave, onDelete, onClose }: {
  initial: Partial<DealInput>;
  isEdit: boolean;
  clients: CrmClient[];
  contacts: Contact[];
  mpos: CrmMpo[];
  defaultCurrency: string;
  onSave: (d: DealInput) => Promise<void> | void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<DealInput>({ ...EMPTY_DEAL, currency: defaultCurrency, ...initial });
  // Value is edited as text so typing "1,500.50" or clearing the field behaves naturally.
  const [valueText, setValueText] = useState(form.value ? String(form.value) : "");
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof DealInput>(k: K, v: DealInput[K]) => setForm(f => ({ ...f, [k]: v }));

  const client = clients.find(c => c.id === form.clientId);
  const brands = client?.brands ?? [];
  const clientContacts = contacts.filter(c => c.clientId === form.clientId);
  const clientMpos = useMemo(() => {
    if (!client) return [];
    const names = matchNames(client);
    return mpos.filter(m => nameIn(names, m.client) || nameIn(names, m.agency));
  }, [client, mpos]);

  const setStage = (stage: Stage) => setForm(f => ({ ...f, stage, probability: STAGE_PROB[stage] }));
  const setClient = (clientId: string) => setForm(f => ({ ...f, clientId, contactId: "", brand: "", mpoId: "" }));

  const submit = async () => {
    const e: Record<string, string> = {};
    const value = Number(valueText.replace(/,/g, ""));
    if (!form.title.trim()) e.title = "Required";
    if (!form.clientId) e.clientId = "Choose a company";
    if (valueText && (!isFinite(value) || value < 0)) e.value = "Enter a valid amount";
    setErrs(e);
    if (Object.keys(e).length) return;
    setSaving(true);
    try { await onSave({ ...form, value: value || 0, lostReason: form.stage === "lost" ? form.lostReason : "" }); }
    finally { setSaving(false); }
  };

  const sortedClients = [...clients].filter(c => c.type !== "Vendor").sort((a, b) => a.name.localeCompare(b.name));

  return (
    <Modal title={isEdit ? "Edit Deal" : "New Deal"} onClose={onClose} wide>
      <FF id="dl-title" label="Deal title" required err={errs.title}>
        <input id="dl-title" className={`form-input ${errs.title ? "error" : ""}`} value={form.title} onChange={e => set("title", e.target.value)} placeholder="e.g. Q2 TV campaign" autoFocus={!isEdit} />
      </FF>
      <div className="form-grid">
        <FF id="dl-client" label="Company" required err={errs.clientId}>
          <select id="dl-client" className={`form-input ${errs.clientId ? "error" : ""}`} value={form.clientId} onChange={e => setClient(e.target.value)}>
            <option value="">Select…</option>
            {sortedClients.map(c => <option key={c.id} value={c.id}>{c.name} ({c.type})</option>)}
          </select>
        </FF>
        <FF id="dl-brand" label="Brand">
          {brands.length > 0 ? (
            <select id="dl-brand" className="form-input" value={form.brand} onChange={e => set("brand", e.target.value)}>
              <option value="">—</option>
              {brands.map(b => <option key={b.name} value={b.name}>{b.name}</option>)}
            </select>
          ) : (
            <input id="dl-brand" className="form-input" value={form.brand} onChange={e => set("brand", e.target.value)} placeholder="Optional" />
          )}
        </FF>
      </div>
      <div className="form-grid">
        <FF id="dl-contact" label="Contact">
          <select id="dl-contact" className="form-input" value={form.contactId} onChange={e => set("contactId", e.target.value)} disabled={!form.clientId}>
            <option value="">{form.clientId && !clientContacts.length ? "No contacts for this company" : "—"}</option>
            {clientContacts.map(c => <option key={c.id} value={c.id}>{c.name}{c.role ? ` · ${c.role}` : ""}</option>)}
          </select>
        </FF>
        <FF id="dl-close" label="Expected close">
          <input id="dl-close" type="date" className="form-input" value={form.expectedClose} onChange={e => set("expectedClose", e.target.value)} />
        </FF>
      </div>
      <div className="form-grid">
        <FF id="dl-value" label="Value" err={errs.value}>
          <div style={{ display: "flex", gap: 6 }}>
            <select aria-label="Currency" className="form-input" style={{ width: 90 }} value={form.currency} onChange={e => set("currency", e.target.value)}>
              {CURRENCY_CODES.map(c => <option key={c}>{c}</option>)}
            </select>
            <input id="dl-value" className={`form-input ${errs.value ? "error" : ""}`} inputMode="decimal" value={valueText} onChange={e => setValueText(e.target.value)} placeholder="0" />
          </div>
        </FF>
        <div className="form-grid">
          <FF id="dl-stage" label="Stage">
            <select id="dl-stage" className="form-input" value={form.stage} onChange={e => setStage(e.target.value as Stage)}>
              {STAGES.map(s => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
            </select>
          </FF>
          <FF id="dl-prob" label="Probability %">
            <input id="dl-prob" type="number" min={0} max={100} className="form-input" value={form.probability} onChange={e => set("probability", Number(e.target.value))} />
          </FF>
        </div>
      </div>
      {form.stage === "lost" && (
        <FF id="dl-lost" label="Reason lost">
          <input id="dl-lost" className="form-input" value={form.lostReason} onChange={e => set("lostReason", e.target.value)} placeholder="e.g. budget cut, went with competitor" />
        </FF>
      )}
      {form.stage === "won" && (
        <FF id="dl-mpo" label="Linked MPO">
          <select id="dl-mpo" className="form-input" value={form.mpoId} onChange={e => set("mpoId", e.target.value)} disabled={!form.clientId}>
            <option value="">Not linked yet</option>
            {clientMpos.map(m => <option key={m.id} value={m.id}>{m.campaign || "Untitled"} · {m.start || "no date"} · {money(Number(m.total || m.amount || 0), m.currency)}</option>)}
          </select>
        </FF>
      )}
      <FF id="dl-notes" label="Notes">
        <textarea id="dl-notes" className="form-input" rows={3} value={form.notes} onChange={e => set("notes", e.target.value)} />
      </FF>
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        {onDelete && <button className="btn btn-ghost" style={{ color: "#A32D2D" }} onClick={onDelete}>Delete deal</button>}
        <div style={{ flex: 1 }} />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={submit} disabled={saving}>{saving ? "Saving…" : isEdit ? "Save" : "Create deal"}</button>
      </div>
    </Modal>
  );
}
