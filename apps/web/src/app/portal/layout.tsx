import type { ReactNode } from "react";
import { demoMode } from "@/db/client";
import { needClient } from "@/server/session";
import { Shell } from "@/ui/shell";

export const dynamic = "force-dynamic";

export default async function PortalLayout({ children }: { children: ReactNode }) {
  const ctx = await needClient();
  return <Shell org={ctx.orgName} user={ctx.userName} main={[["/portal", "My stock"], ["/portal/orders", "Orders"], ["/portal/temps", "Temps"], ["/portal/invoices", "Invoices"]]} more={[]} demo={demoMode()}>{children}</Shell>;
}
