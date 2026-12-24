import { createOrderAction } from "@/app/actions";
import { today } from "@/server/context";
import { formOptions } from "@/server/options";
import { needOffice } from "@/server/session";
import { Page, Panel } from "@/ui/bits";
import { CustomerLines, Form } from "@/ui/forms";

export const metadata = { title: "New order" };

export default async function NewOrder() {
  const ctx = await needOffice();
  return (
    <Page title="New order" lead="Leave the lot blank to ship the earliest expiry first.">
      <Panel><Form action={createOrderAction} className="stack">
        <CustomerLines {...await formOptions(ctx)} lot />
        <div className="fields">
          <label>Their order number<input name="reference" autoComplete="off" /></label>
          <label>Ship on<input name="shipOn" type="date" defaultValue={today(ctx)} /></label>
        </div>
        <label>Ship to<textarea name="shipTo" rows={3} required placeholder={"Name\nStreet, city, state"} /></label>
        <label>Notes for the dock<textarea name="notes" rows={2} /></label>
        <button className="btn main">Create order</button>
      </Form></Panel>
    </Page>
  );
}
