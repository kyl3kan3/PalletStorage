import Link from "next/link";
import { money } from "@/domain/format";
import { unbilled } from "@/server/billing";
import { needOffice } from "@/server/session";
import { listStock } from "@/server/stock";
import { Empty, Page, Panel, Table } from "@/ui/bits";

export const metadata = { title: "Customers" };

export default async function Customers() {
  const ctx = await needOffice();
  const [rows, stock] = await Promise.all([unbilled(ctx), listStock(ctx)]);
  const pallets = (id: string) => new Set(stock.filter((s) => s.account.id === id).map((s) => s.pallet.id)).size;
  return (
    <Page title="Customers" actions={<Link className="btn main" href="/customers/new">New customer</Link>}>
      <Panel>{rows.length ? <Table label="Customers" head={["Customer", "Code", "Contact", { t: "Pallets here", num: true }, { t: "Not invoiced", num: true }]}>
        {rows.map(({ account: a, total }) => <tr key={a.id}><td><Link href={`/customers/${a.id}`}>{a.name}</Link>{!a.active && <span className="status off">Closed</span>}</td><td className="code">{a.code}</td><td>{a.contact}{a.phone && <small> {a.phone}</small>}</td><td className="num">{pallets(a.id)}</td><td className="num">{money(total)}</td></tr>)}
      </Table> : <Empty>No customers yet. Add one with the rates you agreed.</Empty>}</Panel>
    </Page>
  );
}
