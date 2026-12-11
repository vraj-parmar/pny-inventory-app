import { type Browser, test } from "@playwright/test";

import { collectDay, returnEverything, signInAs } from "../helpers";

/**
 * The README's images, reproducibly: `README_IMAGES=1 npm run test:e2e --
 * capture/readme-images`. Synthetic data only (the 99xxx scenario people and their
 * synthetic phone number). Writes straight to docs/screenshots/.
 *
 * Viewport captures, not full pages: what a person actually sees on the
 * screen. The phone is captured at 2x so it stays sharp in the README.
 */

test.skip(!process.env["README_IMAGES"], "README images run only with README_IMAGES=1");

/** Hides the dev-only Next.js badge. */
const CAPTURE_CSS = "nextjs-portal { display: none !important; }";

async function shot(
  browser: Browser,
  storageState: Awaited<ReturnType<import("@playwright/test").BrowserContext["storageState"]>>,
  path: string,
  file: string,
  size: { width: number; height: number; scale: number },
): Promise<void> {
  const context = await browser.newContext({
    storageState,
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: size.scale,
  });
  const page = await context.newPage();
  await page.goto(path);
  await page.addStyleTag({ content: CAPTURE_CSS });
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `docs/screenshots/${file}` });
  await context.close();
}

test("README images", async ({ browser, page }) => {
  test.setTimeout(240_000);

  // Something back awaiting its count (99001), then something out and
  // overdue (99003). The real demo stock holds two wooden thrones and both
  // boxes need one; a returned unit is not available again until its count
  // is verified, so this order is the one that fits.
  await signInAs(page, "owner@example.test");
  await collectDay(page, "99001", "Procession Day");
  await returnEverything(page, "99001");
  await collectDay(page, "99003", "Procession Day");

  const state = await page.context().storageState();
  const desktop = { width: 1280, height: 800, scale: 1 };
  const phone = { width: 390, height: 844, scale: 2 };

  await shot(browser, state, "/owed", "still-owed-desktop.png", desktop);
  await shot(browser, state, "/person/99003", "person-phone.png", phone);
  await shot(browser, state, "/eod", "end-of-day-phone.png", phone);
});
