import { type Page, expect, test } from "@playwright/test";

import {
  chooseEvent,
  collectDay,
  openIfInterrupted,
  returnEverything,
  saveNumberIfAsked,
  signInAs,
  tickEverything,
} from "./helpers";

/**
 * The desk, end to end, against synthetic scenario people (SIDs 99xxx from
 * prisma/seed-scenarios.ts). Each test uses its own person, so the order of
 * the tests does not matter; the database is rebuilt once per run.
 *
 * The service tests prove the rules. These prove the screens drive them.
 */

/**
 * After a successful confirm the page shows the fetch list and then, once the
 * revalidated page lands, the "already open" notice (the known issue below).
 * Either one proves the collection was opened; which one a check sees first
 * is timing, so never assert on just one of them here.
 */
function confirmed(page: Page) {
  return page
    .getByText(/fetch these from storage/i)
    .or(page.getByRole("button", { name: "Open it" }))
    .first();
}

test.describe("check-out", () => {
  test("a box and a costume go out and appear on the still-owed list", async ({ page }) => {
    await signInAs(page, "admin@example.test");

    await collectDay(page, "99003", "Procession Day");

    await page.goto("/owed");
    // One row per thing owed: here the box and the costume.
    const rows = page.getByRole("listitem").filter({ hasText: "SID 99003" });
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: "Box 902" })).toHaveCount(1);
  });

  test("a volunteer cannot serve someone outside their gender scope", async ({ page }) => {
    // 99002 is LADIES; this volunteer serves GENTS only. Out of scope must
    // look exactly like not found (invariant 17).
    await signInAs(page, "volunteer.gents@example.test");
    await page.goto("/person/99002");
    await expect(page.getByRole("heading", { name: "This page is not here" })).toBeVisible();
    await expect(page.getByText("Priya")).toHaveCount(0);
  });

  test("after confirming, the fetch list follows directly (known issue)", async ({ page }) => {
    await signInAs(page, "admin@example.test");
    await page.goto("/person/99008/collect");
    await saveNumberIfAsked(page);
    await chooseEvent(page, "Procession Day");
    await tickEverything(page);
    await expect(page.getByRole("button", { name: "Confirm and fetch" })).toBeEnabled();
    await page.getByRole("button", { name: "Confirm and fetch" }).click();
    // The confirm went through: either screen proves an open collection.
    await expect(confirmed(page)).toBeVisible();

    // Everything above must work. Only what follows is the known issue: the
    // confirm action revalidates the page, which re-renders into the
    // "already open… never finished" notice for the collection the volunteer
    // has only just started. Remove this marker once that is fixed.
    test.fail(true, "Confirm re-renders into the resume notice instead of the fetch list");
    const interrupted = await page
      .getByRole("button", { name: "Open it" })
      .waitFor({ state: "visible", timeout: 10_000 })
      .then(() => true)
      .catch(() => false);
    expect(interrupted).toBe(false);
  });
});

test.describe("check-in and end of day", () => {
  test("a returned box leaves the still-owed list and waits for its count", async ({ page }) => {
    await signInAs(page, "admin@example.test");
    await collectDay(page, "99001", "Procession Day");
    await returnEverything(page, "99001");

    await page.goto("/owed");
    await expect(page.getByRole("listitem").filter({ hasText: "SID 99001" })).toHaveCount(0);

    await page.goto("/eod");
    await expect(page.getByRole("listitem").filter({ hasText: "SID 99001" }).first()).toBeVisible();
  });

  test("an end-of-day checker verifies every returned line", async ({ page }) => {
    await signInAs(page, "admin@example.test");
    await collectDay(page, "99004", "Parade Day");
    await returnEverything(page, "99004");

    await page.getByRole("button", { name: "Sign out" }).click();
    await signInAs(page, "eod@example.test");
    await page.goto("/eod");

    const lines = page.getByRole("listitem").filter({ hasText: "SID 99004" });
    await expect(lines.first()).toBeVisible();
    while ((await lines.count()) > 0) {
      const before = await lines.count();
      await lines.first().getByRole("button", { name: /^All \d+ on the shelf$/ }).click();
      await expect(lines).toHaveCount(before - 1);
    }
  });
});

test.describe("two desks, one box", () => {
  test("only one desk can collect it; the other is told, not fooled", async ({ browser }) => {
    // Two browser contexts are two phones: separate cookies, separate sign-ins.
    const phoneA = await browser.newContext();
    const phoneB = await browser.newContext();
    const deskA = await phoneA.newPage();
    const deskB = await phoneB.newPage();

    await signInAs(deskA, "admin@example.test");
    await signInAs(deskB, "logistics@example.test");

    // Both open the same person's collection before either confirms: stale
    // screens, exactly the race invariant 13a is about.
    await deskA.goto("/person/99006/collect");
    await saveNumberIfAsked(deskA);
    await deskB.goto("/person/99006/collect");

    for (const desk of [deskA, deskB]) {
      await chooseEvent(desk, "Procession Day");
      await tickEverything(desk);
    }

    await deskA.getByRole("button", { name: "Confirm and fetch" }).click();
    await expect(confirmed(deskA)).toBeVisible();

    // Desk B is refused, visibly, and cannot press on. (Today the refusal
    // names stock, "only 0 available", because the stock check runs before
    // the box claim; the outcome is what matters here.)
    await deskB.getByRole("button", { name: "Confirm and fetch" }).click();
    await expect(deskB.locator("main").getByRole("alert")).toContainText(
      /already been collected|available/,
    );
    await expect(deskB.getByText(/fetch these from storage/i)).toHaveCount(0);
    await expect(deskB.getByRole("button", { name: "Confirm and fetch" })).toBeDisabled();

    // Desk A's collection is whole: it hands over, and both boxes are owed once.
    await openIfInterrupted(deskA);
    const notFound = deskA.getByRole("button", { name: /Not found yet/ });
    while ((await notFound.count()) > 0) await notFound.first().click();
    await deskA.getByRole("button", { name: "All found — hand over" }).click();
    await deskA.getByRole("button", { name: "Yes, handed over" }).click();
    await expect(deskA).toHaveURL("/");

    await deskA.goto("/owed");
    const owed = deskA.getByRole("listitem").filter({ hasText: "SID 99006" });
    await expect(owed).toHaveCount(2);
    await expect(owed.filter({ hasText: "Box 905" })).toHaveCount(1);
    await expect(owed.filter({ hasText: "Box 906" })).toHaveCount(1);

    await phoneA.close();
    await phoneB.close();
  });
});
