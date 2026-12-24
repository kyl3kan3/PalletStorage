import { drizzle } from "drizzle-orm/postgres-js";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import postgres from "postgres";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * PALLET_DATABASE_URL, not DATABASE_URL, on purpose: the previous version of this app used
 * DATABASE_URL, and this one must never open that database by accident.
 */
const url = () => process.env.PALLET_DATABASE_URL;

/** With no database, `pnpm demo` and Vercel previews run on throwaway in-memory data. */
export const demoMode = () =>
  process.env.DEMO_MODE === "1" || (process.env.VERCEL_ENV === "preview" && !url());

const store = globalThis as unknown as { palletDb?: Promise<Db> };

export const connect = (u: string, max = 10) => {
  const sql = postgres(u, { max, prepare: false });
  return { db: drizzle(sql, { schema }) as unknown as Db, close: () => sql.end() };
};

async function openDemo(): Promise<Db> {
  const { openMemoryDb } = await import("./memory");
  const { seedDemo } = await import("@/server/seed");
  const db = await openMemoryDb();
  await seedDemo(db);
  return db;
}

export function getDb(): Promise<Db> {
  if (store.palletDb) return store.palletDb;
  if (demoMode()) {
    store.palletDb = openDemo();
    store.palletDb.catch(() => { store.palletDb = undefined; });
  } else {
    const u = url();
    if (!u) throw new Error("Set PALLET_DATABASE_URL, or run with DEMO_MODE=1");
    store.palletDb = Promise.resolve(connect(u).db);
  }
  return store.palletDb;
}
