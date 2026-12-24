import Link from "next/link";
import { notFound } from "next/navigation";
import { createItemAction, saveRatesAction, updateAccountAction } from "@/app/actions";
import { showDay } from "@/domain/dates";
import { money, plural } from "@/domain/format";
import { basisLabel, ZONES } from "@/domain/rates";
import { cardOn, cardsFor, listServices } from "@/server/billing";
import { today } from "@/server/context";
import { needOffice, uuidOr404 } from "@/server/session";
import { listAccounts, listItems } from "@/server/setup";
import { AccountFields } from "@/ui/account-fields";
import { Empty, Page, Panel, Table, ZoneTag } from "@/ui/bits";
import { Form } from "@/ui/forms";
import { TermsFields } from "@/ui/terms-fields";

export const metadata = { title: "Customer" };

export default async function Customer({ params }: PageProps<"/customers/[id]">) {
  const ctx = await needOffice();
  const id = uuidOr404((await params).id);
  const a = (await listAccounts(ctx)).find((x) => x.id === id);
  if (!a) notFound();
  const [cards, items, services] = await Promise.all([cardsFor(ctx, id), listItems(ctx, id), listServices(ctx)]);
  const now = today(ctx);
  const card = cardOn(cards, now) ?? cards[0];
  return (
    <Page title={a.name} lead={<>{a.code}{card && <> · {basisLabel(card.basis)} storage</>}</>} actions={<><Link className="btn quiet" href={`/stock?account=${id}`}>Their stock</Link><Link className="btn quiet" href={`/billing/${id}`}>Their billing</Link></>}>
      <Panel title="Rates" id="rates" note={card && `Since ${showDay(card.effectiveOn)}`}>
        <Form key={card?.effectiveOn} action={saveRatesAction.bind(null, id)} className="stack">
          <TermsFields card={card} services={services} from={card?.effectiveOn ?? now} />
          <p className="hint">Keep the start date to correct these rates. Change it to start new rates from that day. Invoices already made never change, and pallets already here keep the storage terms they arrived under.</p>
          <button className="btn main">Save rates</button></Form>
        {cards.length > 1 && <details><summary>Rate history ({cards.length})</summary><Table label="Rate history" head={["From", "Counted", { t: "Frozen", num: true }, { t: "Cooler", num: true }, { t: "Dry", num: true }, { t: "Minimum", num: true }]}>
          {[...cards].reverse().map((c) => <tr key={c.effectiveOn}><td>{showDay(c.effectiveOn)}</td><td>{basisLabel(c.basis)}</td>{["frozen", "cooler", "dry"].map((z) => <td key={z} className="num">{money(c.rates[`storage_${z}`])}</td>)}<td className="num">{money(c.minimumCents)}</td></tr>)}</Table></details>}
      </Panel>
      <Panel title="Products" id="products" note={items.length ? plural(items.length, "product") : undefined}>
        {items.length ? <Table label="Products" head={["Number", "Description", "Stored", { t: "Cases per pallet", num: true }, { t: "Pounds per case", num: true }]}>{items.map((i) => <tr key={i.id}><td className="code">{i.sku}</td><td>{i.description}</td><td><ZoneTag zone={i.zone} /></td><td className="num">{i.casesPerPallet}</td><td className="num">{i.lbsPerCase}</td></tr>)}</Table> : <Empty>No products yet. You need one before you can receive a truck.</Empty>}
        <Form action={createItemAction.bind(null, id)} className="fields" clears>
          <label>Product number<input name="sku" required data-first autoCapitalize="characters" autoComplete="off" /></label><label>Description<input name="description" required autoComplete="off" /></label>
          <label>Stored<select name="zone">{ZONES.map((z) => <option key={z.value} value={z.value}>{z.label}</option>)}</select></label>
          <label>Cases per pallet<input name="casesPerPallet" inputMode="numeric" /></label><label>Pounds per case<input name="lbsPerCase" inputMode="decimal" /></label><button className="btn quiet">Add product</button></Form>
      </Panel>
      <Panel title="Details"><Form action={updateAccountAction.bind(null, id)} className="stack"><AccountFields a={a} /><label className="check"><input type="checkbox" name="active" defaultChecked={a.active} /> Active customer</label><button className="btn quiet">Save details</button></Form></Panel>
    </Page>
  );
}
