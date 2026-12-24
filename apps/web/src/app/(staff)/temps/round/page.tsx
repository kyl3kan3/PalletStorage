import { showTime } from "@/domain/dates";
import { showLimits, showTemp } from "@/domain/temperature";
import { needStaff } from "@/server/session";
import { roomStatus } from "@/server/temps";
import { Page } from "@/ui/bits";
import { Round } from "@/ui/round";

export const metadata = { title: "Log temperatures" };

export default async function RoundPage() {
  const ctx = await needStaff();
  const rooms = await roomStatus(ctx);
  return (
    <Page title="Log temperatures" lead="Works without a signal. Readings send themselves when you are back in range.">
      <Round userId={ctx.userId!} rooms={rooms.map((r) => ({ id: r.room.id, name: r.room.name, zone: r.room.zone, minTenths: r.room.minTenths, maxTenths: r.room.maxTenths, limits: showLimits(r.room), last: r.takenAt ? `${showTemp(r.tenths)}, ${showTime(r.takenAt, ctx.tz)}` : "Never", due: r.due }))} />
    </Page>
  );
}
