import Link from "next/link";
import { monthStart, showDay } from "@/domain/dates";
import { money } from "@/domain/format";
import { listInvoices, unbilled } from "@/server/billing";
import { today } from "@/server/context";
import { needOffice } from "@/server/session";
import { Empty, Page, Panel, Status, Table } from "@/ui/bits";

export const metadata = { title: "Billing" };

export default async function Billing() {
  const ctx = await needOffice();
  const open = await unbilled(ctx);
  const invoices = await listInvoices(ctx);
  const now = today(ctx);
  const owed = invoices.filter((i) => i.invoice.status === "sent");
  const late = owed.filter((i) => i.invoice.dueOn < now);
  const sum = (rows: typeof invoices) => rows.reduce((n, r) => n + r.invoice.totalCents, 0);
  return (
    <Page title="Billing" lead="Storage and handling post by themselves. You turn them into invoices.">
      <dl className="facts figures"><div><dt>Earned, not invoiced</dt><dd className="big">{money(open.reduce((n, o) => n + o.total, 0))}</dd></div><div><dt>Sent, not paid</dt><dd className="big">{money(sum(owed))}</dd></div><div><dt>Past due</dt><dd className={`big ${late.length ? "warn" : ""}`}>{money(sum(late))}</dd></div></dl>
      <Panel title="Ready to invoice">{open.length ? <Table label="Customers" head={["Customer", "Since", "", { t: "Earned", num: true }, ""]}>
        {open.map((o) => <tr key={o.account.id}><td><Link href={`/billing/${o.account.id}`}>{o.account.name}</Link></td><td>{showDay(o.oldest)}</td><td>{o.unpriced > 0 && <span className="status do">{o.unpriced} with no price</span>}</td><td className="num">{money(o.total)}</td><td><Link className="btn quiet" href={`/billing/${o.account.id}`}>Review</Link></td></tr>)}
      </Table> : <Empty>Add a customer first.</Empty>}</Panel>
      <Panel title="Invoices">{invoices.length ? <Table label="Invoices" head={["Invoice", "Customer", "Dated", "Due", "Status", { t: "Total", num: true }]}>
        {invoices.map(({ invoice: i, account }) => <tr key={i.id}><td><Link className="code" href={`/billing/invoices/${i.id}`}>{i.number}</Link></td><td>{account.name}</td><td>{showDay(i.issuedOn)}</td><td className={i.status === "sent" && i.dueOn < now ? "warn" : ""}>{showDay(i.dueOn)}</td><td><Status is={i.status} /></td><td className="num">{money(i.totalCents)}</td></tr>)}
      </Table> : <Empty>No invoices yet.</Empty>}
        {invoices.length > 0 && <details><summary>Download for QuickBooks</summary>
          <form className="filters" action="/export/quickbooks"><label>Invoices dated from<input type="date" name="from" defaultValue={monthStart(now)} required /></label><button className="btn quiet">Download CSV</button></form>
          <p className="hint">Sent and paid invoices, up to 100, for QuickBooks Online&rsquo;s invoice import. QuickBooks does not accept credits in that import, so enter any invoice with a credit by hand. Set up the same customer names there first.</p></details>}</Panel>
    </Page>
  );
}
