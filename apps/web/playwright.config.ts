import { defineConfig, devices } from "@playwright/test";

const executablePath = process.env.CHROME || undefined;
const server = (port: number, env: Record<string, string>) => ({
  command: `pnpm next start -p ${port}`, url: `http://localhost:${port}/login`, reuseExistingServer: false, timeout: 60_000,
  env: { INSECURE_COOKIES: "1", ...env },
});

/** Needs `pnpm build` first. `demo` runs on in-memory data; `real` runs on Postgres and covers setup, invites and sensors. */
export default defineConfig({
  testDir: "e2e",
  workers: 2,
  reporter: "list",
  use: { actionTimeout: 8_000, launchOptions: { executablePath }, trace: "retain-on-failure" },
  projects: [
    { name: "demo", testMatch: "demo.spec.ts", use: { ...devices["Pixel 7"], baseURL: "http://localhost:3110" } },
    { name: "real", testMatch: "real.spec.ts", use: { ...devices["Desktop Chrome"], baseURL: "http://localhost:3111" } },
  ],
  webServer: [
    server(3110, { DEMO_MODE: "1" }),
    server(3111, { PALLET_DATABASE_URL: process.env.E2E_DATABASE_URL ?? "postgres://ps:ps@localhost:5432/ps_e2e", SETUP_CODE: "e2e-setup" }),
  ],
});
