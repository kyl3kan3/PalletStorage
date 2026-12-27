"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Zone } from "@/db/schema";
import { plural } from "@/domain/format";
import { isOut, parseTemp, showTemp } from "@/domain/temperature";
import { ZoneTag } from "./bits";

type Room = { id: string; name: string; zone: Zone; minTenths: number | null; maxTenths: number | null; limits: string; last: string; due: boolean };
type Queued = { id: string; roomId: string; tenths: number; takenAt: string; note: string; error?: string };

const keyFor = (userId: string) => `rounds:${userId}`;
const load = (key: string): Queued[] => { try { return JSON.parse(localStorage.getItem(key) ?? "[]"); } catch { return []; } };

/** Every reading is written to this phone first and only removed once the server confirms it by id. */
export function Round({ rooms, userId }: { rooms: Room[]; userId: string }) {
  const key = keyFor(userId);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [queue, setQueue] = useState<Queued[]>([]);
  const [said, setSaid] = useState<{ good: boolean; text: string } | null>(null);
  const sending = useRef(false);

  const put = useCallback((next: Queued[]) => { localStorage.setItem(key, JSON.stringify(next)); setQueue(next); }, [key]);

  const send = useCallback(async () => {
    // /api/rounds accepts up to 500. The next retry continues from the oldest unconfirmed reading.
    const waiting = load(key).filter((q) => !q.error).slice(0, 500);
    if (sending.current || !waiting.length) return;
    sending.current = true;
    try {
      const res = await fetch("/api/rounds", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId, readings: waiting }) });
      if (res.status === 401) { setSaid({ good: false, text: "You are signed out. Your readings are safe on this phone. Sign in again to send them." }); return; }
      if (!res.ok) throw new Error();
      const { results } = (await res.json()) as { results: { id: string; error?: string }[] };
      const sent = new Set(waiting.map((q) => q.id));
      const answer = new Map(results
        .filter((r) => r && sent.has(r.id) && (r.error === undefined || (typeof r.error === "string" && r.error.trim() !== "")))
        .map((r) => [r.id, r]));
      put(load(key).flatMap((q) => { const a = answer.get(q.id); return !a ? [q] : a.error ? [{ ...q, error: a.error }] : []; }));
      const good = [...answer.values()].filter((r) => !r.error).length;
      if (good) setSaid({ good: true, text: `${plural(good, "reading")} saved.` });
    } catch {
      setSaid({ good: false, text: "No connection. The readings are on this phone and will send by themselves." });
    } finally { sending.current = false; }
  }, [key, put, userId]);

  useEffect(() => {
    setQueue(load(key));
    void send();
    const retry = setInterval(send, 30_000);
    window.addEventListener("online", send);
    if ("serviceWorker" in navigator && "caches" in window) {
      void (async () => {
        await navigator.serviceWorker.register("/sw.js");
        // Keep this page and the files it already loaded, so it opens again inside the freezer.
        const cache = await caches.open("round");
        const files = performance.getEntriesByType("resource").map((r) => r.name).filter((n) => n.startsWith(`${location.origin}/_next/static/`));
        await Promise.allSettled(["/temps/round", ...new Set(files)].map((u) => cache.add(u)));
      })().catch(() => {});
    }
    return () => { clearInterval(retry); window.removeEventListener("online", send); };
  }, [key, send]);

  const save = (e: FormEvent) => {
    e.preventDefault();
    const filled = rooms.filter((r) => typed[r.id]?.trim());
    if (!filled.length) return setSaid({ good: false, text: "Type at least one temperature." });
    const wrong = filled.find((r) => parseTemp(typed[r.id]!) === null);
    if (wrong) return setSaid({ good: false, text: `${wrong.name}: type a temperature like -4 or 35.5.` });
    const takenAt = new Date().toISOString();
    put([...load(key), ...filled.map((r) => ({ id: crypto.randomUUID(), roomId: r.id, tenths: parseTemp(typed[r.id]!)!, takenAt, note: notes[r.id] ?? "" }))]);
    setTyped({}); setNotes({}); setSaid(null);
    void send();
  };
  const waiting = queue.filter((q) => !q.error), refused = queue.filter((q) => q.error);

  return (
    <form className="round" onSubmit={save}>
      {rooms.map((r) => {
        const t = parseTemp(typed[r.id] ?? "");
        const out = t !== null && isOut(t, r);
        return (
          <section key={r.id} className={`panel ${out ? "is-out" : ""}`}>
            <div><strong>{r.name}</strong> <ZoneTag zone={r.zone} />{r.due && <span className="status do">Due</span>}<p className="hint">Limit {r.limits}. Last: {r.last}</p></div>
            <div className="temp-entry">
              {/* Phone number pads often have no minus key. */}
              <button type="button" className="btn quiet" aria-label={`Switch ${r.name} between above and below zero`} onClick={() => setTyped((x) => ({ ...x, [r.id]: (x[r.id] ?? "").startsWith("-") ? x[r.id]!.slice(1) : `-${x[r.id] ?? ""}` }))}>+/−</button>
              <input inputMode="decimal" autoComplete="off" aria-label={`${r.name} temperature in °F`} value={typed[r.id] ?? ""} onChange={(e) => setTyped((x) => ({ ...x, [r.id]: e.target.value }))} /><span aria-hidden="true">°F</span>
            </div>
            {out && <label className="wide">Out of range. What do you see?<input value={notes[r.id] ?? ""} onChange={(e) => setNotes((x) => ({ ...x, [r.id]: e.target.value }))} placeholder="Defrost, door open, compressor off" /></label>}
          </section>
        );
      })}
      <button className="btn main">Save readings</button>
      {said && <p role={said.good ? "status" : "alert"} className={`said ${said.good ? "good" : "bad"}`}>{said.text}</p>}
      {waiting.length > 0 && <p className="notice">{plural(waiting.length, "reading")} waiting to send. <button type="button" className="btn quiet" onClick={() => void send()}>Send now</button></p>}
      {refused.map((q) => <p key={q.id} className="notice hot">{rooms.find((r) => r.id === q.roomId)?.name ?? "A room"}, {showTemp(q.tenths)}: {q.error} <button type="button" className="btn quiet" onClick={() => put(load(key).filter((x) => x.id !== q.id))}>Discard</button></p>)}
    </form>
  );
}
