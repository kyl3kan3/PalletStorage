import Link from "next/link";
import { showDay } from "@/domain/dates";
import { listReceipts } from "@/server/receiving";
import { needStaff } from "@/server/session";
import { Empty, Page, Panel, Status, Table } from "@/ui/bits";

export const metadata = { title: "Receiving" };

export default async function Receiving() {
  const ctx = await needStaff();
  const rows = await listReceipts(ctx);
  const open = rows.filter((r) => ["expected", "receiving"].includes(r.receipt.status));
  const past = rows.filter((r) => !open.includes(r));
  const table = (list: typeof rows, label: string) => (
    <Table label={label} head={["Receipt", "Customer", "Their number", "Date", { t: "Pallets", num: true }, "Status"]}>
      {list.map(({ receipt: r, account, pallets }) => (
        <tr key={r.id}><td><Link className="code" href={`/receiving/${r.id}`}>{r.number}</Link></td><td>{account.name}</td><td>{r.reference}</td><td>{showDay(r.receivedOn ?? r.expectedOn)}</td><td className="num">{pallets || ""}</td><td><Status is={r.status} /></td></tr>
      ))}
    </Table>
  );
  return (
    <Page title="Receiving" lead="Trucks coming in" actions={<Link className="btn main" href="/receiving/new">New truck</Link>}>
      <Panel title="Expected and unloading">{open.length ? table(open, "Open receipts") : <Empty>No trucks are expected. Add one when a customer tells you it is coming, or when it shows up.</Empty>}</Panel>
      {past.length > 0 && <Panel title="Received">{table(past, "Finished receipts")}</Panel>}
    </Page>
  );
}
