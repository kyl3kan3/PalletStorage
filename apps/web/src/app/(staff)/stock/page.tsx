import Link from "next/link";
import { addDays, showDay } from "@/domain/dates";
import { plural } from "@/domain/format";
import { today } from "@/server/context";
import { needStaff } from "@/server/session";
import { listAccounts } from "@/server/setup";
import { listStock } from "@/server/stock";
import { Empty, Lpn, Page, Panel, Status, Table, ZoneTag } from "@/ui/bits";

export const metadata = { title: "Stock" };

export default async function Stock({ searchParams }: PageProps<"/stock">) {
  const ctx = await needStaff();
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const [text, account, where] = [one(q.q), one(q.account), one(q.where)];
  const accounts = await listAccounts(ctx);
  const known = accounts.find((a) => a.id === account);
  const soon = addDays(today(ctx), 30);
  const rows = (await listStock(ctx, { q: text, accountId: known?.id, hold: where === "hold" }))
    .filter((r) => (where === "dock" ? r.pallet.state === "dock" : where === "expiring" ? r.content.expiresOn !== null && r.content.expiresOn <= soon : true));
  const pallets = new Set(rows.map((r) => r.pallet.id)).size;
  const params = new URLSearchParams(Object.entries({ q: text, account: known?.id ?? "", where }).filter(([, v]) => v)).toString();
  return (
    <Page title="Stock" lead={`${plural(pallets, "pallet")}, ${plural(rows.reduce((n, r) => n + r.content.cases, 0), "case")}`} actions={<a className="btn quiet" href={`/export/stock?${params}`}>Download CSV</a>}>
      <form className="filters" action="/stock">
        <label>Find<input name="q" defaultValue={text} placeholder="Pallet, lot or product" /></label>
        <label>Customer<select name="account" defaultValue={known?.id ?? ""}><option value="">All</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label>Show<select name="where" defaultValue={where}><option value="">Everything</option><option value="dock">Waiting on the dock</option><option value="hold">On hold</option><option value="expiring">Expires within 30 days</option></select></label>
        <button className="btn quiet">Show</button>
      </form>
      <Panel>{rows.length ? <Table label="Stock" head={["Pallet", "Customer", "Product", "Lot", "Expires", { t: "Cases", num: true }, "Where", "Needs"]}>
        {rows.map((r) => <tr key={r.content.id} className={r.pallet.holdReason ? "held" : ""}><td><Lpn lpn={r.pallet.lpn} />{r.pallet.holdReason && <span className="status do">Hold</span>}</td><td>{r.account.name}</td><td>{r.item.sku} · {r.item.description}</td><td>{r.content.lot}</td>
          <td className={r.content.expiresOn && r.content.expiresOn <= soon ? "warn" : ""}>{showDay(r.content.expiresOn)}</td><td className="num">{r.content.cases}{r.reserved > 0 && <small> ({r.reserved} reserved)</small>}</td>
          <td>{r.position ? <><span className="code">{r.position}</span> <small>{r.room}</small></> : <Status is={r.pallet.state} />}</td><td><ZoneTag zone={r.item.zone} /></td></tr>)}
      </Table> : <Empty>{text || known || where ? <>No stock matches. <Link href="/stock">Show everything</Link></> : <>No stock yet. <Link href="/receiving/new">Receive a truck</Link> or import what is already in the building from Settings.</>}</Empty>}</Panel>
    </Page>
  );
}
