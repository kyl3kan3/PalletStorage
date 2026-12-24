import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import * as s from "@/db/schema";
import * as auth from "@/server/auth";
import * as billing from "@/server/billing";
import type { Ctx } from "@/server/context";
import * as orders from "@/server/orders";
import * as receiving from "@/server/receiving";
import { saveRoom } from "@/server/setup";
import * as stock from "@/server/stock";
import * as temps from "@/server/temps";
import { openTestDb, RATES, stocked } from "./helpers";

let db: Db, close: () => Promise<void>;
beforeAll(async () => { ({ db, close } = await openTestDb()); });
afterAll(async () => { await close?.(); });

type W = Awaited<ReturnType<typeof stocked>>;
async function receive(w: W, o: { copies?: number; cases?: number; lot?: string; expiresOn?: string | null; on?: string; extras?: billing.Extra[] } = {}) {
  const r = await receiving.createReceipt(w.ctx, { accountId: w.account.id, reference: "PO", expectedOn: null, shippedFrom: "Plant", carrier: "", notes: "", lines: [] });
  await receiving.startReceipt(w.ctx, r.id, { receivedOn: o.on ?? w.ctx.now().toISOString().slice(0, 10), carrier: "X", trailer: "1", seal: "", productTenths: -50 });
  const pallets = await receiving.addPallets(w.ctx, r.id, { copies: o.copies ?? 1, contents: [{ itemId: w.item.id, lot: o.lot ?? "L1", expiresOn: o.expiresOn ?? null, cases: o.cases ?? 50 }] });
  await receiving.finishReceipt(w.ctx, r.id, o.extras ?? []);
  return { receipt: r, pallets };
}
async function order(w: W, cases: number, lot = "") {
  return orders.createOrder(w.ctx, { accountId: w.account.id, reference: "SO", shipTo: "Store 5", shipOn: null, notes: "", lines: [{ itemId: w.item.id, lot, cases }] });
}
async function pickAll(ctx: Ctx, id: string) {
  for (const p of (await orders.getOrder(ctx, id))!.picks.filter((x) => !x.pick.pickedAt)) await orders.confirmPick(ctx, p.pick.id, p.pallet.lpn);
}
const truck = (shippedOn: string) => ({ shippedOn, carrier: "Carrier", trailer: "2", seal: "", trailerTenths: -30, extras: [] });
const chargesOf = (w: W) => db.select().from(s.charges).where(eq(s.charges.orgId, w.ctx.orgId));
const total = (rows: { code: string; amountCents: number | null }[], code: string) => rows.filter((r) => r.code === code).reduce((n, r) => n + r.amountCents!, 0);

describe("receiving to shipping", () => {
  it("carries a truck through the building and bills all of it", async () => {
    const w = await stocked(db);
    const { pallets } = await receive(w, { copies: 3, extras: [{ code: "restack", qty: 2 }] });
    for (const [i, p] of pallets.entries()) await stock.movePallet(w.ctx, p.lpn, `a-01-${i + 1}`);
    w.goTo("2026-02-12");
    const o = await order(w, 120);
    expect(await orders.allocateOrder(w.ctx, o.id)).toEqual([]);
    await pickAll(w.ctx, o.id);
    await orders.shipOrder(w.ctx, o.id, truck("2026-02-12"));

    const left = await stock.listStock(w.ctx);
    expect(left.map((r) => r.content.cases)).toEqual([30]);
    const inv = await billing.createInvoice(w.ctx, { accountId: w.account.id, through: "2026-02-12" });
    const c = await chargesOf(w);
    expect(total(c, "handling_in")).toBe(3 * 900);
    expect(total(c, "restack")).toBe(2 * 1200);
    expect(total(c, "storage_frozen")).toBe(6 * 2000); // arrival plus Feb 10, three pallets
    expect(total(c, "handling_out")).toBe(2 * 900);
    expect(total(c, "case_pick")).toBe(20 * 45);
    expect(inv.totalCents).toBe(2700 + 2400 + 12000 + 1800 + 900);
    expect(c.every((x) => x.invoiceId === inv.id)).toBe(true);
  });

  it("keeps the ledger equal to cases on hand", async () => {
    const [off] = stock.rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int as n from contents c
      where c.cases <> (select coalesce(sum(m.cases), 0) from movements m where m.content_id = c.id)`));
    expect(off!.n).toBe(0);
  });

  it("refuses the wrong room, a full slot and the wrong pallet", async () => {
    const w = await stocked(db);
    const { pallets } = await receive(w, { copies: 2 });
    await expect(stock.movePallet(w.ctx, pallets[0]!.lpn, "C-01-1")).rejects.toThrow(/needs frozen/);
    await stock.movePallet(w.ctx, pallets[0]!.lpn, "A-01-1");
    await expect(stock.movePallet(w.ctx, pallets[1]!.lpn, "A-01-1")).rejects.toThrow(/is full/);
    const o = await order(w, 50);
    await orders.allocateOrder(w.ctx, o.id);
    const [p] = (await orders.getOrder(w.ctx, o.id))!.picks;
    const other = pallets.find((x) => x.lpn !== p!.pallet.lpn)!;
    await expect(orders.confirmPick(w.ctx, p!.pick.id, other.lpn)).rejects.toThrow(/Wrong pallet/);
  });

  it("two forklifts racing for one slot: one wins", async () => {
    const w = await stocked(db);
    const { pallets } = await receive(w, { copies: 2 });
    const r = await Promise.allSettled(pallets.map((p) => stock.movePallet(w.ctx, p.lpn, "A-02-1")));
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("two orders racing for the same cases never promise them twice", async () => {
    const w = await stocked(db);
    await receive(w, { cases: 50 });
    const [a, b] = [await order(w, 40), await order(w, 40)];
    await Promise.allSettled([orders.allocateOrder(w.ctx, a.id), orders.allocateOrder(w.ctx, b.id)]);
    const [r] = await db.select({ n: sql<number>`sum(${s.picks.cases})::int` }).from(s.picks).where(eq(s.picks.orgId, w.ctx.orgId));
    expect(r!.n).toBe(50);
  });

  it("never picks held or expired stock, and picks the earliest date first", async () => {
    const w = await stocked(db);
    const held = await receive(w, { lot: "HELD", expiresOn: "2026-02-01" });
    await receive(w, { lot: "OLD", expiresOn: "2026-01-09" });
    await receive(w, { lot: "LATE", expiresOn: "2026-12-01" });
    await receive(w, { lot: "SOON", expiresOn: "2026-06-01" });
    await stock.setHold(w.ctx, [held.pallets[0]!.id], "Damaged");
    const o = await order(w, 200);
    expect(await orders.allocateOrder(w.ctx, o.id)).toEqual(["PEAS is short 100 cases"]);
    expect((await orders.getOrder(w.ctx, o.id))!.picks.map((p) => p.content.lot).sort()).toEqual(["LATE", "SOON"]);
  });

  it("a cancelled order gives its stock back and charges nothing", async () => {
    const w = await stocked(db);
    await receive(w);
    const o = await order(w, 50);
    await orders.allocateOrder(w.ctx, o.id);
    await pickAll(w.ctx, o.id);
    await orders.cancelOrder(w.ctx, o.id);
    const [row] = await stock.listStock(w.ctx);
    expect([row!.pallet.state, row!.reserved, row!.content.cases]).toEqual(["dock", 0, 50]);
    expect(total(await chargesOf(w), "handling_out")).toBe(0);
  });

  it("a pallet removed while receiving is neither stock nor billed", async () => {
    const w = await stocked(db);
    const r = await receiving.createReceipt(w.ctx, { accountId: w.account.id, reference: "", expectedOn: null, shippedFrom: "", carrier: "", notes: "", lines: [] });
    await receiving.startReceipt(w.ctx, r.id, { receivedOn: "2026-01-10", carrier: "", trailer: "", seal: "", productTenths: null });
    const p = await receiving.addPallets(w.ctx, r.id, { copies: 2, contents: [{ itemId: w.item.id, lot: "", expiresOn: null, cases: 5 }] });
    await receiving.removePallet(w.ctx, p[0]!.id);
    await receiving.finishReceipt(w.ctx, r.id, []);
    await billing.accrueStorage(w.ctx, w.account.id);
    const c = await chargesOf(w);
    expect(total(c, "handling_in")).toBe(900);
    expect(total(c, "storage_frozen")).toBe(2000);
  });
});

describe("billing", () => {
  it("never charges twice, however often or concurrently it runs", async () => {
    const w = await stocked(db);
    await receive(w, { copies: 4 });
    w.goTo("2026-03-15");
    await Promise.all([1, 2, 3].map(() => billing.accrueStorage(w.ctx, w.account.id)));
    expect(total(await chargesOf(w), "storage_frozen")).toBe(4 * 3 * 2000);
    const both = await Promise.allSettled([1, 2].map(() => billing.createInvoice(w.ctx, { accountId: w.account.id, through: "2026-03-15" })));
    expect(both.map((b) => b.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("blocks an invoice when work has no price instead of billing zero", async () => {
    const { restack: _, ...rates } = RATES;
    const w = await stocked(db, { rates });
    await receive(w, { extras: [{ code: "restack", qty: 1 }] });
    await expect(billing.createInvoice(w.ctx, { accountId: w.account.id, through: "2026-01-10" })).rejects.toThrow(/No price is set for: Restack/);
    await billing.saveRates(w.ctx, { accountId: w.account.id, effectiveOn: "2026-01-01", basis: "anniversary", minimumCents: 0, rates: RATES });
    expect((await billing.createInvoice(w.ctx, { accountId: w.account.id, through: "2026-01-10" })).totalCents).toBe(2000 + 900 + 1200);
  });

  it("applies a new rate only from its start date", async () => {
    const w = await stocked(db);
    await receive(w);
    await billing.saveRates(w.ctx, { accountId: w.account.id, effectiveOn: "2026-02-01", basis: "split_month", minimumCents: 0, rates: { ...RATES, storage_frozen: 2500 } });
    w.goTo("2026-02-20");
    await billing.accrueStorage(w.ctx, w.account.id);
    const st = (await chargesOf(w)).filter((c) => c.code === "storage_frozen").sort((a, b) => a.onDate.localeCompare(b.onDate));
    // Old pallet keeps its anniversary terms; only the price moves.
    expect(st.map((c) => [c.onDate, c.amountCents])).toEqual([["2026-01-10", 2000], ["2026-02-10", 2500]]);
  });

  it("tops up to the monthly minimum once, and voiding gives everything back", async () => {
    const w = await stocked(db, { minimumCents: 50000 });
    await receive(w);
    w.goTo("2026-02-02");
    const a = await billing.createInvoice(w.ctx, { accountId: w.account.id, through: "2026-01-31" });
    expect(a.totalCents).toBe(50000);
    await billing.setInvoiceStatus(w.ctx, a.id, "void");
    expect((await chargesOf(w)).some((c) => c.code === "minimum")).toBe(false);
    const b = await billing.createInvoice(w.ctx, { accountId: w.account.id, through: "2026-01-31" });
    expect([b.totalCents, b.number === a.number]).toEqual([50000, false]);
  });

  it("the database refuses to change a charge that is on an invoice", async () => {
    const w = await stocked(db);
    await receive(w);
    const inv = await billing.createInvoice(w.ctx, { accountId: w.account.id, through: "2026-01-10" });
    await expect(db.update(s.charges).set({ amountCents: 1 }).where(eq(s.charges.invoiceId, inv.id))).rejects.toThrow();
    await expect(db.delete(s.movements).where(eq(s.movements.orgId, w.ctx.orgId))).rejects.toThrow();
  });

  it("a shipment entered late takes back storage posted after the truck left", async () => {
    const w = await stocked(db);
    await receive(w);
    w.goTo("2026-02-14");
    await billing.accrueStorage(w.ctx, w.account.id);
    expect(total(await chargesOf(w), "storage_frozen")).toBe(4000);
    const o = await order(w, 50);
    await orders.allocateOrder(w.ctx, o.id);
    await pickAll(w.ctx, o.id);
    expect(await orders.shipOrder(w.ctx, o.id, truck("2026-02-09"))).toBeNull();
    await billing.accrueStorage(w.ctx, w.account.id);
    expect(total(await chargesOf(w), "storage_frozen")).toBe(2000);
  });

  it("imports opening stock without re-billing history, all rows or none", async () => {
    const w = await stocked(db, { day: "2026-03-05" });
    const head = "customer_code,sku,description,zone,lot,expires,cases,position,received,lpn\n";
    await expect(stock.importStock(w.ctx, head + "ACME,PEAS,Peas,frozen,L9,,40,A-01-1,2025-11-20,\nACME,PEAS,Peas,frozen,L9,,40,A-01-1,2025-11-20,", "2026-03-01")).rejects.toThrow(/Row 3.*full.*Nothing was imported/);
    expect(await stock.listStock(w.ctx)).toHaveLength(0);
    expect(await stock.importStock(w.ctx, head + "ACME,PEAS,Peas,frozen,L9,,40,A-01-1,2025-11-20,P100001\nACME,CORN,\"Corn, cut\",frozen,,2027-01-01,30,A-01-2,2025-11-20,", "2026-03-01")).toBe(2);
    w.goTo("2026-03-25");
    await billing.accrueStorage(w.ctx, w.account.id);
    expect((await chargesOf(w)).map((c) => c.onDate)).toEqual(["2026-03-20", "2026-03-20"]);
  });
});

describe("temperatures", () => {
  const at = (h: string) => new Date(`2026-01-10T${h}:00Z`);
  const log = (w: W, h: string, tenths: number, id?: string) => temps.recordReading(w.ctx, { id, roomId: w.freezer.id, tenths, takenAt: at(h) });

  it("opens, closes and holds the pallets that were really there", async () => {
    const w = await stocked(db);
    w.goTo("2026-01-10T10:00:00Z");
    const inside = await receive(w, { on: "2026-01-10" });
    await stock.movePallet(w.ctx, inside.pallets[0]!.lpn, "A-01-1");
    const never = await receive(w, { on: "2026-01-10" });
    w.goTo("2026-01-10T16:00:00Z");
    await log(w, "11:00", -50);
    await log(w, "12:00", 80);
    let [x] = await temps.listExcursions(w.ctx);
    expect([x!.due, x!.x.endedAt]).toEqual([true, null]);
    await expect(temps.writeUp(w.ctx, x!.x.id, { cause: "Door", action: "Closed it", product: "held" })).rejects.toThrow(/back in range/);
    await log(w, "15:00", -20);
    // Moved out after the event: still exposed.
    await stock.movePallet(w.ctx, inside.pallets[0]!.lpn, "A-02-1");
    expect(await temps.writeUp(w.ctx, x!.x.id, { cause: "Door left open", action: "Closed it", product: "held" })).toBe(1);
    const held = await stock.listStock(w.ctx, { hold: true });
    expect(held.map((h) => h.pallet.lpn)).toEqual([inside.pallets[0]!.lpn]);
    expect(held[0]!.pallet.lpn).not.toBe(never.pallets[0]!.lpn);
    [x] = await temps.listExcursions(w.ctx);
    expect(x!.due).toBe(false);
  });

  it("knows a pallet was in the room even when it was received and put away in the same instant", async () => {
    const w = await stocked(db);
    w.goTo("2026-01-10T10:00:00Z");
    for (const bay of [1, 2, 3, 4, 5]) {
      const r = await receive(w, { on: "2026-01-10" });
      await stock.movePallet(w.ctx, r.pallets[0]!.lpn, `A-0${bay}-1`);
    }
    w.goTo("2026-01-10T16:00:00Z");
    await log(w, "12:00", 80);
    const [x] = await temps.listExcursions(w.ctx);
    expect(await temps.palletsExposed(w.ctx, x!.x)).toHaveLength(5);
  });

  it("a short defrost is logged but needs no write-up", async () => {
    const w = await stocked(db);
    await log(w, "11:00", -50); await log(w, "11:30", 40); await log(w, "12:00", -40);
    const [x] = await temps.listExcursions(w.ctx);
    expect([x!.due, x!.brief]).toEqual([false, true]);
  });

  it("fits readings sent late, out of order or twice into one honest record", async () => {
    const w = await stocked(db);
    const id = crypto.randomUUID();
    await log(w, "10:00", -50); await log(w, "14:00", 60); await log(w, "16:00", -50);
    await log(w, "12:00", 90, id);
    expect((await log(w, "12:00", 90, id)).isNew).toBe(false);
    let xs = await temps.listExcursions(w.ctx);
    expect(xs.map((x) => [x.x.startedAt.toISOString().slice(11, 13), x.x.peakTenths])).toEqual([["12", 90]]);
    await log(w, "13:00", -10); // splits it
    xs = await temps.listExcursions(w.ctx);
    expect(xs.map((x) => x.x.startedAt.toISOString().slice(11, 13)).sort()).toEqual(["12", "14"]);
  });

  it("changing a room's limit does not rewrite old readings", async () => {
    const w = await stocked(db);
    await log(w, "11:00", 20);
    await saveRoom(w.ctx, w.freezer.id, { ...w.freezer, maxTenths: 80 });
    const [r] = await db.select().from(s.readings).where(eq(s.readings.orgId, w.ctx.orgId));
    expect([r!.out, r!.maxTenths]).toEqual([true, 0]);
  });

  it("a day cannot be signed off while an excursion is unexplained", async () => {
    const w = await stocked(db);
    await log(w, "10:00", 80); await log(w, "15:00", -20);
    w.goTo("2026-01-20"); // seven working days later
    const [d] = await temps.daysToReview(w.ctx);
    expect([d!.day, d!.overdue]).toEqual(["2026-01-10", false]);
    await expect(temps.reviewDay(w.ctx, "2026-01-10")).rejects.toThrow(/no write-up/);
    const [x] = await temps.listExcursions(w.ctx);
    await temps.writeUp(w.ctx, x!.x.id, { cause: "Fan", action: "Reset", product: "no_effect" });
    await temps.reviewDay(w.ctx, "2026-01-10");
    expect(await temps.daysToReview(w.ctx)).toEqual([]);
  });
});

describe("who can see what", () => {
  it("another warehouse sees nothing and can touch nothing", async () => {
    const a = await stocked(db), b = await stocked(db);
    const { pallets, receipt } = await receive(a);
    expect(await stock.listStock(b.ctx)).toEqual([]);
    expect(await stock.getPallet(b.ctx, pallets[0]!.lpn)).toBeNull();
    expect(await receiving.getReceipt(b.ctx, receipt.id)).toBeNull();
    expect(await stock.setHold(b.ctx, [pallets[0]!.id], "x")).toBe(0);
    await expect(orders.createOrder(b.ctx, { accountId: a.account.id, reference: "", shipTo: "x", shipOn: null, notes: "", lines: [{ itemId: a.item.id, lot: "", cases: 1 }] })).rejects.toThrow(/not found/);
    await expect(orders.createOrder(b.ctx, { accountId: b.account.id, reference: "", shipTo: "x", shipOn: null, notes: "", lines: [{ itemId: a.item.id, lot: "", cases: 1 }] })).rejects.toThrow(/does not belong/);
    // Even a bug in the app could not link them: the foreign key carries the warehouse.
    await expect(db.insert(s.contents).values({ orgId: b.ctx.orgId, palletId: pallets[0]!.id, itemId: b.item.id, cases: 1 })).rejects.toThrow();
  });

  it("a customer sees their own stock, only sent invoices, and can only request", async () => {
    const w = await stocked(db);
    await receive(w);
    const inv = await billing.createInvoice(w.ctx, { accountId: w.account.id, through: "2026-01-10" });
    const token = await auth.inviteUser(w.ctx, { email: `client-${w.ctx.orgId}@example.com`, role: "client", accountId: w.account.id });
    const client = (await auth.ctxForToken(db, await auth.acceptInvite(db, token, "Pat", "long enough pw")))!;
    await expect(auth.acceptInvite(db, token, "Pat", "long enough pw")).rejects.toThrow(/already used/);
    expect(await stock.listStock(client)).toHaveLength(1);
    expect(await billing.getInvoice(client, inv.id)).toBeNull();
    await billing.setInvoiceStatus(w.ctx, inv.id, "sent");
    expect((await billing.getInvoice(client, inv.id))!.invoice.id).toBe(inv.id);
    const o = await orders.createOrder(client, { accountId: "ignored", reference: "", shipTo: "Store", shipOn: null, notes: "", lines: [{ itemId: w.item.id, lot: "", cases: 5 }] });
    expect(o.status).toBe("requested");
    await expect(orders.allocateOrder(client, o.id)).rejects.toThrow(/does not have access/);
    await expect(billing.createInvoice({ ...client, role: "floor" }, { accountId: w.account.id, through: "2026-01-10" })).rejects.toThrow(/does not have access/);
  });

  it("locks out password guessing and ends sessions for a disabled login", async () => {
    const w = await stocked(db);
    const token = await auth.inviteUser(w.ctx, { email: `f-${w.ctx.orgId}@example.com`, role: "floor", accountId: null });
    const session = await auth.acceptInvite(db, token, "Sam", "long enough pw");
    const sam = (await auth.ctxForToken(db, session))!;
    await auth.setUserActive(w.ctx, sam.userId!, false);
    expect(await auth.ctxForToken(db, session)).toBeNull();
    const email = `owner-${w.ctx.orgId}@example.com`;
    for (let i = 0; i < 10; i++) await expect(auth.signIn(db, email, "nope", "1.1.1.1")).rejects.toThrow(/do not match/);
    await expect(auth.signIn(db, email, "nope", "1.1.1.1")).rejects.toThrow(/Too many/);
  });
});

it("traces a lot from the truck it came on to the store it went to", async () => {
  const w = await stocked(db);
  await receive(w, { copies: 2, lot: "tr-7" });
  const o = await order(w, 60, "TR-7");
  await orders.allocateOrder(w.ctx, o.id);
  await pickAll(w.ctx, o.id);
  await orders.shipOrder(w.ctx, o.id, truck("2026-01-10"));
  const t = (await stock.traceLot(w.ctx, "tr-7"))!;
  expect(t.stock.reduce((n, r) => n + r.received, 0)).toBe(100);
  expect(t.stock.reduce((n, r) => n + r.content.cases, 0)).toBe(40);
  expect(t.shipped.map((r) => [r.order.shipTo, r.cases]).sort()).toEqual([["Store 5", 10], ["Store 5", 50]]);
});
