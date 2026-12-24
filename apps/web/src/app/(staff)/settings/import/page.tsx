import { importStockAction } from "@/app/actions";
import { today } from "@/server/context";
import { needOffice } from "@/server/session";
import { Page, Panel, Table } from "@/ui/bits";
import { Form } from "@/ui/forms";

export const metadata = { title: "Import opening stock" };

const COLUMNS = [["customer_code", "The short code from the customer's page"], ["sku", "Product number. New ones are added"], ["description", "Product name"], ["zone", "frozen, cooler or dry"], ["lot", "Optional"], ["expires", "Optional, like 2027-05-31"], ["cases", "Whole number"], ["position", "Rack position, like A-04-2"], ["received", "Date it came in, like 2026-11-30"], ["lpn", "Optional. Your existing pallet label"]] as const;

export default async function Import() {
  const ctx = await needOffice();
  return (
    <Page title="Import opening stock" lead="One row for each pallet already in the building" actions={<a className="btn quiet" href="/export/template">Download the template</a>}>
      <Panel title="1. Fill in the spreadsheet"><p>Add your customers and rack positions first.</p><Table label="Columns" head={["Column", "What goes in it"]}>{COLUMNS.map(([c, d]) => <tr key={c}><td className="code">{c}</td><td>{d}</td></tr>)}</Table></Panel>
      <Panel title="2. Import it"><Form action={importStockAction} className="fields" clears><label>CSV file<input type="file" name="file" accept=".csv,text/csv" required /></label><label>Start billing storage from<input type="date" name="billFrom" defaultValue={today(ctx)} required /></label><button className="btn main">Import</button></Form>
        <p className="hint">Storage periods that began before that date count as already billed. If any row has a problem, nothing is imported and you are told which row.</p></Panel>
    </Page>
  );
}
