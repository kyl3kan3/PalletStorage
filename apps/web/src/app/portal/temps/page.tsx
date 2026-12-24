import { addDays, showTime } from "@/domain/dates";
import { PRODUCT, showLimits, showTemp } from "@/domain/temperature";
import { weekCharts } from "@/server/charts";
import { clientRooms } from "@/server/client-rooms";
import { today } from "@/server/context";
import { needClient } from "@/server/session";
import { listExcursions } from "@/server/temps";
import { Empty, Page, Panel, Table, ZoneTag } from "@/ui/bits";
import { TempChart } from "@/ui/temp-chart";

export const metadata = { title: "Temperatures" };

export default async function MyTemps() {
  const ctx = await needClient();
  const rooms = await clientRooms(ctx);
  const [charts, all] = await Promise.all([weekCharts(ctx, rooms), rooms.length ? listExcursions(ctx, { roomIds: rooms.map((r) => r.id) }) : []]);
  const shown = all.filter((e) => !e.brief);
  const now = today(ctx);
  return (
    <Page title="Temperatures" lead="The last 7 days in the rooms holding your stock" actions={rooms.length > 0 && <a className="btn quiet" href={`/print/temps?from=${addDays(now, -30)}&to=${now}`}>30 day log</a>}>
      {charts.length ? <div className="charts">{charts.map(({ room, chart }) => <Panel key={room.id} title={<>{room.name} <ZoneTag zone={room.zone} /></>} note={showLimits(room)}><TempChart {...chart} /></Panel>)}</div> : <Panel><Empty>You have no stock in storage right now.</Empty></Panel>}
      {rooms.length > 0 && <Panel title="Out of range" note="Last 90 days">{shown.length ? <Table label="Excursions" head={["Room", "Started", "Back in range", { t: "Worst", num: true }, "Outcome"]}>
        {shown.map((e) => <tr key={e.x.id}><td>{e.room.name}</td><td>{showTime(e.x.startedAt, ctx.tz)}</td><td>{e.x.endedAt ? showTime(e.x.endedAt, ctx.tz) : "Not yet"}</td><td className="num">{showTemp(e.x.peakTenths)}</td><td>{e.x.product ? PRODUCT[e.x.product] : "Being looked into"}</td></tr>)}
      </Table> : <Empty>These rooms stayed in range.</Empty>}</Panel>}
    </Page>
  );
}
