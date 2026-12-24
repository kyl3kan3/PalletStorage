import Link from "next/link";
import { notFound } from "next/navigation";
import { acceptOrderAction, allocateAction, cancelOrderAction, confirmPickAction, shipOrderAction } from "@/app/actions";
import { showDay } from "@/domain/dates";
import { plural } from "@/domain/format";
import { showTemp } from "@/domain/temperature";
import { listServices } from "@/server/billing";
import { today } from "@/server/context";
import { getOrder } from "@/server/orders";
import { needStaff, uuidOr404 } from "@/server/session";
import { Extras, Lpn, Page, Panel, Status, Table } from "@/ui/bits";
import { Do, Form } from "@/ui/forms";
import { ScanInput } from "@/ui/scan";

export const metadata = { title: "Order" };

export default async function Order({ params }: PageProps<"/shipping/[id]">) {
  const ctx = await needStaff();
  const id = uuidOr404((await params).id);
  const data = await getOrder(ctx, id);
  if (!data) notFound();
  const { order: o, account, lines, picks, extras } = data;
  const office = ctx.role !== "floor";
  const todo = picks.filter((p) => !p.pick.pickedAt);
  const got = (lineId: string) => picks.filter((p) => p.pick.orderLineId === lineId).reduce((n, p) => n + p.pick.cases, 0);
  const short = lines.some((l) => got(l.line.id) < l.line.cases);
  const next = todo[0];

  return (
    <Page title={<>{o.number} <Status is={o.status} /></>} lead={<>{account.name}{o.reference && <> · {o.reference}</>}{o.shipOn && !o.shippedOn && <> · ship {showDay(o.shipOn)}</>}</>}
      actions={<>
        {picks.length > 0 && o.status !== "cancelled" && <Link className="btn quiet" href={`/print/bol/${id}`}>Bill of lading</Link>}
        {office && !["shipped", "cancelled"].includes(o.status) && <Do action={cancelOrderAction.bind(null, id)} sure="Cancel this order?">Cancel order</Do>}
      </>}>
      {o.notes && <p className="notice">{o.notes}</p>}
      {o.status === "requested" && <Panel title="Customer request"><p>{account.name} asked for this from their login.</p>{office ? <Do kind="main" action={acceptOrderAction.bind(null, id)}>Accept the request</Do> : <p>The office needs to accept it first.</p>}</Panel>}
      {o.status === "open" && <Panel title="Ready to pick"><p>This reserves stock, earliest expiry first. Pallets on hold and expired stock are left out.</p><Do kind="main" action={allocateAction.bind(null, id)}>Reserve stock and start picking</Do></Panel>}

      {next && <Panel title="Next pick" note={`${picks.length - todo.length} of ${picks.length} done`} className="now">
        <div className="pick"><span><small>Go to</small><b className="big code">{next.position ?? "Dock"}</b></span><span><small>Pallet</small><b className="big code">{next.pallet.lpn}</b></span><span><small>Take</small><b className="big">{plural(next.pick.cases, "case")}{next.pick.cases === next.content.cases ? "" : ` of ${next.content.cases}`}</b></span></div>
        <p>{next.item.sku} · {next.item.description}{next.content.lot && <> · lot {next.content.lot}</>}</p>
        <Form key={next.pick.id} action={confirmPickAction.bind(null, next.pick.id)} className="inline"><ScanInput name="lpn" label="Scan the pallet to confirm" autoFocus /><button className="btn main">Picked</button></Form>
      </Panel>}

      <Panel title="Order lines"><Table label="Order lines" head={["Product", "", "Lot asked for", { t: "Ordered", num: true }, { t: o.status === "shipped" ? "Shipped" : "Reserved", num: true }]}>
        {lines.map(({ line, item }) => <tr key={line.id}><td className="code">{item.sku}</td><td>{item.description}</td><td>{line.lot || "Any"}</td><td className="num">{line.cases}</td><td className={`num ${["picking", "shipped"].includes(o.status) && got(line.id) < line.cases ? "warn" : ""}`}>{["picking", "shipped"].includes(o.status) ? got(line.id) : ""}</td></tr>)}
      </Table>{o.status === "picking" && short && <p className="with-button">Some of this order has no stock. <Do action={allocateAction.bind(null, id)}>Look again</Do></p>}</Panel>

      {picks.length > 0 && <Panel title="Picks"><Table label="Picks" head={["Pallet", "From", "Product", "Lot", "Expires", { t: "Cases", num: true }, "Picked by"]}>
        {picks.map((p) => <tr key={p.pick.id}><td><Lpn lpn={p.pallet.lpn} /></td><td>{p.position ?? (p.pick.pickedAt ? "Staged" : "Dock")}</td><td>{p.item.sku}</td><td>{p.content.lot}</td><td>{showDay(p.content.expiresOn)}</td><td className="num">{p.pick.cases}</td><td>{p.by ?? (p.pick.pickedAt ? "Yes" : "")}</td></tr>)}
      </Table></Panel>}

      {o.status === "picking" && todo.length === 0 && <Panel title="Load the truck"><Form action={shipOrderAction.bind(null, id)} className="stack">
        <div className="fields">
          <label>Shipped on<input type="date" name="shippedOn" defaultValue={today(ctx)} max={today(ctx)} required /></label>
          <label>Carrier<input name="carrier" required autoComplete="off" /></label>
          <label>Trailer<input name="trailer" autoComplete="off" /></label>
          <label>Seal<input name="seal" autoComplete="off" /></label>
          <label>Trailer temperature °F<input name="trailerTemp" autoComplete="off" placeholder="-4" /></label>
        </div>
        <Extras services={await listServices(ctx)} />
        <button className="btn main">Truck has left</button>
      </Form></Panel>}
      {o.status === "shipped" && <dl className="facts"><div><dt>Shipped</dt><dd>{showDay(o.shippedOn)}</dd></div><div><dt>Carrier</dt><dd>{o.carrier}</dd></div><div><dt>Trailer</dt><dd>{o.trailer || "Not recorded"}</dd></div><div><dt>Seal</dt><dd>{o.seal || "Not recorded"}</dd></div><div><dt>Trailer temperature</dt><dd>{showTemp(o.trailerTenths) || "Not recorded"}</dd></div>
        {extras.length > 0 && <div><dt>Extra work</dt><dd>{extras.map((e) => `${e.description.split(",")[0]} × ${e.qty}`).join(", ")}</dd></div>}</dl>}
      <Panel title="Ship to"><p className="address">{o.shipTo}</p></Panel>
    </Page>
  );
}
