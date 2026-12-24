import { createAccountAction } from "@/app/actions";
import { listServices } from "@/server/billing";
import { today } from "@/server/context";
import { needOffice } from "@/server/session";
import { AccountFields } from "@/ui/account-fields";
import { Page, Panel } from "@/ui/bits";
import { Form } from "@/ui/forms";
import { TermsFields } from "@/ui/terms-fields";

export const metadata = { title: "New customer" };

export default async function NewCustomer() {
  const ctx = await needOffice();
  return (
    <Page title="New customer"><Form action={createAccountAction} className="stack">
      <Panel title="Who they are"><AccountFields /></Panel>
      <Panel title="Rates you agreed"><TermsFields services={await listServices(ctx)} from={today(ctx)} /></Panel>
      <button className="btn main">Add customer</button></Form></Page>
  );
}
