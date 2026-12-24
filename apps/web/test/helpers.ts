import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { connect, type Db } from "@/db/client";
import { createWarehouse } from "@/server/auth";
import type { Ctx } from "@/server/context";
import { addPositions, createAccount, createItem, saveRoom } from "@/server/setup";

/** Tests run on real Postgres: row locks, triggers and constraints are part of what is being tested. */
export async function openTestDb() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://ps:ps@localhost:5432/ps_test";
  if (!/test/.test(new URL(url).pathname)) throw new Error("TEST_DATABASE_URL must point at a database with 'test' in its name");
  const { db, close } = connect(url, 5);
  await db.execute(sql`drop schema if exists public cascade`);
  await db.execute(sql`drop schema if exists drizzle cascade`);
  await db.execute(sql`create schema public`);
  await migrate(db as never, { migrationsFolder: "./drizzle" });
  return { db, close };
}

let n = 0;
/** A fresh warehouse with its own clock. Noon Central, so the local date is never in doubt. */
export async function warehouse(db: Db, day = "2026-01-10") {
  n++;
  const { org, user } = await createWarehouse(db, { warehouse: `W${n}`, timezone: "America/Chicago", name: "Owner", email: `o${n}@example.com`, password: "long enough pw" });
  let clock = new Date(`${day}T18:00:00Z`);
  const ctx: Ctx = { db, orgId: org.id, tz: org.timezone, userId: user.id, role: "owner", accountId: null, now: () => clock };
  return { ctx, goTo: (d: string) => { clock = new Date(d.length === 10 ? `${d}T18:00:00Z` : d); } };
}

export const RATES = { storage_frozen: 2000, storage_cooler: 2200, handling_in: 900, handling_out: 900, case_pick: 45, restack: 1200 };

export async function stocked(db: Db, opts: { day?: string; basis?: "anniversary" | "split_month" | "daily"; minimumCents?: number; rates?: Record<string, number> } = {}) {
  const w = await warehouse(db, opts.day);
  const { ctx } = w;
  const freezer = await saveRoom(ctx, null, { name: "Freezer 1", zone: "frozen", minTenths: null, maxTenths: 0, graceMinutes: 60, checkEveryHours: 12 });
  const cooler = await saveRoom(ctx, null, { name: "Cooler", zone: "cooler", minTenths: 330, maxTenths: 380, graceMinutes: 60, checkEveryHours: 12 });
  await addPositions(ctx, { roomId: freezer.id, aisle: "A", bays: 5, levels: 3, capacity: 1 });
  await addPositions(ctx, { roomId: cooler.id, aisle: "C", bays: 2, levels: 1, capacity: 1 });
  const account = await createAccount(ctx, {
    code: "ACME", name: "Acme Foods", contact: "", email: "", phone: "", address: "", termsDays: 30,
    basis: opts.basis ?? "anniversary", minimumCents: opts.minimumCents ?? 0, rates: opts.rates ?? RATES, effectiveOn: "2025-01-01",
  });
  const item = await createItem(ctx, { accountId: account.id, sku: "peas", description: "Frozen peas", zone: "frozen", casesPerPallet: 50, lbsPerCase: 20 });
  return { ...w, freezer, cooler, account, item };
}
