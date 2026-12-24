import { redirect } from "next/navigation";
import { after } from "next/server";
import { demoSignInAction, signInAction } from "@/app/actions";
import { demoMode, getDb } from "@/db/client";
import { DEMO_LOGINS } from "@/server/seed";
import { currentUser } from "@/server/session";
import { Form } from "@/ui/forms";

export const metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function Login() {
  if (await currentUser()) redirect("/");
  // Building ten weeks of demo history takes a few seconds, so start while they are reading.
  if (demoMode()) after(async () => { await getDb(); });
  return (
    <main className="door"><h1>PalletStorage</h1><p className="lead">Whose pallet is where, how cold it stayed, and what to bill for it.</p>
      {demoMode() ? <section className="panel"><h2>Try the demo</h2><p>An invented cold store with ten weeks of history. Pick who to be.</p><div className="demo-logins">
        {DEMO_LOGINS.map((d) => <Form key={d.email} action={demoSignInAction}><input type="hidden" name="email" value={d.email} /><button><b>{d.as}</b><span>{d.sees}</span></button></Form>)}</div></section>
      : <section className="panel"><Form action={signInAction} className="stack"><label>Email<input name="email" type="email" required autoComplete="username" /></label><label>Password<input name="password" type="password" required autoComplete="current-password" /></label><button className="btn main">Sign in</button></Form></section>}
    </main>
  );
}
