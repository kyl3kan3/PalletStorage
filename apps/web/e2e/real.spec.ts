import { expect, test } from "@playwright/test";

const stamp = Date.now();
const owner = { email: `owner-${stamp}@test.example`, password: "correct horse battery" };

test("set up a warehouse, send a sensor reading, invite the dock, sign in again", async ({ page, browser, request }) => {
  await page.goto("/setup");
  await page.getByLabel("Setup code").fill("wrong");
  await page.getByLabel("Warehouse name").fill("E2E Cold");
  await page.getByLabel("Your name").fill("Test Owner");
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel(/Password/).fill(owner.password);
  await page.getByRole("button", { name: "Create warehouse" }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText("setup code");
  await page.getByLabel("Setup code").fill("e2e-setup");
  await page.getByRole("button", { name: "Create warehouse" }).click();
  await expect(page).toHaveURL(/settings/);

  await page.getByLabel("Room name").fill("Freezer 1");
  await page.getByLabel("Never above °F").fill("0");
  await page.getByRole("button", { name: "Add room" }).click();
  await page.getByLabel("Aisle").fill("a");
  await page.getByLabel("Bays").fill("4");
  await page.getByLabel("Levels").fill("2");
  await page.getByRole("button", { name: "Add positions" }).click();
  await expect(page.getByText("Added 8 positions")).toBeVisible();

  await page.getByLabel("Name on the wall").fill("Back wall");
  await page.getByLabel("Sends its own readings").check();
  await page.getByRole("button", { name: "Add sensor" }).click();
  const key = (await page.locator(".secret code").textContent())!;
  const send = (data: object, token = key) => request.post("/api/readings", { headers: { authorization: `Bearer ${token}` }, data });
  const at = new Date(Date.now() - 60_000).toISOString();
  expect((await send({ tempF: 7.5, at })).status()).toBe(201);
  expect(await (await send({ tempF: 7.5, at })).json()).toEqual({ stored: false, outOfRange: true });
  expect((await send({ tempF: 1 }, "x".repeat(43))).status()).toBe(401);
  expect((await send({ tempF: "cold" })).status()).toBe(400);
  await page.goto("/");
  await expect(page.locator(".room.is-out")).toContainText("7.5°F");

  await page.goto("/customers/new");
  await page.getByLabel("Name", { exact: true }).fill("Acme Foods");
  await page.getByLabel("Short code").fill("acme");
  await page.getByLabel(/^Storage, frozen/).fill("20");
  await page.getByRole("button", { name: "Add customer" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Acme Foods");
  const csv = "customer_code,sku,description,zone,lot,expires,cases,position,received,lpn\nACME,1,Peas,frozen,L1,,40,A-01-1,2026-01-05,\n";
  await page.goto("/settings/import");
  await page.getByLabel("CSV file").setInputFiles({ name: "stock.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: "Import" }).click();
  await expect(page.getByText("Imported 1 pallet.")).toBeVisible();

  await page.goto("/settings");
  await page.locator("form", { has: page.getByRole("button", { name: "Make invite link" }) }).getByLabel("Email").fill(`dock-${stamp}@test.example`);
  await page.getByRole("button", { name: "Make invite link" }).click();
  const link = (await page.locator(".secret code").textContent())!;
  const dock = await (await browser.newContext()).newPage();
  await dock.goto(link);
  await dock.getByLabel("Your name").fill("Dock Person");
  await dock.getByLabel(/Choose a password/).fill("another good one");
  await dock.getByRole("button", { name: "Create login" }).click();
  await expect(dock.getByRole("heading", { name: "Today" })).toBeVisible();
  await expect(dock.getByRole("link", { name: "Billing" })).toHaveCount(0);
  await dock.goto(link);
  await expect(dock.getByText("no longer works")).toBeVisible();

  await page.getByText("More", { exact: true }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/login/);
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password").fill("wrong password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText("do not match");
  await page.getByLabel("Password").fill(owner.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
});
