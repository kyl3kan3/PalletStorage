"use client";

import { useState, type PointerEvent } from "react";
import type { Zone } from "@/db/schema";
import { showTemp } from "@/domain/temperature";

export type Point = { t: number; v: number; out: boolean; hand: boolean; when: string };

/** One room's readings over time against its limits. The line is the sensor, the dots are readings taken by hand. */
export function TempChart({ points, zone, min, max, from, to, ticks, name }: { points: Point[]; zone: Zone; min: number | null; max: number | null; from: number; to: number; ticks: { t: number; label: string }[]; name: string }) {
  const [at, setAt] = useState<number | null>(null);
  if (!points.length) return <p className="empty">No readings in this period.</p>;
  const all = [...points.map((p) => p.v), ...(min === null ? [] : [min]), ...(max === null ? [] : [max])];
  const lo = Math.min(...all) - 20, hi = Math.max(...all) + 20;
  const x = (t: number) => ((t - from) / (to - from)) * 100;
  const y = (v: number) => ((hi - v) / (hi - lo)) * 100;
  const sensor = points.filter((p) => !p.hand);
  const line = sensor.length > 1 ? sensor : points;
  const dots = points.filter((p) => p.out || (sensor.length > 1 && p.hand) || points.length < 40);
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const t = from + ((e.clientX - box.left) / box.width) * (to - from);
    setAt(points.reduce((best, p, i) => (Math.abs(p.t - t) < Math.abs(points[best]!.t - t) ? i : best), 0));
  };
  const hit = at === null ? null : points[at] ?? null;
  const warmest = points.reduce((a, p) => (p.v > a.v ? p : a)), coldest = points.reduce((a, p) => (p.v < a.v ? p : a));
  return (
    <figure className={`chart ${zone}`}>
      <div className="plot" role="img" aria-label={`${name}: ${points.length} readings, from ${showTemp(coldest.v)} to ${showTemp(warmest.v)}`} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {[min, max].map((v, i) => v !== null && <line key={i} className="limit" x1="0" x2="100" y1={y(v)} y2={y(v)} />)}
          <polyline points={line.map((p) => `${x(p.t).toFixed(2)},${y(p.v).toFixed(2)}`).join(" ")} />
        </svg>
        {[min, max].map((v, i) => v !== null && <span key={i} className={`limit-tag ${i ? "" : "under"}`} style={{ top: `${y(v)}%` }}>Limit {showTemp(v)}</span>)}
        {dots.map((p) => <i key={`${p.t}-${p.hand}`} className={p.out ? "out" : p.hand ? "hand" : ""} style={{ left: `${x(p.t)}%`, top: `${y(p.v)}%` }} />)}
        {hit && <>
          <b className="cross" style={{ left: `${x(hit.t)}%` }} />
          <span className="tip" style={{ left: `${Math.min(82, Math.max(18, x(hit.t)))}%` }}><strong>{showTemp(hit.v)}</strong> {hit.when}{hit.out ? ", out of range" : ""}{hit.hand ? ", by hand" : ""}</span>
        </>}
      </div>
      <div className="axis" aria-hidden="true">{ticks.map((t) => <span key={t.t} style={{ left: `${x(t.t)}%` }}>{t.label}</span>)}</div>
    </figure>
  );
}
