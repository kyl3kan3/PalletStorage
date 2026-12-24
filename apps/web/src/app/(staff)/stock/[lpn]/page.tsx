import Link from "next/link";
import { notFound } from "next/navigation";
import { adjustAction, holdAction, movePalletAction, releaseAction } from "@/app/actions";
import { showDay, showTime } from "@/domain/dates";
import { plural } from "@/domain/format";
import { basisLabel } from "@/domain/rates";
import { needStaff } from "@/server/session";
import { getPallet, suggestPosition } from "@/server/stock";
import { Page, Panel, Status, Table, ZoneTag } from "@/ui/bits";
import { Do, Form } from "@/ui/forms";
import { ScanInput } from "@/ui/scan";

export const metadata = { title: "Pallet" };

const SAID = { receive: "Received", import: "Opening stock", move: "Put in", stage: "Staged for", ship: "Shipped on", adjust: "Count changed", hold: "Put on hold", release: "Released", void: "Voided" } as const;

export default async function Pallet({ params }: PageProps<"/stock/[lpn]">) {
  const ctx = await needStaff();
  const data = await getPallet(ctx, decodeURIComponent((await params).lpn));
  if (!data) notFound();
  const { pallet: p, account, position, room, receipt, contents, history } = data;
  const canMove = p.state === "dock" || p.state === "stored";
  const spot = p.state === "dock" ? await suggestPosition(ctx, p) : null;
  const office = ctx.role !== "floor";
  return (
    <Page title={<>{p.lpn} <Status is={p.state} /></>} lead={<>{account.name} · <ZoneTag zone={p.zone} /></>} actions={<Link className="btn quiet" href={`/print/labels?lpn=${encodeURIComponent(p.lpn)}`}>Print label</Link>}>
      {p.holdReason && <div className="notice hot"><span><b>On hold.</b> {p.holdReason}</span>{office && <Do action={releaseAction.bind(null, p.id)} sure="Release this pallet?">Release</Do>}</div>}
      {canMove && <Panel title={p.state === "dock" ? "Put away" : "Move"} className={p.state === "dock" ? "now" : ""}>
        {spot ? <p>Nearest open slot: <b className="big code">{spot.code}</b> in {spot.room}</p> : p.state === "dock" ? <p className="warn">Every position at this temperature is full.</p> : <p>In <b className="code">{position}</b>, {room?.name}.</p>}
        <Form action={movePalletAction.bind(null, p.lpn)} className="inline" clears><ScanInput name="code" label="Scan the position you put it in" autoFocus={p.state === "dock"} /><button className="btn main">Save position</button></Form>
      </Panel>}
      <Panel title="On this pallet"><Table label="Contents" head={["Product", "", "Lot", "Expires", { t: "Cases", num: true }]}>
        {contents.map(({ content: c, item }) => <tr key={c.id}><td className="code">{item.sku}</td><td>{item.description}</td><td>{c.lot ? <Link href={`/trace?lot=${encodeURIComponent(c.lot)}`}>{c.lot}</Link> : ""}</td><td>{showDay(c.expiresOn)}</td><td className="num">{c.cases}</td></tr>)}
      </Table>
        {canMove && office && <details><summary>Correct a count</summary>{contents.map(({ content: c, item }) => <Form key={c.id} action={adjustAction.bind(null, c.id)} className="fields">
          <label>{item.sku} {c.lot}, cases counted<input name="cases" inputMode="numeric" defaultValue={c.cases} required /></label><label>Why<input name="note" required placeholder="Recount, damaged, shorted" /></label><button className="btn quiet">Save count</button></Form>)}</details>}
        {canMove && !p.holdReason && <details><summary>Put on hold</summary><Form action={holdAction.bind(null, p.id)} className="inline"><label>Why<input name="reason" required /></label><button className="btn quiet">Hold</button></Form></details>}
      </Panel>
      <dl className="facts"><div><dt>Received</dt><dd>{showDay(p.receivedOn)}{receipt && <> on <Link href={`/receiving/${p.receiptId}`}>{receipt}</Link></>}</dd></div><div><dt>Storage terms</dt><dd>{basisLabel(p.basis)}</dd></div>{p.shippedOn && <div><dt>Shipped</dt><dd>{showDay(p.shippedOn)}</dd></div>}</dl>
      <Panel title="History"><ol className="history">{history.map(({ move: m, to, by, order }) => <li key={m.id}><time>{showTime(m.at, ctx.tz)}</time><span>{[SAID[m.kind], to ?? order].filter(Boolean).join(" ")}{m.cases !== 0 && `, ${m.cases > 0 ? "+" : "\u2212"}${plural(Math.abs(m.cases), "case")}`}{m.note && `. ${m.note}`}{by && <small> {by}</small>}</span></li>)}</ol></Panel>
    </Page>
  );
}
