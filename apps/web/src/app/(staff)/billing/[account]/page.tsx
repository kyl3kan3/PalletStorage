import Link from "next/link";
import { notFound } from "next/navigation";
import { addChargeAction, createInvoiceAction, removeChargeAction } from "@/app/actions";
import { addDays, monthStart, showDay } from "@/domain/dates";
import { money, plural } from "@/domain/format";
import { CREDIT } from "@/domain/rates";
import { listServices, openCharges, summarize, unbilled } from "@/server/billing";
import { today } from "@/server/context";
import { needOffice, uuidOr404 } from "@/server/session";
import { Empty, Page, Panel, Table } from "@/ui/bits";
import { Do, Form } from "@/ui/forms";

export const metadata = { title: "Review charges" };

export default async function AccountBilling({ params }: PageProps<"/billing/[account]">) {
  const ctx = await needOffice();
  const id = uuidOr404((await params).account);
  const row = (await unbilled(ctx)).find((r) => r.account.id === id);
  if (!row) notFound();
  const [charges, services] = await Promise.all([openCharges(ctx, id), listServices(ctx)]);
  const now = today(ctx), lastMonth = addDays(monthStart(now), -1);
  return (
    <Page title={row.account.name} lead={`${money(row.total)} earned and not invoiced`} actions={<Link className="btn quiet" href={`/customers/${id}`}>Customer and rates</Link>}>
      {row.unpriced > 0 && <p className="notice hot"><span><b>{plural(row.unpriced, "charge")} with no price.</b> Set it before you invoice.</span><Link className="btn quiet" href={`/customers/${id}#rates`}>Set the price</Link></p>}
      <Panel title="Make the invoice">
        {charges.length ? <><Table label="Summary" head={["For", { t: "Quantity", num: true }, { t: "Rate", num: true }, { t: "Amount", num: true }]}>
          {summarize(charges).map((g, i) => <tr key={i}><td>{g.name}</td><td className="num">{g.qty}</td><td className={`num ${g.rateCents === null ? "warn" : ""}`}>{money(g.rateCents)}</td><td className="num">{g.rateCents === null ? "" : money(g.amountCents)}</td></tr>)}
        </Table>
        <Form action={createInvoiceAction.bind(null, id)} className="inline"><label>Bill everything through<input type="date" name="through" defaultValue={charges.some((c) => c.onDate <= lastMonth) ? lastMonth : now} max={now} required /></label><button className="btn main">Create invoice</button></Form>
        <p className="hint">Finished months below the customer&rsquo;s minimum are topped up on the invoice.</p></> : <Empty>Nothing to bill. Everything earned so far is on an invoice.</Empty>}
      </Panel>
      <Panel title="Add a charge or credit"><Form action={addChargeAction.bind(null, id)} className="fields" clears>
        <label>What<select name="code">{services.map((v) => <option key={v.code} value={v.code}>{v.name}, per {v.unit}</option>)}<option value={CREDIT.code}>Credit</option></select></label>
        <label>Quantity<input name="qty" inputMode="decimal" defaultValue="1" required /></label>
        <label>Price each<span className="dollars"><input name="rate" inputMode="decimal" placeholder="From their rates" autoComplete="off" /></span></label>
        <label>Note for the invoice<input name="note" autoComplete="off" /></label><button className="btn quiet">Add</button></Form></Panel>
      <Panel title="Every line" note={charges.length ? plural(charges.length, "line") : undefined}>{charges.length ? <Table label="Open charges" head={["Date", "For", { t: "Quantity", num: true }, { t: "Rate", num: true }, { t: "Amount", num: true }, ""]}>
        {charges.map((c) => <tr key={c.id}><td>{showDay(c.onDate)}</td><td>{c.description}</td><td className="num">{c.qty}</td><td className="num">{money(c.rateCents)}</td><td className={`num ${c.amountCents === null ? "warn" : ""}`}>{money(c.amountCents)}</td><td>{c.sourceKey.startsWith("manual:") && <Do action={removeChargeAction.bind(null, c.id)} sure="Remove this line?">Remove</Do>}</td></tr>)}
      </Table> : <Empty>No open lines.</Empty>}</Panel>
    </Page>
  );
}
