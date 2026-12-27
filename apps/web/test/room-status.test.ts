import { describe, expect, test } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import { PGlite } from "@electric-sql/pglite";
import { roomStatus } from "../src/server/temps";
import type { Ctx } from "../src/server/context";

describe("warehouse room overview query parity", () => {
  test("lists recent readings and resolves equal latest timestamps in three requests", async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        CREATE TABLE rooms(id uuid PRIMARY KEY, org_id uuid NOT NULL, name text NOT NULL, zone text NOT NULL DEFAULT 'frozen', min_tenths int, max_tenths int DEFAULT 0, grace_minutes int NOT NULL DEFAULT 60, check_every_hours int NOT NULL DEFAULT 12, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(org_id,id));
        CREATE TABLE readings(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id uuid NOT NULL, room_id uuid NOT NULL, taken_at timestamptz NOT NULL, tenths int NOT NULL, "out" boolean NOT NULL, FOREIGN KEY (org_id,room_id) REFERENCES rooms(org_id,id));
        CREATE INDEX ON readings(room_id,taken_at);
        CREATE INDEX ON readings(org_id,taken_at);
        CREATE TABLE positions(id uuid PRIMARY KEY,room_id uuid REFERENCES rooms,org_id uuid NOT NULL,capacity int NOT NULL,active boolean NOT NULL DEFAULT true);
        CREATE TABLE pallets(id uuid PRIMARY KEY,position_id uuid REFERENCES positions);
        INSERT INTO rooms(id,org_id,name) VALUES
          ('68900000-0000-4000-8000-000000000001','90700000-0000-4000-8000-000000000001','Walk-In'),
          ('68900000-0000-4000-8000-000000000002','90700000-0000-4000-8000-000000000001','No Readings'),
          ('68900000-0000-4000-8000-000000000003','90700000-0000-4000-8000-000000000002','Other Warehouse');
        INSERT INTO positions(id,room_id,org_id,capacity) VALUES ('03400000-0000-4000-8000-000000000001','68900000-0000-4000-8000-000000000001','90700000-0000-4000-8000-000000000001',5);
        INSERT INTO pallets VALUES ('70700000-0000-4000-8000-000000000001','03400000-0000-4000-8000-000000000001');
        INSERT INTO readings(org_id,room_id,taken_at,tenths,"out")
          SELECT org_id,id,'2026-12-24'::timestamptz + n*interval '10 minutes',-n%200,n%5=0
          FROM rooms CROSS JOIN generate_series(1,1000) n
          WHERE name != 'No Readings';
        ANALYZE rooms;
        ANALYZE readings;
      `);
      const calls: string[] = [];
      const wrap = drizzle(db, {logger: {logQuery(sql) { calls.push(sql); }}});
      const ctx = {db: wrap as unknown as Ctx['db'],orgId:'90700000-0000-4000-8000-000000000001',
        tz:'America/Chicago',userId:null,role:'owner',accountId:null,now:()=>new Date('2027-01-01')} as const;
      const after = await roomStatus(ctx);
      expect(calls).toHaveLength(3);
      expect(after).toEqual([
        expect.objectContaining({room:expect.objectContaining({name:'No Readings'}),tenths:null,takenAt:null,out:false,slots:0,used:0,due:true}),
        expect.objectContaining({room:expect.objectContaining({name:'Walk-In'}),tenths:0,out:true,slots:5,used:1,due:true}),
      ]);
      await db.exec(`INSERT INTO readings(org_id,room_id,taken_at,tenths,"out")
        SELECT org_id,room_id,max(taken_at),-111,false FROM readings
        WHERE room_id='68900000-0000-4000-8000-000000000001' GROUP BY org_id,room_id`);
      // The legacy query leaves tied timestamp ordering unspecified. Compare
      // against that query on the same fixture, rather than selecting by ID.
      const { rows: [latest] } = await db.query<{ tenths: number; out: boolean }>(`
        select distinct on (room_id) room_id as "roomId", tenths, taken_at as "takenAt", out
        from readings where org_id = $1 order by room_id, taken_at desc`, [ctx.orgId]);
      if (!latest) throw new Error("Expected a latest reading for the tied room");
      calls.length = 0;
      const tied = await roomStatus(ctx);
      expect(calls).toHaveLength(3);
      expect(tied[1]).toMatchObject({ tenths: latest.tenths, out: latest.out });
      expect(tied[0]).toEqual(after[0]);
      expect(await roomStatus({...ctx,orgId:'90700000-0000-4000-8000-000000000099'})).toEqual([]);
    } finally { await db.close(); }
  }, 60_000);
});
