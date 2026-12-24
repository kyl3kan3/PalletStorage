import { needStaff } from "@/server/session";
import { traceLot } from "@/server/stock";
import { Page } from "@/ui/bits";
import { TraceView } from "@/ui/trace";

export const metadata = { title: "Trace a lot" };

export default async function Trace({ searchParams }: PageProps<"/trace">) {
  const ctx = await needStaff();
  const lot = String((await searchParams).lot ?? "").trim();
  const t = lot ? await traceLot(ctx, lot) : null;
  return (
    <Page title="Trace a lot" lead="Where it came from, where it is, and who received it" actions={t && t.stock.length > 0 && <a className="btn quiet" href={`/export/trace?lot=${encodeURIComponent(t.lot)}`}>Download CSV</a>}>
      <form className="filters" action="/trace"><label>Lot code<input name="lot" defaultValue={lot} autoCapitalize="characters" autoComplete="off" /></label><button className="btn main">Trace</button></form>
      {t && <TraceView t={t} />}
    </Page>
  );
}
