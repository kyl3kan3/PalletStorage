import type { ReactNode } from "react";
import { needAnyone } from "@/server/session";
import { BackButton, PrintButton } from "@/ui/forms";

export const dynamic = "force-dynamic";

export default async function PrintLayout({ children }: { children: ReactNode }) {
  await needAnyone();
  return <div className="paper"><nav className="paper-bar" aria-label="Print"><BackButton /><PrintButton /></nav>{children}</div>;
}
