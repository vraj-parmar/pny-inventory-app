import { type Page, expect } from "@playwright/test";

/** A synthetic test number: the 12 34 56 78 pattern no real line uses. */
export const TEST_PHONE = "+33 6 12 34 56 78";

/** Signs in through the development-only sign-in (src/lib/dev-sign-in.ts). */
export async function signInAs(page: Page, email: string): Promise<void> {
  await page.goto("/sign-in");
  await page.getByLabel("Demo account").selectOption(email);
  await page.getByRole("button", { name: "Sign in as this account" }).click();
  await expect(page.getByRole("heading", { name: /^Hello,/ })).toBeVisible();
}

/** The desk refuses to lend to anyone without a contact number on record. */
export async function saveNumberIfAsked(page: Page): Promise<void> {
  // Let the page render before deciding whether the prompt is there.
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const field = page.getByPlaceholder("Contact number");
  if (await field.isVisible()) {
    await field.fill(TEST_PHONE);
    await page.getByRole("button", { name: "Save the number" }).click();
    await expect(page.getByText("Number checked")).toBeVisible();
  }
}

/**
 * After a confirm, the next step appears and is then replaced, once the
 * revalidated page arrives, by the "already open" notice (pinned as a known
 * issue in desk.spec.ts). Today that replacement always comes, so wait for it
 * and step through it; the rest of each flow is still exercised. When the
 * issue is fixed, this helper becomes a no-op wait and should be removed.
 */
export async function openIfInterrupted(page: Page): Promise<void> {
  const openIt = page.getByRole("button", { name: "Open it" });
  const interrupted = await openIt
    .waitFor({ state: "visible", timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  if (interrupted) await openIt.click();
}

/** Selects a day on the collect screen, if it is not selected already. */
export async function chooseEvent(page: Page, event: string): Promise<void> {
  const day = page.getByRole("button", { name: new RegExp(`^(✓ )?${event}`) });
  if ((await day.getAttribute("aria-pressed")) !== "true") await day.click();
  await expect(day).toHaveAttribute("aria-pressed", "true");
}

/** Makes sure every box and costume offered for the chosen day is ticked. */
export async function tickEverything(page: Page): Promise<void> {
  // Day buttons are toggles too ("… back by <date>"); leave the other days
  // alone. Re-query after every click: a ticked item leaves this set.
  const unticked = page
    .locator("main button[aria-pressed='false']")
    .filter({ hasNotText: "back by" });
  for (let guard = 0; guard < 20 && (await unticked.count()) > 0; guard++) {
    await unticked.first().click();
  }
  await expect(unticked).toHaveCount(0);
}

/**
 * Collects everything due for one day: confirm, fetch every stop, hand over.
 * Ends back on the desk.
 */
export async function collectDay(page: Page, sid: string, event: string): Promise<void> {
  await page.goto(`/person/${sid}/collect`);
  await saveNumberIfAsked(page);
  await chooseEvent(page, event);
  await tickEverything(page);
  await page.getByRole("button", { name: "Confirm and fetch" }).click();
  await openIfInterrupted(page);

  await expect(page.getByText(/fetch these from storage/i)).toBeVisible();
  const notFound = page.getByRole("button", { name: /Not found yet/ });
  while ((await notFound.count()) > 0) await notFound.first().click();

  await page.getByRole("button", { name: "All found — hand over" }).click();
  await page.getByRole("button", { name: "Yes, handed over" }).click();
  await expect(page).toHaveURL("/");
}

/** Takes everything back from one person and shelves it. Ends on the desk. */
export async function returnEverything(page: Page, sid: string): Promise<void> {
  await page.goto(`/person/${sid}/return`);
  const allBack = page.getByRole("button", { name: /^All back$/ });
  // `.all()` does not wait: let the list render before taking the snapshot.
  await expect(allBack.first()).toBeVisible();
  for (const button of await allBack.all()) await button.click();
  await page.getByRole("button", { name: /^Take back \d+ units?$/ }).click();
  await openIfInterrupted(page);

  await expect(page.getByText(/put these back/i)).toBeVisible();
  const stops = page.locator("main li > button");
  await expect(stops.first()).toBeVisible();
  for (const stop of await stops.all()) await stop.click();
  await page.getByRole("button", { name: "All shelved — done" }).click();
  await expect(page).toHaveURL("/");
}
