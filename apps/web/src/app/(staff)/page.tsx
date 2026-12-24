import Link from "next/link";
import type { ReactNode } from "react";
import { showDay, showTime } from "@/domain/dates";
import { money, plural } from "@/domain/format";
import { showLimits, showTemp } from "@/domain/temperature";
import { unbilled } from "@/server/billing";
import { today } from "@/server/context";
import { listOrders } from "@/server/orders";
import { listReceipts } from "@/server/receiving";
import { needStaff } from "@/server/session";
import { allSlots } from "@/server/setup";
import { listStock } from "@/server/stock";
import { daysToReview, listExcursions, roomStatus } from "@/server/temps";
import { MiniRack, Page, Panel, ZoneTag } from "@/ui/bits";

export default async function Today() {
  const ctx = await needStaff();
  const office = ctx.role !== "floor";
  const [rooms, slots, excursions, receipts, orders, stock, reviews, money_] = await Promise.all([
    roomStatus(ctx), allSlots(ctx), listExcursions(ctx), listReceipts(ctx), listOrders(ctx), listStock(ctx), office ? daysToReview(ctx) : [], office ? unbilled(ctx) : [],
  ]);
  const day = today(ctx);
  const due = excursions.filter((e) => e.due);
  const checks = rooms.filter((r) => r.due);
  const dock = new Set(stock.filter((s) => s.pallet.state === "dock").map((s) => s.pallet.id)).size;
  const jobs: { key: string; hot?: boolean; href: string; text: ReactNode; go: string }[] = [
    ...due.map((e) => ({ key: e.x.id, hot: true, href: `/temps/${e.x.id}`, go: e.x.endedAt ? "Write it up" : "Open", text: <><b>{e.room.name}</b> {e.x.endedAt ? "went" : "is"} out of range, {showTemp(e.x.peakTenths)} at worst</> })),
    ...(checks.length ? [{ key: "checks", hot: true, href: "/temps/round", go: "Log temperatures", text: <><b>{checks.map((r) => r.room.name).join(", ")}</b> {checks.length === 1 ? "needs" : "need"} a temperature check</> }] : []),
    ...receipts.filter((r) => r.receipt.status === "receiving").map((r) => ({ key: r.receipt.id, href: `/receiving/${r.receipt.id}`, go: "Continue", text: <><b>{r.receipt.number}</b> {r.account.name} is being unloaded, {plural(r.pallets, "pallet")} so far</> })),
    ...(dock ? [{ key: "dock", href: "/stock?where=dock", go: "Put away", text: <><b>{plural(dock, "pallet")}</b> on the dock waiting for a rack position</> }] : []),
    ...orders.filter((o) => o.order.status === "picking").map((o) => ({ key: o.order.id, href: `/shipping/${o.order.id}`, go: o.toPick ? "Pick" : "Ship", text: <><b>{o.order.number}</b> {o.account.name}, {o.toPick ? `${plural(o.toPick, "pick")} left` : "picked and ready to load"}</> })),
    ...orders.filter((o) => o.order.status === "requested" || o.order.status === "open").map((o) => ({ key: o.order.id, href: `/shipping/${o.order.id}`, go: "Review", text: <><b>{o.order.number}</b> {o.account.name} {o.order.status === "requested" ? "asked for" : "ordered"} {plural(o.cases, "case")}{o.order.shipOn ? ` for ${showDay(o.order.shipOn)}` : ""}</> })),
    ...receipts.filter((r) => r.receipt.status === "expected" && (!r.receipt.expectedOn || r.receipt.expectedOn <= day)).map((r) => ({ key: r.receipt.id, href: `/receiving/${r.receipt.id}`, go: "Receive", text: <><b>{r.receipt.number}</b> {r.account.name} {r.receipt.expectedOn && r.receipt.expectedOn < day ? `was due ${showDay(r.receipt.expectedOn)}` : "is due today"}</> })),
    ...(reviews.length ? [{ key: "review", hot: reviews.some((r) => r.overdue), href: "/temps#review", go: "Review", text: <><b>{plural(reviews.length, "day")}</b> of temperature records to sign off{reviews.some((r) => r.overdue) ? ", some past seven working days" : ""}</> }] : []),
    ...money_.filter((m) => m.unpriced).map((m) => ({ key: `u${m.account.id}`, hot: true, href: `/customers/${m.account.id}#rates`, go: "Set the price", text: <><b>{m.account.name}</b> has {plural(m.unpriced, "charge")} with no price</> })),
  ];
  const waiting = money_.reduce((n, m) => n + m.total, 0);

  return (
    <Page title="Today" lead={showDay(day)} actions={office && <Link className="figure" href="/billing"><small>Earned, not invoiced</small><strong>{money(waiting)}</strong></Link>}>
      {rooms.length === 0 ? (
        <Panel title="Set up the warehouse"><p>Start with your rooms and rack positions, then add a customer with their rates.</p><Link className="btn main" href="/settings">Add rooms</Link></Panel>
      ) : (
        <div className="wall">
          {rooms.map((r) => {
            const mine = slots.filter((s) => s.roomId === r.room.id);
            return (
              <Link key={r.room.id} href={`/rooms/${r.room.id}`} className={`room ${r.out ? "is-out" : ""}`}>
                <span className="room-head"><strong>{r.room.name}</strong><ZoneTag zone={r.room.zone} /></span>
                <span className="reading"><b>{r.tenths === null ? "No reading" : showTemp(r.tenths)}</b>
                  <small>{r.out ? "Out of range. " : ""}Limit {showLimits(r.room)}{r.takenAt && <><br />{showTime(r.takenAt, ctx.tz)}</>}</small></span>
                {mine.length > 0 && <MiniRack slots={mine} zone={r.room.zone} label={`${r.used} of ${r.slots} positions full`} />}
                <span className="room-foot"><span>{r.used} of {r.slots} full</span><span>{r.slots - r.used} open</span></span>
              </Link>
            );
          })}
        </div>
      )}
      <Panel title="To do" note={jobs.length ? plural(jobs.length, "item") : undefined}>
        {jobs.length ? <ul className="jobs">{jobs.map((j) => <li key={j.key} className={j.hot ? "hot" : ""}><span>{j.text}</span><Link className="btn quiet" href={j.href}>{j.go}</Link></li>)}</ul>
          : <p className="empty">Nothing is waiting. New trucks, orders and temperature checks show up here.</p>}
      </Panel>
    </Page>
  );
}
