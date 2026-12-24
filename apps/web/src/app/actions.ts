"use server";

import { cookies, headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { demoMode, getDb } from "@/db/client";
import type { Role, StorageBasis, Zone } from "@/db/schema";
import { parseMoney, plural } from "@/domain/format";
import { parseTemp } from "@/domain/temperature";
import * as auth from "@/server/auth";
import * as billing from "@/server/billing";
import { fail, UserError, type Ctx } from "@/server/context";
import * as orders from "@/server/orders";
import * as receiving from "@/server/receiving";
import { COOKIE, currentUser, setSession } from "@/server/session";
import { DEMO_LOGINS } from "@/server/seed";
import * as setup from "@/server/setup";
import * as stock from "@/server/stock";
import * as temps from "@/server/temps";

export type State = { error?: string; ok?: string; secret?: string } | null;

// ── Reading forms ────────────────────────────────────────────────────────────
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const all = (f: FormData, k: string) => f.getAll(k).map((v) => String(v).trim());
const day = (f: FormData, k: string) => str(f, k) || null;
const whole = (raw: string, what: string) => (/^\d{1,7}$/.test(raw) ? Number(raw) : fail(`${what} must be a whole number.`));
const maybeWhole = (raw: string, what: string) => (raw === "" ? null : whole(raw, what));
const temp = (raw: string, what: string) => (raw === "" ? null : parseTemp(raw) ?? fail(`${what} should be a temperature like -4 or 35.5.`));
const cents = (raw: string, what: string) => (raw === "" ? null : parseMoney(raw) ?? fail(`${what} should be an amount like 18.50.`));

const lines = (f: FormData) => {
  const items = all(f, "line_item"), lots = all(f, "line_lot"), cases = all(f, "line_cases");
  return items.flatMap((itemId, i) => (itemId ? [{ itemId, lot: lots[i] ?? "", cases: whole(cases[i] ?? "", "Cases") }] : []));
};
const extras = (f: FormData): billing.Extra[] => [...f.entries()].flatMap(([k, v]) => {
  if (!k.startsWith("extra:") || !String(v).trim()) return [];
  const qty = Number(v);
  if (!(qty >= 0) || qty > 100000) fail("Extra work needs a quantity.");
  return [{ code: k.slice(6), qty: Math.round(qty * 100) / 100 }];
});
const rates = (f: FormData) => Object.fromEntries([...f.entries()].flatMap(([k, v]) => {
  if (!k.startsWith("rate:")) return [];
  const c = cents(String(v).trim(), "Each rate");
  return c === null ? [] : [[k.slice(5), c]];
}));

/** Run as the signed-in user. A problem they can fix comes back as text; anything else is a real error. */
async function run(fn: (ctx: Ctx) => Promise<State | string | void>): Promise<State> {
  const ctx = await currentUser();
  if (!ctx) redirect("/login");
  let out: State | string | void;
  try {
    out = await fn(ctx);
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
  revalidatePath("/", "layout");
  return typeof out === "string" ? { ok: out } : out ?? { ok: "" };
}
async function open(fn: () => Promise<string>): Promise<State> {
  let to: string;
  try { to = await fn(); } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
  redirect(to);
}

// ── Signing in ───────────────────────────────────────────────────────────────
export async function signInAction(_: State, f: FormData) {
  return open(async () => {
    const h = await headers();
    const ip = h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
    await setSession(await auth.signIn(await getDb(), str(f, "email"), String(f.get("password") ?? ""), ip));
    return "/";
  });
}
export async function demoSignInAction(_: State, f: FormData) {
  return open(async () => {
    if (!demoMode()) fail("The demo is not on here.");
    const who = DEMO_LOGINS.find((d) => d.email === str(f, "email")) ?? fail("Pick a demo login.");
    await setSession(`demo:${who.email}`);
    return "/";
  });
}
export async function signOutAction() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await auth.signOut(await getDb(), token);
  jar.delete(COOKIE);
  redirect("/login");
}
export async function setupAction(_: State, f: FormData) {
  return open(async () => {
    const code = process.env.SETUP_CODE;
    if (!code || str(f, "code") !== code) fail("That setup code is not right. It is the SETUP_CODE value on the server.");
    const db = await getDb();
    const { user } = await auth.createWarehouse(db, { warehouse: str(f, "warehouse"), timezone: str(f, "timezone"), name: str(f, "name"), email: str(f, "email"), password: String(f.get("password") ?? "") });
    await setSession(await auth.startSession(db, user.id));
    return "/settings";
  });
}
export async function acceptInviteAction(token: string, _: State, f: FormData) {
  return open(async () => {
    await setSession(await auth.acceptInvite(await getDb(), token, str(f, "name"), String(f.get("password") ?? "")));
    return "/";
  });
}
export async function findAction(_: State, f: FormData): Promise<State> {
  const ctx = await currentUser();
  if (!ctx) redirect("/login");
  if (ctx.role === "client") redirect("/portal");
  const code = str(f, "code");
  const to = await stock.lookUp(ctx, code);
  redirect(to ?? `/stock?q=${encodeURIComponent(code)}`);
}

// ── Receiving ────────────────────────────────────────────────────────────────
export async function createReceiptAction(_: State, f: FormData) {
  let id = "";
  const res = await run(async (ctx) => {
    id = (await receiving.createReceipt(ctx, { accountId: str(f, "accountId") || fail("Pick a customer."), reference: str(f, "reference"), expectedOn: day(f, "expectedOn"), shippedFrom: str(f, "shippedFrom"), carrier: str(f, "carrier"), notes: str(f, "notes"), lines: lines(f) })).id;
  });
  if (id) redirect(`/receiving/${id}`);
  return res;
}
export async function startReceiptAction(id: string, _: State, f: FormData) {
  return run((ctx) => receiving.startReceipt(ctx, id, { receivedOn: str(f, "receivedOn"), carrier: str(f, "carrier"), trailer: str(f, "trailer"), seal: str(f, "seal"), productTenths: temp(str(f, "product"), "Product temperature") }));
}
export async function addPalletsAction(id: string, _: State, f: FormData) {
  return run(async (ctx) => {
    const expires = all(f, "line_expires");
    const picked = all(f, "line_item").map((item, i) => ({ item, expires: expires[i] || null })).filter((x) => x.item);
    const made = await receiving.addPallets(ctx, id, { copies: whole(str(f, "copies"), "The number of pallets"), contents: lines(f).map((l, i) => ({ ...l, expiresOn: picked[i]?.expires ?? null })) });
    return made.length === 1 ? `Added ${made[0]!.lpn}.` : `Added ${made[0]!.lpn} to ${made.at(-1)!.lpn}.`;
  });
}
export async function removePalletAction(id: string) { return run((ctx) => receiving.removePallet(ctx, id)); }
export async function finishReceiptAction(id: string, _: State, f: FormData) {
  return run(async (ctx) => `Receipt finished with ${await receiving.finishReceipt(ctx, id, extras(f))}.`);
}
export async function cancelReceiptAction(id: string) { return run((ctx) => receiving.cancelReceipt(ctx, id)); }

// ── Stock ────────────────────────────────────────────────────────────────────
export async function movePalletAction(lpn: string, _: State, f: FormData) {
  return run(async (ctx) => { const p = await stock.movePallet(ctx, lpn, str(f, "code") || fail("Scan or type the position.")); return `${lpn} is now in ${p.code}.`; });
}
export async function holdAction(id: string, _: State, f: FormData) {
  return run(async (ctx) => { await stock.setHold(ctx, [id], str(f, "reason")); return "On hold. It will not be picked or shipped."; });
}
export async function releaseAction(id: string) { return run(async (ctx) => { await stock.setHold(ctx, [id], null); return "Released."; }); }
export async function adjustAction(contentId: string, _: State, f: FormData) {
  return run(async (ctx) => { await stock.adjustCases(ctx, contentId, whole(str(f, "cases"), "The count"), str(f, "note")); return "Count updated."; });
}
export async function importStockAction(_: State, f: FormData) {
  return run(async (ctx) => {
    const file = f.get("file");
    const text = file instanceof File && file.size ? await file.text() : fail("Choose the CSV file.");
    return `Imported ${plural(await stock.importStock(ctx, text, str(f, "billFrom")), "pallet")}.`;
  });
}

// ── Orders ───────────────────────────────────────────────────────────────────
export async function createOrderAction(_: State, f: FormData) {
  let id = "", client = false;
  const res = await run(async (ctx) => {
    client = ctx.role === "client";
    id = (await orders.createOrder(ctx, { accountId: str(f, "accountId") || (client ? "" : fail("Pick a customer.")), reference: str(f, "reference"), shipTo: str(f, "shipTo"), shipOn: day(f, "shipOn"), notes: str(f, "notes"), lines: lines(f) })).id;
  });
  if (id) redirect(client ? "/portal/orders" : `/shipping/${id}`);
  return res;
}
export async function acceptOrderAction(id: string) { return run((ctx) => orders.acceptRequest(ctx, id)); }
export async function allocateAction(id: string) {
  return run(async (ctx) => { const short = await orders.allocateOrder(ctx, id); return short.length ? `${short.join("; ")}. The rest is ready to pick.` : "Ready to pick."; });
}
export async function confirmPickAction(id: string, _: State, f: FormData) {
  return run(async (ctx) => { const { whole: full } = await orders.confirmPick(ctx, id, str(f, "lpn")); return full ? "Picked. Take the whole pallet to the dock." : "Picked."; });
}
export async function cancelOrderAction(id: string) {
  return run(async (ctx) => { const n = await orders.cancelOrder(ctx, id); return n ? `Cancelled. Put ${plural(n, "staged pallet")} back in the racks.` : "Cancelled."; });
}
export async function shipOrderAction(id: string, _: State, f: FormData) {
  return run(async (ctx) => (await orders.shipOrder(ctx, id, { shippedOn: str(f, "shippedOn"), carrier: str(f, "carrier"), trailer: str(f, "trailer"), seal: str(f, "seal"), trailerTenths: temp(str(f, "trailerTemp"), "Trailer temperature"), extras: extras(f) })) ?? "Shipped.");
}

// ── Temperatures ─────────────────────────────────────────────────────────────
export async function writeUpAction(id: string, _: State, f: FormData) {
  return run(async (ctx) => {
    const n = await temps.writeUp(ctx, id, { cause: str(f, "cause"), action: str(f, "action"), product: str(f, "product") as "held" });
    return n ? `Saved. ${plural(n, "pallet")} put on hold.` : "Saved.";
  });
}
export async function reviewDayAction(d: string) { return run((ctx) => temps.reviewDay(ctx, d)); }
export async function calibrateAction(_: State, f: FormData) {
  return run(async (ctx) => {
    await temps.recordCalibration(ctx, { probeId: str(f, "probeId") || fail("Pick a sensor."), onDate: str(f, "onDate"), result: str(f, "result") as "pass",
      referenceTenths: temp(str(f, "reference"), "The reference") ?? fail("Enter the reference reading."), readingTenths: temp(str(f, "reading"), "The sensor") ?? fail("Enter the sensor's reading.") });
    return "Check recorded.";
  });
}

// ── Billing ──────────────────────────────────────────────────────────────────
export async function createInvoiceAction(accountId: string, _: State, f: FormData) {
  let id = "";
  const res = await run(async (ctx) => { id = (await billing.createInvoice(ctx, { accountId, through: str(f, "through") })).id; });
  if (id) redirect(`/billing/invoices/${id}`);
  return res;
}
export async function invoiceStatusAction(id: string, next: "sent" | "paid" | "void") { return run((ctx) => billing.setInvoiceStatus(ctx, id, next)); }
export async function addChargeAction(accountId: string, _: State, f: FormData) {
  return run(async (ctx) => { await billing.addManualCharge(ctx, { accountId, code: str(f, "code"), qty: Number(str(f, "qty") || "1"), rateCents: cents(str(f, "rate"), "The price"), note: str(f, "note") }); return "Added."; });
}
export async function removeChargeAction(id: string) { return run((ctx) => billing.removeCharge(ctx, id)); }
export async function saveRatesAction(accountId: string, _: State, f: FormData) {
  return run(async (ctx) => { await billing.saveRates(ctx, { accountId, effectiveOn: str(f, "effectiveOn"), basis: str(f, "basis") as StorageBasis, minimumCents: cents(str(f, "minimum"), "The minimum") ?? 0, rates: rates(f) }); return "Rates saved. Charges not yet invoiced were updated."; });
}

// ── Setup ────────────────────────────────────────────────────────────────────
const accountFields = (f: FormData) => ({ code: str(f, "code"), name: str(f, "name"), contact: str(f, "contact"), email: str(f, "email"), phone: str(f, "phone"), address: str(f, "address"), termsDays: whole(str(f, "termsDays"), "Payment terms") });
export async function createAccountAction(_: State, f: FormData) {
  let id = "";
  const res = await run(async (ctx) => { id = (await setup.createAccount(ctx, { ...accountFields(f), basis: str(f, "basis") as StorageBasis, minimumCents: cents(str(f, "minimum"), "The minimum") ?? 0, rates: rates(f), effectiveOn: str(f, "effectiveOn") })).id; });
  if (id) redirect(`/customers/${id}`);
  return res;
}
export async function updateAccountAction(id: string, _: State, f: FormData) {
  return run(async (ctx) => { await setup.updateAccount(ctx, id, { ...accountFields(f), active: f.get("active") === "on" }); return "Saved."; });
}
export async function createItemAction(accountId: string, _: State, f: FormData) {
  return run(async (ctx) => {
    const lbs = str(f, "lbsPerCase");
    const row = await setup.createItem(ctx, { accountId, sku: str(f, "sku"), description: str(f, "description"), zone: str(f, "zone") as Zone, casesPerPallet: maybeWhole(str(f, "casesPerPallet"), "Cases per pallet"), lbsPerCase: lbs === "" ? null : Number(lbs) || fail("Weight per case should be a number.") });
    return `${row.sku} added.`;
  });
}
export async function saveRoomAction(id: string | null, _: State, f: FormData) {
  return run(async (ctx) => {
    await setup.saveRoom(ctx, id, { name: str(f, "name"), zone: str(f, "zone") as Zone, minTenths: temp(str(f, "min"), "The low limit"), maxTenths: temp(str(f, "max"), "The high limit"), graceMinutes: whole(str(f, "grace"), "The defrost allowance"), checkEveryHours: whole(str(f, "every"), "Hours between checks") });
    return "Room saved.";
  });
}
export async function addPositionsAction(_: State, f: FormData) {
  return run(async (ctx) => `Added ${plural(await setup.addPositions(ctx, { roomId: str(f, "roomId") || fail("Pick a room."), aisle: str(f, "aisle"), bays: whole(str(f, "bays"), "Bays"), levels: whole(str(f, "levels"), "Levels"), capacity: whole(str(f, "capacity"), "Pallets per position") }), "position")}.`);
}
export async function addProbeAction(_: State, f: FormData) {
  return run(async (ctx) => {
    const token = await setup.addProbe(ctx, str(f, "roomId"), str(f, "name"), f.get("sends") === "on");
    return token ? { ok: "Sensor added. Copy its key now. It is not shown again.", secret: token } : "Sensor added.";
  });
}
export async function saveOrgAction(_: State, f: FormData) {
  return run(async (ctx) => { await setup.saveOrg(ctx, { name: str(f, "name"), address: str(f, "address"), phone: str(f, "phone"), email: str(f, "email") }); return "Saved."; });
}
export async function addServiceAction(_: State, f: FormData) { return run(async (ctx) => { await setup.addService(ctx, str(f, "name"), str(f, "unit")); return "Added."; }); }
export async function inviteAction(_: State, f: FormData) {
  return run(async (ctx) => {
    const token = await auth.inviteUser(ctx, { email: str(f, "email"), role: str(f, "role") as Role, accountId: day(f, "accountId") });
    const h = await headers();
    return { ok: "Send them this link. It works once, for 7 days.", secret: `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}/invite/${token}` };
  });
}
export async function userActiveAction(id: string, active: boolean) { return run((ctx) => auth.setUserActive(ctx, id, active)); }
