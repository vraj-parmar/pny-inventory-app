import { type Page, test } from "@playwright/test";

import { collectDay, returnEverything, signInAs } from "../helpers";

/**
 * Screenshots of every main screen, desktop and phone, with synthetic data.
 * Not part of the normal suite: runs only with SCREENSHOTS=<label>, and writes
 * to screenshots/<label>/, which is kept out of Git.
 */

const LABEL = process.env["SCREENSHOTS"];

const SIZES = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 375, height: 812 },
} as const;

const SCREENS: Array<[string, string]> = [
  ["02-desk", "/"],
  ["03-person", "/person/99003"],
  ["04-collect", "/person/99004/collect"],
  ["05-return", "/person/99003/return"],
  ["06-still-owed", "/owed"],
  ["07-end-of-day", "/eod"],
  ["08-packing", "/packing"],
  ["09-setup", "/setup"],
  ["10-setup-boxes", "/setup/boxes"],
  ["11-setup-stock", "/setup/inventory"],
  ["12-people", "/people"],
  ["13-access", "/access"],
  ["14-audit", "/audit"],
  ["15-more", "/more"],
];

/**
 * For screenshots only: hide the dev-only Next.js badge, and let a frame that
 * scrolls inside its content panel grow to full height, so a full-page capture
 * shows the whole screen. Harmless on pages without that frame.
 */
const CAPTURE_CSS = `
  nextjs-portal { display: none !important; }
  html, body, div:has(> div > main), div:has(> main), main {
    height: auto !important;
    overflow: visible !important;
  }
`;

async function shoot(page: Page, name: string): Promise<void> {
  await page.addStyleTag({ content: CAPTURE_CSS });
  for (const [size, viewport] of Object.entries(SIZES)) {
    await page.setViewportSize(viewport);
    await page.waitForLoadState("networkidle");
    await page.screenshot({ path: `screenshots/${LABEL}/${size}/${name}.png`, fullPage: true });
  }
}

test.skip(!LABEL, "Screenshots run only with SCREENSHOTS=<label>");

test("screenshots of every main screen", async ({ page }) => {
  test.setTimeout(240_000);

  await page.goto("/sign-in");
  await shoot(page, "01-sign-in");

  // Something out (99003) and something back awaiting its count (99001).
  await signInAs(page, "owner@example.test");
  await collectDay(page, "99003", "Procession Day");
  await collectDay(page, "99001", "Procession Day");
  await returnEverything(page, "99001");

  for (const [name, path] of SCREENS) {
    await page.goto(path);
    await shoot(page, name);
  }
});
