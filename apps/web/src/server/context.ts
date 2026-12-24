import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { audit, counters, type Role } from "@/db/schema";
import * as s from "@/db/schema";
import { dayIn, type Day } from "@/domain/dates";

/** Who is acting, for which warehouse, and when. Every service takes one and scopes every query by orgId. */
export type Ctx = {
  db: Db;
  orgId: string;
  tz: string;
  userId: string | null;
  role: Role;
  /** Client users are locked to one account. */
  accountId: string | null;
  now: () => Date;
};

export const today = (ctx: Ctx): Day => dayIn(ctx.tz, ctx.now());

/** A problem the person can fix. The message is shown to them as is. */
export class UserError extends Error {}
export function fail(message: string): never {
  throw new UserError(message);
}

export function allow(ctx: Ctx, ...roles: Role[]) {
  if (!roles.includes(ctx.role)) fail("Your login does not have access to do that.");
}
export const OFFICE: Role[] = ["owner", "office"];
export const STAFF: Role[] = ["owner", "office", "floor"];

export const inTx = <T>(ctx: Ctx, fn: (ctx: Ctx) => Promise<T>): Promise<T> =>
  ctx.db.transaction((tx) => fn({ ...ctx, db: tx as unknown as Db }));

/** Reserve `count` consecutive numbers; returns the first. Safe when two docks receive at once. */
export async function reserveNumbers(ctx: Ctx, key: string, count = 1, start = 1): Promise<number> {
  const [row] = await ctx.db
    .insert(counters)
    .values({ orgId: ctx.orgId, key, value: start - 1 + count })
    .onConflictDoUpdate({ target: [counters.orgId, counters.key], set: { value: sql`${counters.value} + ${count}` } })
    .returning();
  return row!.value - count + 1;
}

export const log = (ctx: Ctx, action: string, detail: string) =>
  ctx.db.insert(audit).values({ orgId: ctx.orgId, at: ctx.now(), userId: ctx.userId, action, detail });

export async function getAccount(ctx: Ctx, id: string) {
  const [a] = await ctx.db.select().from(s.accounts).where(and(eq(s.accounts.orgId, ctx.orgId), eq(s.accounts.id, id)));
  return a ?? fail("That customer was not found.");
}
