import Link from "next/link";
import { calibrateAction, reviewDayAction } from "@/app/actions";
import { addDays, addMonths, showDay, showTime } from "@/domain/dates";
import { plural } from "@/domain/format";
import { PRODUCT, showLimits, showTemp } from "@/domain/temperature";
import { weekCharts } from "@/server/charts";
import { today } from "@/server/context";
import { needStaff } from "@/server/session";
import { daysToReview, listExcursions, listProbes, roomStatus } from "@/server/temps";
import { Empty, Page, Panel, Table, ZoneTag } from "@/ui/bits";
import { Do, Form } from "@/ui/forms";
import { TempChart } from "@/ui/temp-chart";

export const metadata = { title: "Temperatures" };

export default async function Temps() {
  const ctx = await needStaff();
  const office = ctx.role !== "floor";
  const [rooms, excursions, days, probes] = await Promise.all([roomStatus(ctx), listExcursions(ctx), office ? daysToReview(ctx) : [], listProbes(ctx)]);
  const charts = await weekCharts(ctx, rooms.map((r) => r.room));
  const now = today(ctx);
  const shown = excursions.filter((e) => !e.brief);
  return (
    <Page title="Temperatures" lead="The last 7 days in every room" actions={<Link className="btn main" href="/temps/round">Log temperatures</Link>}>
      <div className="charts">
        {charts.map(({ room, chart }) => { const r = rooms.find((x) => x.room.id === room.id)!; return (
          <Panel key={room.id} title={<>{room.name} <ZoneTag zone={room.zone} /></>} note={showLimits(room)} className={r.out ? "is-out" : ""}>
            <p className="reading"><b>{r.tenths === null ? "No reading" : showTemp(r.tenths)}</b><small>{r.takenAt && showTime(r.takenAt, ctx.tz)}{r.due && ". Check due"}</small></p>
            <TempChart {...chart} />
          </Panel>); })}
      </div>

      <Panel title="Out of range" note="Last 90 days">
        {shown.length ? <Table label="Excursions" head={["Room", "Started", "Back in range", { t: "Worst", num: true }, "Outcome", ""]}>
          {shown.map((e) => <tr key={e.x.id}><td>{e.room.name}{e.probe && <small> {e.probe}</small>}</td><td>{showTime(e.x.startedAt, ctx.tz)}</td><td>{e.x.endedAt ? showTime(e.x.endedAt, ctx.tz) : <span className="status do">Still out</span>}</td><td className="num">{showTemp(e.x.peakTenths)}</td>
            <td>{e.x.product ? PRODUCT[e.x.product] : e.due ? <span className="status do">Needs a write-up</span> : ""}</td><td><Link href={`/temps/${e.x.id}`}>Open</Link></td></tr>)}
        </Table> : <Empty>Nothing went out of range for longer than the defrost allowance.</Empty>}
        {excursions.some((e) => e.brief) && <p className="hint">{plural(excursions.filter((e) => e.brief).length, "short spike")} within the defrost allowance {excursions.filter((e) => e.brief).length === 1 ? "is" : "are"} not listed. The readings are in the log.</p>}
      </Panel>

      {office && <Panel title="Daily sign-off" id="review" note={days.length ? plural(days.length, "day") : undefined}>
        <p>Someone in the office looks over each finished day. Federal rules for refrigerated storage expect it within 7 working days.</p>
        {days.length ? <Table label="Days to sign off" head={["Day", { t: "Readings", num: true }, { t: "Out of range", num: true }, "", ""]}>
          {days.slice(0, 14).map((d) => <tr key={d.day}><td>{showDay(d.day)} {d.overdue && <span className="status do">Overdue</span>}</td><td className="num">{d.n}</td><td className={`num ${d.out ? "warn" : ""}`}>{d.out}</td><td><Link href={`/print/temps?from=${d.day}&to=${d.day}`}>See the log</Link></td><td><Do action={reviewDayAction.bind(null, d.day)}>Sign off</Do></td></tr>)}
        </Table> : <Empty>Every finished day is signed off.</Empty>}
      </Panel>}

      <Panel title="Print or download the log">
        <form className="filters" action="/print/temps">
          <label>From<input type="date" name="from" defaultValue={addDays(now, -30)} max={now} required /></label><label>To<input type="date" name="to" defaultValue={now} max={now} required /></label>
          <label>Room<select name="room" defaultValue=""><option value="">All rooms</option>{rooms.map((r) => <option key={r.room.id} value={r.room.id}>{r.room.name}</option>)}</select></label>
          <button className="btn quiet">Open the log</button><button className="btn quiet" formAction="/export/temps">Download CSV</button>
        </form>
      </Panel>

      <Panel title="Sensors and thermometers">
        {probes.length ? <Table label="Sensors" head={["Sensor", "Room", "Readings arrive", "Last accuracy check"]}>
          {probes.map((p) => <tr key={p.probe.id}><td>{p.probe.name}</td><td>{p.room}</td><td>{p.probe.sends ? "By itself" : "By hand"}</td><td>{p.calibratedOn ? showDay(p.calibratedOn) : "Never"} {(!p.calibratedOn || p.calibratedOn < addMonths(now, -12)) && <span className="status do">Due</span>}</td></tr>)}
        </Table> : <Empty>No sensors yet. The office can add them in Settings.</Empty>}
        {probes.length > 0 && <details><summary>Record an accuracy check</summary><Form action={calibrateAction} className="fields" clears>
          <label>Sensor<select name="probeId" required defaultValue=""><option value="">Choose</option>{probes.map((p) => <option key={p.probe.id} value={p.probe.id}>{p.probe.name}</option>)}</select></label>
          <label>Checked on<input type="date" name="onDate" defaultValue={now} max={now} required /></label>
          <label>Reference thermometer °F<input name="reference" required autoComplete="off" /></label><label>Sensor showed °F<input name="reading" required autoComplete="off" /></label>
          <label>Result<select name="result"><option value="pass">Accurate</option><option value="adjusted">Adjusted</option><option value="replaced">Replaced</option></select></label>
          <button className="btn quiet">Save check</button></Form></details>}
      </Panel>
    </Page>
  );
}
