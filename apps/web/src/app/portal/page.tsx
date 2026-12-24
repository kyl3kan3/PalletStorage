import Link from "next/link";
import { showDay } from "@/domain/dates";
import { plural } from "@/domain/format";
import { listReceipts } from "@/server/receiving";
import { needClient } from "@/server/session";
import { listStock } from "@/server/stock";
import { Empty, Lpn, Page, Panel, Status, Table, ZoneTag } from "@/ui/bits";

export const metadata = { title: "My stock" };

export default async function MyStock() {
  const ctx = await needClient();
  const [rows, receipts] = await Promise.all([listStock(ctx), listReceipts(ctx)]);
  const products = new Map<string, { item: (typeof rows)[number]["item"]; cases: number; reserved: number; held: number; pallets: Set<string>; first: string | null }>();
  for (const r of rows) {
    const p = products.get(r.item.id) ?? { item: r.item, cases: 0, reserved: 0, held: 0, pallets: new Set<string>(), first: null };
    p.cases += r.content.cases; p.reserved += r.reserved; if (r.pallet.holdReason) p.held += r.content.cases - r.reserved; p.pallets.add(r.pallet.id);
    if (r.content.expiresOn && (!p.first || r.content.expiresOn < p.first)) p.first = r.content.expiresOn;
    products.set(r.item.id, p);
  }
  return (
    <Page title="My stock" lead={`${plural(new Set(rows.map((r) => r.pallet.id)).size, "pallet")} in storage`} actions={<><a className="btn quiet" href="/export/stock">Download CSV</a><Link className="btn main" href="/portal/orders#new">Order a shipment</Link></>}>
      <Panel title="By product">{products.size ? <Table label="Products" head={["Product", "", "Stored", { t: "Pallets", num: true }, { t: "Cases", num: true }, { t: "Free to ship", num: true }, "First to expire"]}>
        {[...products.values()].map((p) => <tr key={p.item.id}><td className="code">{p.item.sku}</td><td>{p.item.description}</td><td><ZoneTag zone={p.item.zone} /></td><td className="num">{p.pallets.size}</td><td className="num">{p.cases}</td><td className="num">{p.cases - p.reserved - p.held}</td><td>{showDay(p.first)}</td></tr>)}
      </Table> : <Empty>Nothing in storage right now.</Empty>}</Panel>
      {rows.length > 0 && <Panel title="By pallet"><Table label="Pallets" head={["Pallet", "Product", "Lot", "Expires", "Received", { t: "Cases", num: true }, "Room", ""]}>
        {rows.map((r) => <tr key={r.content.id}><td><Lpn plain lpn={r.pallet.lpn} /></td><td>{r.item.sku}</td><td>{r.content.lot}</td><td>{showDay(r.content.expiresOn)}</td><td>{showDay(r.pallet.receivedOn)}</td><td className="num">{r.content.cases}</td><td>{r.room ?? "Dock"}</td><td>{r.pallet.holdReason && <span className="status do">On hold</span>}</td></tr>)}
      </Table></Panel>}
      <Panel title="Trucks received">{receipts.length ? <Table label="Receipts" head={["Receipt", "Your number", "Date", { t: "Pallets", num: true }, "Status", ""]}>
        {receipts.slice(0, 20).map(({ receipt: r, pallets }) => <tr key={r.id}><td className="code">{r.number}</td><td>{r.reference}</td><td>{showDay(r.receivedOn ?? r.expectedOn)}</td><td className="num">{pallets || ""}</td><td><Status is={r.status} /></td><td>{r.status === "received" && <Link href={`/print/receipt/${r.id}`}>Receiving report</Link>}</td></tr>)}
      </Table> : <Empty>No trucks yet.</Empty>}</Panel>
    </Page>
  );
}
