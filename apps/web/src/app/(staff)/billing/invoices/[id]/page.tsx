import Link from "next/link";
import { notFound } from "next/navigation";
import { invoiceStatusAction } from "@/app/actions";
import { showDay } from "@/domain/dates";
import { money, plural } from "@/domain/format";
import { getInvoice } from "@/server/billing";
import { needOffice, uuidOr404 } from "@/server/session";
import { Page, Panel, Status, Table } from "@/ui/bits";
import { Do } from "@/ui/forms";

export const metadata = { title: "Invoice" };

export default async function Invoice({ params }: PageProps<"/billing/invoices/[id]">) {
  const ctx = await needOffice();
  const id = uuidOr404((await params).id);
  const data = await getInvoice(ctx, id);
  if (!data) notFound();
  const { invoice: i, account, lines, summary } = data;
  return (
    <Page title={<>{i.number} <Status is={i.status} /></>} lead={<><Link href={`/billing/${account.id}`}>{account.name}</Link> · through {showDay(i.through)} · due {showDay(i.dueOn)}</>}
      actions={<><Link className="btn quiet" href={`/print/invoice/${id}`}>Print or save as PDF</Link><a className="btn quiet" href={`/export/invoice?id=${id}`}>Lines as CSV</a>
        {i.status === "draft" && <Do kind="main" action={invoiceStatusAction.bind(null, id, "sent")}>Mark as sent</Do>}{i.status === "sent" && <Do kind="main" action={invoiceStatusAction.bind(null, id, "paid")}>Mark as paid</Do>}
        {["draft", "sent"].includes(i.status) && <Do action={invoiceStatusAction.bind(null, id, "void")} sure="Void it and reopen its charges?">Void</Do>}</>}>
      {i.status === "draft" && <p className="notice">The customer sees this in their login once you mark it as sent. Email it yourself: nothing is sent from here.</p>}
      {i.status === "void" && <p className="notice">This invoice is void. Its charges went back to the open list.</p>}
      {i.status !== "void" && <Panel title="Summary"><Table label="Invoice summary" head={["For", { t: "Quantity", num: true }, { t: "Rate", num: true }, { t: "Amount", num: true }]}>
        {summary.map((g, n) => <tr key={n}><td>{g.name}</td><td className="num">{g.qty}</td><td className="num">{money(g.rateCents)}</td><td className="num">{money(g.amountCents)}</td></tr>)}
        <tr className="total"><td colSpan={3}>Total</td><td className="num">{money(i.totalCents)}</td></tr></Table></Panel>}
      {lines.length > 0 && <Panel title="Every line" note={plural(lines.length, "line")}><Table label="Invoice lines" head={["Date", "For", { t: "Quantity", num: true }, { t: "Rate", num: true }, { t: "Amount", num: true }]}>
        {lines.map((l) => <tr key={l.id}><td>{showDay(l.onDate)}</td><td>{l.description}</td><td className="num">{l.qty}</td><td className="num">{money(l.rateCents)}</td><td className="num">{money(l.amountCents)}</td></tr>)}</Table></Panel>}
    </Page>
  );
}
