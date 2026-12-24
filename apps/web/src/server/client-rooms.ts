import { and, eq, inArray } from "drizzle-orm";
import * as s from "@/db/schema";
import type { Ctx } from "./context";

/** The rooms holding this customer's pallets today. Customers see temperatures for these and no others. */
export async function clientRooms(ctx: Ctx) {
  const mine = ctx.db.select({ id: s.positions.roomId }).from(s.pallets).innerJoin(s.positions, eq(s.positions.id, s.pallets.positionId))
    .where(and(eq(s.pallets.orgId, ctx.orgId), eq(s.pallets.accountId, ctx.accountId!)));
  return ctx.db.select().from(s.rooms).where(and(eq(s.rooms.orgId, ctx.orgId), inArray(s.rooms.id, mine))).orderBy(s.rooms.name);
}
