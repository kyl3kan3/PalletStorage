import { notFound } from "next/navigation";
import { showDay } from "@/domain/dates";
import { plural } from "@/domain/format";
import { showTemp } from "@/domain/temperature";
import { getReceipt } from "@/server/receiving";
import { needAnyone, uuidOr404 } from "@/server/session";
import { getOrg } from "@/server/setup";
import { Table } from "@/ui/bits";
import { Letterhead } from "@/ui/letterhead";

export const metadata = { title: "Receiving report" };

export default async function ReceiptPrint({ params }: PageProps<"/print/receipt/[id]">) {
  const ctx = await needAnyone();
  const data = await getReceipt(ctx, uuidOr404((await params).id));
  if (!data || (ctx.role === "client" && data.receipt.status !== "received")) notFound();
  const { receipt: r, account, pallets, expected } = data;
  const total = pallets.reduce((n, p) => n + p.received, 0);
  const want = expected.reduce((n, e) => n + e.line.cases, 0);
  return (
    <article className="sheet"><Letterhead org={await getOrg(ctx)} title="Receiving report" number={r.number} />
      <dl className="facts"><div><dt>Received for</dt><dd>{account.name}</dd></div><div><dt>Date</dt><dd>{showDay(r.receivedOn)}</dd></div><div><dt>Their number</dt><dd>{r.reference || "None given"}</dd></div><div><dt>Shipped from</dt><dd>{r.shippedFrom || "Not recorded"}</dd></div><div><dt>Carrier</dt><dd>{[r.carrier, r.trailer].filter(Boolean).join(", trailer ") || "Not recorded"}</dd></div><div><dt>Seal</dt><dd>{r.seal || "Not recorded"}</dd></div><div><dt>Product temperature</dt><dd>{showTemp(r.productTenths) || "Not recorded"}</dd></div></dl>
      <Table label="Pallets" head={["Pallet", "Product", "Lot", "Expires", { t: "Cases", num: true }]}>{pallets.map((p) => <tr key={p.content.id}><td className="code">{p.pallet.lpn}</td><td>{p.item.sku} · {p.item.description}</td><td>{p.content.lot}</td><td>{showDay(p.content.expiresOn)}</td><td className="num">{p.received}</td></tr>)}
        <tr className="total"><td colSpan={4}>{plural(new Set(pallets.map((p) => p.pallet.id)).size, "pallet")}{want > 0 && want !== total && `. ${want} cases were expected`}</td><td className="num">{total}</td></tr></Table>
      {r.notes && <p>{r.notes}</p>}<div className="sign"><span>Received by</span><span>Driver</span></div></article>
  );
}
