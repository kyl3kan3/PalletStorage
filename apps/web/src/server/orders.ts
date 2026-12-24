import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import { allocate } from "@/domain/allocate";
import { isDay, type Day } from "@/domain/dates";
import { plural } from "@/domain/format";
import { postDockCharges, reverseStorageAfter, type Extra } from "./billing";
import { allow, fail, getAccount, inTx, OFFICE, reserveNumbers, STAFF, today, type Ctx } from "./context";
import { assertItems } from "./receiving";

async function lockOrder(ctx: Ctx, id: string) {
  const [o] = await ctx.db.select().from(s.orders).where(and(eq(s.orders.orgId, ctx.orgId), eq(s.orders.id, id))).for("update");
  return o ?? fail("That order was not found.");
}

/** Staff create open orders. A client's order arrives as a request for the office to accept. */
export const createOrder = (ctx0: Ctx, input: {
  accountId: string; reference: string; shipTo: string; shipOn: Day | null; notes: string;
  lines: { itemId: string; lot: string; cases: number }[];
}) => inTx(ctx0, async (ctx) => {
  const client = ctx.role === "client";
  const accountId = client ? ctx.accountId! : input.accountId;
  if (!client) allow(ctx, ...OFFICE);
  await getAccount(ctx, accountId);
  if (!input.lines.length) fail("Add at least one product.");
  if (input.lines.some((l) => !Number.isInteger(l.cases) || l.cases < 1)) fail("Enter whole cases on every line.");
  if (input.shipOn && !isDay(input.shipOn)) fail("That ship date is not valid.");
  if (!input.shipTo.trim()) fail("Say where the order is going.");
  await assertItems(ctx, accountId, input.lines.map((l) => l.itemId));
  const { lines, ...head } = input;
  const [o] = await ctx.db.insert(s.orders).values({
    ...head, accountId, orgId: ctx.orgId, status: client ? "requested" : "open", createdBy: ctx.userId, createdAt: ctx.now(),
    number: `S-${await reserveNumbers(ctx, "order", 1, 1001)}`,
  }).returning();
  await ctx.db.insert(s.orderLines).values(lines.map((l) => ({ ...l, lot: l.lot.trim().toUpperCase(), orgId: ctx.orgId, orderId: o!.id })));
  return o!;
});

export const acceptRequest = (ctx0: Ctx, id: string) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...OFFICE);
  const o = await lockOrder(ctx, id);
  if (o.status !== "requested") fail("This request was already handled.");
  await ctx.db.update(s.orders).set({ status: "open" }).where(eq(s.orders.id, id));
});

/**
 * Reserve stock, first expired first. Held and expired stock is never offered. If there is not
 * enough, whatever exists is reserved and the shortage is reported.
 */
export const allocateOrder = (ctx0: Ctx, id: string) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...STAFF);
  const o = await lockOrder(ctx, id);
  if (o.status !== "open" && o.status !== "picking") fail(`This order is ${o.status}.`);
  const lines = await ctx.db.select({ line: s.orderLines, item: s.items }).from(s.orderLines).innerJoin(s.items, eq(s.items.id, s.orderLines.itemId))
    .where(and(eq(s.orderLines.orgId, ctx.orgId), eq(s.orderLines.orderId, id))).orderBy(asc(s.orderLines.id));
  // Lock candidate stock first, in a fixed order, then read reservations. A second order waits here.
  const itemIds = [...new Set(lines.map((l) => l.item.id))];
  const locked = await ctx.db.select().from(s.contents)
    .where(and(eq(s.contents.orgId, ctx.orgId), inArray(s.contents.itemId, itemIds), sql`${s.contents.cases} > 0`))
    .orderBy(asc(s.contents.id)).for("update");
  const ids = locked.map((c) => c.id);
  const pallets = ids.length ? await ctx.db.select({ id: s.pallets.id, receivedOn: s.pallets.receivedOn }).from(s.pallets).where(and(
    eq(s.pallets.orgId, ctx.orgId), inArray(s.pallets.id, [...new Set(locked.map((c) => c.palletId))]),
    inArray(s.pallets.state, ["dock", "stored"]), isNull(s.pallets.holdReason))) : [];
  const reserved = ids.length ? await ctx.db.select({ contentId: s.picks.contentId, orderLineId: s.picks.orderLineId, orderId: s.picks.orderId, cases: s.picks.cases })
    .from(s.picks).innerJoin(s.orders, eq(s.orders.id, s.picks.orderId))
    .where(and(eq(s.picks.orgId, ctx.orgId), inArray(s.picks.contentId, ids), eq(s.orders.status, "picking"))) : [];
  const day = today(ctx);
  const stock = locked.flatMap((c) => {
    const p = pallets.find((x) => x.id === c.palletId);
    if (!p || (c.expiresOn && c.expiresOn < day)) return [];
    const free = c.cases - reserved.filter((r) => r.contentId === c.id).reduce((n, r) => n + r.cases, 0);
    return [{ contentId: c.id, itemId: c.itemId, lot: c.lot, expiresOn: c.expiresOn, receivedOn: p.receivedOn, free }];
  });
  const mine = await ctx.db.select().from(s.picks).where(and(eq(s.picks.orgId, ctx.orgId), eq(s.picks.orderId, id)));

  const shorts: string[] = [];
  let made = 0;
  // Lines that name a lot choose first, so an open line does not take their stock.
  for (const { line, item } of [...lines].sort((a, b) => Number(b.line.lot !== "") - Number(a.line.lot !== ""))) {
    const have = mine.filter((p) => p.orderLineId === line.id).reduce((n, p) => n + p.cases, 0);
    const { takes, short } = allocate({ itemId: line.itemId, lot: line.lot, cases: line.cases - have }, stock);
    for (const t of takes) {
      stock.find((x) => x.contentId === t.contentId)!.free -= t.cases;
      await ctx.db.insert(s.picks).values({ orgId: ctx.orgId, orderId: id, orderLineId: line.id, ...t });
      made++;
    }
    if (short > 0) shorts.push(`${item.sku}${line.lot ? ` lot ${line.lot}` : ""} is short ${plural(short, "case")}`);
  }
  if (made + mine.length === 0) fail(`Nothing can be picked. ${shorts.join("; ")}.`);
  await ctx.db.update(s.orders).set({ status: "picking" }).where(eq(s.orders.id, id));
  return shorts;
});

/** The picker scans the pallet, so a wrong pallet stops here and not at the customer's dock. */
export const confirmPick = (ctx0: Ctx, pickId: string, lpn: string) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...STAFF);
  const [k] = await ctx.db.select().from(s.picks).where(and(eq(s.picks.orgId, ctx.orgId), eq(s.picks.id, pickId)));
  if (!k) fail("That pick was not found.");
  const o = await lockOrder(ctx, k.orderId);
  if (o.status !== "picking" || k.pickedAt) fail("That pick is already done.");
  const [c] = await ctx.db.select().from(s.contents).where(eq(s.contents.id, k.contentId));
  const [p] = await ctx.db.select().from(s.pallets).where(eq(s.pallets.id, c!.palletId)).for("update");
  if (lpn.trim().toUpperCase() !== p!.lpn) fail(`Wrong pallet. This pick is from ${p!.lpn}.`);
  if (p!.holdReason) fail(`${p!.lpn} is on hold: ${p!.holdReason}`);
  await ctx.db.update(s.picks).set({ pickedAt: ctx.now(), pickedBy: ctx.userId }).where(eq(s.picks.id, pickId));

  const all = await ctx.db.select().from(s.contents).where(and(eq(s.contents.orgId, ctx.orgId), eq(s.contents.palletId, p!.id)));
  const picked = await ctx.db.select().from(s.picks).where(and(eq(s.picks.orgId, ctx.orgId), eq(s.picks.orderId, o.id),
    inArray(s.picks.contentId, all.map((x) => x.id)), sql`${s.picks.pickedAt} is not null`));
  const whole = all.every((x) => picked.filter((q) => q.contentId === x.id).reduce((n, q) => n + q.cases, 0) === x.cases);
  if (whole) {
    await ctx.db.update(s.pallets).set({ state: "staged", positionId: null }).where(eq(s.pallets.id, p!.id));
    await ctx.db.insert(s.movements).values({ orgId: ctx.orgId, at: ctx.now(), kind: "stage", palletId: p!.id, orderId: o.id, userId: ctx.userId });
  }
  return { whole };
});

export const cancelOrder = (ctx0: Ctx, id: string) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...OFFICE);
  const o = await lockOrder(ctx, id);
  if (o.status === "shipped" || o.status === "cancelled") fail(`This order is already ${o.status}.`);
  const staged = await ctx.db.selectDistinct({ id: s.pallets.id }).from(s.picks).innerJoin(s.contents, eq(s.contents.id, s.picks.contentId))
    .innerJoin(s.pallets, eq(s.pallets.id, s.contents.palletId))
    .where(and(eq(s.picks.orgId, ctx.orgId), eq(s.picks.orderId, id), eq(s.pallets.state, "staged")));
  if (staged.length) await ctx.db.update(s.pallets).set({ state: "dock" }).where(inArray(s.pallets.id, staged.map((p) => p.id)));
  await ctx.db.delete(s.picks).where(and(eq(s.picks.orgId, ctx.orgId), eq(s.picks.orderId, id)));
  await ctx.db.update(s.orders).set({ status: "cancelled" }).where(eq(s.orders.id, id));
  return staged.length;
});

/** The truck leaves: stock comes off the books, storage stops, and the dock work is charged. */
export const shipOrder = (ctx0: Ctx, id: string, input: {
  shippedOn: Day; carrier: string; trailer: string; seal: string; trailerTenths: number | null; extras: Extra[];
}) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...STAFF);
  const o = await lockOrder(ctx, id);
  if (o.status !== "picking") fail("Pick the order before shipping it.");
  const { extras, ...truck } = input;
  if (!isDay(input.shippedOn) || input.shippedOn > today(ctx)) fail("The ship date cannot be in the future.");
  if (!input.carrier.trim()) fail("Enter the carrier. It prints on the bill of lading.");
  const picks = await ctx.db.select().from(s.picks).where(and(eq(s.picks.orgId, ctx.orgId), eq(s.picks.orderId, id)));
  if (picks.some((k) => !k.pickedAt)) fail(`${plural(picks.filter((k) => !k.pickedAt).length, "pick")} still open.`);

  const contentIds = [...new Set(picks.map((k) => k.contentId))].sort();
  const contents = await ctx.db.select().from(s.contents).where(and(eq(s.contents.orgId, ctx.orgId), inArray(s.contents.id, contentIds))).orderBy(asc(s.contents.id)).for("update");
  const palletIds = [...new Set(contents.map((c) => c.palletId))];
  const pallets = await ctx.db.select().from(s.pallets).where(and(eq(s.pallets.orgId, ctx.orgId), inArray(s.pallets.id, palletIds))).orderBy(asc(s.pallets.id)).for("update");
  const held = pallets.filter((p) => p.holdReason);
  if (held.length) fail(`On hold, so it cannot ship: ${held.map((p) => p.lpn).join(", ")}.`);
  if (pallets.some((p) => p.receivedOn > input.shippedOn)) fail("The ship date is before some of this stock arrived.");

  for (const c of contents) {
    const out = picks.filter((k) => k.contentId === c.id).reduce((n, k) => n + k.cases, 0);
    await ctx.db.update(s.contents).set({ cases: c.cases - out }).where(eq(s.contents.id, c.id));
    await ctx.db.insert(s.movements).values({ orgId: ctx.orgId, at: ctx.now(), kind: "ship", palletId: c.palletId, contentId: c.id, cases: -out, orderId: id, userId: ctx.userId });
  }
  const after = await ctx.db.select().from(s.contents).where(and(eq(s.contents.orgId, ctx.orgId), inArray(s.contents.palletId, palletIds)));
  const gone = palletIds.filter((pid) => after.filter((c) => c.palletId === pid).every((c) => c.cases === 0));
  if (gone.length) await ctx.db.update(s.pallets).set({ state: "shipped", positionId: null, shippedOn: input.shippedOn, settled: false }).where(inArray(s.pallets.id, gone));
  const loose = picks.filter((k) => !gone.includes(contents.find((c) => c.id === k.contentId)!.palletId)).reduce((n, k) => n + k.cases, 0);

  await ctx.db.update(s.orders).set({ ...truck, status: "shipped", shippedBy: ctx.userId }).where(eq(s.orders.id, id));
  await postDockCharges(ctx, {
    accountId: o.accountId, onDate: input.shippedOn, label: o.number, orderId: id, extras,
    handling: [{ code: "handling_out", qty: gone.length }, { code: "case_pick", qty: loose }],
  });
  const overbilled = await reverseStorageAfter(ctx, gone, input.shippedOn);
  return overbilled ? `${plural(overbilled, "storage charge")} after the ship date ${overbilled === 1 ? "is" : "are"} already on an invoice. Add a credit.` : null;
});

export async function listOrders(ctx: Ctx, filter: { accountId?: string } = {}) {
  const accountId = ctx.role === "client" ? ctx.accountId! : filter.accountId;
  return ctx.db.select({
    order: s.orders, account: { id: s.accounts.id, name: s.accounts.name },
    cases: sql<number>`(select coalesce(sum(l.cases), 0) from order_lines l where l.order_id = ${s.orders.id})::int`,
    toPick: sql<number>`(select count(*) from picks k where k.order_id = ${s.orders.id} and k.picked_at is null)::int`,
    picks: sql<number>`(select count(*) from picks k where k.order_id = ${s.orders.id})::int`,
  }).from(s.orders).innerJoin(s.accounts, eq(s.accounts.id, s.orders.accountId))
    .where(and(eq(s.orders.orgId, ctx.orgId), accountId ? eq(s.orders.accountId, accountId) : undefined))
    .orderBy(desc(s.orders.createdAt)).limit(200);
}

export async function getOrder(ctx: Ctx, id: string) {
  const [head] = await ctx.db.select({ order: s.orders, account: s.accounts }).from(s.orders).innerJoin(s.accounts, eq(s.accounts.id, s.orders.accountId))
    .where(and(eq(s.orders.orgId, ctx.orgId), eq(s.orders.id, id)));
  if (!head || (ctx.role === "client" && head.order.accountId !== ctx.accountId)) return null;
  const [lines, picks, extras] = await Promise.all([
    ctx.db.select({ line: s.orderLines, item: s.items }).from(s.orderLines).innerJoin(s.items, eq(s.items.id, s.orderLines.itemId))
      .where(and(eq(s.orderLines.orgId, ctx.orgId), eq(s.orderLines.orderId, id))).orderBy(asc(s.items.sku)),
    ctx.db.select({ pick: s.picks, content: s.contents, item: s.items, pallet: s.pallets, position: s.positions.code, by: s.users.name }).from(s.picks)
      .innerJoin(s.contents, eq(s.contents.id, s.picks.contentId)).innerJoin(s.items, eq(s.items.id, s.contents.itemId))
      .innerJoin(s.pallets, eq(s.pallets.id, s.contents.palletId)).leftJoin(s.positions, eq(s.positions.id, s.pallets.positionId))
      .leftJoin(s.users, eq(s.users.id, s.picks.pickedBy))
      .where(and(eq(s.picks.orgId, ctx.orgId), eq(s.picks.orderId, id))).orderBy(sql`${s.positions.code} asc nulls last`, asc(s.pallets.lpn)),
    ctx.db.select({ description: s.charges.description, qty: s.charges.qty }).from(s.charges)
      .where(and(eq(s.charges.orgId, ctx.orgId), eq(s.charges.orderId, id), sql`${s.charges.sourceKey} like 'extra:%'`)),
  ]);
  return { ...head, lines, picks, extras };
}
