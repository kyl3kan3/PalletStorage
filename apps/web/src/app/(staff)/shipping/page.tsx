import Link from "next/link";
import { showDay } from "@/domain/dates";
import { listOrders } from "@/server/orders";
import { needStaff } from "@/server/session";
import { Empty, Page, Panel, Status, Table } from "@/ui/bits";

export const metadata = { title: "Shipping" };

export default async function Shipping() {
  const ctx = await needStaff();
  const rows = await listOrders(ctx);
  const open = rows.filter((r) => ["requested", "open", "picking"].includes(r.order.status));
  const past = rows.filter((r) => !open.includes(r));
  const table = (list: typeof rows, label: string) => (
    <Table label={label} head={["Order", "Customer", "Going to", "Ship date", { t: "Cases", num: true }, "Status"]}>
      {list.map(({ order: o, account, cases, picks, toPick }) => (
        <tr key={o.id}><td><Link className="code" href={`/shipping/${o.id}`}>{o.number}</Link></td><td>{account.name}</td><td>{o.shipTo.split("\n")[0]}</td><td>{showDay(o.shippedOn ?? o.shipOn)}</td><td className="num">{cases}</td>
          <td><Status is={o.status} />{o.status === "picking" && <small> {picks - toPick} of {picks}</small>}</td></tr>
      ))}
    </Table>
  );
  return (
    <Page title="Shipping" lead="Orders going out" actions={ctx.role !== "floor" && <Link className="btn main" href="/shipping/new">New order</Link>}>
      <Panel title="Open">{open.length ? table(open, "Open orders") : <Empty>No open orders. Customers can request one from their own login.</Empty>}</Panel>
      {past.length > 0 && <Panel title="Shipped and cancelled">{table(past, "Past orders")}</Panel>}
    </Page>
  );
}
