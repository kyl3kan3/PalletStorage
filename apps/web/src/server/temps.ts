import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import { dayIn, isDay, workingDaysBetween, type Day } from "@/domain/dates";
import { findSpells, isOut, needsWriteUp } from "@/domain/temperature";
import { allow, fail, inTx, log, OFFICE, STAFF, today, type Ctx } from "./context";
import { setHold, rowsOf } from "./stock";

type ReadingInput = { id?: string; roomId: string; probeId?: string | null; tenths: number; takenAt: Date; note?: string };

/**
 * Log one reading. The phone makes the id, so a reading queued in a dead spot and sent twice is
 * stored once. Late readings are put in their right place in the record.
 */
export const recordReading = (ctx0: Ctx, input: ReadingInput) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...STAFF);
  const now = ctx.now().getTime();
  const at = input.takenAt.getTime();
  if (Number.isNaN(at) || at > now + 5 * 60_000) fail("The reading time is in the future. Check the clock on this device.");
  if (at < now - 14 * 86_400_000) fail("That reading is more than two weeks old.");
  if (!Number.isInteger(input.tenths) || input.tenths < -1000 || input.tenths > 1500) fail("That is not a believable temperature.");
  const [room] = await ctx.db.select().from(s.rooms).where(and(eq(s.rooms.orgId, ctx.orgId), eq(s.rooms.id, input.roomId))).for("update");
  if (!room) fail("That room was not found.");
  const probeId = input.probeId ?? null;
  if (probeId) {
    const [probe] = await ctx.db.select().from(s.probes).where(and(eq(s.probes.orgId, ctx.orgId), eq(s.probes.id, probeId)));
    if (!probe || probe.roomId !== room.id) fail("That sensor is not in this room.");
  }
  const [row] = await ctx.db.insert(s.readings).values({
    ...(input.id ? { id: input.id } : {}), orgId: ctx.orgId, roomId: room.id, probeId, tenths: input.tenths,
    minTenths: room.minTenths, maxTenths: room.maxTenths, out: isOut(input.tenths, room), takenAt: input.takenAt, recordedAt: ctx.now(),
    userId: ctx.userId, note: input.note?.trim() ?? "",
  }).onConflictDoNothing().returning();
  if (row) await rebuildAround(ctx, room.id, probeId, input.takenAt);
  return { out: isOut(input.tenths, room), isNew: Boolean(row) };
});

/**
 * Work out the out-of-range spells between the good readings either side of `at`, and make the
 * stored excursions match. A write-up already made stays with its excursion.
 */
export async function rebuildAround(ctx: Ctx, roomId: string, probeId: string | null, at: Date) {
  const r = s.readings, e = s.excursions;
  const stream = and(eq(r.orgId, ctx.orgId), eq(r.roomId, roomId), probeId ? eq(r.probeId, probeId) : isNull(r.probeId));
  const [prev] = await ctx.db.select({ at: r.takenAt }).from(r).where(and(stream, eq(r.out, false), lt(r.takenAt, at))).orderBy(desc(r.takenAt)).limit(1);
  const [next] = await ctx.db.select({ at: r.takenAt }).from(r).where(and(stream, eq(r.out, false), gt(r.takenAt, at))).orderBy(asc(r.takenAt)).limit(1);
  const readings = await ctx.db.select().from(r).where(and(stream, prev ? gte(r.takenAt, prev.at) : undefined, next ? lte(r.takenAt, next.at) : undefined))
    .orderBy(asc(r.takenAt), asc(r.recordedAt));
  const spells = findSpells(readings);
  const existing = await ctx.db.select().from(e).where(and(eq(e.orgId, ctx.orgId), eq(e.roomId, roomId),
    probeId ? eq(e.probeId, probeId) : isNull(e.probeId), prev ? gte(e.startedAt, prev.at) : undefined, next ? lte(e.startedAt, next.at) : undefined))
    .orderBy(sql`${e.writtenAt} asc nulls last`, asc(e.startedAt));
  const left = [...spells];
  for (const old of existing) {
    const i = left.findIndex((n) => n.startedAt <= old.lastOutAt && n.lastOutAt >= old.startedAt);
    if (i >= 0) await ctx.db.update(e).set(left.splice(i, 1)[0]!).where(eq(e.id, old.id));
    else if (!old.writtenAt) await ctx.db.delete(e).where(eq(e.id, old.id));
  }
  if (left.length) await ctx.db.insert(e).values(left.map((n) => ({ ...n, orgId: ctx.orgId, roomId, probeId })));
}

/** Pallets that sat in the room at any moment of the excursion, including ones that have since moved or shipped. */
export async function palletsExposed(ctx: Ctx, x: { roomId: string; startedAt: Date; endedAt: Date | null }) {
  const end = x.endedAt ?? ctx.now();
  const rows = await ctx.db.execute(sql`
    with stays as (
      select pallet_id, to_position_id, at, lead(at) over (partition by pallet_id order by at, seq) as until
      from movements where org_id = ${ctx.orgId} and kind in ('receive','import','move','stage','ship','void')
    )
    select distinct p.id, p.lpn, p.state, p.hold_reason as "holdReason", a.name as account
    from stays st join positions pos on pos.id = st.to_position_id join pallets p on p.id = st.pallet_id join accounts a on a.id = p.account_id
    where pos.room_id = ${x.roomId} and st.at <= ${end.toISOString()}::timestamptz and (st.until is null or st.until > ${x.startedAt.toISOString()}::timestamptz)
    order by p.lpn`);
  return rowsOf<{ id: string; lpn: string; state: string; holdReason: string | null; account: string }>(rows);
}

export async function listExcursions(ctx: Ctx, opts: { days?: number; roomIds?: string[] } = {}) {
  const since = new Date(ctx.now().getTime() - (opts.days ?? 90) * 86_400_000);
  const rows = await ctx.db.select({ x: s.excursions, room: s.rooms, probe: s.probes.name, by: s.users.name }).from(s.excursions)
    .innerJoin(s.rooms, eq(s.rooms.id, s.excursions.roomId)).leftJoin(s.probes, eq(s.probes.id, s.excursions.probeId)).leftJoin(s.users, eq(s.users.id, s.excursions.writtenBy))
    .where(and(eq(s.excursions.orgId, ctx.orgId), opts.roomIds ? inArray(s.excursions.roomId, opts.roomIds) : undefined,
      sql`(${s.excursions.startedAt} >= ${since.toISOString()}::timestamptz or ${s.excursions.writtenAt} is null)`)).orderBy(desc(s.excursions.startedAt));
  return rows.map((r) => {
    const due = needsWriteUp(r.x, r.room.graceMinutes, ctx.now());
    return { ...r, due, brief: r.x.writtenAt === null && !due && r.x.endedAt !== null };
  });
}

export async function getExcursion(ctx: Ctx, id: string) {
  allow(ctx, ...STAFF);
  const row = (await listExcursions(ctx, { days: 3650 })).find((r) => r.x.id === id);
  if (!row) return null;
  const pad = 3 * 3600_000;
  const readings = await ctx.db.select().from(s.readings).where(and(eq(s.readings.orgId, ctx.orgId), eq(s.readings.roomId, row.x.roomId),
    row.x.probeId ? eq(s.readings.probeId, row.x.probeId) : isNull(s.readings.probeId),
    gte(s.readings.takenAt, new Date(row.x.startedAt.getTime() - pad)), lte(s.readings.takenAt, new Date((row.x.endedAt ?? ctx.now()).getTime() + pad)))).orderBy(asc(s.readings.takenAt));
  return { ...row, readings, exposed: await palletsExposed(ctx, row.x) };
}

export const writeUp = (ctx0: Ctx, id: string, input: { cause: string; action: string; product: "no_effect" | "held" | "destroyed" }) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...STAFF);
  const [x] = await ctx.db.select().from(s.excursions).where(and(eq(s.excursions.orgId, ctx.orgId), eq(s.excursions.id, id))).for("update");
  if (!x) fail("That excursion was not found.");
  if (x.writtenAt) fail("This excursion is already written up.");
  if (!x.endedAt) fail("Log a reading back in range before closing this out.");
  if (!input.cause.trim() || !input.action.trim()) fail("Say what happened and what you did about it.");
  if (!["no_effect", "held", "destroyed"].includes(input.product)) fail("Say what happened to the product.");
  if (input.product !== "held") allow(ctx, ...OFFICE);
  await ctx.db.update(s.excursions).set({ cause: input.cause.trim(), action: input.action.trim(), product: input.product, writtenBy: ctx.userId, writtenAt: ctx.now() }).where(eq(s.excursions.id, id));
  if (input.product !== "held") return 0;
  const live = (await palletsExposed(ctx, x)).filter((p) => ["dock", "stored", "staged"].includes(p.state) && !p.holdReason);
  return live.length ? setHold(ctx, live.map((p) => p.id), `Temperature excursion: ${input.cause.trim()}`) : 0;
});

export async function roomStatus(ctx: Ctx) {
  const rooms = await ctx.db.select().from(s.rooms).where(eq(s.rooms.orgId, ctx.orgId)).orderBy(asc(s.rooms.name));
  // Probe two recent readings per room using the existing index. If their
  // timestamps tie, run the original lookup in the same statement.
  const last = rowsOf<{ roomId: string; tenths: number; takenAt: Date | string; out: boolean }>(await ctx.db.execute(sql`
    with indexed as materialized (
      select r.id as "roomId", last.tenths, last.taken_at as "takenAt", last.out, last.has_tie as "hasTie"
      from rooms r
      cross join lateral (
        select recent.tenths, recent.taken_at, recent.out,
          lead(recent.taken_at) over (order by recent.taken_at desc) = recent.taken_at as has_tie
        from (
          select tenths, taken_at, out from readings
          where org_id = r.org_id and room_id = r.id order by taken_at desc limit 2
        ) recent
        order by recent.taken_at desc limit 1
      ) last
      where r.org_id = ${ctx.orgId}
    ), fallback as materialized (
      select distinct on (room_id) room_id as "roomId", tenths, taken_at as "takenAt", out from readings where org_id = ${ctx.orgId} order by room_id, taken_at desc
    )
    select "roomId", tenths, "takenAt", out from indexed
    where not exists (select 1 from indexed where "hasTie")
    union all
    select "roomId", tenths, "takenAt", out from fallback
    where exists (select 1 from indexed where "hasTie")`));
  const space = rowsOf<{ roomId: string; slots: number; used: number }>(await ctx.db.execute(sql`
    select pos.room_id as "roomId", sum(pos.capacity)::int as slots,
      (select count(*) from pallets p join positions q on q.id = p.position_id where q.room_id = pos.room_id)::int as used
    from positions pos where pos.org_id = ${ctx.orgId} and pos.active group by pos.room_id`));
  return rooms.map((room) => {
    const l = last.find((x) => x.roomId === room.id);
    const sp = space.find((x) => x.roomId === room.id);
    const takenAt = l ? new Date(l.takenAt) : null;
    return {
      room, tenths: l?.tenths ?? null, takenAt, out: l?.out ?? false, slots: sp?.slots ?? 0, used: sp?.used ?? 0,
      due: !takenAt || ctx.now().getTime() - takenAt.getTime() > room.checkEveryHours * 3600_000,
    };
  });
}

type ReadingRange = { from: Day; to: Day; roomId?: string; roomIds?: string[] };

function readingsInRange(ctx: Ctx, f: ReadingRange) {
  if (!isDay(f.from) || !isDay(f.to)) fail("Pick valid dates.");
  const local = sql`(${s.readings.takenAt} at time zone ${ctx.tz})::date`;
  return and(eq(s.readings.orgId, ctx.orgId), f.roomId ? eq(s.readings.roomId, f.roomId) : undefined,
    f.roomIds ? inArray(s.readings.roomId, f.roomIds) : undefined, sql`${local} between ${f.from}::date and ${f.to}::date`);
}

/** Readings for the log, one local day range at a time. */
export async function listReadings(ctx: Ctx, f: ReadingRange) {
  return ctx.db.select({ reading: s.readings, room: s.rooms.name, probe: s.probes.name, by: s.users.name }).from(s.readings)
    .innerJoin(s.rooms, eq(s.rooms.id, s.readings.roomId)).leftJoin(s.probes, eq(s.probes.id, s.readings.probeId)).leftJoin(s.users, eq(s.users.id, s.readings.userId))
    .where(readingsInRange(ctx, f)).orderBy(asc(s.rooms.name), asc(s.readings.takenAt)).limit(20000);
}

/** Chart points need no log notes, labels, or author records. Callers pass their already-scoped room IDs. */
export async function listChartReadings(ctx: Ctx, f: { from: Day; to: Day; roomIds: string[] }) {
  const r = s.readings;
  return ctx.db.select({ roomId: r.roomId, takenAt: r.takenAt, tenths: r.tenths, out: r.out, probeId: r.probeId }).from(r)
    .innerJoin(s.rooms, eq(s.rooms.id, r.roomId))
    .where(readingsInRange(ctx, f)).orderBy(asc(s.rooms.name), asc(r.takenAt)).limit(20000);
}

/** Days with readings that nobody has reviewed. The federal rule for storage-only sites allows 7 working days. */
export async function daysToReview(ctx: Ctx) {
  const now = today(ctx);
  const rows = rowsOf<{ day: string; n: number; out: number }>(await ctx.db.execute(sql`
    select d.day::text as day, d.n, d.out from (
      select (taken_at at time zone ${ctx.tz})::date as day, count(*)::int as n, (count(*) filter (where out))::int as out
      from readings where org_id = ${ctx.orgId} group by 1) d
    left join temp_reviews v on v.org_id = ${ctx.orgId} and v.day = d.day
    where v.day is null and d.day < ${now}::date order by d.day`));
  return rows.map((r) => ({ ...r, age: workingDaysBetween(r.day, now), overdue: workingDaysBetween(r.day, now) > 7 }));
}

export const reviewDay = (ctx0: Ctx, day: Day) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...OFFICE);
  if (!isDay(day) || day >= today(ctx)) fail("Review a day once it is over.");
  const open = (await listExcursions(ctx)).filter((r) => r.due && dayIn(ctx.tz, r.x.startedAt) <= day && (!r.x.endedAt || dayIn(ctx.tz, r.x.endedAt) >= day));
  if (open.length) fail(`${open[0]!.room.name} went out of range that day and has no write-up yet.`);
  await ctx.db.insert(s.tempReviews).values({ orgId: ctx.orgId, day, userId: ctx.userId!, at: ctx.now() }).onConflictDoNothing();
});

export const listProbes = (ctx: Ctx) => {
  allow(ctx, ...STAFF);
  return ctx.db.select({
    probe: { id: s.probes.id, name: s.probes.name, active: s.probes.active, sends: sql<boolean>`${s.probes.tokenHash} is not null` }, room: s.rooms.name, roomId: s.rooms.id,
    calibratedOn: sql<string | null>`(select max(c.on_date)::text from calibrations c where c.probe_id = ${s.probes.id})`,
  }).from(s.probes).innerJoin(s.rooms, eq(s.rooms.id, s.probes.roomId)).where(eq(s.probes.orgId, ctx.orgId)).orderBy(asc(s.rooms.name), asc(s.probes.name));
};

export const recordCalibration = (ctx0: Ctx, input: { probeId: string; onDate: Day; referenceTenths: number; readingTenths: number; result: "pass" | "adjusted" | "replaced" }) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...STAFF);
  if (!isDay(input.onDate) || input.onDate > today(ctx)) fail("Pick the date of the check.");
  const [p] = await ctx.db.select().from(s.probes).where(and(eq(s.probes.orgId, ctx.orgId), eq(s.probes.id, input.probeId)));
  if (!p) fail("That sensor was not found.");
  await ctx.db.insert(s.calibrations).values({ ...input, orgId: ctx.orgId, userId: ctx.userId! });
  await log(ctx, "calibration", `${p.name}: ${input.result}`);
});
