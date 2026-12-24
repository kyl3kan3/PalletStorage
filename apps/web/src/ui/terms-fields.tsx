import { BASES } from "@/domain/rates";
import type { Card } from "@/server/billing";
import { RateFields } from "./bits";

export const TermsFields = ({ card, services, from }: { card?: Card; services: { code: string; name: string; unit: string }[]; from: string }) => (
  <>
    <fieldset className="choices"><legend>How storage is counted</legend>
      {BASES.map((b) => <label key={b.value}><input type="radio" name="basis" value={b.value} defaultChecked={(card?.basis ?? "anniversary") === b.value} /> <span><b>{b.label}.</b> {b.explain}</span></label>)}
    </fieldset>
    <RateFields card={card} services={services} />
    <div className="fields">
      <label>Monthly minimum<span className="dollars"><input name="minimum" inputMode="decimal" autoComplete="off" defaultValue={card ? (card.minimumCents / 100).toFixed(2) : "0.00"} /></span></label>
      <label>These rates start<input type="date" name="effectiveOn" defaultValue={from} required /></label>
    </div>
  </>
);
