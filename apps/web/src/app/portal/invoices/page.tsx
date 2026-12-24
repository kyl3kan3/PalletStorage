import Link from "next/link";
import { showDay } from "@/domain/dates";
import { money } from "@/domain/format";
import { listInvoices } from "@/server/billing";
import { needClient } from "@/server/session";
import { Empty, Page, Panel, Status, Table } from "@/ui/bits";

export const metadata = { title: "Invoices" };

export default async function MyInvoices() {
  const rows = await listInvoices(await needClient());
  return (
    <Page title="Invoices"><Panel>{rows.length ? <Table label="Invoices" head={["Invoice", "Dated", "Due", "Status", { t: "Total", num: true }, ""]}>
      {rows.map(({ invoice: i }) => <tr key={i.id}><td><Link className="code" href={`/print/invoice/${i.id}`}>{i.number}</Link></td><td>{showDay(i.issuedOn)}</td><td>{showDay(i.dueOn)}</td><td><Status is={i.status} /></td><td className="num">{money(i.totalCents)}</td><td><a href={`/export/invoice?id=${i.id}`}>Lines as CSV</a></td></tr>)}
    </Table> : <Empty>No invoices yet.</Empty>}</Panel></Page>
  );
}
