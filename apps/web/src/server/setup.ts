import { and, asc, desc, eq, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import type { StorageBasis, Zone } from "@/db/schema";
import { showLimits } from "@/domain/temperature";
import { hashToken, newToken } from "./auth";
import { saveRates } from "./billing";
import { allow, fail, getAccount, inTx, log, OFFICE, STAFF, today, type Ctx } from "./context";

export const listAccounts = (ctx: Ctx) => {
  allow(ctx, ...STAFF);
  return ctx.db.select().from(s.accounts).where(eq(s.accounts.orgId, ctx.orgId)).orderBy(asc(s.accounts.name));
};

type AccountFields = { code: string; name: string; contact: string; email: string; phone: string; address: string; termsDays: number };
const checkAccount = (a: AccountFields) => {
  if (!a.name.trim()) fail("Enter the customer's name.");
  const code = a.code.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,8}$/.test(code)) fail("The short code is 2 to 8 letters or numbers.");
  if (!Number.isInteger(a.termsDays) || a.termsDays < 0 || a.termsDays > 180) fail("Payment terms are 0 to 180 days.");
  return { ...a, code, name: a.name.trim() };
};

export const createAccount = (ctx0: Ctx, input: AccountFields & { basis: StorageBasis; minimumCents: number; rates: Record<string, number>; effectiveOn?: string }) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...OFFICE);
  const { basis, minimumCents, rates, effectiveOn, ...fields } = input;
  const values = checkAccount(fields);
  const [taken] = await ctx.db.select({ id: s.accounts.id }).from(s.accounts).where(and(eq(s.accounts.orgId, ctx.orgId), eq(s.accounts.code, values.code)));
  if (taken) fail(`The code ${values.code} is already used.`);
  const [a] = await ctx.db.insert(s.accounts).values({ ...values, orgId: ctx.orgId }).returning();
  await saveRates(ctx, { accountId: a!.id, effectiveOn: effectiveOn ?? today(ctx), basis, minimumCents, rates });
  return a!;
});

export const updateAccount = (ctx0: Ctx, id: string, input: AccountFields & { active: boolean }) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...OFFICE);
  const { active, ...fields } = input;
  const values = checkAccount(fields);
  await getAccount(ctx, id);
  const [taken] = await ctx.db.select({ id: s.accounts.id }).from(s.accounts).where(and(eq(s.accounts.orgId, ctx.orgId), eq(s.accounts.code, values.code)));
  if (taken && taken.id !== id) fail(`The code ${values.code} is already used.`);
  await ctx.db.update(s.accounts).set({ ...values, active }).where(eq(s.accounts.id, id));
});

export const listItems = (ctx: Ctx, accountId: string) => {
  const mine = ctx.role === "client" ? ctx.accountId! : accountId;
  return ctx.db.select().from(s.items).where(and(eq(s.items.orgId, ctx.orgId), eq(s.items.accountId, mine))).orderBy(asc(s.items.sku));
};

export const createItem = (ctx0: Ctx, input: { accountId: string; sku: string; description: string; zone: Zone; casesPerPallet: number | null; lbsPerCase: number | null }) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...STAFF);
  await getAccount(ctx, input.accountId);
  const sku = input.sku.trim().toUpperCase();
  if (!sku || !input.description.trim()) fail("Enter the product number and description.");
  if (!["frozen", "cooler", "dry"].includes(input.zone)) fail("Pick the temperature this product needs.");
  if (input.casesPerPallet !== null && (!Number.isInteger(input.casesPerPallet) || input.casesPerPallet < 1)) fail("Cases per pallet must be a whole number.");
  if (input.lbsPerCase !== null && !(input.lbsPerCase > 0)) fail("Weight per case must be above zero.");
  const [taken] = await ctx.db.select({ id: s.items.id }).from(s.items).where(and(eq(s.items.orgId, ctx.orgId), eq(s.items.accountId, input.accountId), eq(s.items.sku, sku)));
  if (taken) fail(`${sku} is already on this customer's list.`);
  const [row] = await ctx.db.insert(s.items).values({ ...input, sku, description: input.description.trim(), orgId: ctx.orgId }).returning();
  return row!;
});

export const listRooms = (ctx: Ctx) => ctx.db.select().from(s.rooms).where(eq(s.rooms.orgId, ctx.orgId)).orderBy(asc(s.rooms.name));

type RoomFields = { name: string; zone: Zone; minTenths: number | null; maxTenths: number | null; graceMinutes: number; checkEveryHours: number };
const checkRoom = (r: RoomFields) => {
  if (!r.name.trim()) fail("Name the room.");
  if (r.minTenths === null && r.maxTenths === null) fail("Set at least one temperature limit.");
  if (r.minTenths !== null && r.maxTenths !== null && r.minTenths >= r.maxTenths) fail("The low limit must be below the high limit.");
  if (!Number.isInteger(r.graceMinutes) || r.graceMinutes < 0 || r.graceMinutes > 720) fail("The defrost allowance is 0 to 720 minutes.");
  if (!Number.isInteger(r.checkEveryHours) || r.checkEveryHours < 1 || r.checkEveryHours > 72) fail("Check a room at least every 72 hours.");
  return { ...r, name: r.name.trim() };
};

export const saveRoom = (ctx0: Ctx, id: string | null, input: RoomFields) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...OFFICE);
  const values = checkRoom(input);
  const [same] = await ctx.db.select().from(s.rooms).where(and(eq(s.rooms.orgId, ctx.orgId), eq(s.rooms.name, values.name)));
  if (same && same.id !== id) fail(`There is already a room called ${values.name}.`);
  if (!id) {
    const [r] = await ctx.db.insert(s.rooms).values({ ...values, orgId: ctx.orgId }).returning();
    await log(ctx, "room", `${values.name} added, limit ${showLimits(values)}`);
    return r!;
  }
  const [was] = await ctx.db.select().from(s.rooms).where(and(eq(s.rooms.orgId, ctx.orgId), eq(s.rooms.id, id))).for("update");
  if (!was) fail("That room was not found.");
  if (was.zone !== values.zone) {
    const [busy] = await ctx.db.select({ id: s.pallets.id }).from(s.pallets).innerJoin(s.positions, eq(s.positions.id, s.pallets.positionId)).where(eq(s.positions.roomId, id)).limit(1);
    if (busy) fail("Empty the room before changing what it stores.");
  }
  const [r] = await ctx.db.update(s.rooms).set(values).where(eq(s.rooms.id, id)).returning();
  if (showLimits(was) !== showLimits(values)) await log(ctx, "room limit", `${values.name}: ${showLimits(was)} changed to ${showLimits(values)}`);
  return r!;
});

export const addPositions = (ctx0: Ctx, input: { roomId: string; aisle: string; bays: number; levels: number; capacity: number }) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...OFFICE);
  const aisle = input.aisle.trim().toUpperCase();
  if (!/^[A-Z0-9]{1,6}$/.test(aisle)) fail("The aisle is 1 to 6 letters or numbers.");
  if (![input.bays, input.levels, input.capacity].every((n) => Number.isInteger(n) && n > 0) || input.bays > 99 || input.levels > 9 || input.capacity > 200) fail("Use up to 99 bays, 9 levels and 200 pallets a position.");
  const [room] = await ctx.db.select().from(s.rooms).where(and(eq(s.rooms.orgId, ctx.orgId), eq(s.rooms.id, input.roomId)));
  if (!room) fail("That room was not found.");
  const rows = Array.from({ length: input.bays * input.levels }, (_, i) => {
    const bay = Math.floor(i / input.levels) + 1, level = (i % input.levels) + 1;
    return { orgId: ctx.orgId, roomId: room.id, aisle, bay, level, capacity: input.capacity, code: `${aisle}-${String(bay).padStart(2, "0")}-${level}` };
  });
  const made = await ctx.db.insert(s.positions).values(rows).onConflictDoNothing().returning({ id: s.positions.id });
  if (!made.length) fail(`Aisle ${aisle} already has those positions.`);
  return made.length;
});

/** One room's rack face: every position with what is in it. */
export async function getRoom(ctx: Ctx, id: string) {
  allow(ctx, ...STAFF);
  const [room] = await ctx.db.select().from(s.rooms).where(and(eq(s.rooms.orgId, ctx.orgId), eq(s.rooms.id, id)));
  if (!room) return null;
  const slots = await ctx.db.select({ pos: s.positions, lpn: s.pallets.lpn, hold: s.pallets.holdReason, account: s.accounts.name, code: s.accounts.code })
    .from(s.positions).leftJoin(s.pallets, eq(s.pallets.positionId, s.positions.id)).leftJoin(s.accounts, eq(s.accounts.id, s.pallets.accountId))
    .where(and(eq(s.positions.orgId, ctx.orgId), eq(s.positions.roomId, id))).orderBy(asc(s.positions.aisle), asc(s.positions.bay), asc(s.positions.level));
  return { room, slots };
}

/** Compact occupancy for the wall on the home screen. */
export const allSlots = (ctx: Ctx) => {
  allow(ctx, ...STAFF);
  return ctx.db.select({ roomId: s.positions.roomId, aisle: s.positions.aisle, bay: s.positions.bay, level: s.positions.level, capacity: s.positions.capacity,
    used: sql<number>`count(${s.pallets.id})::int`, held: sql<number>`count(${s.pallets.holdReason})::int` })
    .from(s.positions).leftJoin(s.pallets, eq(s.pallets.positionId, s.positions.id))
    .where(and(eq(s.positions.orgId, ctx.orgId), eq(s.positions.active, true))).groupBy(s.positions.id)
    .orderBy(asc(s.positions.aisle), asc(s.positions.bay), asc(s.positions.level));
};

/** Returns the sensor's key once. Only its hash is kept. */
export const addProbe = (ctx0: Ctx, roomId: string, name: string, sends: boolean) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...OFFICE);
  if (!name.trim()) fail("Name the sensor the way it is marked on the wall.");
  const [room] = await ctx.db.select().from(s.rooms).where(and(eq(s.rooms.orgId, ctx.orgId), eq(s.rooms.id, roomId)));
  if (!room) fail("Pick a room.");
  const [taken] = await ctx.db.select({ id: s.probes.id }).from(s.probes).where(and(eq(s.probes.orgId, ctx.orgId), eq(s.probes.name, name.trim())));
  if (taken) fail(`There is already a sensor called ${name.trim()}.`);
  const token = sends ? newToken() : null;
  await ctx.db.insert(s.probes).values({ orgId: ctx.orgId, roomId, name: name.trim(), tokenHash: token && hashToken(token) });
  return token;
});

export const saveOrg = async (ctx: Ctx, v: { name: string; address: string; phone: string; email: string }) => {
  allow(ctx, "owner");
  if (!v.name.trim()) fail("Enter the warehouse name.");
  await ctx.db.update(s.orgs).set({ ...v, name: v.name.trim() }).where(eq(s.orgs.id, ctx.orgId));
};
export const getOrg = async (ctx: Ctx) => (await ctx.db.select().from(s.orgs).where(eq(s.orgs.id, ctx.orgId)))[0]!;

export const addService = (ctx0: Ctx, name: string, unit: string) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...OFFICE);
  const code = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  if (!code || !unit.trim()) fail("Enter the service and what you charge by.");
  const [row] = await ctx.db.insert(s.services).values({ orgId: ctx.orgId, code: `x_${code}`, name: name.trim(), unit: unit.trim() }).onConflictDoNothing().returning();
  if (!row) fail("That service is already on the list.");
});

export const listUsers = (ctx: Ctx) => {
  allow(ctx, ...OFFICE);
  return ctx.db.select({ id: s.users.id, name: s.users.name, email: s.users.email, role: s.users.role, active: s.users.active, account: s.accounts.name })
    .from(s.users).leftJoin(s.accounts, eq(s.accounts.id, s.users.accountId)).where(eq(s.users.orgId, ctx.orgId)).orderBy(asc(s.users.role), asc(s.users.name));
};

export const listAudit = (ctx: Ctx) => {
  allow(ctx, ...OFFICE);
  return ctx.db.select({ row: s.audit, by: s.users.name }).from(s.audit).leftJoin(s.users, eq(s.users.id, s.audit.userId))
    .where(eq(s.audit.orgId, ctx.orgId)).orderBy(desc(s.audit.at)).limit(100);
};
