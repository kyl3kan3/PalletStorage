import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import * as s from "@/db/schema";
import { hashToken } from "@/server/auth";
import { UserError, type Ctx } from "@/server/context";
import { recordReading } from "@/server/temps";

/** Same sensor and same moment always make the same id, so a gateway can resend safely. */
const idFor = (probeId: string, at: Date) => {
  const h = createHash("sha256").update(`${probeId}:${at.toISOString()}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

/** Sensors post here: `Authorization: Bearer <key>` and `{"tempF": -4.2, "at": "2026-12-24T15:00:00Z"}`. */
export async function POST(req: Request) {
  const key = req.headers.get("authorization")?.match(/^Bearer (\S{20,100})$/)?.[1];
  const db = await getDb();
  const [row] = key ? await db.select({ probe: s.probes, tz: s.orgs.timezone }).from(s.probes).innerJoin(s.orgs, eq(s.orgs.id, s.probes.orgId))
    .where(and(eq(s.probes.tokenHash, hashToken(key)), eq(s.probes.active, true))) : [];
  if (!row) return Response.json({ error: "Unknown sensor key." }, { status: 401 });
  const body = await req.json().catch(() => null) as { tempF?: unknown; at?: unknown } | null;
  if (typeof body?.tempF !== "number") return Response.json({ error: 'Send {"tempF": -4.2}.' }, { status: 400 });
  const takenAt = typeof body.at === "string" ? new Date(body.at) : new Date();
  if (Number.isNaN(takenAt.getTime())) return Response.json({ error: "The time is not valid." }, { status: 400 });
  const ctx: Ctx = { db, orgId: row.probe.orgId, tz: row.tz, userId: null, role: "floor", accountId: null, now: () => new Date() };
  try {
    const { out, isNew } = await recordReading(ctx, { id: idFor(row.probe.id, takenAt), roomId: row.probe.roomId, probeId: row.probe.id, tenths: Math.round(body.tempF * 10), takenAt });
    return Response.json({ stored: isNew, outOfRange: out }, { status: isNew ? 201 : 200 });
  } catch (e) {
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 422 });
    throw e;
  }
}
