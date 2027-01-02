import { expect, test, type Page } from "@playwright/test";

test.describe.configure({ mode: "serial" });

const signIn = async (page: Page, as: "Owner" | "Dock" | "Customer") => {
  await page.goto("/login");
  await page.getByRole("button", { name: new RegExp(`^${as}`) }).click();
  await expect(page).not.toHaveURL(/login/, { timeout: 20_000 });
};

test("dock: receive a truck, put it away, find it by scanning", async ({ page }) => {
  await signIn(page, "Dock");
  await page.goto("/receiving/new");
  await page.getByRole("combobox", { name: "Customer" }).selectOption({ label: "Lakeside Seafood" });
  await page.getByRole("combobox", { name: "Product" }).selectOption({ index: 1 });
  await page.getByLabel("Cases", { exact: true }).fill("120");
  await page.getByLabel("Shipped from").fill("Test Pier");
  await page.getByRole("button", { name: "Add truck" }).click();
  await page.getByLabel("Product temperature °F").fill("-4");
  await page.getByRole("button", { name: "Start unloading" }).click();
  await page.getByRole("combobox", { name: "Product" }).selectOption({ index: 1 });
  await page.getByLabel("Lot", { exact: true }).fill("E2ELOT");
  await page.getByLabel("Expires").fill("2030-01-31");
  await page.getByLabel("Cases", { exact: true }).fill("60");
  await page.getByLabel(/How many pallets/).fill("2");
  await page.getByRole("button", { name: "Add and make labels" }).click();
  await expect(page.getByRole("region", { name: "Pallets on this receipt" }).getByRole("link")).toHaveCount(2);
  await page.getByRole("button", { name: "Finish receipt" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Received");

  const link = page.getByRole("region", { name: "Pallets on this receipt" }).getByRole("link").first();
  const lpn = (await link.textContent())!;
  await link.click();
  const spot = (await page.getByText("Nearest open slot").locator("b").textContent())!;
  await page.getByLabel("Scan the position").fill("D-10-1");
  await page.getByLabel("Scan the position").press("Enter");
  await expect(page.locator("main").getByRole("alert")).toBeVisible();
  await page.getByLabel("Scan the position").fill(spot);
  await page.getByLabel("Scan the position").press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("In racks");

  await page.getByLabel("Scan or type a label").fill(spot);
  await page.getByLabel("Scan or type a label").press("Enter");
  await expect(page.getByText("holds").getByRole("link", { name: lpn })).toBeVisible();
  await page.goto("/billing");
  await expect(page).toHaveURL(/\/$/);
});

test("customer order goes through picking, shipping and invoice", async ({ browser }) => {
  const customer = await (await browser.newContext()).newPage();
  await signIn(customer, "Customer");
  await customer.goto("/portal/orders");
  await customer.getByRole("combobox", { name: "Product" }).selectOption({ index: 1 });
  await customer.getByLabel("Lot", { exact: true }).fill("E2ELOT");
  await customer.getByLabel("Cases", { exact: true }).fill("70");
  await customer.getByLabel("Ship to").fill("Test Store\nPeoria, IL");
  await customer.getByRole("button", { name: "Send request" }).click();
  const row = customer.getByRole("row").filter({ hasText: "Test Store" });
  await expect(row).toContainText("Requested");
  const number = (await row.locator("td").first().textContent())!;

  const office = await (await browser.newContext()).newPage();
  await signIn(office, "Owner");
  await office.goto("/shipping");
  await office.getByRole("link", { name: number }).click();
  await office.getByRole("button", { name: "Accept the request" }).click();
  await office.getByRole("button", { name: "Reserve stock" }).click();
  for (let left = 2; left > 0; left--) {
    const now = office.locator(".now");
    await expect(now).toContainText(`${2 - left} of 2 done`);
    await office.getByLabel("Scan the pallet to confirm").fill("P999999");
    await office.getByRole("button", { name: "Picked" }).click();
    await expect(now.getByRole("alert")).toBeVisible();
    await office.getByLabel("Scan the pallet to confirm").fill((await now.locator(".pick b").nth(1).textContent())!);
    await office.getByRole("button", { name: "Picked" }).click();
  }
  await office.getByLabel("Carrier").fill("Test Freight");
  await office.getByRole("button", { name: "Truck has left" }).click();
  await expect(office.getByRole("heading", { level: 1 })).toContainText("Shipped");

  await office.goto("/trace?lot=E2ELOT");
  await expect(office.getByRole("region", { name: "Shipped" })).toContainText("Test Store");
  await expect(office.locator(".facts")).toContainText("50 cases");

  // Unpriced work blocks the invoice until a price is set.
  await office.goto("/customers");
  await office.getByRole("link", { name: "Lakeside Seafood" }).click();
  await office.getByRole("link", { name: "Their billing" }).click();
  await office.getByLabel("Bill everything through").fill(new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }));
  await office.getByRole("button", { name: "Create invoice" }).click();
  await expect(office.locator("main").getByRole("alert")).toContainText("No price is set");
  await office.getByRole("link", { name: "Set the price" }).click();
  await office.getByText("Extra services").click();
  for (const box of await office.locator('input[name^="rate:"]').all()) if (!(await box.inputValue())) await box.fill("5");
  await office.getByRole("button", { name: "Save rates" }).click();
  await expect(office.getByText("Rates saved")).toBeVisible();
  await office.getByRole("link", { name: "Their billing" }).click();
  await office.getByLabel("Bill everything through").fill(new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }));
  await office.getByRole("button", { name: "Create invoice" }).click();
  await expect(office).toHaveURL(/billing\/invoices/);
  const invoice = (await office.getByRole("heading", { level: 1 }).textContent())!.match(/INV-\d+/)![0];

  const books = async () => (await office.context().request.get("/export/quickbooks?from=2020-01-01")).text();
  expect(await books()).not.toContain(invoice);

  await customer.goto("/portal/invoices");
  await expect(customer.getByText(invoice)).toHaveCount(0);
  await office.getByRole("button", { name: "Mark as sent" }).click();
  await expect(office.getByRole("heading", { level: 1 })).toContainText("Sent");
  await customer.reload();
  await expect(customer.getByText(invoice)).toBeVisible();
  const file = await books();
  expect(file).toContain(`${invoice},Lakeside Seafood,`);
  expect(file).not.toMatch(/,-\d/);
});

test("customers cannot open other customers' paperwork", async ({ browser }) => {
  const office = await (await browser.newContext()).newPage();
  await signIn(office, "Owner");
  await office.goto("/billing");
  const others = await office.getByRole("row").filter({ hasText: /INV-/ }).filter({ hasNotText: "Lakeside" }).getByRole("link").evaluateAll((a) => a.map((x) => (x as HTMLAnchorElement).pathname.split("/").pop()!));
  expect(others.length).toBeGreaterThan(0);
  await office.goto("/shipping");
  const order = (await office.getByRole("row").filter({ hasText: "Shipped" }).filter({ hasNotText: "Lakeside" }).first().getByRole("link").getAttribute("href"))!.split("/").pop();

  const c = await browser.newContext();
  const page = await c.newPage();
  await signIn(page, "Customer");
  for (const url of [`/print/invoice/${others[0]}`, `/print/bol/${order}`, `/export/invoice?id=${others[0]}`, "/export/quickbooks?from=2020-01-01"])
    expect((await c.request.get(url)).status(), url).toBe(404);
  await page.goto("/billing");
  await expect(page).toHaveURL(/portal/);
  expect(await (await c.request.get("/export/stock")).text()).not.toContain("Prairie");
});

test("a temperature round survives losing the signal", async ({ page, context }) => {
  await signIn(page, "Dock");
  await page.goto("/temps/round");
  await page.waitForFunction(async () => Boolean(await caches.match("/temps/round")) && Boolean(navigator.serviceWorker.controller));
  await page.reload();
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await page.goto("/temps/round");
  await page.getByLabel("Freezer 1 temperature").fill("9");
  await page.getByRole("button", { name: /Switch Freezer 1/ }).click();
  await expect(page.getByLabel("Freezer 1 temperature")).toHaveValue("-9");
  await page.getByLabel("Freezer 2 temperature").fill("12.5");
  await page.getByLabel(/What do you see/).fill("Defrost");
  await page.getByRole("button", { name: "Save readings" }).click();
  await expect(page.getByText("2 readings waiting to send")).toBeVisible();
  await page.reload();
  await expect(page.getByText("2 readings waiting to send")).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText("2 readings saved")).toBeVisible();
  await page.goto("/");
  await expect(page.locator(".room.is-out")).toContainText("12.5°F");
  await expect(page.locator(".room").filter({ hasText: "Freezer 1" })).toContainText("−9°F");
});
