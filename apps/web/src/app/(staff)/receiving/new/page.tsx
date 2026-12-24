import { createReceiptAction } from "@/app/actions";
import { today } from "@/server/context";
import { formOptions } from "@/server/options";
import { needStaff } from "@/server/session";
import { Page, Panel } from "@/ui/bits";
import { CustomerLines, Form } from "@/ui/forms";

export const metadata = { title: "New truck" };

export default async function NewTruck() {
  const ctx = await needStaff();
  const o = await formOptions(ctx);
  return (
    <Page title="New truck" lead="What is coming, as far as you know. You can receive something different.">
      <Panel><Form action={createReceiptAction} className="stack">
        <CustomerLines {...o} />
        <div className="fields">
          <label>Their PO or load number<input name="reference" autoComplete="off" /></label>
          <label>Expected on<input name="expectedOn" type="date" defaultValue={today(ctx)} /></label>
          <label>Shipped from<input name="shippedFrom" autoComplete="off" /></label>
          <label>Carrier<input name="carrier" autoComplete="off" /></label>
        </div>
        <label>Notes for the dock<textarea name="notes" rows={2} /></label>
        <button className="btn main">Add truck</button>
      </Form></Panel>
    </Page>
  );
}
