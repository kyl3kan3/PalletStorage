import type { ReactNode } from "react";
import { demoMode } from "@/db/client";
import { needStaff } from "@/server/session";
import { Shell } from "@/ui/shell";

export const dynamic = "force-dynamic";

const MAIN = [["/", "Today"], ["/receiving", "Receiving"], ["/shipping", "Shipping"], ["/stock", "Stock"], ["/temps", "Temps"]] as const;
const MORE = [["/rooms", "Rooms"], ["/trace", "Trace a lot"]] as const;
const OFFICE = [["/billing", "Billing"], ["/customers", "Customers"], ["/settings", "Settings"]] as const;

export default async function StaffLayout({ children }: { children: ReactNode }) {
  const ctx = await needStaff();
  return <Shell org={ctx.orgName} user={ctx.userName} main={MAIN} more={ctx.role === "floor" ? MORE : [...MORE, ...OFFICE]} find demo={demoMode()}>{children}</Shell>;
}
