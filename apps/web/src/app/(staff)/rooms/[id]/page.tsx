import Link from "next/link";
import { notFound } from "next/navigation";
import { showLimits } from "@/domain/temperature";
import { needStaff, uuidOr404 } from "@/server/session";
import { getRoom } from "@/server/setup";
import { Empty, Page, Panel, ZoneTag } from "@/ui/bits";

export const metadata = { title: "Room" };

export default async function Room({ params, searchParams }: PageProps<"/rooms/[id]">) {
  const ctx = await needStaff();
  const data = await getRoom(ctx, uuidOr404((await params).id));
  if (!data) notFound();
  const at = String((await searchParams).at ?? "").toUpperCase();
  const { room, slots } = data;
  const cells = new Map<string, { pos: (typeof slots)[number]["pos"]; in: typeof slots }>();
  for (const s of slots) { const c = cells.get(s.pos.id) ?? { pos: s.pos, in: [] }; if (s.lpn) c.in.push(s); cells.set(s.pos.id, c); }
  const list = [...cells.values()];
  const aisles = [...new Set(list.map((c) => c.pos.aisle))];
  const found = list.find((c) => c.pos.code === at);
  return (
    <Page title={room.name} lead={<><ZoneTag zone={room.zone} /> · {showLimits(room)}</>} actions={list.length > 0 && <Link className="btn quiet" href={`/print/labels?room=${room.id}`}>Print position labels</Link>}>
      {found && <p className="notice"><span><b className="code">{found.pos.code}</b> {found.in.length ? <>holds {found.in.map((s) => <Link key={s.lpn} className="code" href={`/stock/${s.lpn}`}>{s.lpn} </Link>)}</> : "is empty."}</span></p>}
      {aisles.map((a) => {
        const mine = list.filter((c) => c.pos.aisle === a);
        const bays = Math.max(...mine.map((c) => c.pos.bay)), levels = Math.max(...mine.map((c) => c.pos.level));
        return (
          <Panel key={a} title={`Aisle ${a}`} note={`${mine.filter((c) => c.in.length).length} of ${mine.length} in use`}>
            <div className="scroll" tabIndex={0} role="region" aria-label={`Aisle ${a}`}>
              <div className={`rack ${room.zone}`} style={{ gridTemplateColumns: `repeat(${bays}, minmax(5.25rem, 1fr))` }}>
                {mine.map((c) => {
                  const style = { gridColumn: c.pos.bay, gridRow: levels - c.pos.level + 1 };
                  const first = c.in[0];
                  const cls = `${first ? "full" : ""} ${c.in.some((s) => s.hold) ? "held" : ""} ${c.pos.code === at ? "here" : ""}`;
                  const body = <><small>{c.pos.code}</small><b>{first ? (c.in.length > 1 ? `${c.in.length} pallets` : first.code) : "Open"}</b>{first && c.in.length === 1 && <span>{first.hold ? "Hold" : first.lpn}</span>}</>;
                  return first ? <Link key={c.pos.id} href={c.in.length > 1 ? `/rooms/${room.id}?at=${c.pos.code}` : `/stock/${first.lpn}`} className={cls} style={style} aria-label={`${c.pos.code}, ${first.account}${first.hold ? ", on hold" : ""}`}>{body}</Link>
                    : <div key={c.pos.id} className={cls} style={style}>{body}</div>;
                })}
              </div>
            </div>
          </Panel>
        );
      })}
      {!aisles.length && <Panel><Empty>No positions yet. The office adds them in Settings.</Empty></Panel>}
    </Page>
  );
}
