import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import * as s from "@/db/schema";
import type { Role } from "@/db/schema";
import { allow, fail, getAccount, inTx, log, OFFICE, type Ctx } from "./context";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;
const COST = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const DAY = 86_400_000;

export const newToken = () => randomBytes(32).toString("base64url");
export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

export async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await scrypt(pw, salt, 32, COST)).toString("hex")}`;
}
async function checkPassword(pw: string, stored: string) {
  const [salt, hash] = stored.split(":");
  const want = Buffer.from(hash!, "hex");
  return timingSafeEqual(want, await scrypt(pw, Buffer.from(salt!, "hex"), want.length, COST));
}
/** Compared against when the email is unknown, so both cases take the same time. */
const DECOY = `${"00".repeat(16)}:${"00".repeat(32)}`;

const goodPassword = (pw: string) => { if (pw.length < 10) fail("Use at least 10 characters for the password."); };
const goodEmail = (e: string) => {
  const email = e.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("Enter a valid email address.");
  return email;
};

export async function signIn(db: Db, email: string, password: string, ip: string) {
  const key = `e:${email.trim().toLowerCase()}`, ipKey = `ip:${ip}`;
  const since = new Date(Date.now() - 15 * 60_000);
  const tries = async (k: string) => (await db.select({ n: sql<number>`count(*)::int` }).from(s.loginAttempts)
    .where(and(eq(s.loginAttempts.key, k), gt(s.loginAttempts.at, since))))[0]!.n;
  if ((await tries(key)) >= 10 || (await tries(ipKey)) >= 60) fail("Too many tries. Wait 15 minutes and try again.");
  await db.insert(s.loginAttempts).values([{ key }, { key: ipKey }]);
  const [u] = await db.select().from(s.users).where(eq(s.users.email, key.slice(2)));
  const ok = await checkPassword(password, u?.passwordHash ?? DECOY);
  if (!ok || !u?.active) fail("That email and password do not match.");
  await db.delete(s.loginAttempts).where(eq(s.loginAttempts.key, key));
  await db.delete(s.loginAttempts).where(lt(s.loginAttempts.at, new Date(Date.now() - DAY)));
  return startSession(db, u.id);
}

export async function startSession(db: Db, userId: string) {
  const token = newToken();
  await db.delete(s.sessions).where(lt(s.sessions.expiresAt, new Date()));
  await db.insert(s.sessions).values({ tokenHash: hashToken(token), userId, expiresAt: new Date(Date.now() + 30 * DAY) });
  return token;
}

export const signOut = (db: Db, token: string) => db.delete(s.sessions).where(eq(s.sessions.tokenHash, hashToken(token)));

export async function ctxForToken(db: Db, token: string): Promise<(Ctx & { userName: string; orgName: string }) | null> {
  const [row] = await db.select({ user: s.users, org: s.orgs }).from(s.sessions)
    .innerJoin(s.users, eq(s.users.id, s.sessions.userId)).innerJoin(s.orgs, eq(s.orgs.id, s.users.orgId))
    .where(and(eq(s.sessions.tokenHash, hashToken(token)), gt(s.sessions.expiresAt, new Date()), eq(s.users.active, true)));
  return row ? {
    db, orgId: row.org.id, tz: row.org.timezone, userId: row.user.id, role: row.user.role, accountId: row.user.accountId,
    now: () => new Date(), userName: row.user.name, orgName: row.org.name,
  } : null;
}

export const DEFAULT_SERVICES = [
  ["restack", "Restack", "pallet"], ["wrap", "Stretch wrap", "pallet"], ["pallet_swap", "Replacement pallet", "pallet"],
  ["label", "Case labels", "case"], ["after_hours", "After-hours truck", "hour"], ["detention", "Driver detention", "hour"], ["blast", "Blast freeze", "pallet"],
] as const;

export async function createWarehouse(db: Db, input: { warehouse: string; timezone: string; name: string; email: string; password: string }) {
  goodPassword(input.password);
  if (!input.warehouse.trim() || !input.name.trim()) fail("Enter the warehouse name and your name.");
  try { new Intl.DateTimeFormat("en-US", { timeZone: input.timezone }); } catch { fail("Pick a time zone."); }
  const email = goodEmail(input.email);
  const passwordHash = await hashPassword(input.password);
  return db.transaction(async (tx) => {
    const [taken] = await tx.select({ id: s.users.id }).from(s.users).where(eq(s.users.email, email));
    if (taken) fail("That email already has a login.");
    const [org] = await tx.insert(s.orgs).values({ name: input.warehouse.trim(), timezone: input.timezone }).returning();
    const [user] = await tx.insert(s.users).values({ orgId: org!.id, email, name: input.name.trim(), role: "owner", passwordHash }).returning();
    await tx.insert(s.services).values(DEFAULT_SERVICES.map(([code, name, unit]) => ({ orgId: org!.id, code, name, unit })));
    return { org: org!, user: user! };
  });
}

/** Returns the one-time token; the caller turns it into a link to send. Nothing is emailed from here. */
export const inviteUser = (ctx0: Ctx, input: { email: string; role: Role; accountId: string | null }) => inTx(ctx0, async (ctx) => {
  allow(ctx, ...OFFICE);
  if (!["owner", "office", "floor", "client"].includes(input.role)) fail("Pick what this person can do.");
  if (input.role === "owner") allow(ctx, "owner");
  const email = goodEmail(input.email);
  const accountId = input.role === "client" ? (await getAccount(ctx, input.accountId ?? fail("Pick the customer this login is for."))).id : null;
  const [taken] = await ctx.db.select({ id: s.users.id }).from(s.users).where(eq(s.users.email, email));
  if (taken) fail("That email already has a login.");
  const token = newToken();
  await ctx.db.insert(s.invites).values({ orgId: ctx.orgId, tokenHash: hashToken(token), role: input.role, accountId, email, expiresAt: new Date(Date.now() + 7 * DAY) });
  await log(ctx, "invite", `${email} as ${input.role}`);
  return token;
});

const liveInvite = (token: string) => and(eq(s.invites.tokenHash, hashToken(token)), isNull(s.invites.usedAt), gt(s.invites.expiresAt, new Date()));
export const readInvite = async (db: Db, token: string) =>
  (await db.select({ email: s.invites.email, org: s.orgs.name }).from(s.invites).innerJoin(s.orgs, eq(s.orgs.id, s.invites.orgId)).where(liveInvite(token)))[0] ?? null;

export async function acceptInvite(db: Db, token: string, name: string, password: string) {
  goodPassword(password);
  if (!name.trim()) fail("Enter your name.");
  const passwordHash = await hashPassword(password);
  const userId = await db.transaction(async (tx) => {
    const [inv] = await tx.update(s.invites).set({ usedAt: new Date() }).where(liveInvite(token)).returning();
    if (!inv) fail("This invite has expired or was already used. Ask for a new one.");
    const [taken] = await tx.select({ id: s.users.id }).from(s.users).where(eq(s.users.email, inv.email));
    if (taken) fail("That email already has a login. Sign in instead.");
    const [u] = await tx.insert(s.users).values({ orgId: inv.orgId, email: inv.email, name: name.trim(), role: inv.role, accountId: inv.accountId, passwordHash }).returning();
    return u!.id;
  });
  return startSession(db, userId);
}

export const setUserActive = (ctx0: Ctx, userId: string, active: boolean) => inTx(ctx0, async (ctx) => {
  allow(ctx, "owner");
  if (userId === ctx.userId) fail("You cannot turn off your own login.");
  const [u] = await ctx.db.update(s.users).set({ active }).where(and(eq(s.users.orgId, ctx.orgId), eq(s.users.id, userId))).returning();
  if (!u) fail("That login was not found.");
  if (!active) await ctx.db.delete(s.sessions).where(eq(s.sessions.userId, userId));
  await log(ctx, "login", `${u.email} turned ${active ? "on" : "off"}`);
});
