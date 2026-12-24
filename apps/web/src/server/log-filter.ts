import { isDay } from "@/domain/dates";
import { clientRooms } from "./client-rooms";
import type { Ctx } from "./context";
import { listReadings } from "./temps";

/** The temperature log a person may see: staff any room, a customer only the rooms holding their stock. */
export async function readLog(ctx: Ctx, q: { from: string; to: string; room: string }) {
  if (!isDay(q.from) || !isDay(q.to) || (q.room && !/^[0-9a-f-]{36}$/i.test(q.room))) return null;
  const mine = ctx.role === "client" ? (await clientRooms(ctx)).map((r) => r.id) : undefined;
  if (mine && !mine.length) return [];
  return listReadings(ctx, { from: q.from, to: q.to, roomId: q.room || undefined, roomIds: mine });
}
