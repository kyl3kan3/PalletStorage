import Link from "next/link";
import { addPositionsAction, addProbeAction, addServiceAction, inviteAction, saveOrgAction, saveRoomAction, userActiveAction } from "@/app/actions";
import { showTime } from "@/domain/dates";
import { ZONES } from "@/domain/rates";
import { showLimits } from "@/domain/temperature";
import { listServices } from "@/server/billing";
import { needOffice } from "@/server/session";
import { getOrg, listAccounts, listAudit, listRooms, listUsers } from "@/server/setup";
import { listProbes } from "@/server/temps";
import { Empty, Page, Panel, Table, ZoneTag } from "@/ui/bits";
import { Do, Form, InviteFields } from "@/ui/forms";

export const metadata = { title: "Settings" };

const ROLES = { owner: "Everything", office: "Office", floor: "Dock", client: "Customer" } as const;
type Room = Awaited<ReturnType<typeof listRooms>>[number];

const RoomForm = ({ r }: { r?: Room }) => (
  <Form action={saveRoomAction.bind(null, r?.id ?? null)} className="fields" clears={!r}>
    <label>Room name<input name="name" defaultValue={r?.name} required autoComplete="off" /></label>
    <label>Stores<select name="zone" defaultValue={r?.zone}>{ZONES.map((z) => <option key={z.value} value={z.value}>{z.label}</option>)}</select></label>
    <label>Never below °F<input name="min" defaultValue={r?.minTenths == null ? "" : r.minTenths / 10} autoComplete="off" placeholder="No limit" /></label>
    <label>Never above °F<input name="max" defaultValue={r?.maxTenths == null ? "" : r.maxTenths / 10} autoComplete="off" placeholder="No limit" /></label>
    <label>Defrost allowance, minutes<input name="grace" inputMode="numeric" defaultValue={r?.graceMinutes ?? 60} required /></label>
    <label>Check every, hours<input name="every" inputMode="numeric" defaultValue={r?.checkEveryHours ?? 12} required /></label>
    <button className="btn quiet">{r ? "Save room" : "Add room"}</button>
  </Form>
);

export default async function Settings() {
  const ctx = await needOffice();
  const [org, rooms, probes, services, users, accounts, audit] = await Promise.all([getOrg(ctx), listRooms(ctx), listProbes(ctx), listServices(ctx), listUsers(ctx), listAccounts(ctx), listAudit(ctx)]);
  return (
    <Page title="Settings" actions={<Link className="btn quiet" href="/settings/import">Import opening stock</Link>}>
      <Panel title="Rooms">
        {rooms.map((r) => <details key={r.id}><summary>{r.name} <ZoneTag zone={r.zone} /> <small>{showLimits(r)}</small></summary><RoomForm key={JSON.stringify(r)} r={r} /></details>)}
        <h3>Add a room</h3><RoomForm />
      </Panel>
      {rooms.length > 0 && <Panel title="Rack positions"><p>Adds every position in an aisle at once. Bay 4, level 2 of aisle A becomes A-04-2.</p><Form action={addPositionsAction} className="fields">
        <label>Room<select name="roomId">{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label><label>Aisle<input name="aisle" required maxLength={6} autoCapitalize="characters" /></label>
        <label>Bays<input name="bays" inputMode="numeric" required /></label><label>Levels<input name="levels" inputMode="numeric" required /></label><label>Pallets in each position<input name="capacity" inputMode="numeric" defaultValue="1" required /></label><button className="btn quiet">Add positions</button></Form></Panel>}
      {rooms.length > 0 && <Panel title="Sensors">
        {probes.length > 0 && <Table label="Sensors" head={["Sensor", "Room", "Readings"]}>{probes.map((p) => <tr key={p.probe.id}><td>{p.probe.name}</td><td>{p.room}</td><td>{p.probe.sends ? "Sent by the sensor" : "Taken by hand"}</td></tr>)}</Table>}
        <Form action={addProbeAction} className="fields"><label>Name on the wall<input name="name" required autoComplete="off" /></label><label>Room<select name="roomId">{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          <label className="check"><input type="checkbox" name="sends" /> Sends its own readings</label><button className="btn quiet">Add sensor</button></Form>
        <p className="hint">A sensor or its gateway posts to <code>/api/readings</code> with its key. The README shows the request.</p></Panel>}
      <Panel title="Extra services you charge for"><Table label="Services" head={["Service", "Charged by"]}>{services.map((v) => <tr key={v.code}><td>{v.name}</td><td>{v.unit}</td></tr>)}</Table>
        <Form action={addServiceAction} className="fields" clears><label>Service<input name="name" required data-first autoComplete="off" /></label><label>Charged by<input name="unit" required placeholder="pallet, case, hour" autoComplete="off" /></label><button className="btn quiet">Add service</button></Form></Panel>
      <Panel title="Logins"><Table label="Logins" head={["Name", "Email", "Access", ""]}>{users.map((u) => <tr key={u.id}><td>{u.name}</td><td>{u.email}</td><td>{ROLES[u.role]}{u.account && <small> {u.account}</small>}{!u.active && <span className="status off">Off</span>}</td><td>{ctx.role === "owner" && u.id !== ctx.userId && <Do action={userActiveAction.bind(null, u.id, !u.active)} sure={u.active ? `Turn off ${u.name}?` : undefined}>{u.active ? "Turn off" : "Turn on"}</Do>}</td></tr>)}</Table>
        <h3>Invite someone</h3><Form action={inviteAction} className="fields"><InviteFields accounts={accounts.filter((a) => a.active).map(({ id, name }) => ({ id, name }))} owner={ctx.role === "owner"} /><button className="btn quiet">Make invite link</button></Form></Panel>
      {ctx.role === "owner" && <Panel title="On your paperwork"><Form action={saveOrgAction} className="stack"><div className="fields"><label>Warehouse name<input name="name" defaultValue={org.name} required /></label><label>Phone<input name="phone" defaultValue={org.phone} /></label><label>Email<input name="email" type="email" defaultValue={org.email} /></label></div><label>Address<textarea name="address" rows={2} defaultValue={org.address} /></label><button className="btn quiet">Save</button></Form></Panel>}
      <Panel title="Recent changes">{audit.length ? <Table label="Changes" head={["When", "Who", "What"]}>{audit.slice(0, 30).map(({ row, by }) => <tr key={row.id}><td>{showTime(row.at, ctx.tz)}</td><td>{by}</td><td>{row.detail}</td></tr>)}</Table> : <Empty>Nothing yet.</Empty>}</Panel>
    </Page>
  );
}
