# PalletStorage: agent rules

## Git workflow

- Commit and push routine changes directly to `main`. It is the deployed Vercel target.
- Never `--force` push. Never skip hooks (`--no-verify`). If a push is rejected, tell the user instead of working around it.

## Layout

One Next.js app in `apps/web` (App Router, server actions, Drizzle, Postgres, plain CSS).

- `src/domain`: pure rules with no database: dates, storage periods, temperature spells, allocation
- `src/server`: one file per area. Every function takes a `Ctx`, checks the role with `allow`, and filters by `ctx.orgId`
- `src/app/actions.ts`: reads forms and calls `src/server`. No business rules here
- `src/app/(staff)`, `portal`, `print`, `export`, `api`: screens, customer login, paper, CSV, sensors

## Rules that protect money and records

- Money is integer cents. Temperatures are integer tenths of a degree F. Billing uses calendar dates in the warehouse's time zone, never timestamps.
- `movements` and `readings` are append-only, enforced by triggers. Fix a mistake with a new row.
- Every charge has a `source_key`, unique per warehouse. Posting twice must do nothing.
- A missing price is `null` and blocks the invoice. Never turn it into 0.
- Customer logins are locked to `ctx.accountId`. A new query a customer can reach needs that filter and a test.
- Use `PALLET_DATABASE_URL`. Never read `DATABASE_URL`: version 1's database may still be behind it.
- Drizzle does not know about the triggers at the end of `drizzle/0000_init.sql`. Do not regenerate that file; add a new migration.

## Checks

`pnpm typecheck && pnpm test && pnpm build && pnpm e2e`. See the README for the databases they need. The demo data comes from `src/server/seed.ts`, which calls the real services. Keep it invented: this repository is public.
