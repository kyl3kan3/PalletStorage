import type { ReactNode } from "react";

export const Letterhead = ({ org, title, number, children }: { org: { name: string; address: string; phone: string; email: string }; title: string; number?: string; children?: ReactNode }) => (
  <header className="letterhead">
    <div><strong>{org.name}</strong><p className="address">{[org.address, org.phone, org.email].filter(Boolean).join("\n")}</p></div>
    <div><h1>{title}</h1>{number && <b className="code big">{number}</b>}{children}</div>
  </header>
);
