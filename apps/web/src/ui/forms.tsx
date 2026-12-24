"use client";

import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { State } from "@/app/actions";

type Action = (state: State, form: FormData) => Promise<State>;

/** Keeps what was typed when the server says no; clears after a success when `clears` is set. */
export function Form({ action, children, clears, className, ...rest }: { action: Action; children: ReactNode; clears?: boolean; className?: string } & { "aria-label"?: string }) {
  const [state, dispatch, busy] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (clears && state && !state.error) {
      ref.current?.reset();
      ref.current?.querySelector<HTMLElement>("[data-first]")?.focus();
    }
  }, [state, clears]);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    startTransition(() => dispatch(data));
  };
  return (
    <form ref={ref} onSubmit={submit} className={className} aria-busy={busy} {...rest}>
      {children}
      <Said state={state} />
    </form>
  );
}

function Said({ state }: { state: State }) {
  if (state?.error) return <p role="alert" className="said bad">{state.error}</p>;
  if (!state?.ok) return null;
  return (
    <div role="status" className="said good">
      {state.ok}
      {state.secret && <Secret text={state.secret} />}
    </div>
  );
}

function Secret({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <span className="secret">
      <code>{text}</code>
      <button type="button" className="btn quiet" onClick={() => navigator.clipboard.writeText(text).then(() => setDone(true))}>{done ? "Copied" : "Copy"}</button>
    </span>
  );
}

/** One-click action. With `sure`, the first press asks and the second one does it. */
export function Do({ action, children, sure, kind = "quiet" }: { action: () => Promise<State>; children: ReactNode; sure?: string; kind?: "quiet" | "main" | "danger" }) {
  const [state, dispatch, busy] = useActionState(async () => action(), null);
  const [asking, setAsking] = useState(false);
  const go = () => { setAsking(false); startTransition(() => dispatch()); };
  return (
    <span className="do">
      {asking ? (
        <span className="ask" role="group" aria-label={sure}>
          <span>{sure}</span>
          <button type="button" className="btn danger" onClick={go} autoFocus>Yes</button>
          <button type="button" className="btn quiet" onClick={() => setAsking(false)}>No</button>
        </span>
      ) : (
        <button type="button" className={`btn ${kind}`} disabled={busy} onClick={() => (sure ? setAsking(true) : go())}>{children}</button>
      )}
      <Said state={state} />
    </span>
  );
}

export type ItemOption = { id: string; sku: string; description: string; casesPerPallet: number | null };

/** Product lines for trucks and orders. Swaps its product list when the customer changes. */
export function Lines({ items, lot, expires, start = 1, fillCases }: { items: ItemOption[]; lot?: boolean; expires?: boolean; start?: number; fillCases?: boolean }) {
  const next = useRef(start);
  const [rows, setRows] = useState(() => Array.from({ length: start }, (_, i) => i));
  return (
    <fieldset className="lines">
      <legend>Products</legend>
      {rows.map((r, i) => (
        <div key={r} className={`line ${lot ? "with-lot" : ""} ${expires ? "with-date" : ""}`}>
          <label className="wide">Product
            <select name="line_item" defaultValue={fillCases && items.length === 1 ? items[0]!.id : ""} onChange={(e) => {
              const it = items.find((x) => x.id === e.target.value);
              const box = e.target.closest(".line")?.querySelector<HTMLInputElement>("[name=line_cases]");
              if (fillCases && box && it?.casesPerPallet) box.value = String(it.casesPerPallet);
            }}>
              <option value="">Choose</option>
              {items.map((it) => <option key={it.id} value={it.id}>{it.sku} · {it.description}</option>)}
            </select>
          </label>
          {lot && <label>Lot<input name="line_lot" autoComplete="off" autoCapitalize="characters" /></label>}
          {expires && <label>Expires<input name="line_expires" type="date" /></label>}
          <label>Cases<input name="line_cases" inputMode="numeric" autoComplete="off" defaultValue={fillCases && items.length === 1 ? items[0]!.casesPerPallet ?? "" : ""} /></label>
          {rows.length > 1 && <button type="button" className="btn quiet drop" aria-label={`Remove line ${i + 1}`} onClick={() => setRows(rows.filter((x) => x !== r))}>Remove</button>}
        </div>
      ))}
      <button type="button" className="btn quiet" onClick={() => setRows([...rows, next.current++])}>Add a product</button>
    </fieldset>
  );
}

export function CustomerLines({ accounts, itemsBy, lot }: { accounts: { id: string; name: string }[]; itemsBy: Record<string, ItemOption[]>; lot?: boolean }) {
  const [id, setId] = useState("");
  return (
    <>
      <label>Customer
        <select name="accountId" value={id} onChange={(e) => setId(e.target.value)} required>
          <option value="">Choose</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>
      {id && <Lines key={id} items={itemsBy[id] ?? []} lot={lot} />}
      {id && !itemsBy[id]?.length && <p className="hint">This customer has no products yet. Add them on the customer&rsquo;s page.</p>}
    </>
  );
}

/** The role decides whether a customer must be picked. */
export function InviteFields({ accounts, owner }: { accounts: { id: string; name: string }[]; owner: boolean }) {
  const [role, setRole] = useState("floor");
  return (
    <>
      <label>Email<input name="email" type="email" required autoComplete="off" /></label>
      <label>They can
        <select name="role" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="floor">Work the dock: trucks, stock, temperatures</option>
          <option value="office">Run the office: all of that plus billing</option>
          {owner && <option value="owner">Do everything, including logins</option>}
          <option value="client">See one customer&rsquo;s stock and invoices</option>
        </select>
      </label>
      {role === "client" && <label>Customer
        <select name="accountId" required defaultValue=""><option value="">Choose</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
      </label>}
    </>
  );
}

export function PrintButton() {
  return <button type="button" className="btn main" onClick={() => window.print()}>Print</button>;
}

export function BackButton() {
  return <button type="button" className="btn quiet" onClick={() => (history.length > 1 ? history.back() : location.assign("/"))}>Back</button>;
}
