import { and, asc, eq } from "drizzle-orm";
import * as s from "@/db/schema";
import type { Ctx } from "./context";

/** Active customers and their products, for the truck and order forms. */
export async function formOptions(ctx: Ctx) {
  const [accounts, items] = await Promise.all([
    ctx.db.select({ id: s.accounts.id, name: s.accounts.name }).from(s.accounts).where(and(eq(s.accounts.orgId, ctx.orgId), eq(s.accounts.active, true))).orderBy(asc(s.accounts.name)),
    ctx.db.select({ id: s.items.id, accountId: s.items.accountId, sku: s.items.sku, description: s.items.description, casesPerPallet: s.items.casesPerPallet }).from(s.items).where(eq(s.items.orgId, ctx.orgId)).orderBy(asc(s.items.sku)),
  ]);
  const itemsBy: Record<string, (typeof items)[number][]> = {};
  for (const i of items) (itemsBy[i.accountId] ??= []).push(i);
  return { accounts, itemsBy };
}
