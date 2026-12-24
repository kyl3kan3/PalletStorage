import { showDay } from "@/domain/dates";
import { plural } from "@/domain/format";
import type { traceLot } from "@/server/stock";
import { Empty, Lpn, Panel, Status, Table } from "./bits";

export function TraceView({ t }: { t: NonNullable<Awaited<ReturnType<typeof traceLot>>> }) {
  if (!t.stock.length) return <Panel><Empty>No pallet ever carried lot {t.lot}. Check the code against the case label.</Empty></Panel>;
  const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
  const here = t.stock.filter((r) => r.content.cases > 0);
  return (
    <>
      <dl className="facts"><div><dt>Received</dt><dd>{plural(sum(t.stock.map((r) => r.received)), "case")}</dd></div><div><dt>Still here</dt><dd>{plural(sum(here.map((r) => r.content.cases)), "case")}</dd></div><div><dt>Shipped</dt><dd>{plural(sum(t.shipped.map((r) => r.cases)), "case")}</dd></div></dl>
      <Panel title="Came in"><Table label="Received" head={["Pallet", "Customer", "Product", "Received", "Shipped from", { t: "Cases in", num: true }]}>
        {t.stock.map((r) => <tr key={r.content.id}><td><Lpn lpn={r.pallet.lpn} /></td><td>{r.account}</td><td>{r.item.sku} · {r.item.description}</td><td>{showDay(r.pallet.receivedOn)}</td><td>{r.receipt?.shippedFrom ?? "Opening stock"}</td><td className="num">{r.received}</td></tr>)}
      </Table></Panel>
      <Panel title="In the building now">{here.length ? <Table label="On hand" head={["Pallet", "Where", { t: "Cases", num: true }, "Hold"]}>
        {here.map((r) => <tr key={r.content.id}><td><Lpn lpn={r.pallet.lpn} /></td><td>{r.position ? `${r.position}, ${r.room}` : <Status is={r.pallet.state} />}</td><td className="num">{r.content.cases}</td><td>{r.pallet.holdReason}</td></tr>)}
      </Table> : <Empty>None left.</Empty>}</Panel>
      <Panel title="Went out">{t.shipped.length ? <Table label="Shipped" head={["Order", "Shipped", "To", "Carrier", "Pallet", { t: "Cases", num: true }]}>
        {t.shipped.map((r, i) => <tr key={i}><td className="code">{r.order.number}</td><td>{showDay(r.order.shippedOn)}</td><td>{r.order.shipTo.split("\n").join(", ")}</td><td>{r.order.carrier}</td><td className="code">{r.lpn}</td><td className="num">{r.cases}</td></tr>)}
      </Table> : <Empty>None has shipped.</Empty>}</Panel>
    </>
  );
}
