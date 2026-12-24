import Link from "next/link";
import type { ReactNode } from "react";
import type { Zone } from "@/db/schema";
import { BUILT_IN, zoneLabel } from "@/domain/rates";
import type { Card } from "@/server/billing";

export function Page({ title, lead, actions, children }: { title: ReactNode; lead?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <>
      <header className="page-head">
        <div><h1>{title}</h1>{lead && <p className="lead">{lead}</p>}</div>
        {actions && <div className="actions">{actions}</div>}
      </header>
      {children}
    </>
  );
}

export const Panel = ({ title, note, children, id, className = "" }: { title?: ReactNode; note?: ReactNode; children: ReactNode; id?: string; className?: string }) => (
  <section className={`panel ${className}`} id={id}>
    {title && <header><h2>{title}</h2>{note && <span className="note">{note}</span>}</header>}
    {children}
  </section>
);

export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;
export const ZoneTag = ({ zone }: { zone: Zone }) => <span className={`zone ${zone}`}>{zoneLabel(zone)}</span>;
export const Lpn = ({ lpn, plain }: { lpn: string; plain?: boolean }) => plain ? <span className="code">{lpn}</span> : <Link className="code" href={`/stock/${lpn}`}>{lpn}</Link>;

const TONES: Record<string, string> = {
  expected: "", requested: "do", receiving: "do", received: "done", open: "", picking: "do", shipped: "done", cancelled: "off",
  draft: "do", sent: "", paid: "done", void: "off", dock: "do", stored: "", staged: "do",
};
const WORDS: Record<string, string> = { dock: "On the dock", staged: "Staged", stored: "In racks", receiving: "Unloading", void: "Void" };
export const Status = ({ is }: { is: string }) => <span className={`status ${TONES[is] ?? ""}`}>{WORDS[is] ?? is[0]!.toUpperCase() + is.slice(1)}</span>;

export function Table({ head, children, label }: { head: (string | { t: string; num?: boolean })[]; children: ReactNode; label: string }) {
  return (
    <div className="scroll" tabIndex={0} role="region" aria-label={label}>
      <table><thead><tr>{head.map((h, i) => typeof h === "string" ? <th key={i}>{h}</th> : <th key={i} className={h.num ? "num" : ""}>{h.t}</th>)}</tr></thead><tbody>{children}</tbody></table>
    </div>
  );
}

export type Slot = { bay: number; level: number; aisle: string; capacity: number; used: number; held: number };
/** The rack face, floor level at the bottom, the way you see it from the aisle. */
export function MiniRack({ slots, zone, label }: { slots: Slot[]; zone: Zone; label: string }) {
  const aisles = [...new Set(slots.map((s) => s.aisle))];
  return (
    <div className={`mini ${zone}`} role="img" aria-label={label}>
      {aisles.map((a) => {
        const mine = slots.filter((s) => s.aisle === a);
        const bays = Math.max(...mine.map((s) => s.bay)), levels = Math.max(...mine.map((s) => s.level));
        return (
          <div key={a} className="mini-aisle"><b>{a}</b>
            <div style={{ gridTemplateColumns: `repeat(${bays}, minmax(0, 1fr))` }}>
              {mine.map((s) => <i key={`${s.bay}-${s.level}`} style={{ gridColumn: s.bay, gridRow: levels - s.level + 1 }} className={s.held ? "held" : s.used >= s.capacity ? "full" : s.used ? "part" : ""} />)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function RateFields({ card, services }: { card?: Card; services: { code: string; name: string; unit: string }[] }) {
  const show = (code: string) => (card?.rates[code] === undefined ? "" : (card.rates[code] / 100).toFixed(2));
  const row = (r: { code: string; name: string; unit: string }) => (
    <label key={r.code}>{r.name} <small>per {r.unit}{r.code.startsWith("storage") ? ", per month (or per day on daily terms)" : ""}</small>
      <span className="dollars"><input name={`rate:${r.code}`} inputMode="decimal" autoComplete="off" defaultValue={show(r.code)} placeholder="No price" /></span>
    </label>
  );
  return (
    <>
      <div className="fields rates">{BUILT_IN.map(row)}</div>
      <details><summary>Extra services ({services.length})</summary><div className="fields rates">{services.map(row)}</div></details>
      <p className="hint">Leave a price blank if none is agreed. Work without a price shows up in billing and stops the invoice. It never goes out as $0.</p>
    </>
  );
}

export function Extras({ services }: { services: { code: string; name: string; unit: string }[] }) {
  return (
    <fieldset className="extras"><legend>Any extra work on this truck?</legend>
      {services.map((v) => <label key={v.code}><span>{v.name}</span><input name={`extra:${v.code}`} inputMode="decimal" autoComplete="off" placeholder="0" aria-label={`${v.name}, number of ${v.unit}s`} /><small>{v.unit}s</small></label>)}
    </fieldset>
  );
}
