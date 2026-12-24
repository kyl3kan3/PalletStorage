# PalletStorage

Software for a small cold-storage warehouse that keeps other companies' pallets. It answers three questions: whose pallet is where, did it stay cold, and what do we bill for it.

This is version 2, rebuilt from scratch. Version 1 is in the git history before this rebuild.

## Try it

```
pnpm install
pnpm demo
```

Open http://localhost:3000. The demo needs no database or accounts. It invents a warehouse with ten weeks of history and resets when you restart it. The first page after sign-in takes a few seconds while it builds that history.

![Today: rooms, temperatures, rack space and jobs waiting](docs/today.png)

## What it does

| Who | What they can do |
| --- | --- |
| Dock | Receive trucks, print pallet labels, scan pallets into racks, pick and ship orders, log temperatures (also with no signal), hold pallets |
| Office | All of that, plus customers, rates, invoices, temperature sign-off, rooms and sensors |
| Owner | All of that, plus owner logins and turning logins off |
| Customer | See their own stock, invoices and room temperatures, and request shipments |

**Billing.** Handling posts when a truck is finished. Storage posts by itself, three ways per customer: anniversary, split month or daily. Work with no agreed price stops the invoice and never goes out as $0. Each storage period can only be charged once.

**Temperatures.** Every reading keeps the limit that applied when it was taken, and readings cannot be edited or deleted. When a room is out of range for longer than its defrost allowance, someone has to write down what happened, and the app lists every pallet that was in the room at the time. Finished days are signed off, with a warning after 7 working days, the review window in [21 CFR 117.206](https://www.ecfr.gov/current/title-21/chapter-I/subchapter-B/part-117/subpart-D/section-117.206). The app helps keep those records. It does not make a site compliant by itself.

**Lot trace.** Any lot code shows where it came from, where it is now and who received it, with a CSV.

## Not included

- Live QuickBooks sync. Billing has a CSV with the columns [QuickBooks Online's invoice import](https://quickbooks.intuit.com/learn-support/en-us/help-article/import-export-data-files/import-multiple-invoices/L7E9Xrd8l_US_en_US) requires. That import refuses negative lines, so invoices with a credit are left out. Importing into a real QuickBooks company has not been tested.
- Sending email. You download or print an invoice and send it yourself.
- A native phone app. The web app is built for phones, and hand scanners work as keyboards.
- More than one building per warehouse account, dock appointments, and moving data over from version 1.

## Run it for real

1. Create an empty Postgres database. Do not reuse the version 1 database.
2. Set `PALLET_DATABASE_URL` and `SETUP_CODE` (see `.env.example`).
3. Deploy `apps/web`. On Vercel, every build with `PALLET_DATABASE_URL` set updates the database first, and a failed update stops the deploy. Anywhere else, run `pnpm db:migrate` before you deploy.
4. Open `/setup`, enter the setup code and create your login. Then remove `SETUP_CODE`.
5. In Settings, add rooms and rack positions. Add customers with their rates. Import what is already in the building from **Settings, Import opening stock**.

On Vercel, a preview with no `PALLET_DATABASE_URL` runs the demo. Production without it shows an error page on every screen.

## Sensors

Add a sensor in Settings, tick "Sends its own readings" and copy its key. Then have the sensor or its gateway send:

```
curl -X POST https://your-site/api/readings \
  -H "Authorization: Bearer $SENSOR_KEY" -H "Content-Type: application/json" \
  -d '{"tempF": -4.2, "at": "2026-12-24T15:00:00Z"}'
```

`at` is optional. Sending the same time twice stores one reading.

## Tests

`pnpm test` needs a Postgres database whose name contains `test`, because it wipes it. The default is `postgres://ps:ps@localhost:5432/ps_test`; `TEST_DATABASE_URL` changes it. `pnpm build && pnpm e2e` runs the browser tests and also needs a migrated `ps_e2e` database (`E2E_DATABASE_URL`).
