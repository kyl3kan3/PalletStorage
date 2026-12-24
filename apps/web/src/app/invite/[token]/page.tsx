import { acceptInviteAction } from "@/app/actions";
import { getDb } from "@/db/client";
import { readInvite } from "@/server/auth";
import { Form } from "@/ui/forms";

export const metadata = { title: "Join" };
export const dynamic = "force-dynamic";

export default async function Invite({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const inv = await readInvite(await getDb(), token);
  return (
    <main className="door">{inv ? <><h1>Join {inv.org}</h1><section className="panel"><Form action={acceptInviteAction.bind(null, token)} className="stack">
      <label>Email<input value={inv.email} readOnly autoComplete="username" /></label><label>Your name<input name="name" required autoComplete="name" /></label><label>Choose a password, 10 characters or more<input name="password" type="password" minLength={10} required autoComplete="new-password" /></label>
      <button className="btn main">Create login</button></Form></section></> : <><h1>This link no longer works</h1><p>Invites last 7 days and work once. Ask the warehouse for a new one.</p></>}</main>
  );
}
