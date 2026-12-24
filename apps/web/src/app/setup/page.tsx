import { notFound } from "next/navigation";
import { setupAction } from "@/app/actions";
import { Form } from "@/ui/forms";

export const metadata = { title: "Set up" };
export const dynamic = "force-dynamic";

const ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"];

export default function Setup() {
  if (!process.env.SETUP_CODE) notFound();
  return (
    <main className="door"><h1>Set up your warehouse</h1><section className="panel"><Form action={setupAction} className="stack">
      <label>Setup code<input name="code" required autoComplete="off" /></label><label>Warehouse name<input name="warehouse" required /></label>
      <label>Time zone<select name="timezone" defaultValue="America/Chicago">{ZONES.map((z) => <option key={z} value={z}>{z.split("/")[1]!.replace("_", " ")}</option>)}</select></label>
      <label>Your name<input name="name" required autoComplete="name" /></label><label>Email<input name="email" type="email" required autoComplete="username" /></label><label>Password, 10 characters or more<input name="password" type="password" minLength={10} required autoComplete="new-password" /></label>
      <button className="btn main">Create warehouse</button></Form></section></main>
  );
}
