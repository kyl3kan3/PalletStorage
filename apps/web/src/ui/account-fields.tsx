type Account = { code: string; name: string; contact: string; email: string; phone: string; address: string; termsDays: number };
export const AccountFields = ({ a }: { a?: Account }) => (
  <>
    <div className="fields">
      <label>Name<input name="name" defaultValue={a?.name} required autoComplete="off" /></label>
      <label>Short code<input name="code" defaultValue={a?.code} required maxLength={8} autoCapitalize="characters" autoComplete="off" placeholder="ACME" /></label>
      <label>Contact<input name="contact" defaultValue={a?.contact} autoComplete="off" /></label>
      <label>Email<input name="email" type="email" defaultValue={a?.email} autoComplete="off" /></label>
      <label>Phone<input name="phone" type="tel" defaultValue={a?.phone} autoComplete="off" /></label>
      <label>Days to pay<input name="termsDays" inputMode="numeric" defaultValue={a?.termsDays ?? 30} required /></label>
    </div>
    <label>Billing address<textarea name="address" rows={2} defaultValue={a?.address} /></label>
  </>
);
