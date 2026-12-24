import { notFound } from "next/navigation";
import { showDay } from "@/domain/dates";
import { plural } from "@/domain/format";
import { showTemp } from "@/domain/temperature";
import { getOrder } from "@/server/orders";
import { needAnyone, uuidOr404 } from "@/server/session";
import { getOrg } from "@/server/setup";
import { Table } from "@/ui/bits";
import { Letterhead } from "@/ui/letterhead";

export const metadata = { title: "Bill of lading" };

export default async function Bol({ params }: PageProps<"/print/bol/[id]">) {
  const ctx = await needAnyone();
  const data = await getOrder(ctx, uuidOr404((await params).id));
  if (!data || !data.picks.length || data.order.status === "cancelled" || (ctx.role === "client" && data.order.status !== "shipped")) notFound();
  const { order: o, account, picks } = data;
  const lbs = picks.every((p) => p.item.lbsPerCase !== null) ? Math.round(picks.reduce((n, p) => n + p.pick.cases * p.item.lbsPerCase!, 0)) : null;
  return (
    <article className="sheet"><Letterhead org={await getOrg(ctx)} title="Bill of lading" number={o.number} />
      <dl className="facts"><div><dt>Ship to</dt><dd className="address">{o.shipTo}</dd></div><div><dt>For</dt><dd>{account.name}</dd></div><div><dt>Their number</dt><dd>{o.reference || "None given"}</dd></div><div><dt>Ship date</dt><dd>{showDay(o.shippedOn ?? o.shipOn)}</dd></div><div><dt>Carrier</dt><dd>{o.carrier}</dd></div><div><dt>Trailer</dt><dd>{o.trailer}</dd></div><div><dt>Seal</dt><dd>{o.seal}</dd></div><div><dt>Trailer temperature</dt><dd>{showTemp(o.trailerTenths)}</dd></div></dl>
      <Table label="Load" head={["Pallet", "Product", "Lot", "Expires", { t: "Cases", num: true }, { t: "Pounds", num: true }]}>{picks.map((p) => <tr key={p.pick.id}><td className="code">{p.pallet.lpn}</td><td>{p.item.sku} · {p.item.description}</td><td>{p.content.lot}</td><td>{showDay(p.content.expiresOn)}</td><td className="num">{p.pick.cases}</td><td className="num">{p.item.lbsPerCase === null ? "" : Math.round(p.pick.cases * p.item.lbsPerCase).toLocaleString("en-US")}</td></tr>)}
        <tr className="total"><td colSpan={4}>{plural(new Set(picks.map((p) => p.pallet.id)).size, "pallet")}</td><td className="num">{picks.reduce((n, p) => n + p.pick.cases, 0)}</td><td className="num">{lbs?.toLocaleString("en-US")}</td></tr></Table>
      {o.notes && <p>{o.notes}</p>}<div className="sign"><span>Loaded by</span><span>Driver, received in good order</span><span>Consignee</span></div></article>
  );
}
