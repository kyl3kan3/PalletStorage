import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, primaryKey,
  text, timestamp, unique, uniqueIndex, uuid, type AnyPgColumn,
} from "drizzle-orm/pg-core";

/**
 * Conventions
 *  - Money is integer cents. Temperatures are integer tenths of a degree F.
 *  - Billing works on calendar dates in the warehouse's own time zone, never on timestamps.
 *  - Every business row carries org_id, and references between business rows are composite
 *    (org_id, x_id), so the database itself refuses to link two tenants' records.
 */

const id = () => uuid("id").defaultRandom().primaryKey();
const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => at("created_at").defaultNow().notNull();
const orgId = () => uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" });
const ref = (org: AnyPgColumn, col: AnyPgColumn, target: { orgId: AnyPgColumn; id: AnyPgColumn }) =>
  foreignKey({ columns: [org, col], foreignColumns: [target.orgId, target.id] });

export type Zone = "frozen" | "cooler" | "dry";
export type Role = "owner" | "office" | "floor" | "client";
export type StorageBasis = "anniversary" | "split_month" | "daily";
export type PalletState = "dock" | "stored" | "staged" | "shipped" | "void";
export type MoveKind = "receive" | "import" | "move" | "stage" | "ship" | "adjust" | "hold" | "release" | "void";

export const orgs = pgTable("orgs", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  address: text("address").notNull().default(""),
  phone: text("phone").notNull().default(""),
  email: text("email").notNull().default(""),
  timezone: text("timezone").notNull().default("America/Chicago"),
  createdAt: createdAt(),
});

export const counters = pgTable("counters", {
  orgId: orgId(),
  key: text("key").notNull(),
  value: integer("value").notNull(),
}, (t) => [primaryKey({ columns: [t.orgId, t.key] })]);

export const accounts = pgTable("accounts", {
  id: id(),
  orgId: orgId(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  contact: text("contact").notNull().default(""),
  email: text("email").notNull().default(""),
  phone: text("phone").notNull().default(""),
  address: text("address").notNull().default(""),
  termsDays: integer("terms_days").notNull().default(30),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
}, (t) => [unique().on(t.orgId, t.id), unique().on(t.orgId, t.code)]);

export const users = pgTable("users", {
  id: id(),
  orgId: orgId(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  role: text("role").$type<Role>().notNull(),
  /** Set for client users only: the one account they may see. */
  accountId: uuid("account_id"),
  passwordHash: text("password_hash").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
}, (t) => [
  unique().on(t.orgId, t.id),
  ref(t.orgId, t.accountId, accounts),
  check("client_has_account", sql`(${t.role} = 'client') = (${t.accountId} is not null)`),
]);

export const sessions = pgTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: at("expires_at").notNull(),
});

export const invites = pgTable("invites", {
  tokenHash: text("token_hash").primaryKey(),
  orgId: orgId(),
  role: text("role").$type<Role>().notNull(),
  accountId: uuid("account_id"),
  email: text("email").notNull(),
  expiresAt: at("expires_at").notNull(),
  usedAt: at("used_at"),
}, (t) => [ref(t.orgId, t.accountId, accounts)]);

export const loginAttempts = pgTable("login_attempts", {
  id: id(),
  key: text("key").notNull(),
  at: at("at").defaultNow().notNull(),
}, (t) => [index().on(t.key, t.at)]);

/** A room holds one temperature class and has limits it must stay inside. */
export const rooms = pgTable("rooms", {
  id: id(),
  orgId: orgId(),
  name: text("name").notNull(),
  zone: text("zone").$type<Zone>().notNull(),
  minTenths: integer("min_tenths"),
  maxTenths: integer("max_tenths"),
  /** Out-of-range spells shorter than this (defrost, a busy door) are logged but need no write-up. */
  graceMinutes: integer("grace_minutes").notNull().default(60),
  checkEveryHours: integer("check_every_hours").notNull().default(12),
  createdAt: createdAt(),
}, (t) => [
  unique().on(t.orgId, t.id),
  unique().on(t.orgId, t.name),
  check("room_has_limit", sql`${t.minTenths} is not null or ${t.maxTenths} is not null`),
  check("room_limits_ordered", sql`${t.minTenths} is null or ${t.maxTenths} is null or ${t.minTenths} < ${t.maxTenths}`),
]);

export const positions = pgTable("positions", {
  id: id(),
  orgId: orgId(),
  roomId: uuid("room_id").notNull(),
  code: text("code").notNull(),
  aisle: text("aisle").notNull(),
  bay: integer("bay").notNull(),
  level: integer("level").notNull(),
  capacity: integer("capacity").notNull().default(1),
  active: boolean("active").notNull().default(true),
}, (t) => [
  unique().on(t.orgId, t.id),
  unique().on(t.orgId, t.code),
  ref(t.orgId, t.roomId, rooms),
  index().on(t.roomId),
]);

export const items = pgTable("items", {
  id: id(),
  orgId: orgId(),
  accountId: uuid("account_id").notNull(),
  sku: text("sku").notNull(),
  description: text("description").notNull(),
  zone: text("zone").$type<Zone>().notNull(),
  casesPerPallet: integer("cases_per_pallet"),
  lbsPerCase: numeric("lbs_per_case", { precision: 10, scale: 2, mode: "number" }),
}, (t) => [
  unique().on(t.orgId, t.id),
  unique().on(t.orgId, t.accountId, t.sku),
  ref(t.orgId, t.accountId, accounts),
]);

export const receipts = pgTable("receipts", {
  id: id(),
  orgId: orgId(),
  number: text("number").notNull(),
  accountId: uuid("account_id").notNull(),
  reference: text("reference").notNull().default(""),
  status: text("status").$type<"expected" | "receiving" | "received" | "cancelled">().notNull().default("expected"),
  expectedOn: date("expected_on", { mode: "string" }),
  receivedOn: date("received_on", { mode: "string" }),
  shippedFrom: text("shipped_from").notNull().default(""),
  carrier: text("carrier").notNull().default(""),
  trailer: text("trailer").notNull().default(""),
  seal: text("seal").notNull().default(""),
  productTenths: integer("product_tenths"),
  notes: text("notes").notNull().default(""),
  finishedBy: uuid("finished_by"),
  finishedAt: at("finished_at"),
  createdAt: createdAt(),
}, (t) => [
  unique().on(t.orgId, t.id),
  unique().on(t.orgId, t.number),
  ref(t.orgId, t.accountId, accounts),
  ref(t.orgId, t.finishedBy, users),
]);

export const receiptLines = pgTable("receipt_lines", {
  id: id(),
  orgId: orgId(),
  receiptId: uuid("receipt_id").notNull(),
  itemId: uuid("item_id").notNull(),
  cases: integer("cases").notNull(),
}, (t) => [
  ref(t.orgId, t.receiptId, receipts),
  ref(t.orgId, t.itemId, items),
  check("receipt_line_positive", sql`${t.cases} > 0`),
]);

export const pallets = pgTable("pallets", {
  id: id(),
  orgId: orgId(),
  lpn: text("lpn").notNull(),
  accountId: uuid("account_id").notNull(),
  zone: text("zone").$type<Zone>().notNull(),
  receiptId: uuid("receipt_id"),
  state: text("state").$type<PalletState>().notNull().default("dock"),
  positionId: uuid("position_id"),
  holdReason: text("hold_reason"),
  receivedOn: date("received_on", { mode: "string" }).notNull(),
  shippedOn: date("shipped_on", { mode: "string" }),
  /** Agreed when the pallet came in, so a later contract change never re-bills old stock. */
  basis: text("basis").$type<StorageBasis>().notNull(),
  /** Storage periods that start before this date were billed elsewhere (opening stock). */
  billFrom: date("bill_from", { mode: "string" }).notNull(),
  /** False while the truck is still being unloaded; storage starts once the receipt is finished. */
  billable: boolean("billable").notNull().default(false),
  /** True once the pallet has shipped and its last storage period is posted. */
  settled: boolean("settled").notNull().default(false),
  createdAt: createdAt(),
}, (t) => [
  unique().on(t.orgId, t.id),
  unique().on(t.orgId, t.lpn),
  ref(t.orgId, t.accountId, accounts),
  ref(t.orgId, t.receiptId, receipts),
  ref(t.orgId, t.positionId, positions),
  index().on(t.orgId, t.state),
  index().on(t.positionId),
  check("stored_has_position", sql`(${t.state} = 'stored') = (${t.positionId} is not null)`),
  check("shipped_has_date", sql`(${t.state} = 'shipped') = (${t.shippedOn} is not null)`),
]);

export const contents = pgTable("contents", {
  id: id(),
  orgId: orgId(),
  palletId: uuid("pallet_id").notNull(),
  itemId: uuid("item_id").notNull(),
  lot: text("lot").notNull().default(""),
  expiresOn: date("expires_on", { mode: "string" }),
  cases: integer("cases").notNull(),
}, (t) => [
  unique().on(t.orgId, t.id),
  ref(t.orgId, t.palletId, pallets),
  ref(t.orgId, t.itemId, items),
  index().on(t.palletId),
  index().on(t.orgId, t.lot),
  check("cases_not_negative", sql`${t.cases} >= 0`),
]);

/** Append-only (a trigger refuses update and delete). Sum of cases per content row = cases on hand. */
export const movements = pgTable("movements", {
  id: id(),
  orgId: orgId(),
  /** Settles the order of two moves stamped with the same moment. */
  seq: bigserial("seq", { mode: "number" }).notNull(),
  at: at("at").defaultNow().notNull(),
  kind: text("kind").$type<MoveKind>().notNull(),
  palletId: uuid("pallet_id").notNull(),
  contentId: uuid("content_id"),
  cases: integer("cases").notNull().default(0),
  toPositionId: uuid("to_position_id"),
  orderId: uuid("order_id"),
  userId: uuid("user_id"),
  note: text("note").notNull().default(""),
}, (t) => [
  ref(t.orgId, t.palletId, pallets),
  ref(t.orgId, t.contentId, contents),
  ref(t.orgId, t.toPositionId, positions),
  ref(t.orgId, t.orderId, orders),
  ref(t.orgId, t.userId, users),
  index().on(t.palletId, t.at),
  index().on(t.orgId, t.at),
]);

export const orders = pgTable("orders", {
  id: id(),
  orgId: orgId(),
  number: text("number").notNull(),
  accountId: uuid("account_id").notNull(),
  reference: text("reference").notNull().default(""),
  status: text("status").$type<"requested" | "open" | "picking" | "shipped" | "cancelled">().notNull().default("open"),
  shipTo: text("ship_to").notNull().default(""),
  shipOn: date("ship_on", { mode: "string" }),
  shippedOn: date("shipped_on", { mode: "string" }),
  carrier: text("carrier").notNull().default(""),
  trailer: text("trailer").notNull().default(""),
  seal: text("seal").notNull().default(""),
  trailerTenths: integer("trailer_tenths"),
  notes: text("notes").notNull().default(""),
  shippedBy: uuid("shipped_by"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
}, (t) => [
  unique().on(t.orgId, t.id),
  unique().on(t.orgId, t.number),
  ref(t.orgId, t.accountId, accounts),
  ref(t.orgId, t.shippedBy, users),
  ref(t.orgId, t.createdBy, users),
]);

export const orderLines = pgTable("order_lines", {
  id: id(),
  orgId: orgId(),
  orderId: uuid("order_id").notNull(),
  itemId: uuid("item_id").notNull(),
  lot: text("lot").notNull().default(""),
  cases: integer("cases").notNull(),
}, (t) => [
  unique().on(t.orgId, t.id),
  ref(t.orgId, t.orderId, orders),
  ref(t.orgId, t.itemId, items),
  check("order_line_positive", sql`${t.cases} > 0`),
]);

/** A pick reserves cases on a pallet. Stock only leaves the books when the truck does. */
export const picks = pgTable("picks", {
  id: id(),
  orgId: orgId(),
  orderId: uuid("order_id").notNull(),
  orderLineId: uuid("order_line_id").notNull(),
  contentId: uuid("content_id").notNull(),
  cases: integer("cases").notNull(),
  pickedAt: at("picked_at"),
  pickedBy: uuid("picked_by"),
}, (t) => [
  ref(t.orgId, t.orderId, orders),
  ref(t.orgId, t.orderLineId, orderLines),
  ref(t.orgId, t.contentId, contents),
  ref(t.orgId, t.pickedBy, users),
  index().on(t.contentId),
  index().on(t.orderId),
  check("pick_positive", sql`${t.cases} > 0`),
]);

export const probes = pgTable("probes", {
  id: id(),
  orgId: orgId(),
  roomId: uuid("room_id").notNull(),
  name: text("name").notNull(),
  tokenHash: text("token_hash").unique(),
  active: boolean("active").notNull().default(true),
}, (t) => [unique().on(t.orgId, t.id), unique().on(t.orgId, t.name), ref(t.orgId, t.roomId, rooms)]);

export const calibrations = pgTable("calibrations", {
  id: id(),
  orgId: orgId(),
  probeId: uuid("probe_id").notNull(),
  onDate: date("on_date", { mode: "string" }).notNull(),
  referenceTenths: integer("reference_tenths").notNull(),
  readingTenths: integer("reading_tenths").notNull(),
  result: text("result").$type<"pass" | "adjusted" | "replaced">().notNull(),
  userId: uuid("user_id").notNull(),
  createdAt: createdAt(),
}, (t) => [ref(t.orgId, t.probeId, probes), ref(t.orgId, t.userId, users)]);

/** Append-only. The limits in force are copied onto the reading, so changing a room never rewrites history. */
export const readings = pgTable("readings", {
  id: id(),
  orgId: orgId(),
  roomId: uuid("room_id").notNull(),
  probeId: uuid("probe_id"),
  tenths: integer("tenths").notNull(),
  minTenths: integer("min_tenths"),
  maxTenths: integer("max_tenths"),
  out: boolean("out").notNull(),
  takenAt: at("taken_at").notNull(),
  recordedAt: at("recorded_at").defaultNow().notNull(),
  userId: uuid("user_id"),
  note: text("note").notNull().default(""),
}, (t) => [
  ref(t.orgId, t.roomId, rooms),
  ref(t.orgId, t.probeId, probes),
  ref(t.orgId, t.userId, users),
  index().on(t.roomId, t.takenAt),
  index().on(t.orgId, t.takenAt),
]);

export const excursions = pgTable("excursions", {
  id: id(),
  orgId: orgId(),
  roomId: uuid("room_id").notNull(),
  probeId: uuid("probe_id"),
  startedAt: at("started_at").notNull(),
  lastOutAt: at("last_out_at").notNull(),
  endedAt: at("ended_at"),
  peakTenths: integer("peak_tenths").notNull(),
  cause: text("cause"),
  action: text("action"),
  product: text("product").$type<"no_effect" | "held" | "destroyed">(),
  writtenBy: uuid("written_by"),
  writtenAt: at("written_at"),
}, (t) => [
  unique().on(t.orgId, t.id),
  ref(t.orgId, t.roomId, rooms),
  ref(t.orgId, t.probeId, probes),
  ref(t.orgId, t.writtenBy, users),
  index().on(t.roomId, t.startedAt),
]);

export const tempReviews = pgTable("temp_reviews", {
  orgId: orgId(),
  day: date("day", { mode: "string" }).notNull(),
  userId: uuid("user_id").notNull(),
  at: at("at").defaultNow().notNull(),
}, (t) => [primaryKey({ columns: [t.orgId, t.day] }), ref(t.orgId, t.userId, users)]);

/** Extra work the dock can add to a receipt or order. Storage and handling codes are built in. */
export const services = pgTable("services", {
  id: id(),
  orgId: orgId(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  unit: text("unit").notNull(),
  active: boolean("active").notNull().default(true),
}, (t) => [unique().on(t.orgId, t.code)]);

/** One card per start date. New prices get a new card; saving the same date again corrects that card. */
export const rateCards = pgTable("rate_cards", {
  id: id(),
  orgId: orgId(),
  accountId: uuid("account_id").notNull(),
  effectiveOn: date("effective_on", { mode: "string" }).notNull(),
  basis: text("basis").$type<StorageBasis>().notNull(),
  minimumCents: integer("minimum_cents").notNull().default(0),
  /** code -> cents. A code that is missing has no agreed price; that is different from zero. */
  rates: jsonb("rates").$type<Record<string, number>>().notNull(),
  createdAt: createdAt(),
}, (t) => [
  unique().on(t.orgId, t.accountId, t.effectiveOn),
  ref(t.orgId, t.accountId, accounts),
]);

export const invoices = pgTable("invoices", {
  id: id(),
  orgId: orgId(),
  number: text("number").notNull(),
  accountId: uuid("account_id").notNull(),
  through: date("through", { mode: "string" }).notNull(),
  issuedOn: date("issued_on", { mode: "string" }).notNull(),
  dueOn: date("due_on", { mode: "string" }).notNull(),
  status: text("status").$type<"draft" | "sent" | "paid" | "void">().notNull().default("draft"),
  totalCents: integer("total_cents").notNull(),
  createdAt: createdAt(),
}, (t) => [
  unique().on(t.orgId, t.id),
  unique().on(t.orgId, t.number),
  ref(t.orgId, t.accountId, accounts),
]);

export const charges = pgTable("charges", {
  id: id(),
  orgId: orgId(),
  accountId: uuid("account_id").notNull(),
  onDate: date("on_date", { mode: "string" }).notNull(),
  code: text("code").notNull(),
  description: text("description").notNull(),
  qty: numeric("qty", { precision: 12, scale: 2, mode: "number" }).notNull(),
  /** Null means the work was done but no price is agreed. It blocks the invoice instead of billing $0. */
  rateCents: integer("rate_cents"),
  amountCents: integer("amount_cents"),
  palletId: uuid("pallet_id"),
  receiptId: uuid("receipt_id"),
  orderId: uuid("order_id"),
  /** What the charge is for, exactly once. Re-running billing can never charge twice. */
  sourceKey: text("source_key").notNull(),
  invoiceId: uuid("invoice_id"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("charges_source_uq").on(t.orgId, t.sourceKey),
  ref(t.orgId, t.accountId, accounts),
  ref(t.orgId, t.palletId, pallets),
  ref(t.orgId, t.receiptId, receipts),
  ref(t.orgId, t.orderId, orders),
  ref(t.orgId, t.invoiceId, invoices),
  index().on(t.orgId, t.accountId, t.invoiceId),
  check("priced_together", sql`(${t.rateCents} is null) = (${t.amountCents} is null)`),
]);

/** Who changed a limit, a rate, a count or an invoice, and from what to what. */
export const audit = pgTable("audit", {
  id: id(),
  orgId: orgId(),
  at: at("at").defaultNow().notNull(),
  userId: uuid("user_id"),
  action: text("action").notNull(),
  detail: text("detail").notNull(),
}, (t) => [index().on(t.orgId, t.at)]);
