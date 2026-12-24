import { and, asc, desc, eq, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import type { StorageBasis } from "@/db/schema";
import { addDays, isDay, monthEnd, monthOf, type Day } from "@/domain/dates";
import { money } from "@/domain/format";
import { BUILT_IN, CREDIT, MINIMUM } from "@/domain/rates";
import { amountFor, storagePeriods } from "@/domain/storage";
import { allow, fail, getAccount, inTx, log, OFFICE, reserveNumbers, STAFF, today, type Ctx } from "./context";

export type Card = typeof s.rateCards.$inferSelect;
export type Extra = { code: string; qty: number };

export const cardsFor = (ctx: Ctx, accountId: string): Promise<Card[]> =>
  ctx.db.select().from(s.rateCards)
    .where(and(eq(s.rateCards.orgId, ctx.orgId), eq(s.rateCards.accountId, accountId)))
    .orderBy(asc(s.rateCards.effectiveOn));

export const cardOn = (cards: Card[], day: Day): Card | undefined => cards.findLast((c) => c.effectiveOn <= day);

/** The basis a pallet arriving on `day` will be stored under. */
export async function basisOn(ctx: Ctx, accountId: string, day: Day): Promise<StorageBasis> {
  const cards = await cardsFor(ctx, accountId);
  return (cardOn(cards, day) ?? cards[0] ?? fail("Set up this customer's rates first.")).basis;
}

const price = (cards: Card[], code: string, day: Day, qty: number) => {
  const rate = cardOn(cards, day)?.rates[code];
  return rate === undefined ? { rateCents: null, amountCents: null } : { rateCents: rate, amountCents: amountFor(qty, rate) };
};

type NewCharge = {
  accountId: string; onDate: Day; code: string; description: string; qty: number; sourceKey: string;
  palletId?: string; receiptId?: string; orderId?: string; rateDay?: Day;
};

async function post(ctx: Ctx, cards: Card[], rows: NewCharge[]) {
  for (let i = 0; i < rows.length; i += 500) {
    await ctx.db.insert(s.charges).values(rows.slice(i, i + 500).map(({ rateDay, ...r }) => ({
      ...r, orgId: ctx.orgId, ...price(cards, r.code, rateDay ?? r.onDate, r.qty),
    }))).onConflictDoNothing();
  }
}

/** Handling plus whatever extra work the dock ticked off. Called inside the receive/ship transaction. */
export async function postDockCharges(ctx: Ctx, source: {
  accountId: string; onDate: Day; label: string; receiptId?: string; orderId?: string;
  handling: { code: "handling_in" | "handling_out" | "case_pick"; qty: number }[]; extras: Extra[];
}) {
  const ref = source.receiptId ?? source.orderId!;
  const base = { accountId: source.accountId, onDate: source.onDate, receiptId: source.receiptId, orderId: source.orderId };
  const rows: NewCharge[] = source.handling.filter((h) => h.qty > 0).map((h) => ({
    ...base, code: h.code, qty: h.qty, sourceKey: `${h.code}:${ref}`,
    description: `${BUILT_IN.find((b) => b.code === h.code)!.name}, ${source.label}`,
  }));
  const extras = source.extras.filter((e) => e.qty > 0);
  if (extras.length) {
    const known = await ctx.db.select().from(s.services).where(and(eq(s.services.orgId, ctx.orgId), inArray(s.services.code, extras.map((e) => e.code))));
    for (const e of extras) {
      const svc = known.find((k) => k.code === e.code) ?? fail("That service is not on your list.");
      rows.push({ ...base, code: svc.code, qty: e.qty, sourceKey: `extra:${ref}:${svc.code}`, description: `${svc.name}, ${source.label}` });
    }
  }
  await post(ctx, await cardsFor(ctx, source.accountId), rows);
}

/**
 * Post every storage period earned so far. Safe to run as often as you like: each period has one
 * source key, and the unique index drops repeats.
 */
export async function accrueStorage(ctx: Ctx, accountId: string, through: Day = today(ctx)) {
  const p = s.pallets;
  const open = await ctx.db.select().from(p).where(and(
    eq(p.orgId, ctx.orgId), eq(p.accountId, accountId), eq(p.billable, true), eq(p.settled, false), ne(p.state, "void"),
  ));
  if (!open.length) return;
  const cards = await cardsFor(ctx, accountId);
  const rows: NewCharge[] = [];
  const settled: string[] = [];
  for (const pal of open) {
    for (const period of storagePeriods({ ...pal, through })) {
      rows.push({
        accountId, palletId: pal.id, onDate: period.onDate, rateDay: period.start, qty: period.qty,
        code: `storage_${pal.zone}`, sourceKey: `storage:${pal.id}:${period.start}`,
        description: `Storage ${pal.lpn}, ${period.start} to ${period.end}`,
      });
    }
    if (pal.shippedOn && pal.shippedOn <= through) settled.push(pal.id);
  }
  await post(ctx, cards, rows);
  if (settled.length) await ctx.db.update(p).set({ settled: true }).where(and(eq(p.orgId, ctx.orgId), inArray(p.id, settled)));
}

/** A truck was recorded late: drop storage that was posted after the pallet had really gone. */
export async function reverseStorageAfter(ctx: Ctx, palletIds: string[], shippedOn: Day) {
  if (!palletIds.length) return 0;
  const late = await ctx.db.select({ id: s.charges.id, invoiceId: s.charges.invoiceId })
    .from(s.charges).innerJoin(s.pallets, eq(s.pallets.id, s.charges.palletId))
    .where(and(
      eq(s.charges.orgId, ctx.orgId), inArray(s.charges.palletId, palletIds), sql`${s.charges.sourceKey} like 'storage:%'`,
      sql`${s.charges.onDate} >= ${shippedOn}`, sql`${s.charges.onDate} > ${s.pallets.receivedOn}`,
    ));
  const loose = late.filter((c) => !c.invoiceId).map((c) => c.id);
  if (loose.length) await ctx.db.delete(s.charges).where(inArray(s.charges.id, loose));
  return late.length - loose.length;
}

/** Bring every un-invoiced charge in line with the rate cards. Manual lines keep the price they were given. */
export async function reprice(ctx: Ctx, accountId: string) {
  const cards = await cardsFor(ctx, accountId);
  const loose = await ctx.db.select().from(s.charges).where(and(
    eq(s.charges.orgId, ctx.orgId), eq(s.charges.accountId, accountId), isNull(s.charges.invoiceId),
    sql`${s.charges.sourceKey} not like 'manual:%'`, ne(s.charges.code, MINIMUM.code),
  ));
  for (const c of loose) {
    const day = c.sourceKey.startsWith("storage:") ? c.sourceKey.slice(-10) : c.onDate;
    const next = price(cards, c.code, day, c.qty);
    if (next.rateCents !== c.rateCents) await ctx.db.update(s.charges).set(next).where(eq(s.charges.id, c.id));
  }
}

export const saveRates = (ctx0: Ctx, input: {
  accountId: string; effectiveOn: Day; basis: StorageBasis; minimumCents: number; rates: Record<string, number>;
}) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...OFFICE);
  if (!isDay(input.effectiveOn)) fail("Pick the date these rates start.");
  if (input.minimumCents < 0 || Object.values(input.rates).some((r) => r < 0)) fail("Rates cannot be negative.");
  const account = await getAccount(ctx, input.accountId);
  const values = { basis: input.basis, minimumCents: input.minimumCents, rates: input.rates };
  await ctx.db.insert(s.rateCards).values({ orgId: ctx.orgId, accountId: account.id, effectiveOn: input.effectiveOn, ...values })
    .onConflictDoUpdate({ target: [s.rateCards.orgId, s.rateCards.accountId, s.rateCards.effectiveOn], set: values });
  await reprice(ctx, account.id);
  await log(ctx, "rates", `${account.name} from ${input.effectiveOn}: ${input.basis}, minimum ${money(input.minimumCents)}, ${
    Object.entries(input.rates).map(([k, v]) => `${k} ${money(v)}`).join(", ")}`);
});

export const addManualCharge = (ctx0: Ctx, input: {
  accountId: string; code: string; qty: number; rateCents: number | null; note: string;
}) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...OFFICE);
  await getAccount(ctx, input.accountId);
  const onDate = today(ctx);
  const isCredit = input.code === CREDIT.code;
  const svc = isCredit ? null : (await ctx.db.select().from(s.services)
    .where(and(eq(s.services.orgId, ctx.orgId), eq(s.services.code, input.code))))[0] ?? fail("Pick a service.");
  if (!(input.qty > 0)) fail("Enter a quantity above zero.");
  if (isCredit && !input.note) fail("Say what the credit is for. It prints on the invoice.");
  if (isCredit && !input.rateCents) fail("Enter the credit amount.");
  const listed = cardOn(await cardsFor(ctx, input.accountId), onDate)?.rates[input.code] ?? null;
  const given = input.rateCents ?? listed;
  const rateCents = given === null ? fail("There is no price for this service yet. Enter one.") : isCredit ? -Math.abs(given) : given;
  await ctx.db.insert(s.charges).values({
    orgId: ctx.orgId, accountId: input.accountId, onDate, code: input.code, qty: input.qty, rateCents,
    amountCents: amountFor(input.qty, rateCents), sourceKey: `manual:${crypto.randomUUID()}`,
    description: [svc?.name ?? CREDIT.name, input.note].filter(Boolean).join(", "),
  });
});

export const removeCharge = (ctx: Ctx, id: string) => inTx(ctx, async (ctx) => {
  allow(ctx, ...OFFICE);
  const [gone] = await ctx.db.delete(s.charges).where(and(
    eq(s.charges.orgId, ctx.orgId), eq(s.charges.id, id), isNull(s.charges.invoiceId), sql`${s.charges.sourceKey} like 'manual:%'`,
  )).returning();
  if (!gone) fail("Only lines you added by hand can be removed. Use a credit instead.");
  await log(ctx, "charge removed", `${gone.description}, ${money(gone.amountCents)}`);
});

const mine = (ctx: Ctx, accountId: string) => and(eq(s.charges.orgId, ctx.orgId), eq(s.charges.accountId, accountId));

export const createInvoice = (ctx0: Ctx, input: { accountId: string; through: Day }) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...OFFICE);
  const { accountId, through } = input;
  if (!isDay(through) || through > today(ctx)) fail("Bill through today or an earlier date.");
  // One invoice at a time per customer.
  await ctx.db.execute(sql`select 1 from accounts where id = ${accountId} and org_id = ${ctx.orgId} for update`);
  const account = await getAccount(ctx, accountId);
  await accrueStorage(ctx, accountId, through);
  await reprice(ctx, accountId);

  const waiting = () => ctx.db.select().from(s.charges)
    .where(and(mine(ctx, accountId), isNull(s.charges.invoiceId), lte(s.charges.onDate, through)));
  let lines = await waiting();
  const unpriced = [...new Set(lines.filter((l) => l.amountCents === null).map((l) => l.description.split(",")[0]))];
  if (unpriced.length) fail(`No price is set for: ${unpriced.join("; ")}. Add it to ${account.name}'s rates, then try again.`);
  if (!lines.length) fail(`${account.name} has nothing to bill through that date.`);

  // Minimums apply to each finished month that had any activity.
  const cards = await cardsFor(ctx, accountId);
  for (const month of new Set(lines.map((l) => monthOf(l.onDate)))) {
    const last = monthEnd(`${month}-01`);
    const minimum = cardOn(cards, last)?.minimumCents ?? 0;
    if (last > through || minimum === 0) continue;
    const [{ total } = { total: 0 }] = await ctx.db.select({ total: sql<number>`coalesce(sum(${s.charges.amountCents}), 0)::int` })
      .from(s.charges).where(and(mine(ctx, accountId), sql`to_char(${s.charges.onDate}, 'YYYY-MM') = ${month}`,
        ne(s.charges.code, MINIMUM.code), ne(s.charges.code, CREDIT.code)));
    if (total < minimum) await ctx.db.insert(s.charges).values({
      orgId: ctx.orgId, accountId, onDate: last, code: MINIMUM.code, qty: 1, rateCents: minimum - total, amountCents: minimum - total,
      description: `Monthly minimum of ${money(minimum)}, ${month}`, sourceKey: `minimum:${accountId}:${month}`,
    }).onConflictDoNothing();
  }
  lines = await waiting();

  const totalCents = lines.reduce((n, l) => n + l.amountCents!, 0);
  if (totalCents < 0) fail("Credits are larger than the charges. Wait for the next month's charges to use them up.");
  const issuedOn = today(ctx);
  const [inv] = await ctx.db.insert(s.invoices).values({
    orgId: ctx.orgId, accountId, through, issuedOn, dueOn: addDays(issuedOn, account.termsDays), totalCents,
    number: `INV-${await reserveNumbers(ctx, "invoice", 1, 1001)}`,
  }).returning();
  await ctx.db.update(s.charges).set({ invoiceId: inv!.id }).where(inArray(s.charges.id, lines.map((l) => l.id)));
  await log(ctx, "invoice", `${inv!.number} for ${account.name}, ${money(totalCents)}`);
  return inv!;
});

export async function getInvoice(ctx: Ctx, id: string) {
  const [row] = await ctx.db.select({ invoice: s.invoices, account: s.accounts }).from(s.invoices)
    .innerJoin(s.accounts, eq(s.accounts.id, s.invoices.accountId))
    .where(and(eq(s.invoices.orgId, ctx.orgId), eq(s.invoices.id, id)));
  if (!row) return null;
  if (ctx.role === "floor") return null;
  if (ctx.role === "client" && (row.invoice.accountId !== ctx.accountId || !["sent", "paid"].includes(row.invoice.status))) return null;
  const lines = await ctx.db.select().from(s.charges)
    .where(and(eq(s.charges.orgId, ctx.orgId), eq(s.charges.invoiceId, id))).orderBy(asc(s.charges.onDate), asc(s.charges.description));
  return { ...row, lines, summary: summarize(lines) };
}

/** One row per service and price, so a 200-pallet month still reads as five lines. */
export function summarize(lines: (typeof s.charges.$inferSelect)[]) {
  const groups = new Map<string, { code: string; name: string; qty: number; rateCents: number | null; amountCents: number }>();
  for (const l of lines) {
    const alone = l.code === CREDIT.code || l.code === MINIMUM.code || l.sourceKey.startsWith("manual:");
    const name = alone ? l.description : BUILT_IN.find((b) => b.code === l.code)?.name ?? l.description.split(",")[0]!;
    const key = alone ? l.id : `${l.code}:${l.rateCents}`;
    const g = groups.get(key) ?? { code: l.code, name, qty: 0, rateCents: l.rateCents, amountCents: 0 };
    g.qty = Math.round((g.qty + l.qty) * 100) / 100;
    g.amountCents += l.amountCents ?? 0;
    groups.set(key, g);
  }
  const order = (code: string) => { const i = BUILT_IN.findIndex((b) => b.code === code); return i < 0 ? (code === MINIMUM.code ? 98 : code === CREDIT.code ? 99 : 50) : i; };
  return [...groups.values()].sort((a, b) => order(a.code) - order(b.code) || a.name.localeCompare(b.name));
}

export const setInvoiceStatus = (ctx0: Ctx, id: string, next: "sent" | "paid" | "void") => inTx(ctx0, async (ctx) => {
  allow(ctx, ...OFFICE);
  await ctx.db.execute(sql`select 1 from invoices where id = ${id} and org_id = ${ctx.orgId} for update`);
  const found = (await getInvoice(ctx, id)) ?? fail("That invoice was not found.");
  const from = found.invoice.status;
  const okay = next === "sent" ? from === "draft" : next === "paid" ? from === "sent" : from === "draft" || from === "sent";
  if (!okay) fail(`This invoice is ${from}, so it cannot be marked ${next}.`);
  await ctx.db.update(s.invoices).set({ status: next }).where(eq(s.invoices.id, id));
  if (next === "void") {
    await ctx.db.update(s.charges).set({ invoiceId: null }).where(and(eq(s.charges.orgId, ctx.orgId), eq(s.charges.invoiceId, id)));
    const months = found.lines.filter((l) => l.code === MINIMUM.code).map((l) => l.id);
    if (months.length) await ctx.db.delete(s.charges).where(inArray(s.charges.id, months));
  }
  await log(ctx, "invoice", `${found.invoice.number} marked ${next}`);
});

export async function listInvoices(ctx: Ctx, accountId?: string) {
  const client = ctx.role === "client";
  return ctx.db.select({ invoice: s.invoices, account: { id: s.accounts.id, name: s.accounts.name } }).from(s.invoices)
    .innerJoin(s.accounts, eq(s.accounts.id, s.invoices.accountId))
    .where(and(eq(s.invoices.orgId, ctx.orgId),
      client ? eq(s.invoices.accountId, ctx.accountId!) : accountId ? eq(s.invoices.accountId, accountId) : undefined,
      client ? inArray(s.invoices.status, ["sent", "paid"]) : undefined))
    .orderBy(desc(s.invoices.createdAt)).limit(200);
}

/** Per customer: what has been earned but not invoiced, after bringing storage up to date. */
export async function unbilled(ctx: Ctx) {
  allow(ctx, ...OFFICE);
  const accounts = await ctx.db.select().from(s.accounts).where(eq(s.accounts.orgId, ctx.orgId)).orderBy(asc(s.accounts.name));
  for (const a of accounts) await accrueStorage(ctx, a.id);
  const rows = await ctx.db.select({
    accountId: s.charges.accountId,
    total: sql<number>`coalesce(sum(${s.charges.amountCents}), 0)::int`,
    unpriced: sql<number>`(count(*) filter (where ${s.charges.amountCents} is null))::int`,
    oldest: sql<string>`min(${s.charges.onDate})::text`,
  }).from(s.charges).where(and(eq(s.charges.orgId, ctx.orgId), isNull(s.charges.invoiceId))).groupBy(s.charges.accountId);
  return accounts.map((a) => ({ account: a, ...(rows.find((r) => r.accountId === a.id) ?? { total: 0, unpriced: 0, oldest: null }) }));
}

export const openCharges = (ctx: Ctx, accountId: string) => {
  allow(ctx, ...OFFICE);
  return ctx.db.select().from(s.charges).where(and(mine(ctx, accountId), isNull(s.charges.invoiceId)))
    .orderBy(desc(s.charges.onDate), asc(s.charges.description));
};

export const listServices = (ctx: Ctx) => {
  allow(ctx, ...STAFF);
  return ctx.db.select().from(s.services).where(and(eq(s.services.orgId, ctx.orgId), eq(s.services.active, true))).orderBy(asc(s.services.name));
};
