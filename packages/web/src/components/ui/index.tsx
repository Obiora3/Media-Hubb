// Shared UI primitives used by App.tsx and feature modules (e.g. components/crm).
import { useEffect, type CSSProperties, type ReactNode } from "react";

export const BMAP: Record<string, string> = {
  active: "badge-green", pending: "badge-amber", completed: "badge-blue", delayed: "badge-red",
  overdue: "badge-red", paid: "badge-green", partial: "badge-amber", "on-track": "badge-green",
};

export function SBadge({ s }: { s: string }) {
  return <span className={`badge ${BMAP[s] || "badge-gray"}`}>{s}</span>;
}

export function Modal({ title, onClose, children, wide }: {
  title: ReactNode; onClose: () => void; children?: ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="modal-bg" role="dialog" aria-modal="true" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={wide ? { maxWidth: 680 } : {}}>
        <div className="modal-header"><span className="modal-title">{title}</span><button className="close-btn" onClick={onClose}>✕</button></div>
        {children}
      </div>
    </div>
  );
}

export function FF({ id, label, error, err, required, children, style }: {
  id?: string; label: ReactNode; error?: string; err?: string; required?: boolean;
  children?: ReactNode; style?: CSSProperties;
}) {
  const msg = error || err;
  return (
    <div className="form-row" style={style}>
      <label className="form-label" htmlFor={id}>{label}{required && <span style={{ color: "#e53e3e", marginLeft: 2, fontWeight: 700 }}>*</span>}</label>
      {children}
      {msg && <div className="form-error">{msg}</div>}
    </div>
  );
}

export function RoleGuard({ user, require, children }: {
  user: { role: string; permissions: string[] }; require: string; children?: ReactNode;
}) {
  if (!user.permissions.includes(require)) return <div className="role-lock">🔒 Your role ({user.role}) does not have access to this section.</div>;
  return <>{children}</>;
}
