import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/pglite/migrator";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { type Db } from "@/db/client";
import * as s from "@/db/schema";
import { weekCharts } from "@/server/charts";
import type { Ctx } from "@/server/context";
import { listChartReadings, listReadings } from "@/server/temps";

const dbClient = new PGlite();
const db = drizzle(dbClient, { schema: s }) as unknown as Db;
const day = "2026-01-10";
const now = new Date("2026-01-10T18:00:00Z");
let ctx: Ctx;
let freezer: typeof s.rooms.$inferSelect;
let spare: typeof s.rooms.$inferSelect;
let otherRoom: typeof s.rooms.$inferSelect;
let probe: typeof s.probes.$inferSelect;

beforeAll(async () => {
  await migrate(drizzle(dbClient), { migrationsFolder: "./drizzle" });
  const [warehouse, other] = await db.insert(s.orgs).values([{ name: "Chart test" }, { name: "Separate test" }]).returning();
  ctx = { db, orgId: warehouse!.id, tz: "America/Chicago", userId: null, role: "owner", accountId: null, now: () => now };
  const rooms = await db.insert(s.rooms).values([
    { orgId: ctx.orgId, name: "Fixture freezer", zone: "frozen", maxTenths: 0 },
    { orgId: ctx.orgId, name: "Fixture spare", zone: "frozen", maxTenths: 0 },
    { orgId: other!.id, name: "Separate warehouse", zone: "frozen", maxTenths: 0 },
  ]).returning();
  [freezer, spare, otherRoom] = [rooms[0]!, rooms[1]!, rooms[2]!];
  probe = (await db.insert(s.probes).values({ orgId: ctx.orgId, roomId: freezer.id, name: "Fixture sensor" }).returning())[0]!;
  await db.insert(s.readings).values([
    { orgId: ctx.orgId, roomId: freezer.id, takenAt: new Date("2026-01-10T05:59:00Z"), tenths: -55, out: false, maxTenths: 0, note: "Prior local day" },
    { orgId: ctx.orgId, roomId: freezer.id, takenAt: new Date("2026-01-10T06:01:00Z"), tenths: -47, out: false, maxTenths: 0, note: "Fictional manual reading" },
    { orgId: ctx.orgId, roomId: freezer.id, takenAt: new Date("2026-01-10T17:00:00Z"), tenths: 2, out: true, maxTenths: 0, probeId: probe.id, note: "Fictional automatic reading" },
    { orgId: ctx.orgId, roomId: spare.id, takenAt: new Date("2026-01-10T16:00:00Z"), tenths: -37, out: false, maxTenths: 0 },
    { orgId: other!.id, roomId: otherRoom.id, takenAt: new Date("2026-01-10T16:00:00Z"), tenths: -51, out: false, maxTenths: 0 },
  ]);
});
afterAll(() => dbClient.close());

describe("temperature chart reads", () => {
  it("loads only chart fields for authorized room IDs in the original local-day range and time order", async () => {
    const range = { from: day, to: day, roomIds: [freezer.id, otherRoom.id] };
    const log = await listReadings(ctx, range);
    expect(log.map((r) => r.reading.note)).toEqual(["Fictional manual reading", "Fictional automatic reading"]);
    expect(log.map((r) => r.probe)).toEqual([null, probe.name]);

    const chart = await listChartReadings(ctx, range);
    const expected = log.map(({ reading: { roomId, takenAt, tenths, out, probeId } }) => ({ roomId, takenAt, tenths, out, probeId }));
    expect(chart).toEqual(expected);
    expect(Buffer.byteLength(JSON.stringify(chart))).toBeLessThan(Buffer.byteLength(JSON.stringify(log)) / 2);
    expect(await listChartReadings(ctx, { ...range, roomIds: [] })).toEqual([]);
    await expect(listChartReadings(ctx, { ...range, from: "invalid" })).rejects.toThrow("Pick valid dates.");
  });

  it("retains chart series order, manual/sensor flags, excursions, and empty rooms", async () => {
    const empty = { ...spare, id: "00000000-0000-4000-8000-000000000001", name: "Fictional empty room" };
    const charts = await weekCharts(ctx, [empty, freezer], 1);
    expect(charts.map((entry) => entry.room.id)).toEqual([empty.id, freezer.id]);
    expect(charts[0]!.chart.points).toEqual([]);
    expect(charts[1]!.chart.points.map(({ v, out, hand }) => ({ v, out, hand }))).toEqual([
      { v: -47, out: false, hand: true },
      { v: 2, out: true, hand: false },
    ]);
  });
});
