import { and, between, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import * as s from "@/db/schema";
import { showDay, showTime } from "@/domain/dates";
import { PRODUCT, showLimits, showTemp } from "@/domain/temperature";
import { readLog } from "@/server/log-filter";
import { needAnyone } from "@/server/session";
import { getOrg } from "@/server/setup";
import { listExcursions } from "@/server/temps";
import { Empty, Table } from "@/ui/bits";
import { Letterhead } from "@/ui/letterhead";

export const metadata = { title: "Temperature log" };

export default async function LogPrint({ searchParams }: PageProps<"/print/temps">) {
  const ctx = await needAnyone();
  const q = await searchParams;
  const from = String(q.from ?? ""), to = String(q.to ?? "");
  const rows = await readLog(ctx, { from, to, room: String(q.room ?? "") });
  if (!rows) notFound();
  const rooms = [...new Set(rows.map((r) => r.reading.roomId))];
  const [org, all, reviews] = await Promise.all([getOrg(ctx), rooms.length ? listExcursions(ctx, { days: 3650, roomIds: rooms }) : [],
    ctx.db.select({ day: s.tempReviews.day, by: s.users.name }).from(s.tempReviews).leftJoin(s.users, eq(s.users.id, s.tempReviews.userId)).where(and(eq(s.tempReviews.orgId, ctx.orgId), between(s.tempReviews.day, from, to))).orderBy(s.tempReviews.day)]);
  const staff = ctx.role !== "client";
  const seen = rows.map((r) => r.reading.takenAt.getTime());
  const lo = Math.min(...seen), hi = Math.max(...seen);
  const spells = all.filter((e) => !e.brief && e.x.startedAt.getTime() <= hi && (e.x.endedAt?.getTime() ?? Infinity) >= lo);
  return (
    <article className="sheet"><Letterhead org={org} title="Temperature log"><p>{showDay(from)}{to !== from && ` to ${showDay(to)}`}</p></Letterhead>
      {spells.length > 0 && <section><h2>Out of range</h2><Table label="Out of range" head={staff ? ["Room", "From", "To", { t: "Worst", num: true }, "Cause", "Action", "Product"] : ["Room", "From", "To", { t: "Worst", num: true }, "Product"]}>
        {spells.map((e) => <tr key={e.x.id}><td>{e.room.name}</td><td>{showTime(e.x.startedAt, ctx.tz)}</td><td>{e.x.endedAt ? showTime(e.x.endedAt, ctx.tz) : "Not yet"}</td><td className="num">{showTemp(e.x.peakTenths)}</td>{staff && <><td>{e.x.cause}</td><td>{e.x.action}</td></>}<td>{e.x.product ? PRODUCT[e.x.product] : "Open"}</td></tr>)}</Table></section>}
      {rooms.map((id) => { const mine = rows.filter((r) => r.reading.roomId === id); return (
        <section key={id}><h2>{mine[0]!.room}</h2><Table label={mine[0]!.room} head={["Time", { t: "Reading", num: true }, "Limit then", "", "Taken by"]}>
          {mine.map(({ reading: r, probe, by }) => <tr key={r.id}><td>{showTime(r.takenAt, ctx.tz)}</td><td className="num">{showTemp(r.tenths)}</td><td>{showLimits(r)}</td><td>{r.out ? <b>Out of range</b> : ""} {staff && r.note}</td><td>{probe ?? by}</td></tr>)}</Table></section>); })}
      {!rows.length && <Empty>No readings in these dates.</Empty>}
      {staff && reviews.length > 0 && <section><h2>Reviewed by</h2><p>{reviews.map((r) => `${showDay(r.day)} ${r.by}`).join("; ")}</p></section>}</article>
  );
}
