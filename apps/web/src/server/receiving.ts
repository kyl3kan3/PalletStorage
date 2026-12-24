import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import { isDay, type Day } from "@/domain/dates";
import { plural } from "@/domain/format";
import { basisOn, postDockCharges, type Extra } from "./billing";
import { allow, fail, getAccount, inTx, OFFICE, reserveNumbers, STAFF, today, type Ctx } from "./context";

export type ContentInput = { itemId: string; lot: string; expiresOn: Day | null; cases: number };

export const createReceipt = (ctx0: Ctx, input: {
  accountId: string; reference: string; expectedOn: Day | null; shippedFrom: string; carrier: string; notes: string;
  lines: { itemId: string; cases: number }[];
}) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...STAFF);
  const account = await getAccount(ctx, input.accountId);
  if (!account.active) fail(`${account.name} is not an active customer.`);
  const { lines, ...head } = input;
  const [r] = await ctx.db.insert(s.receipts).values({
    ...head, orgId: ctx.orgId, number: `R-${await reserveNumbers(ctx, "receipt", 1, 1001)}`, createdAt: ctx.now(),
  }).returning();
  if (lines.length) {
    await assertItems(ctx, account.id, lines.map((l) => l.itemId));
    if (lines.some((l) => !Number.isInteger(l.cases) || l.cases < 1)) fail("Enter whole cases on every expected line.");
    await ctx.db.insert(s.receiptLines).values(lines.map((l) => ({ ...l, orgId: ctx.orgId, receiptId: r!.id })));
  }
  return r!;
});

export async function assertItems(ctx: Ctx, accountId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  const items = await ctx.db.select().from(s.items)
    .where(and(eq(s.items.orgId, ctx.orgId), eq(s.items.accountId, accountId), inArray(s.items.id, unique)));
  if (items.length !== unique.length) fail("One of those products does not belong to this customer.");
  return items;
}

async function lockReceipt(ctx: Ctx, id: string) {
  const [r] = await ctx.db.select().from(s.receipts).where(and(eq(s.receipts.orgId, ctx.orgId), eq(s.receipts.id, id))).for("update");
  return r ?? fail("That receipt was not found.");
}

export const startReceipt = (ctx0: Ctx, id: string, input: {
  receivedOn: Day; carrier: string; trailer: string; seal: string; productTenths: number | null;
}) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...STAFF);
  const r = await lockReceipt(ctx, id);
  if (r.status !== "expected") fail("This truck has already been started.");
  if (!isDay(input.receivedOn) || input.receivedOn > today(ctx)) fail("The received date cannot be in the future.");
  await ctx.db.update(s.receipts).set({ ...input, status: "receiving" }).where(eq(s.receipts.id, id));
});

/** `copies` identical pallets, each with its own label. Most trucks are twenty of the same thing. */
export const addPallets = (ctx0: Ctx, receiptId: string, input: { contents: ContentInput[]; copies: number }) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...STAFF);
  const r = await lockReceipt(ctx, receiptId);
  if (r.status !== "receiving") fail("Start the truck before adding pallets.");
  if (!Number.isInteger(input.copies) || input.copies < 1 || input.copies > 60) fail("Add between 1 and 60 pallets at a time.");
  if (!input.contents.length) fail("Add at least one product to the pallet.");
  for (const c of input.contents) {
    if (!Number.isInteger(c.cases) || c.cases < 1) fail("Enter whole cases.");
    if (c.expiresOn !== null && !isDay(c.expiresOn)) fail("That expiry date is not valid.");
  }
  const items = await assertItems(ctx, r.accountId, input.contents.map((c) => c.itemId));
  const zones = [...new Set(items.map((i) => i.zone))];
  if (zones.length > 1) fail("These products need different temperatures. Put them on separate pallets.");
  const receivedOn = r.receivedOn!;
  const basis = await basisOn(ctx, r.accountId, receivedOn);
  const first = await reserveNumbers(ctx, "lpn", input.copies, 100001);
  const pallets = await ctx.db.insert(s.pallets).values(Array.from({ length: input.copies }, (_, i) => ({
    orgId: ctx.orgId, lpn: `P${first + i}`, accountId: r.accountId, zone: zones[0]!, receiptId, receivedOn, billFrom: receivedOn, basis, createdAt: ctx.now(),
  }))).returning();
  const contents = await ctx.db.insert(s.contents).values(pallets.flatMap((p) =>
    input.contents.map((c) => ({ ...c, lot: c.lot.trim().toUpperCase(), orgId: ctx.orgId, palletId: p.id })))).returning();
  await ctx.db.insert(s.movements).values(contents.map((c) => ({
    orgId: ctx.orgId, at: ctx.now(), kind: "receive" as const, palletId: c.palletId, contentId: c.id, cases: c.cases, userId: ctx.userId,
  })));
  return pallets;
});

export const removePallet = (ctx0: Ctx, palletId: string) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...STAFF);
  const [p] = await ctx.db.select().from(s.pallets).where(and(eq(s.pallets.orgId, ctx.orgId), eq(s.pallets.id, palletId))).for("update");
  if (!p?.receiptId) fail("That pallet was not found.");
  const r = await lockReceipt(ctx, p.receiptId);
  if (r.status !== "receiving" || p.state === "void") fail("Pallets can only be removed while the truck is being received.");
  const contents = await ctx.db.select().from(s.contents).where(and(eq(s.contents.orgId, ctx.orgId), eq(s.contents.palletId, p.id))).for("update");
  await noOpenPicks(ctx, contents.map((c) => c.id));
  await ctx.db.insert(s.movements).values(contents.map((c) => ({
    orgId: ctx.orgId, at: ctx.now(), kind: "void" as const, palletId: p.id, contentId: c.id, cases: -c.cases, userId: ctx.userId, note: "Removed while receiving",
  })));
  await ctx.db.update(s.contents).set({ cases: 0 }).where(and(eq(s.contents.orgId, ctx.orgId), eq(s.contents.palletId, p.id)));
  await ctx.db.update(s.pallets).set({ state: "void", positionId: null }).where(eq(s.pallets.id, p.id));
});

export async function noOpenPicks(ctx: Ctx, contentIds: string[]) {
  if (!contentIds.length) return;
  const [n] = await ctx.db.select({ number: s.orders.number }).from(s.picks).innerJoin(s.orders, eq(s.orders.id, s.picks.orderId))
    .where(and(eq(s.picks.orgId, ctx.orgId), inArray(s.picks.contentId, contentIds), eq(s.orders.status, "picking"))).limit(1);
  if (n) fail(`This pallet is being picked for ${n.number}. Cancel that pick first.`);
}

export const finishReceipt = (ctx0: Ctx, id: string, extras: Extra[]) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...STAFF);
  const r = await lockReceipt(ctx, id);
  if (r.status !== "receiving") fail("This receipt is not open.");
  const live = and(eq(s.pallets.orgId, ctx.orgId), eq(s.pallets.receiptId, id), sql`${s.pallets.state} <> 'void'`);
  const pallets = await ctx.db.update(s.pallets).set({ billable: true }).where(live).returning({ id: s.pallets.id });
  if (!pallets.length) fail("Add the pallets that came off the truck first.");
  await ctx.db.update(s.receipts).set({ status: "received", finishedBy: ctx.userId, finishedAt: ctx.now() }).where(eq(s.receipts.id, id));
  await postDockCharges(ctx, {
    accountId: r.accountId, onDate: r.receivedOn!, label: r.number, receiptId: id,
    handling: [{ code: "handling_in", qty: pallets.length }], extras,
  });
  return plural(pallets.length, "pallet");
});

export const cancelReceipt = (ctx0: Ctx, id: string) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...OFFICE);
  const r = await lockReceipt(ctx, id);
  if (r.status !== "expected") fail("Only a truck that has not arrived can be cancelled.");
  await ctx.db.update(s.receipts).set({ status: "cancelled" }).where(eq(s.receipts.id, id));
});

export async function listReceipts(ctx: Ctx, filter: { accountId?: string } = {}) {
  const accountId = ctx.role === "client" ? ctx.accountId! : filter.accountId;
  return ctx.db.select({
    receipt: s.receipts, account: { id: s.accounts.id, name: s.accounts.name },
    pallets: sql<number>`(select count(*) from pallets p where p.receipt_id = ${s.receipts.id} and p.state <> 'void')::int`,
  }).from(s.receipts).innerJoin(s.accounts, eq(s.accounts.id, s.receipts.accountId))
    .where(and(eq(s.receipts.orgId, ctx.orgId), accountId ? eq(s.receipts.accountId, accountId) : undefined))
    .orderBy(desc(s.receipts.createdAt)).limit(200);
}

export async function getReceipt(ctx: Ctx, id: string) {
  const [head] = await ctx.db.select({ receipt: s.receipts, account: s.accounts }).from(s.receipts)
    .innerJoin(s.accounts, eq(s.accounts.id, s.receipts.accountId))
    .where(and(eq(s.receipts.orgId, ctx.orgId), eq(s.receipts.id, id)));
  if (!head || (ctx.role === "client" && head.receipt.accountId !== ctx.accountId)) return null;
  const [expected, pallets, extras] = await Promise.all([
    ctx.db.select({ line: s.receiptLines, item: s.items }).from(s.receiptLines).innerJoin(s.items, eq(s.items.id, s.receiptLines.itemId))
      .where(and(eq(s.receiptLines.orgId, ctx.orgId), eq(s.receiptLines.receiptId, id))),
    ctx.db.select({ pallet: s.pallets, content: s.contents, item: s.items, position: s.positions.code,
      received: sql<number>`(select coalesce(sum(m.cases), 0) from movements m where m.content_id = ${s.contents.id} and m.kind in ('receive','void'))::int` })
      .from(s.pallets).innerJoin(s.contents, eq(s.contents.palletId, s.pallets.id)).innerJoin(s.items, eq(s.items.id, s.contents.itemId))
      .leftJoin(s.positions, eq(s.positions.id, s.pallets.positionId))
      .where(and(eq(s.pallets.orgId, ctx.orgId), eq(s.pallets.receiptId, id), sql`${s.pallets.state} <> 'void'`)).orderBy(asc(s.pallets.lpn)),
    ctx.db.select({ description: s.charges.description, qty: s.charges.qty }).from(s.charges)
      .where(and(eq(s.charges.orgId, ctx.orgId), eq(s.charges.receiptId, id), sql`${s.charges.sourceKey} like 'extra:%'`)),
  ]);
  return { ...head, expected, pallets, extras };
}
