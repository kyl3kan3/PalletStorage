import Link from "next/link";
import { showLimits, showTemp } from "@/domain/temperature";
import { needStaff } from "@/server/session";
import { roomStatus } from "@/server/temps";
import { Empty, Page, Panel, Table, ZoneTag } from "@/ui/bits";

export const metadata = { title: "Rooms" };

export default async function Rooms() {
  const ctx = await needStaff();
  const rooms = await roomStatus(ctx);
  return (
    <Page title="Rooms" lead="Every rack position and what is in it">
      <Panel>{rooms.length ? <Table label="Rooms" head={["Room", "Stores", { t: "Now", num: true }, "Limit", { t: "Full", num: true }, { t: "Open", num: true }]}>
        {rooms.map((r) => <tr key={r.room.id}><td><Link href={`/rooms/${r.room.id}`}>{r.room.name}</Link></td><td><ZoneTag zone={r.room.zone} /></td><td className={`num ${r.out ? "warn" : ""}`}>{showTemp(r.tenths) || "None"}</td><td>{showLimits(r.room)}</td><td className="num">{r.used}</td><td className="num">{r.slots - r.used}</td></tr>)}
      </Table> : <Empty>No rooms yet. The office adds them in Settings.</Empty>}</Panel>
    </Page>
  );
}
