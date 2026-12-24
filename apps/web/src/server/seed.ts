import type { Db } from "@/db/client";
import * as s from "@/db/schema";
import { addDays, addMonths, dayIn, monthStart, type Day } from "@/domain/dates";
import { isOut } from "@/domain/temperature";
import { createWarehouse, hashPassword, newToken } from "./auth";
import * as billing from "./billing";
import type { Ctx } from "./context";
import * as orders from "./orders";
import * as receiving from "./receiving";
import * as setup from "./setup";
import * as stock from "./stock";
import * as temps from "./temps";

export const DEMO_LOGINS = [
  { email: "owner@demo.example", name: "Robin Hale", as: "Owner", sees: "Everything, including billing" },
  { email: "floor@demo.example", name: "Sam Ortiz", as: "Dock", sees: "Trucks, stock and temperatures" },
  { email: "client@demo.example", name: "Alex Finch", as: "Customer", sees: "Lakeside Seafood's own stock" },
] as const;

/** An invented warehouse with about ten weeks of history, built by calling the real services on a moving clock. */
export async function seedDemo(db: Db) {
  const { org, user } = await createWarehouse(db, {
    warehouse: "Bluff Cold Storage", timezone: "America/Chicago", name: DEMO_LOGINS[0].name, email: DEMO_LOGINS[0].email, password: newToken(),
  });
  const real = new Date();
  const now = dayIn(org.timezone, real);
  let clock = real;
  const at = (day: Day, hour = 15) => { const t = new Date(`${day}T${String(hour).padStart(2, "0")}:00:00Z`); clock = t > real ? real : t; };
  const ago = (n: number) => addDays(now, -n);
  const ctx: Ctx = { db, orgId: org.id, tz: org.timezone, userId: user.id, role: "owner", accountId: null, now: () => clock };
  await setup.saveOrg(ctx, { name: org.name, address: "100 Quarry Road\nBluffton, IL 62000", phone: "(555) 010-0100", email: "office@demo.example" });

  at(ago(76));
  const room = (name: string, zone: s.Zone, minTenths: number | null, maxTenths: number | null) =>
    setup.saveRoom(ctx, null, { name, zone, minTenths, maxTenths, graceMinutes: 60, checkEveryHours: 14 });
  const f1 = await room("Freezer 1", "frozen", null, 0);
  const f2 = await room("Freezer 2", "frozen", null, 0);
  const c1 = await room("Cooler", "cooler", 330, 380);
  const d1 = await room("Dry room", "dry", 500, 650);
  for (const [r, aisle, bays, levels] of [[f1, "A", 12, 3], [f1, "B", 12, 3], [f2, "C", 14, 3], [c1, "D", 10, 3], [d1, "E", 10, 2]] as const)
    await setup.addPositions(ctx, { roomId: r.id, aisle, bays, levels, capacity: 1 });
  await setup.addProbe(ctx, f1.id, "F1 back wall", false);
  await setup.addProbe(ctx, c1.id, "Cooler door", false);

  const acct = (code: string, name: string, contact: string, basis: s.StorageBasis, minimumCents: number, rates: Record<string, number>) =>
    setup.createAccount(ctx, { code, name, contact, email: `${code.toLowerCase()}@demo.example`, phone: "(555) 010-0110", address: "200 Market Street\nSpringfield, IL 62700", termsDays: 30, basis, minimumCents, rates });
  const common = { handling_in: 950, handling_out: 950, case_pick: 40, restack: 1400, wrap: 500, after_hours: 9500 };
  const pea = await acct("PRAIRIE", "Prairie Vegetable Co.", "Dana Webb", "split_month", 0, { ...common, storage_frozen: 1850 });
  const sea = await acct("LAKE", "Lakeside Seafood", "Alex Finch", "anniversary", 60000, { ...common, storage_frozen: 2100, storage_cooler: 2400 });
  const dairy = await acct("MARLOW", "Marlow Creamery", "Jo Marlow", "anniversary", 0, { ...common, storage_cooler: 2300 });
  const bake = await acct("CORNER", "Corner Bakery Supply", "Lee Tran", "daily", 0, { ...common, storage_frozen: 75, storage_dry: 45 });

  const passwordHash = await hashPassword(newToken());
  await db.insert(s.users).values([
    { orgId: org.id, email: DEMO_LOGINS[1].email, name: DEMO_LOGINS[1].name, role: "floor", passwordHash },
    { orgId: org.id, email: DEMO_LOGINS[2].email, name: DEMO_LOGINS[2].name, role: "client", accountId: sea.id, passwordHash },
  ]);

  const item = (a: { id: string }, sku: string, description: string, zone: s.Zone, casesPerPallet: number, lbsPerCase: number) =>
    setup.createItem(ctx, { accountId: a.id, sku, description, zone, casesPerPallet, lbsPerCase });
  const peas = await item(pea, "PV-100", "Green peas, 12/16 oz", "frozen", 80, 14);
  const corn = await item(pea, "PV-120", "Cut corn, 12/16 oz", "frozen", 80, 14);
  const cod = await item(sea, "LS-210", "Cod fillets, 10 lb", "frozen", 60, 10);
  const shrimp = await item(sea, "LS-340", "Shrimp 21/25, 4/5 lb", "frozen", 72, 20);
  const smoked = await item(sea, "LS-410", "Smoked salmon, 12/8 oz", "cooler", 90, 8);
  const cheese = await item(dairy, "MC-500", "Cheddar block, 40 lb", "cooler", 48, 40);
  const dough = await item(bake, "CB-700", "Croissant dough, 200 ct", "frozen", 64, 22);
  const flour = await item(bake, "CB-800", "Bread flour, 50 lb", "dry", 40, 50);

  type Truck = { days: number; a: { id: string }; ref: string; from: string; loads: [{ id: string }, number, number, string, number][]; extras?: billing.Extra[]; awaiting?: number };
  const trucks: Truck[] = [
    { days: 74, a: pea, ref: "PO 7741", from: "Prairie plant 2", loads: [[peas, 14, 80, "PV2609A", 420], [corn, 6, 80, "PV2609C", 400]] },
    { days: 70, a: dairy, ref: "PO 3310", from: "Marlow Creamery", loads: [[cheese, 9, 48, "MC0915", 110]] },
    { days: 63, a: sea, ref: "PO 9902", from: "Gulf Packing", loads: [[cod, 8, 60, "LSC118", 300], [shrimp, 5, 72, "LSS204", 330]], extras: [{ code: "restack", qty: 3 }] },
    { days: 52, a: bake, ref: "PO 1204", from: "Midland Mills", loads: [[flour, 10, 40, "F2210", 240]] },
    { days: 45, a: pea, ref: "PO 7790", from: "Prairie plant 2", loads: [[peas, 12, 80, "PV2610B", 460]] },
    { days: 33, a: bake, ref: "PO 1219", from: "Harbor Dough", loads: [[dough, 7, 64, "HD4471", 150]], extras: [{ code: "wrap", qty: 7 }] },
    { days: 27, a: sea, ref: "PO 9950", from: "Gulf Packing", loads: [[shrimp, 6, 72, "LSS219", 350]] },
    { days: 18, a: dairy, ref: "PO 3342", from: "Marlow Creamery", loads: [[cheese, 6, 48, "MC1102", 120]] },
    { days: 9, a: sea, ref: "PO 9971", from: "North Shore Smokehouse", loads: [[smoked, 4, 90, "LSK033", 24], [cod, 4, 60, "LSC140", 320]], extras: [{ code: "blast", qty: 4 }] },
    { days: 1, a: pea, ref: "PO 7833", from: "Prairie plant 1", loads: [[corn, 5, 80, "PV2612D", 480]], awaiting: 3 },
  ];
  const out: { days: number; a: { id: string }; ref: string; to: string; lines: [{ id: string }, number][] }[] = [
    { days: 58, a: pea, ref: "SO 551", to: "Hillside Grocers DC\nPeoria, IL", lines: [[peas, 400]] },
    { days: 40, a: sea, ref: "SO 88", to: "Riverfront Fish Market\nSt. Louis, MO", lines: [[cod, 150], [shrimp, 72]] },
    { days: 36, a: dairy, ref: "SO 212", to: "Valley Foodservice\nBelleville, IL", lines: [[cheese, 192]] },
    { days: 24, a: bake, ref: "SO 30", to: "Corner Bakery, 9th Street", lines: [[flour, 90], [dough, 64]] },
    { days: 12, a: pea, ref: "SO 604", to: "Hillside Grocers DC\nPeoria, IL", lines: [[peas, 560], [corn, 100]] },
    { days: 4, a: sea, ref: "SO 97", to: "Lakefront Kitchens\nChicago, IL", lines: [[shrimp, 160]] },
  ];
  const firstOfMonths = [addMonths(monthStart(now), -1), monthStart(now)];
  const accounts = [pea, sea, dairy, bake];

  // One pass through the calendar, so counters, rates and stock all happen in the right order.
  for (let day = ago(75); day <= now; day = addDays(day, 1)) {
    at(day, 14);
    for (const t of trucks.filter((x) => ago(x.days) === day)) {
      const r = await receiving.createReceipt(ctx, { accountId: t.a.id, reference: t.ref, expectedOn: day, shippedFrom: t.from, carrier: "Interstate Reefer", notes: "", lines: t.loads.map(([i, n, c]) => ({ itemId: i.id, cases: n * c })) });
      await receiving.startReceipt(ctx, r.id, { receivedOn: day, carrier: "Interstate Reefer", trailer: `53${t.days}`, seal: `88${t.days}1`, productTenths: t.a === dairy || t.a === bake ? 360 : -40 });
      let waiting = t.awaiting ?? 0;
      for (const [i, copies, cases, lot, life] of t.loads) {
        const made = await receiving.addPallets(ctx, r.id, { copies, contents: [{ itemId: i.id, lot, cases, expiresOn: addDays(day, life) }] });
        for (const p of made.slice(0, made.length - waiting)) {
          const spot = await stock.suggestPosition(ctx, p);
          if (spot) await stock.movePallet(ctx, p.lpn, spot.code);
        }
        waiting = 0;
      }
      await receiving.finishReceipt(ctx, r.id, t.extras ?? []);
    }
    at(day, 19);
    for (const o of out.filter((x) => ago(x.days) === day)) {
      const made = await orders.createOrder(ctx, { accountId: o.a.id, reference: o.ref, shipTo: o.to, shipOn: day, notes: "", lines: o.lines.map(([i, cases]) => ({ itemId: i.id, lot: "", cases })) });
      await orders.allocateOrder(ctx, made.id);
      for (const p of (await orders.getOrder(ctx, made.id))!.picks) await orders.confirmPick(ctx, p.pick.id, p.pallet.lpn);
      await orders.shipOrder(ctx, made.id, { shippedOn: day, carrier: "Interstate Reefer", trailer: `48${o.days}`, seal: `77${o.days}2`, trailerTenths: o.a === dairy ? 350 : -20, extras: [] });
    }
    if (firstOfMonths.includes(day)) for (const a of accounts) {
      const inv = await billing.createInvoice(ctx, { accountId: a.id, through: addDays(day, -1) }).catch(() => null);
      if (inv) await billing.setInvoiceStatus(ctx, inv.id, "sent");
      if (inv && day !== monthStart(now)) await billing.setInvoiceStatus(ctx, inv.id, "paid");
    }
  }

  // Work in progress today.
  clock = real;
  await receiving.createReceipt(ctx, { accountId: dairy.id, reference: "PO 3360", expectedOn: now, shippedFrom: "Marlow Creamery", carrier: "Bluffline", notes: "Driver calls 30 minutes out", lines: [{ itemId: cheese.id, cases: 288 }] });
  const open = await receiving.createReceipt(ctx, { accountId: bake.id, reference: "PO 1240", expectedOn: now, shippedFrom: "Harbor Dough", carrier: "Bluffline", notes: "", lines: [{ itemId: dough.id, cases: 320 }] });
  await receiving.startReceipt(ctx, open.id, { receivedOn: now, carrier: "Bluffline", trailer: "2207", seal: "50118", productTenths: -60 });
  await receiving.addPallets(ctx, open.id, { copies: 3, contents: [{ itemId: dough.id, lot: "HD4502", cases: 64, expiresOn: addDays(now, 180) }] });
  const going = await orders.createOrder(ctx, { accountId: pea.id, reference: "SO 618", shipTo: "Hillside Grocers DC\nPeoria, IL", shipOn: now, notes: "Two stops, load corn last", lines: [{ itemId: peas.id, lot: "", cases: 200 }, { itemId: corn.id, lot: "", cases: 80 }] });
  await orders.allocateOrder(ctx, going.id);
  const [first] = (await orders.getOrder(ctx, going.id))!.picks;
  await orders.confirmPick(ctx, first!.pick.id, first!.pallet.lpn);
  await orders.createOrder({ ...ctx, role: "client", accountId: sea.id }, { accountId: sea.id, reference: "SO 101", shipTo: "Riverfront Fish Market\nSt. Louis, MO", shipOn: addDays(now, 1), notes: "", lines: [{ itemId: cod.id, lot: "", cases: 45 }] });

  // Temperatures: two rounds a day, one old event written up, one from yesterday still waiting.
  const wobble = (i: number, j: number) => ((i * 37 + j * 53) % 17) - 8;
  const normal = new Map([[f1.id, -60], [f2.id, -90], [c1.id, 355], [d1.id, 580]]);
  const yesterday = ago(1);
  const event = { day: ago(21), room: f2 };
  const rows: (typeof s.readings.$inferInsert)[] = [];
  for (let n = 60; n >= 0; n--) for (const [h, half] of [[12, 0], [23, 1]] as const) for (const [j, r] of [f1, f2, c1, d1].entries()) {
    const takenAt = new Date(`${ago(n)}T${h}:${String(5 + j * 4).padStart(2, "0")}:00Z`);
    if (takenAt > real || (n === 1 && r === c1) || (n === 0 && r === f1)) continue;
    if (n === 21 && r === f2) continue;
    const tenths = normal.get(r.id)! + wobble(n * 2 + half, j) * (r.zone === "frozen" ? 3 : 1);
    rows.push({ orgId: org.id, roomId: r.id, tenths, minTenths: r.minTenths, maxTenths: r.maxTenths, out: isOut(tenths, r), takenAt, recordedAt: takenAt, userId: user.id });
  }
  for (const [day, r, list] of [[event.day, event.room, [["11:10", -80], ["13:20", 60], ["15:40", 110], ["18:05", -30], ["23:09", -85]]], [yesterday, c1, [["12:13", 356], ["17:40", 402], ["19:15", 414], ["21:30", 371]]]] as const)
    for (const [time, tenths] of list) {
      const takenAt = new Date(`${day}T${time}:00Z`);
      rows.push({ orgId: org.id, roomId: r.id, tenths, minTenths: r.minTenths, maxTenths: r.maxTenths, out: isOut(tenths, r), takenAt, recordedAt: takenAt, userId: user.id });
    }
  await db.insert(s.readings).values(rows);
  await temps.rebuildAround(ctx, f2.id, null, new Date(`${event.day}T13:20:00Z`));
  await temps.rebuildAround(ctx, c1.id, null, new Date(`${yesterday}T17:40:00Z`));
  at(event.day, 20);
  const old = (await temps.listExcursions(ctx)).find((x) => x.room.id === f2.id);
  if (old) await temps.writeUp(ctx, old.x.id, { cause: "Unit 3 stuck in defrost", action: "Reset the timer, moved the door traffic to Freezer 1 and probed four pallets. All cores were at 2°F or below.", product: "no_effect" });
  clock = real;
  await db.insert(s.tempReviews).values(Array.from({ length: 57 }, (_, i) => ({ orgId: org.id, day: ago(60 - i), userId: user.id })));
}
