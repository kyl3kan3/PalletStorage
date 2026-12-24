import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import type { Zone } from "@/db/schema";
import { isDay, type Day } from "@/domain/dates";
import { parseCsv } from "@/domain/format";
import { zoneLabel } from "@/domain/rates";
import { basisOn } from "./billing";
import { allow, fail, inTx, log, OFFICE, reserveNumbers, STAFF, today, type Ctx } from "./context";
import { noOpenPicks } from "./receiving";

const clean = (code: string) => code.trim().toUpperCase();

async function lockPallet(ctx: Ctx, by: { id: string } | { lpn: string }) {
  const [p] = await ctx.db.select().from(s.pallets).where(and(eq(s.pallets.orgId, ctx.orgId),
    "id" in by ? eq(s.pallets.id, by.id) : eq(s.pallets.lpn, clean(by.lpn)))).for("update");
  return p ?? fail("No pallet has that label.");
}

/** Locks the position, so two forklifts cannot both take the last slot. */
async function claimPosition(ctx: Ctx, code: string, pallet: { id?: string; zone: Zone }) {
  const [pos] = await ctx.db.select().from(s.positions)
    .where(and(eq(s.positions.orgId, ctx.orgId), eq(s.positions.code, clean(code)))).for("update");
  if (!pos || !pos.active) fail(`There is no position ${clean(code)}.`);
  const [room] = await ctx.db.select().from(s.rooms).where(and(eq(s.rooms.orgId, ctx.orgId), eq(s.rooms.id, pos.roomId)));
  if (room!.zone !== pallet.zone) fail(`${pos.code} is in ${room!.name} (${zoneLabel(room!.zone).toLowerCase()}). This pallet needs ${zoneLabel(pallet.zone).toLowerCase()} storage.`);
  const there = await ctx.db.select({ id: s.pallets.id, lpn: s.pallets.lpn }).from(s.pallets)
    .where(and(eq(s.pallets.orgId, ctx.orgId), eq(s.pallets.positionId, pos.id)));
  const others = there.filter((t) => t.id !== pallet.id);
  if (others.length >= pos.capacity) fail(`${pos.code} is full. ${others.map((o) => o.lpn).join(", ")} is there.`);
  return pos;
}

export const movePallet = (ctx0: Ctx, lpn: string, code: string) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...STAFF);
  const p = await lockPallet(ctx, { lpn });
  if (p.state !== "dock" && p.state !== "stored") fail(`${p.lpn} is ${p.state === "staged" ? "staged for an order" : p.state}, so it cannot be put away.`);
  const pos = await claimPosition(ctx, code, p);
  if (p.positionId === pos.id) fail(`${p.lpn} is already in ${pos.code}.`);
  await ctx.db.update(s.pallets).set({ state: "stored", positionId: pos.id }).where(eq(s.pallets.id, p.id));
  await ctx.db.insert(s.movements).values({ orgId: ctx.orgId, at: ctx.now(), kind: "move", palletId: p.id, toPositionId: pos.id, userId: ctx.userId });
  return pos;
});

export const setHold = (ctx0: Ctx, palletIds: string[], reason: string | null) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...(reason === null ? OFFICE : STAFF));
  if (reason !== null && !reason.trim()) fail("Say why the pallet is on hold.");
  const rows = await ctx.db.update(s.pallets).set({ holdReason: reason?.trim() ?? null })
    .where(and(eq(s.pallets.orgId, ctx.orgId), inArray(s.pallets.id, palletIds), inArray(s.pallets.state, ["dock", "stored", "staged"]))).returning();
  if (rows.length) await ctx.db.insert(s.movements).values(rows.map((p) => ({
    orgId: ctx.orgId, at: ctx.now(), kind: reason === null ? "release" as const : "hold" as const, palletId: p.id, userId: ctx.userId, note: reason ?? "",
  })));
  return rows.length;
});

export const adjustCases = (ctx0: Ctx, contentId: string, cases: number, note: string) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...OFFICE);
  if (!Number.isInteger(cases) || cases < 0) fail("Enter the whole number of cases you counted.");
  if (!note.trim()) fail("Say why the count changed. The customer may ask.");
  const [c] = await ctx.db.select().from(s.contents).where(and(eq(s.contents.orgId, ctx.orgId), eq(s.contents.id, contentId)));
  if (!c) fail("That stock line was not found.");
  const p = await lockPallet(ctx, { id: c.palletId });
  if (!["dock", "stored"].includes(p.state)) fail(`${p.lpn} is ${p.state}, so its count cannot change.`);
  const [now] = await ctx.db.select().from(s.contents).where(eq(s.contents.id, contentId)).for("update");
  await noOpenPicks(ctx, [contentId]);
  if (now!.cases === cases) fail("That is already the count on file.");
  await ctx.db.update(s.contents).set({ cases }).where(eq(s.contents.id, contentId));
  await ctx.db.insert(s.movements).values({
    orgId: ctx.orgId, at: ctx.now(), kind: "adjust", palletId: p.id, contentId, cases: cases - now!.cases, userId: ctx.userId, note: note.trim(),
  });
  await log(ctx, "count", `${p.lpn}: ${now!.cases} to ${cases} cases. ${note.trim()}`);
  const left = await ctx.db.select({ cases: s.contents.cases }).from(s.contents).where(and(eq(s.contents.orgId, ctx.orgId), eq(s.contents.palletId, p.id)));
  if (left.every((l) => l.cases === 0)) {
    await ctx.db.update(s.pallets).set({ state: "void", positionId: null }).where(eq(s.pallets.id, p.id));
    await ctx.db.insert(s.movements).values({ orgId: ctx.orgId, at: ctx.now(), kind: "void", palletId: p.id, userId: ctx.userId, note: "Counted empty" });
  }
});

/** The nearest open slot of the right temperature, favouring the room that already holds this customer. */
export async function suggestPosition(ctx: Ctx, pallet: { accountId: string; zone: Zone }): Promise<{ code: string; room: string } | null> {
  const rows = await ctx.db.execute(sql`
    select pos.code, r.name as room
    from positions pos join rooms r on r.id = pos.room_id
    where pos.org_id = ${ctx.orgId} and pos.active and r.zone = ${pallet.zone}
      and (select count(*) from pallets p where p.position_id = pos.id) < pos.capacity
    order by (select count(*) from pallets p join positions q on q.id = p.position_id
              where q.room_id = r.id and p.account_id = ${pallet.accountId}) desc,
             pos.aisle, pos.bay, pos.level
    limit 1`);
  return rowsOf<{ code: string; room: string }>(rows)[0] ?? null;
}

/** postgres-js returns an array, PGlite returns { rows }. */
export const rowsOf = <T,>(r: unknown): T[] => (Array.isArray(r) ? r : (r as { rows: T[] }).rows) as T[];

const onHand = inArray(s.pallets.state, ["dock", "stored", "staged"]);

export async function listStock(ctx: Ctx, f: { accountId?: string; q?: string; hold?: boolean; lpns?: string[] } = {}) {
  const accountId = ctx.role === "client" ? ctx.accountId! : f.accountId;
  const q = f.q?.trim() ? `%${f.q.trim().replace(/[\\%_]/g, "\\$&")}%` : null;
  return ctx.db.select({
    pallet: s.pallets, content: s.contents, item: s.items, account: { id: s.accounts.id, name: s.accounts.name },
    position: s.positions.code, room: s.rooms.name,
    reserved: sql<number>`(select coalesce(sum(k.cases), 0) from picks k join orders o on o.id = k.order_id where k.content_id = ${s.contents.id} and o.status = 'picking')::int`,
  }).from(s.pallets)
    .innerJoin(s.contents, eq(s.contents.palletId, s.pallets.id)).innerJoin(s.items, eq(s.items.id, s.contents.itemId))
    .innerJoin(s.accounts, eq(s.accounts.id, s.pallets.accountId))
    .leftJoin(s.positions, eq(s.positions.id, s.pallets.positionId)).leftJoin(s.rooms, eq(s.rooms.id, s.positions.roomId))
    .where(and(eq(s.pallets.orgId, ctx.orgId), onHand, sql`${s.contents.cases} > 0`,
      accountId ? eq(s.pallets.accountId, accountId) : undefined,
      f.hold ? sql`${s.pallets.holdReason} is not null` : undefined,
      f.lpns ? inArray(s.pallets.lpn, f.lpns) : undefined,
      q ? sql`(${s.pallets.lpn} ilike ${q} or ${s.contents.lot} ilike ${q} or ${s.items.sku} ilike ${q} or ${s.items.description} ilike ${q})` : undefined))
    .orderBy(sql`${s.contents.expiresOn} asc nulls last`, asc(s.pallets.receivedOn), asc(s.pallets.lpn)).limit(1000);
}

export async function getPallet(ctx: Ctx, lpn: string) {
  const [head] = await ctx.db.select({ pallet: s.pallets, account: s.accounts, position: s.positions.code, room: s.rooms, receipt: s.receipts.number })
    .from(s.pallets).innerJoin(s.accounts, eq(s.accounts.id, s.pallets.accountId))
    .leftJoin(s.positions, eq(s.positions.id, s.pallets.positionId)).leftJoin(s.rooms, eq(s.rooms.id, s.positions.roomId))
    .leftJoin(s.receipts, eq(s.receipts.id, s.pallets.receiptId))
    .where(and(eq(s.pallets.orgId, ctx.orgId), eq(s.pallets.lpn, clean(lpn))));
  if (!head || (ctx.role === "client" && head.pallet.accountId !== ctx.accountId)) return null;
  const [contents, history] = await Promise.all([
    ctx.db.select({ content: s.contents, item: s.items }).from(s.contents).innerJoin(s.items, eq(s.items.id, s.contents.itemId))
      .where(and(eq(s.contents.orgId, ctx.orgId), eq(s.contents.palletId, head.pallet.id))),
    ctx.db.select({ move: s.movements, to: s.positions.code, by: s.users.name, order: s.orders.number }).from(s.movements)
      .leftJoin(s.positions, eq(s.positions.id, s.movements.toPositionId)).leftJoin(s.users, eq(s.users.id, s.movements.userId))
      .leftJoin(s.orders, eq(s.orders.id, s.movements.orderId))
      .where(and(eq(s.movements.orgId, ctx.orgId), eq(s.movements.palletId, head.pallet.id))).orderBy(desc(s.movements.at), desc(s.movements.seq)),
  ]);
  return { ...head, contents, history };
}

/** What a scan means: a pallet, a position, a receipt or an order. */
export async function lookUp(ctx: Ctx, raw: string): Promise<string | null> {
  const code = clean(raw);
  if (!code) return null;
  const [pallet] = await ctx.db.select({ lpn: s.pallets.lpn }).from(s.pallets).where(and(eq(s.pallets.orgId, ctx.orgId), eq(s.pallets.lpn, code)));
  if (pallet) return `/stock/${pallet.lpn}`;
  const [pos] = await ctx.db.select({ roomId: s.positions.roomId, code: s.positions.code }).from(s.positions).where(and(eq(s.positions.orgId, ctx.orgId), eq(s.positions.code, code)));
  if (pos) return `/rooms/${pos.roomId}?at=${encodeURIComponent(pos.code)}`;
  const [r] = await ctx.db.select({ id: s.receipts.id }).from(s.receipts).where(and(eq(s.receipts.orgId, ctx.orgId), eq(s.receipts.number, code)));
  if (r) return `/receiving/${r.id}`;
  const [o] = await ctx.db.select({ id: s.orders.id }).from(s.orders).where(and(eq(s.orders.orgId, ctx.orgId), eq(s.orders.number, code)));
  if (o) return `/shipping/${o.id}`;
  return null;
}

export const IMPORT_COLUMNS = ["customer_code", "sku", "description", "zone", "lot", "expires", "cases", "position", "received", "lpn"] as const;

/**
 * Opening stock from a spreadsheet, one row per pallet. All rows go in or none do. Storage that
 * began before `billFrom` is treated as already billed in your old system.
 */
export const importStock = (ctx0: Ctx, text: string, billFrom: Day) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...OFFICE);
  if (!isDay(billFrom)) fail("Pick the date to start billing from.");
  const [header, ...rows] = parseCsv(text);
  const cols = (header ?? []).map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const missing = IMPORT_COLUMNS.filter((c) => c !== "lpn" && c !== "expires" && c !== "lot" && !cols.includes(c));
  if (missing.length) fail(`The first row is missing: ${missing.join(", ")}.`);
  if (!rows.length) fail("There are no rows under the header.");
  if (rows.length > 2000) fail("Import up to 2,000 pallets at a time.");
  const accounts = await ctx.db.select().from(s.accounts).where(eq(s.accounts.orgId, ctx.orgId));

  for (const [i, row] of rows.entries()) {
    const get = (c: (typeof IMPORT_COLUMNS)[number]) => row[cols.indexOf(c)]?.trim() ?? "";
    const bad = (m: string) => fail(`Row ${i + 2}: ${m} Nothing was imported.`);
    const account = accounts.find((a) => a.code === get("customer_code").toUpperCase()) ?? bad(`no customer has the code "${get("customer_code")}".`);
    const zone = get("zone").toLowerCase() as Zone;
    if (!["frozen", "cooler", "dry"].includes(zone)) bad('zone must be "frozen", "cooler" or "dry".');
    const cases = Number(get("cases"));
    if (!Number.isInteger(cases) || cases < 1) bad("cases must be a whole number above zero.");
    const receivedOn = get("received");
    if (!isDay(receivedOn) || receivedOn > today(ctx)) bad("received must be a past date like 2026-11-30.");
    const expiresOn = get("expires") || null;
    if (expiresOn && !isDay(expiresOn)) bad("expires must be a date like 2027-05-31.");
    if (!get("sku")) bad("sku is empty.");

    let [item] = await ctx.db.select().from(s.items).where(and(eq(s.items.orgId, ctx.orgId), eq(s.items.accountId, account.id), eq(s.items.sku, get("sku").toUpperCase())));
    if (item && item.zone !== zone) bad(`${item.sku} is already set up as ${item.zone}.`);
    if (!item) [item] = await ctx.db.insert(s.items).values({ orgId: ctx.orgId, accountId: account.id, sku: get("sku").toUpperCase(), description: get("description") || get("sku"), zone }).returning();

    let pos;
    try { pos = await claimPosition(ctx, get("position"), { zone }); } catch (e) { bad((e as Error).message); }
    const lpn = clean(get("lpn")) || `P${await reserveNumbers(ctx, "lpn", 1, 100001)}`;
    const [taken] = await ctx.db.select({ id: s.pallets.id }).from(s.pallets).where(and(eq(s.pallets.orgId, ctx.orgId), eq(s.pallets.lpn, lpn)));
    if (taken) bad(`label ${lpn} is already in use.`);
    // Keep our own label sequence ahead of any imported label that looks like one of ours.
    const own = /^P(\d{6,9})$/.exec(lpn);
    if (own) await ctx.db.insert(s.counters).values({ orgId: ctx.orgId, key: "lpn", value: Math.max(100000, Number(own[1])) })
      .onConflictDoUpdate({ target: [s.counters.orgId, s.counters.key], set: { value: sql`greatest(${s.counters.value}, ${Number(own[1])})` } });
    const [p] = await ctx.db.insert(s.pallets).values({
      orgId: ctx.orgId, lpn, accountId: account.id, zone, state: "stored", positionId: pos!.id, receivedOn,
      billFrom: billFrom > receivedOn ? billFrom : receivedOn, billable: true, basis: await basisOn(ctx, account.id, receivedOn), createdAt: ctx.now(),
    }).returning();
    const [c] = await ctx.db.insert(s.contents).values({ orgId: ctx.orgId, palletId: p!.id, itemId: item!.id, lot: get("lot").toUpperCase(), expiresOn, cases }).returning();
    await ctx.db.insert(s.movements).values({ orgId: ctx.orgId, at: ctx.now(), kind: "import", palletId: p!.id, contentId: c!.id, cases, toPositionId: pos!.id, userId: ctx.userId, note: "Opening stock" });
  }
  await log(ctx, "import", `${rows.length} pallets of opening stock, billing from ${billFrom}`);
  return rows.length;
});

/** Everything that ever carried a lot: where it came from, where it is, who it went to. */
export async function traceLot(ctx: Ctx, lot: string) {
  const code = clean(lot);
  if (!code) return null;
  const mine = ctx.role === "client" ? eq(s.pallets.accountId, ctx.accountId!) : undefined;
  const stock = await ctx.db.select({
    pallet: s.pallets, content: s.contents, item: s.items, account: s.accounts.name, position: s.positions.code, room: s.rooms.name, receipt: s.receipts,
    received: sql<number>`(select coalesce(sum(m.cases), 0) from movements m where m.content_id = ${s.contents.id} and m.kind in ('receive','import'))::int`,
  }).from(s.contents).innerJoin(s.pallets, eq(s.pallets.id, s.contents.palletId)).innerJoin(s.items, eq(s.items.id, s.contents.itemId))
    .innerJoin(s.accounts, eq(s.accounts.id, s.pallets.accountId)).leftJoin(s.receipts, eq(s.receipts.id, s.pallets.receiptId))
    .leftJoin(s.positions, eq(s.positions.id, s.pallets.positionId)).leftJoin(s.rooms, eq(s.rooms.id, s.positions.roomId))
    .where(and(eq(s.contents.orgId, ctx.orgId), eq(s.contents.lot, code), ne(s.pallets.state, "void"), mine)).orderBy(asc(s.pallets.lpn));
  if (!stock.length) return { lot: code, stock, shipped: [] };
  const shipped = await ctx.db.select({ order: s.orders, account: s.accounts.name, item: s.items, lpn: s.pallets.lpn, cases: s.picks.cases })
    .from(s.picks).innerJoin(s.orders, eq(s.orders.id, s.picks.orderId)).innerJoin(s.contents, eq(s.contents.id, s.picks.contentId))
    .innerJoin(s.pallets, eq(s.pallets.id, s.contents.palletId)).innerJoin(s.items, eq(s.items.id, s.contents.itemId))
    .innerJoin(s.accounts, eq(s.accounts.id, s.orders.accountId))
    .where(and(eq(s.picks.orgId, ctx.orgId), inArray(s.contents.id, stock.map((r) => r.content.id)), eq(s.orders.status, "shipped")))
    .orderBy(asc(s.orders.shippedOn), asc(s.pallets.lpn));
  return { lot: code, stock, shipped };
}
