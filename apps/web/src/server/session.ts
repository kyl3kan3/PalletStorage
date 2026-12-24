import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { demoMode, getDb } from "@/db/client";
import type { Role } from "@/db/schema";
import { eq } from "drizzle-orm";
import { users } from "@/db/schema";
import { ctxForToken, startSession } from "./auth";
import { DEMO_LOGINS } from "./seed";
import { OFFICE, STAFF } from "./context";

export const COOKIE = "ps_session";

export const currentUser = cache(async () => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const db = await getDb();
  const found = await ctxForToken(db, token);
  if (found || !demoMode() || !token.startsWith("demo:")) return found;
  // Each server copy has its own demo data, so a demo cookie names a login and any copy can honor it.
  const [u] = await db.select({ id: users.id }).from(users).where(eq(users.email, token.slice(5)));
  return u && DEMO_LOGINS.some((d) => d.email === token.slice(5)) ? ctxForToken(db, await startSession(db, u.id)) : null;
});

async function need(roles: Role[]) {
  const ctx = await currentUser();
  if (!ctx) redirect("/login");
  if (!roles.includes(ctx.role)) redirect(ctx.role === "client" ? "/portal" : "/");
  return ctx;
}
export const needStaff = () => need(STAFF);
export const needOffice = () => need(OFFICE);
export const needClient = () => need(["client"]);
export const needAnyone = () => need([...STAFF, "client"]);

export async function setSession(token: string) {
  (await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" && process.env.INSECURE_COOKIES !== "1", path: "/", maxAge: 30 * 86_400 });
}

/** Route ids go straight into uuid columns, so anything else is simply a page that does not exist. */
export function uuidOr404(id: string) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) notFound();
  return id;
}
