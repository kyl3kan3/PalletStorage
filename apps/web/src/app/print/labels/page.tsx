import { notFound } from "next/navigation";
import { showDay } from "@/domain/dates";
import { zoneLabel } from "@/domain/rates";
import { needStaff, uuidOr404 } from "@/server/session";
import { getReceipt } from "@/server/receiving";
import { getRoom } from "@/server/setup";
import { getPallet } from "@/server/stock";
import { Barcode } from "@/ui/barcode";

export const metadata = { title: "Labels" };

/** Label printers feed one label per page, with no margin. */
const page = (size: string) => `@page { margin: 0; size: ${size}; }`;

type Label = { code: string; top: string; zone: string; rows: { what: string; detail: string }[]; foot: string };

export default async function Labels({ searchParams }: PageProps<"/print/labels">) {
  const ctx = await needStaff();
  const q = await searchParams;
  let labels: Label[] = [];
  if (q.room) {
    const data = await getRoom(ctx, uuidOr404(String(q.room)));
    if (!data) notFound();
    const codes = [...new Set(data.slots.map((s) => s.pos.code))];
    return <div className="slot-labels"><style>{page("4in 2in")}</style>{codes.map((c) => <article key={c}><b>{c}</b><Barcode text={c} /></article>)}</div>;
  }
  if (q.receipt) {
    const r = await getReceipt(ctx, uuidOr404(String(q.receipt)));
    if (!r) notFound();
    const by = new Map<string, typeof r.pallets>();
    for (const p of r.pallets) by.set(p.pallet.lpn, [...(by.get(p.pallet.lpn) ?? []), p]);
    labels = [...by].map(([code, ps]) => ({ code, top: r.account.name, zone: zoneLabel(ps[0]!.pallet.zone), foot: `${r.receipt.number} · ${showDay(r.receipt.receivedOn)}`,
      rows: ps.map((p) => ({ what: `${p.item.sku} ${p.item.description}`, detail: [p.content.lot && `Lot ${p.content.lot}`, p.content.expiresOn && `Exp ${showDay(p.content.expiresOn)}`, `${p.received} cases`].filter(Boolean).join(" · ") })) }));
  } else if (q.lpn) {
    const p = await getPallet(ctx, String(q.lpn));
    if (!p) notFound();
    labels = [{ code: p.pallet.lpn, top: p.account.name, zone: zoneLabel(p.pallet.zone), foot: `${p.receipt ?? "Opening stock"} · ${showDay(p.pallet.receivedOn)}`,
      rows: p.contents.map(({ content: c, item }) => ({ what: `${item.sku} ${item.description}`, detail: [c.lot && `Lot ${c.lot}`, c.expiresOn && `Exp ${showDay(c.expiresOn)}`, `${c.cases} cases`].filter(Boolean).join(" · ") })) }];
  }
  if (!labels.length) notFound();
  return <div className="labels"><style>{page("4in 6in")}</style>{labels.map((l) => (
    <article key={l.code}><header><strong>{l.top}</strong><b>{l.zone}</b></header><Barcode text={l.code} /><p className="lpn">{l.code}</p>
      {l.rows.map((r, i) => <div key={i}><b>{r.what}</b><p>{r.detail}</p></div>)}<footer>{l.foot}</footer></article>))}</div>;
}
