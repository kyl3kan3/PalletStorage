import Link from "next/link";
import { notFound } from "next/navigation";
import { addPalletsAction, cancelReceiptAction, finishReceiptAction, removePalletAction, startReceiptAction } from "@/app/actions";
import { showDay } from "@/domain/dates";
import { plural } from "@/domain/format";
import { showTemp } from "@/domain/temperature";
import { listServices } from "@/server/billing";
import { today } from "@/server/context";
import { getReceipt } from "@/server/receiving";
import { needStaff, uuidOr404 } from "@/server/session";
import { listItems } from "@/server/setup";
import { Empty, Extras, Lpn, Page, Panel, Status, Table } from "@/ui/bits";
import { Do, Form, Lines } from "@/ui/forms";

export const metadata = { title: "Receipt" };

export default async function Receipt({ params }: PageProps<"/receiving/[id]">) {
  const ctx = await needStaff();
  const id = uuidOr404((await params).id);
  const data = await getReceipt(ctx, id);
  if (!data) notFound();
  const { receipt: r, account, expected, pallets, extras } = data;
  const [items, services] = r.status === "receiving" ? await Promise.all([listItems(ctx, account.id), listServices(ctx)]) : [[], []];
  const lpns = new Set(pallets.map((p) => p.pallet.lpn));
  const counts = new Map<string, { sku: string; description: string; want: number; got: number }>();
  for (const e of expected) counts.set(e.item.id, { sku: e.item.sku, description: e.item.description, want: (counts.get(e.item.id)?.want ?? 0) + e.line.cases, got: 0 });
  for (const p of pallets) { const c = counts.get(p.item.id) ?? { sku: p.item.sku, description: p.item.description, want: 0, got: 0 }; c.got += p.received; counts.set(p.item.id, c); }

  return (
    <Page title={<>{r.number} <Status is={r.status} /></>} lead={<>{account.name}{r.reference && <> · {r.reference}</>}{r.shippedFrom && <> · from {r.shippedFrom}</>}</>}
      actions={<>{lpns.size > 0 && <><Link className="btn quiet" href={`/print/labels?receipt=${id}`}>Print labels</Link><Link className="btn quiet" href={`/print/receipt/${id}`}>Receiving report</Link></>}
        {r.status === "expected" && ctx.role !== "floor" && <Do action={cancelReceiptAction.bind(null, id)} sure="Cancel this truck?">Cancel truck</Do>}</>}>
      {r.notes && <p className="notice">{r.notes}</p>}

      {r.status === "expected" && <Panel title="The truck is here"><Form action={startReceiptAction.bind(null, id)} className="stack">
        <div className="fields">
          <label>Received on<input type="date" name="receivedOn" defaultValue={today(ctx)} max={today(ctx)} required /></label>
          <label>Carrier<input name="carrier" defaultValue={r.carrier} autoComplete="off" /></label>
          <label>Trailer<input name="trailer" autoComplete="off" /></label>
          <label>Seal<input name="seal" autoComplete="off" /></label>
          <label>Product temperature °F<input name="product" autoComplete="off" placeholder="-4" /></label>
        </div>
        <button className="btn main">Start unloading</button>
      </Form></Panel>}

      {counts.size > 0 && <Panel title="Expected and received"><Table label="Expected and received cases" head={["Product", "", { t: "Expected", num: true }, { t: "Received", num: true }, { t: "Difference", num: true }]}>
        {[...counts.values()].map((c) => <tr key={c.sku}><td className="code">{c.sku}</td><td>{c.description}</td><td className="num">{c.want || ""}</td><td className="num">{c.got}</td><td className={`num ${c.want && c.got !== c.want && r.status !== "expected" ? "warn" : ""}`}>{c.want ? (c.got - c.want > 0 ? "+" : "") + (c.got - c.want) : "not expected"}</td></tr>)}
      </Table></Panel>}

      {r.status === "receiving" && <Panel title="Add pallets">
        {items.length ? <Form key={lpns.size} action={addPalletsAction.bind(null, id)} className="stack">
          <Lines items={items} lot expires fillCases />
          <label className="short">How many pallets exactly like this<input name="copies" inputMode="numeric" defaultValue="1" required /></label>
          <button className="btn main">Add and make labels</button>
        </Form> : <Empty>{account.name} has no products yet. <Link href={`/customers/${account.id}#products`}>Add their products</Link> first.</Empty>}
      </Panel>}

      <Panel title="Pallets" note={lpns.size ? plural(lpns.size, "pallet") : undefined}>
        {pallets.length ? <Table label="Pallets on this receipt" head={["Pallet", "Product", "Lot", "Expires", { t: "Cases in", num: true }, "Where", ""]}>
          {pallets.map((p, i) => { const first = pallets[i - 1]?.pallet.id !== p.pallet.id; return (
            <tr key={p.content.id}><td>{first && <Lpn lpn={p.pallet.lpn} />}</td><td>{p.item.sku} · {p.item.description}</td><td>{p.content.lot}</td><td>{showDay(p.content.expiresOn)}</td><td className="num">{p.received}</td>
              <td>{first && (p.position ?? <Status is={p.pallet.state} />)}</td>
              <td>{first && r.status === "receiving" && <Do action={removePalletAction.bind(null, p.pallet.id)} sure={`Remove ${p.pallet.lpn}?`}>Remove</Do>}</td></tr>); })}
        </Table> : <Empty>{r.status === "expected" ? "Pallets appear here once unloading starts." : "Add the first pallet above."}</Empty>}
      </Panel>

      {r.status === "receiving" && lpns.size > 0 && <Panel title="Finish the truck"><Form action={finishReceiptAction.bind(null, id)} className="stack">
        <Extras services={services} />
        <p className="hint">Finishing charges handling for {plural(lpns.size, "pallet")} and starts storage.</p>
        <button className="btn main">Finish receipt</button>
      </Form></Panel>}

      {r.status === "received" && <dl className="facts"><div><dt>Received</dt><dd>{showDay(r.receivedOn)}</dd></div><div><dt>Carrier</dt><dd>{r.carrier || "Not recorded"}</dd></div><div><dt>Trailer</dt><dd>{r.trailer || "Not recorded"}</dd></div><div><dt>Seal</dt><dd>{r.seal || "Not recorded"}</dd></div><div><dt>Product temperature</dt><dd>{showTemp(r.productTenths) || "Not recorded"}</dd></div>
        {extras.length > 0 && <div><dt>Extra work</dt><dd>{extras.map((e) => `${e.description.split(",")[0]} × ${e.qty}`).join(", ")}</dd></div>}</dl>}
    </Page>
  );
}
