import { createHash } from "node:crypto";
import { defineConfig } from "@playwright/test";

// The viewer tests (tests/view.spec.ts) draw made-up packs on the harness page
// (tests/view/), served by Vite, in Chromium: the app runs in a Chromium
// WebView on Windows. Several checkouts may test at once on one machine, so
// the port comes from the checkout's path; PLAYWRIGHT_PORT pins it by hand.
const port =
  Number(process.env.PLAYWRIGHT_PORT) ||
  1950 +
    (createHash("sha1")
      .update(process.cwd().toLowerCase().replace(/\\/g, "/"))
      .digest()
      .readUInt16BE(0) %
      400);

export default defineConfig({
  testDir: "tests",
  testMatch: "*.spec.ts",
  outputDir: "test-results",
  fullyParallel: true,
  reporter: process.env.CI ? "line" : "list",
  use: { baseURL: `http://localhost:${port}`, viewport: { width: 640, height: 400 } },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: {
    command: `npx vite tests/view --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: false,
  },
});
