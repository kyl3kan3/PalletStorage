import { notFound } from "next/navigation";
import Link from "next/link";
import { writeUpAction } from "@/app/actions";
import { showTime } from "@/domain/dates";
import { plural } from "@/domain/format";
import { PRODUCT, showLimits, showTemp } from "@/domain/temperature";
import { needStaff, uuidOr404 } from "@/server/session";
import { getExcursion } from "@/server/temps";
import { Empty, Lpn, Page, Panel, Status, Table } from "@/ui/bits";
import { Form } from "@/ui/forms";
import { TempChart } from "@/ui/temp-chart";

export const metadata = { title: "Out of range" };

export default async function Excursion({ params }: PageProps<"/temps/[id]">) {
  const ctx = await needStaff();
  const e = await getExcursion(ctx, uuidOr404((await params).id));
  if (!e) notFound();
  const { x, room, readings, exposed } = e;
  const first = readings[0]!.takenAt.getTime(), last = readings.at(-1)!.takenAt.getTime();
  const span = Math.max(last - first, 3_600_000);
  const ticks = [0.1, 0.5, 0.9].map((f) => { const t = first + span * f; return { t, label: showTime(new Date(t), ctx.tz) }; });
  const minutes = Math.round(((x.endedAt ?? ctx.now()).getTime() - x.startedAt.getTime()) / 60_000);
  const long = minutes < 60 ? plural(minutes, "minute") : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return (
    <Page title={`${room.name} out of range`} lead={`${showTime(x.startedAt, ctx.tz)}, ${x.endedAt ? "for" : "so far"} ${long}`}>
      <dl className="facts"><div><dt>Worst reading</dt><dd className="big">{showTemp(x.peakTenths)}</dd></div><div><dt>Limit</dt><dd>{showLimits(room)}</dd></div><div><dt>Back in range</dt><dd>{x.endedAt ? showTime(x.endedAt, ctx.tz) : "Not yet"}</dd></div><div><dt>Sensor</dt><dd>{e.probe ?? "Taken by hand"}</dd></div></dl>
      <Panel title="Readings"><TempChart name={room.name} zone={room.zone} min={room.minTenths} max={room.maxTenths} from={first} to={first + span} ticks={ticks} points={readings.map((r) => ({ t: r.takenAt.getTime(), v: r.tenths, out: r.out, hand: !r.probeId, when: showTime(r.takenAt, ctx.tz) }))} /></Panel>
      {x.writtenAt ? <Panel title="Write-up" note={`${e.by}, ${showTime(x.writtenAt, ctx.tz)}`}><dl className="facts"><div><dt>What happened</dt><dd>{x.cause}</dd></div><div><dt>What was done</dt><dd>{x.action}</dd></div><div><dt>Product</dt><dd>{x.product && PRODUCT[x.product]}</dd></div></dl></Panel>
        : x.endedAt ? <Panel title="Write it up" className="now"><Form action={writeUpAction.bind(null, x.id)} className="stack">
          <label>What happened<textarea name="cause" rows={2} required placeholder="Door left open during unloading" /></label>
          <label>What did you do about it<textarea name="action" rows={2} required placeholder="Closed the door, checked product temperature" /></label>
          <fieldset className="choices"><legend>What about the product?</legend>
            <label><input type="radio" name="product" value="held" required defaultChecked={ctx.role === "floor"} /> Hold the {plural(exposed.length, "pallet")} until someone checks</label>
            {ctx.role !== "floor" && <><label><input type="radio" name="product" value="no_effect" /> Checked, not affected</label><label><input type="radio" name="product" value="destroyed" /> Destroyed</label></>}
          </fieldset>
          <button className="btn main">Save write-up</button></Form></Panel>
        : <Panel title="Still out of range" className="now"><p>Log a reading once the room is back in range, then come back here to write it up.</p><Link className="btn main" href="/temps/round">Log temperatures</Link></Panel>}
      <Panel title="Pallets that were in the room" note={plural(exposed.length, "pallet")}>
        {exposed.length ? <Table label="Exposed pallets" head={["Pallet", "Customer", "Now", "Hold"]}>{exposed.map((p) => <tr key={p.id}><td><Lpn lpn={p.lpn} /></td><td>{p.account}</td><td><Status is={p.state} /></td><td>{p.holdReason}</td></tr>)}</Table> : <Empty>The room was empty.</Empty>}
      </Panel>
    </Page>
  );
}
