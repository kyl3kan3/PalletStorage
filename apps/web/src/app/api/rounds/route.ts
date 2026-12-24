import { UserError } from "@/server/context";
import { currentUser } from "@/server/session";
import { recordReading } from "@/server/temps";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Readings queued on a phone. Answers for each id, so the phone knows which ones it can forget. */
export async function POST(req: Request) {
  const ctx = await currentUser();
  if (!ctx) return Response.json({ error: "Sign in again." }, { status: 401 });
  const body = await req.json().catch(() => null) as { userId?: string; readings?: unknown } | null;
  // The queue belongs to whoever took the readings, even on a shared phone.
  if (body?.userId !== ctx.userId) return Response.json({ error: "Sign in as the person who took these." }, { status: 401 });
  if (!Array.isArray(body.readings) || body.readings.length > 500) return Response.json({ error: "Send a list of readings." }, { status: 400 });
  const results: { id: string; error?: string }[] = [];
  for (const r of body.readings as Record<string, unknown>[]) {
    const id = String(r?.id ?? "");
    if (!UUID.test(id) || !UUID.test(String(r.roomId))) { results.push({ id, error: "This reading is damaged." }); continue; }
    try {
      await recordReading(ctx, { id, roomId: String(r.roomId), tenths: Number(r.tenths), takenAt: new Date(String(r.takenAt)), note: String(r.note ?? "").slice(0, 500) });
      results.push({ id });
    } catch (e) {
      if (!(e instanceof UserError)) throw e;
      results.push({ id, error: e.message });
    }
  }
  return Response.json({ results });
}
