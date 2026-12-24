import Link from "next/link";
import { createOrderAction } from "@/app/actions";
import { showDay } from "@/domain/dates";
import { listOrders } from "@/server/orders";
import { needClient } from "@/server/session";
import { listItems } from "@/server/setup";
import { Empty, Page, Panel, Status, Table } from "@/ui/bits";
import { Form, Lines } from "@/ui/forms";

export const metadata = { title: "Orders" };

export default async function MyOrders() {
  const ctx = await needClient();
  const [rows, items] = await Promise.all([listOrders(ctx), listItems(ctx, ctx.accountId!)]);
  return (
    <Page title="Orders">
      <Panel title="Your orders">{rows.length ? <Table label="Orders" head={["Order", "Your number", "Going to", "Ship date", { t: "Cases", num: true }, "Status", ""]}>
        {rows.map(({ order: o, cases }) => <tr key={o.id}><td className="code">{o.number}</td><td>{o.reference}</td><td>{o.shipTo.split("\n")[0]}</td><td>{showDay(o.shippedOn ?? o.shipOn)}</td><td className="num">{cases}</td><td><Status is={o.status} /></td><td>{o.status === "shipped" && <Link href={`/print/bol/${o.id}`}>Bill of lading</Link>}</td></tr>)}
      </Table> : <Empty>No orders yet.</Empty>}</Panel>
      <Panel title="Order a shipment" id="new">{items.length ? <Form key={rows.length} action={createOrderAction} className="stack">
        <Lines items={items.map(({ id, sku, description, casesPerPallet }) => ({ id, sku, description, casesPerPallet }))} lot />
        <div className="fields"><label>Your order number<input name="reference" autoComplete="off" /></label><label>Ship on<input name="shipOn" type="date" /></label></div>
        <label>Ship to<textarea name="shipTo" rows={3} required placeholder={"Name\nStreet, city, state"} /></label><label>Notes<textarea name="notes" rows={2} /></label>
        <button className="btn main">Send request</button><p className="hint">The warehouse confirms it before picking starts.</p></Form> : <Empty>The warehouse has not set up your products yet.</Empty>}</Panel>
    </Page>
  );
}
