import { isDay } from "@/domain/dates";
import { csv } from "@/domain/format";
import { getInvoice, listInvoices } from "@/server/billing";
import { today, type Ctx } from "@/server/context";
import { readLog } from "@/server/log-filter";
import { currentUser } from "@/server/session";
import { IMPORT_COLUMNS, listStock, traceLot } from "@/server/stock";

type Rows = (string | number | null | undefined)[][];
const dollars = (c: number | null) => (c === null ? null : c / 100);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const usDate = (d: string) => `${d.slice(5, 7)}/${d.slice(8)}/${d.slice(0, 4)}`;

async function build(ctx: Ctx, kind: string, q: URLSearchParams): Promise<{ name: string; rows: Rows } | null> {
  const get = (k: string) => q.get(k) ?? "";
  switch (kind) {
    case "stock": {
      const where = get("where");
      const rows = (await listStock(ctx, { q: get("q"), accountId: UUID.test(get("account")) ? get("account") : undefined, hold: where === "hold" })).filter((r) => where !== "dock" || r.pallet.state === "dock");
      return { name: `stock-${today(ctx)}`, rows: [["Pallet", "Customer", "Product", "Description", "Lot", "Expires", "Cases", "Reserved", "Received", "Room", "Position", "Hold"],
        ...rows.map((r) => [r.pallet.lpn, r.account.name, r.item.sku, r.item.description, r.content.lot, r.content.expiresOn, r.content.cases, r.reserved, r.pallet.receivedOn, r.room, ctx.role === "client" ? "" : r.position, r.pallet.holdReason && (ctx.role === "client" ? "On hold" : r.pallet.holdReason)])] };
    }
    case "trace": {
      const t = await traceLot(ctx, get("lot"));
      if (!t) return null;
      return { name: `lot-${t.lot.replace(/[^\w-]+/g, "_")}`, rows: [["Direction", "Lot", "Pallet", "Customer", "Product", "Description", "Date", "From or to", "Carrier", "Document", "Cases"],
        ...t.stock.map((r) => ["In", t.lot, r.pallet.lpn, r.account, r.item.sku, r.item.description, r.pallet.receivedOn, r.receipt?.shippedFrom ?? "Opening stock", r.receipt?.carrier, r.receipt?.number, r.received]),
        ...t.stock.filter((r) => r.content.cases > 0).map((r) => ["On hand", t.lot, r.pallet.lpn, r.account, r.item.sku, r.item.description, today(ctx), r.position ?? "Dock", "", "", r.content.cases]),
        ...t.shipped.map((r) => ["Out", t.lot, r.lpn, r.account, r.item.sku, r.item.description, r.order.shippedOn, r.order.shipTo.replace(/\n/g, ", "), r.order.carrier, r.order.number, r.cases])] };
    }
    case "temps": {
      const rows = await readLog(ctx, { from: get("from"), to: get("to"), room: get("room") });
      return rows && { name: `temperatures-${get("from")}-to-${get("to")}`, rows: [["Room", "Taken at (UTC)", "Recorded at (UTC)", "Reading F", "Low limit F", "High limit F", "In range", "Sensor", "Taken by", "Note"],
        ...rows.map(({ reading: r, room, probe, by }) => [room, r.takenAt.toISOString(), r.recordedAt.toISOString(), r.tenths / 10, r.minTenths === null ? null : r.minTenths / 10, r.maxTenths === null ? null : r.maxTenths / 10, r.out ? "No" : "Yes", probe, by, ctx.role === "client" ? "" : r.note])] };
    }
    case "invoice": {
      const inv = UUID.test(get("id")) ? await getInvoice(ctx, get("id")) : null;
      return inv && { name: inv.invoice.number, rows: [["Invoice", "Date", "For", "Quantity", "Rate", "Amount"], ...inv.lines.map((l) => [inv.invoice.number, l.onDate, l.description, l.qty, dollars(l.rateCents), dollars(l.amountCents)])] };
    }
    case "quickbooks": {
      if (ctx.role !== "owner" && ctx.role !== "office") return null;
      const rows: Rows = [["InvoiceNo", "Customer", "InvoiceDate", "DueDate", "Item", "ItemDescription", "ItemQuantity", "ItemRate", "ItemAmount"]];
      const wanted = (await listInvoices(ctx)).filter((r) => (r.invoice.status === "sent" || r.invoice.status === "paid") && r.invoice.issuedOn >= get("from")).slice(0, 100);
      for (const { invoice: i, account } of wanted) {
        const { summary } = (await getInvoice(ctx, i.id))!;
        // QuickBooks refuses a file with any negative line, so an invoice with a credit is left for entering by hand.
        if (summary.some((g) => g.amountCents < 0)) continue;
        for (const g of summary) rows.push([i.number, account.name, usDate(i.issuedOn), usDate(i.dueOn), g.name.split(",")[0]!, g.name, g.qty, dollars(g.rateCents), dollars(g.amountCents)]);
      }
      return { name: `quickbooks-invoices-${today(ctx)}`, rows };
    }
    case "template":
      return { name: "opening-stock", rows: [[...IMPORT_COLUMNS], ["ACME", "1001", "Example product", "frozen", "LOT1", "2027-05-31", 48, "A-01-1", "2026-11-30", ""]] };
    default: return null;
  }
}

export async function GET(req: Request, { params }: RouteContext<"/export/[kind]">) {
  const ctx = await currentUser();
  if (!ctx) return new Response("Sign in first.", { status: 401 });
  const kind = (await params).kind;
  const q = new URL(req.url).searchParams;
  if (kind === "quickbooks" && !isDay(q.get("from") ?? "")) return new Response("Pick a valid from date.", { status: 400 });
  const out = await build(ctx, kind, q);
  if (!out) return new Response("Nothing to export.", { status: 404 });
  return new Response(csv(out.rows), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${out.name}.csv"`, "cache-control": "no-store" } });
}
