import { addDays, showTime, type Day } from "@/domain/dates";
import type { Zone } from "@/db/schema";
import type { Point } from "@/ui/temp-chart";
import { today, type Ctx } from "./context";
import { listReadings } from "./temps";

type Room = { id: string; name: string; zone: Zone; minTenths: number | null; maxTenths: number | null };

/** The last week of readings, ready to draw, one entry per room. */
export async function weekCharts(ctx: Ctx, rooms: Room[], days = 7) {
  if (!rooms.length) return [];
  const last = today(ctx), first: Day = addDays(last, 1 - days);
  const rows = await listReadings(ctx, { from: first, to: last, roomIds: rooms.map((r) => r.id) });
  const to = ctx.now().getTime(), from = to - days * 86_400_000;
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: ctx.tz, weekday: "short" });
  const ticks = Array.from({ length: days }, (_, i) => { const t = from + (i + 0.5) * 86_400_000; return { t, label: weekday.format(t) }; });
  return rooms.map((room) => ({
    room,
    chart: {
      name: room.name, zone: room.zone, min: room.minTenths, max: room.maxTenths, from, to, ticks,
      points: rows.filter((r) => r.reading.roomId === room.id && r.reading.takenAt.getTime() >= from)
        .map((r): Point => ({ t: r.reading.takenAt.getTime(), v: r.reading.tenths, out: r.reading.out, hand: !r.reading.probeId, when: showTime(r.reading.takenAt, ctx.tz) })),
    },
  }));
}
