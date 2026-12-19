// CRM data shapes and DB row mappers (rows come from the `contacts` table, migration 028).

export interface Contact {
  id: string;
  clientId: string;
  name: string;
  role: string;
  email: string;
  phone: string;
  isPrimary: boolean;
  notes: string;
}

export type ContactInput = Omit<Contact, "id">;


export const toContact = (r: DbRow): Contact => ({
  id: r.id,
  clientId: String(r.client_id ?? ""),
  name: String(r.name ?? ""),
  role: String(r.role ?? ""),
  email: String(r.email ?? ""),
  phone: String(r.phone ?? ""),
  isPrimary: Boolean(r.is_primary),
  notes: String(r.notes ?? ""),
});

export const fromContact = (c: Partial<ContactInput>): Record<string, unknown> => {
  const row: Record<string, unknown> = {};
  if (c.clientId !== undefined) row.client_id = c.clientId;
  if (c.name !== undefined) row.name = c.name.trim();
  if (c.role !== undefined) row.role = c.role.trim();
  if (c.email !== undefined) row.email = c.email.trim();
  if (c.phone !== undefined) row.phone = c.phone.trim();
  if (c.isPrimary !== undefined) row.is_primary = c.isPrimary;
  if (c.notes !== undefined) row.notes = c.notes;
  return row;
};

/** The subset of the app's client (partner) object the CRM reads. */
export interface CrmClient {
  id: string;
  name: string;
  type: string;
  industry?: string;
  status?: string;
  email?: string;
  phone?: string;
  website?: string;
  address?: string;
  contact?: string;
  contactPerson?: string;
  contactRole?: string;
  brands?: { name: string }[];
}

export interface CrmMpo {
  id: string;
  /** Linked partner (migration 029); "" when unlinked. */
  clientId?: string;
  client?: string;
  agency?: string;
  campaign?: string;
  status?: string;
  start?: string;
  end?: string;
  total?: number;
  amount?: number;
  currency?: string;
}

export interface CrmInvoice {
  id: string;
  clientId?: string;
  client?: string;
  mpo?: string;
  amount?: number;
  paid?: number;
  due?: string;
  currency?: string;
  status?: string;
}

export type DbRow = Record<string, unknown> & { id: string };

/** The mutation surface of useSupabaseTable that the CRM uses. */
export interface TableApi {
  insert: (row: any) => Promise<DbRow | null>;
  update: (id: string, changes: any) => Promise<DbRow | null>;
  remove: (id: string) => Promise<boolean>;
  error: string | null;
}
export type ContactsApi = TableApi;

// ── Deals (pipeline) ─────────────────────────────────────────────────────────
export const STAGES = ["lead", "qualified", "proposal", "negotiation", "won", "lost"] as const;
export type Stage = typeof STAGES[number];
export const STAGE_LABEL: Record<Stage, string> = {
  lead: "Lead", qualified: "Qualified", proposal: "Proposal", negotiation: "Negotiation", won: "Won", lost: "Lost",
};
export const STAGE_COLOR: Record<Stage, string> = {
  lead: "#888", qualified: "#185FA5", proposal: "#534AB7", negotiation: "#854F0B", won: "#3B6D11", lost: "#A32D2D",
};
/** Default win probability when a deal enters a stage. */
export const STAGE_PROB: Record<Stage, number> = {
  lead: 10, qualified: 25, proposal: 50, negotiation: 75, won: 100, lost: 0,
};
export const CURRENCY_CODES = ["NGN", "USD", "GBP", "EUR", "GHS", "KES"] as const;

export interface Deal {
  id: string;
  clientId: string;
  contactId: string;
  title: string;
  brand: string;
  value: number;
  currency: string;
  stage: Stage;
  probability: number;
  expectedClose: string;
  ownerId: string;
  mpoId: string;
  lostReason: string;
  notes: string;
  createdAt: string;
}
export type DealInput = Omit<Deal, "id" | "createdAt" | "ownerId">;

export const toDeal = (r: DbRow): Deal => ({
  id: r.id,
  clientId: String(r.client_id ?? ""),
  contactId: String(r.contact_id ?? ""),
  title: String(r.title ?? ""),
  brand: String(r.brand ?? ""),
  value: Number(r.value ?? 0),
  currency: String(r.currency ?? "NGN"),
  stage: (STAGES as readonly string[]).includes(String(r.stage)) ? (r.stage as Stage) : "lead",
  probability: Number(r.probability ?? 0),
  expectedClose: String(r.expected_close ?? ""),
  ownerId: String(r.owner_id ?? ""),
  mpoId: String(r.mpo_id ?? ""),
  lostReason: String(r.lost_reason ?? ""),
  notes: String(r.notes ?? ""),
  createdAt: String(r.created_at ?? ""),
});

export const fromDeal = (d: Partial<DealInput>): Record<string, unknown> => {
  const row: Record<string, unknown> = {};
  if (d.clientId !== undefined) row.client_id = d.clientId;
  if (d.contactId !== undefined) row.contact_id = d.contactId || null;
  if (d.title !== undefined) row.title = d.title.trim();
  if (d.brand !== undefined) row.brand = d.brand.trim();
  if (d.value !== undefined) row.value = Number(d.value) || 0;
  if (d.currency !== undefined) row.currency = d.currency;
  if (d.stage !== undefined) row.stage = d.stage;
  if (d.probability !== undefined) row.probability = Math.max(0, Math.min(100, Math.round(Number(d.probability) || 0)));
  if (d.expectedClose !== undefined) row.expected_close = d.expectedClose || null;
  if (d.mpoId !== undefined) row.mpo_id = d.mpoId || null;
  if (d.lostReason !== undefined) row.lost_reason = d.lostReason;
  if (d.notes !== undefined) row.notes = d.notes;
  return row;
};

export const isOpen = (d: Deal) => d.stage !== "won" && d.stage !== "lost";

/** Formats per-currency totals ("₦1,000 · $50") so mixed currencies are never summed. */
export function sumByCurrency<T>(rows: T[], amt: (r: T) => number, ccy: (r: T) => string | undefined) {
  const m = new Map<string, number>();
  rows.forEach(r => { const c = ccy(r) || "NGN"; m.set(c, (m.get(c) || 0) + amt(r)); });
  return [...m.entries()].map(([c, v]) => money(v, c)).join(" · ") || money(0);
}

export type ToastFn = (msg: string, type?: string) => void;
export type AuditFn = (action: string, entity: string, entityId: string, detail: string, tag: string) => void;

export interface CrmUser {
  id: string;
  role: string;
  permissions: string[];
}

const SYMBOLS: Record<string, string> = { NGN: "₦", USD: "$", GBP: "£", EUR: "€", GHS: "₵", KES: "KSh" };
export const money = (n: number | undefined, ccy = "NGN") =>
  (SYMBOLS[ccy] ?? ccy + " ") + Number(n || 0).toLocaleString("en", { maximumFractionDigits: 2 });

/** Names an MPO or invoice may use to refer to this client: its own name plus any brand names. */
export const matchNames = (c: CrmClient) =>
  new Set([c.name, ...(c.brands ?? []).map(b => b.name)].filter(Boolean).map(n => n.trim().toLowerCase()));

export const nameIn = (names: Set<string>, v?: string) => !!v && names.has(v.trim().toLowerCase());

/**
 * Whether an MPO / invoice belongs to a partner: by its client_id when linked
 * (migration 029), otherwise by name matching as before.
 */
export const belongsTo = (clientId: string, names: Set<string>, row: { clientId?: string; client?: string; agency?: string }) =>
  row.clientId ? row.clientId === clientId : nameIn(names, row.client) || nameIn(names, row.agency);

export type MatchReason = "agency" | "name" | "brand" | "ambiguous" | "no-match" | "empty" | "follows-mpo";

/** Same as public.name_key (migration 030): lower-case letters and digits only. */
export const nameKey = (v?: string) => (v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Client-side mirror of public.match_client_id (migrations 029/030): candidate
 * partners for a name, used to suggest links. One candidate = a confident match.
 * Aliases live only in the database, so rows they match are already linked there.
 */
export function suggestClients(clients: CrmClient[], agency = "", client = ""): { ids: string[]; reason: MatchReason } {
  const norm = nameKey;
  const a = norm(agency), c = norm(client);
  if (!a && !c) return { ids: [], reason: "empty" };
  const pick = (ids: string[], reason: MatchReason) => ({ ids, reason: ids.length > 1 ? "ambiguous" as const : reason });
  if (a) {
    const ids = clients.filter(x => x.type === "Agency" && norm(x.name) === a).map(x => x.id);
    if (ids.length) return pick(ids, "agency");
  }
  if (c) {
    const byName = clients.filter(x => (x.type === "Client" || x.type === "Agency") && norm(x.name) === c).map(x => x.id);
    if (byName.length) return pick(byName, "name");
    // A row naming an agency we could not match is not linked to another agency by brand.
    if (a) return { ids: [], reason: "no-match" };
    const byBrand = clients.filter(x => x.type === "Agency" && (x.brands ?? []).some(b => norm(b.name) === c)).map(x => x.id);
    if (byBrand.length) return pick(byBrand, "brand");
  }
  return { ids: [], reason: "no-match" };
}

// ── Activities (calls, meetings, emails, notes, tasks) ───────────────────────
export const ACTIVITY_TYPES = ["call", "meeting", "email", "note", "task"] as const;
export type ActivityType = typeof ACTIVITY_TYPES[number];
export const ACTIVITY_ICON: Record<ActivityType, string> = { call: "📞", meeting: "🤝", email: "✉️", note: "📝", task: "☑️" };
export const ACTIVITY_LABEL: Record<ActivityType, string> = { call: "Call", meeting: "Meeting", email: "Email", note: "Note", task: "Task" };

/** An activity with no done_at is a to-do (a task, or a call/meeting scheduled for later). */
export interface Activity {
  id: string;
  clientId: string;
  dealId: string;
  contactId: string;
  type: ActivityType;
  subject: string;
  notes: string;
  dueAt: string;   // ISO timestamp or ""
  doneAt: string;  // ISO timestamp or ""
  ownerId: string;
  createdAt: string;
}
export type ActivityInput = Omit<Activity, "id" | "createdAt" | "ownerId">;

export const toActivity = (r: DbRow): Activity => ({
  id: r.id,
  clientId: String(r.client_id ?? ""),
  dealId: String(r.deal_id ?? ""),
  contactId: String(r.contact_id ?? ""),
  type: (ACTIVITY_TYPES as readonly string[]).includes(String(r.type)) ? (r.type as ActivityType) : "note",
  subject: String(r.subject ?? ""),
  notes: String(r.notes ?? ""),
  dueAt: String(r.due_at ?? ""),
  doneAt: String(r.done_at ?? ""),
  ownerId: String(r.owner_id ?? ""),
  createdAt: String(r.created_at ?? ""),
});

export const fromActivity = (a: Partial<ActivityInput>): Record<string, unknown> => {
  const row: Record<string, unknown> = {};
  if (a.clientId !== undefined) row.client_id = a.clientId || null;
  if (a.dealId !== undefined) row.deal_id = a.dealId || null;
  if (a.contactId !== undefined) row.contact_id = a.contactId || null;
  if (a.type !== undefined) row.type = a.type;
  if (a.subject !== undefined) row.subject = a.subject.trim();
  if (a.notes !== undefined) row.notes = a.notes;
  if (a.dueAt !== undefined) row.due_at = a.dueAt || null;
  if (a.doneAt !== undefined) row.done_at = a.doneAt || null;
  return row;
};

export const isTodo = (a: Activity) => !a.doneAt;
export const isOverdue = (a: Activity, now = Date.now()) => isTodo(a) && !!a.dueAt && new Date(a.dueAt).getTime() < now;
/** When the activity happened or is due — used to sort timelines. */
export const activityWhen = (a: Activity) => a.doneAt || a.dueAt || a.createdAt;

export const fmtDateTime = (iso: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString("en-NG", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};
/** ISO timestamp → value for <input type="datetime-local"> (local time). */
export const toLocalInput = (iso: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : "");
