import { notFound } from "next/navigation";
import { showDay } from "@/domain/dates";
import { money } from "@/domain/format";
import { getInvoice } from "@/server/billing";
import { needAnyone, uuidOr404 } from "@/server/session";
import { getOrg } from "@/server/setup";
import { Table } from "@/ui/bits";
import { Letterhead } from "@/ui/letterhead";

export const metadata = { title: "Invoice" };

export default async function InvoicePrint({ params }: PageProps<"/print/invoice/[id]">) {
  const ctx = await needAnyone();
  const data = await getInvoice(ctx, uuidOr404((await params).id));
  if (!data || data.invoice.status === "void") notFound();
  const { invoice: i, account, lines, summary } = data;
  return (
    <article className="sheet"><Letterhead org={await getOrg(ctx)} title="Invoice" number={i.number} />
      <dl className="facts"><div><dt>Bill to</dt><dd className="address">{[account.name, account.contact, account.address].filter(Boolean).join("\n")}</dd></div><div><dt>Dated</dt><dd>{showDay(i.issuedOn)}</dd></div><div><dt>Activity through</dt><dd>{showDay(i.through)}</dd></div><div><dt>Due</dt><dd>{showDay(i.dueOn)}</dd></div><div><dt>Amount due</dt><dd className="big">{i.status === "paid" ? "Paid" : money(i.totalCents)}</dd></div></dl>
      <Table label="Summary" head={["For", { t: "Quantity", num: true }, { t: "Rate", num: true }, { t: "Amount", num: true }]}>{summary.map((g, n) => <tr key={n}><td>{g.name}</td><td className="num">{g.qty}</td><td className="num">{money(g.rateCents)}</td><td className="num">{money(g.amountCents)}</td></tr>)}<tr className="total"><td colSpan={3}>Total</td><td className="num">{money(i.totalCents)}</td></tr></Table>
      <section className="detail"><h2>Detail</h2><Table label="Detail" head={["Date", "For", { t: "Quantity", num: true }, { t: "Rate", num: true }, { t: "Amount", num: true }]}>{lines.map((l) => <tr key={l.id}><td>{showDay(l.onDate)}</td><td>{l.description}</td><td className="num">{l.qty}</td><td className="num">{money(l.rateCents)}</td><td className="num">{money(l.amountCents)}</td></tr>)}</Table></section></article>
  );
}
