import { expect, test } from "@playwright/test";

import {
  chooseEvent,
  collectDay,
  returnEverything,
  saveNumberIfAsked,
  signInAs,
  tickEverything,
} from "./helpers";

/**
 * The desk, end to end, against synthetic scenario people (SIDs 99xxx from
 * prisma/seed/scenarios.ts). Each test uses its own person, so the order of
 * the tests does not matter; the database is rebuilt once per run.
 *
 * The service tests prove the rules. These prove the screens drive them.
 */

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

  test("after confirming, the volunteer stays on the fetch list", async ({ page }) => {
    // Regression test. Confirming revalidates the page, and the re-render
    // used to find the collection just opened and replace the fetch list with
    // the "already open… never finished" notice (fixed by CollectDesk).
    await signInAs(page, "admin@example.test");
    await page.goto("/person/99008/collect");
    await saveNumberIfAsked(page);
    await chooseEvent(page, "Procession Day");
    await tickEverything(page);
    await page.getByRole("button", { name: "Confirm and fetch" }).click();

    await expect(page.getByText(/fetch these from storage/i)).toBeVisible();
    const interrupted = await page
      .getByRole("button", { name: "Open it" })
      .waitFor({ state: "visible", timeout: 5_000 })
      .then(() => true)
      .catch(() => false);
    expect(interrupted).toBe(false);
    await expect(page.getByText(/fetch these from storage/i)).toBeVisible();
  });

  test("a half-finished collection can be cancelled, and the box comes back", async ({ page }) => {
    // The test above leaves 99008's collection open. A volunteer who walks up
    // to it is offered the resume notice; cancelling sends them back to the
    // person, where the costume is due again.
    await signInAs(page, "admin@example.test");
    await page.goto("/person/99008/collect");
    await page.getByRole("button", { name: "Open it" }).click();
    await page.getByRole("button", { name: "Something is missing — cancel this collection" }).click();
    await page.getByLabel("Why is this being cancelled?").fill("Not on the shelf");
    await page.getByRole("button", { name: "Cancel this collection" }).click();

    await expect(page).toHaveURL("/person/99008");
    await expect(page.getByText(/to collect/i)).toBeVisible();
    await expect(page.getByRole("button", { name: "Open it" })).toHaveCount(0);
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

  test("after taking a return, the volunteer stays on the shelving list", async ({ page }) => {
    // Regression test, the return-side twin of the check-out one (ReturnDesk).
    await signInAs(page, "admin@example.test");
    // A box, because the box rows carry "All back" (costumes return item by
    // item). The end-of-day test below then verifies these lines too.
    await collectDay(page, "99004", "Procession Day");

    await page.goto("/person/99004/return");
    const allBack = page.getByRole("button", { name: /^All back$/ });
    await expect(allBack.first()).toBeVisible();
    for (const button of await allBack.all()) await button.click();
    await page.getByRole("button", { name: /^Take back \d+ units?$/ }).click();

    await expect(page.getByText(/put these back/i)).toBeVisible();
    const interrupted = await page
      .getByRole("button", { name: "Open it" })
      .waitFor({ state: "visible", timeout: 5_000 })
      .then(() => true)
      .catch(() => false);
    expect(interrupted).toBe(false);
    await expect(page.getByText(/put these back/i)).toBeVisible();

    // Finish the return: no test leaves unfinished work for the next.
    const stops = page.locator("main li > button");
    for (const stop of await stops.all()) await stop.click();
    await page.getByRole("button", { name: "All shelved — done" }).click();
    await expect(page).toHaveURL("/");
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
    await expect(deskA.getByText(/fetch these from storage/i)).toBeVisible();

    // Desk B is refused, visibly, with the true reason, and cannot press on.
    await deskB.getByRole("button", { name: "Confirm and fetch" }).click();
    await expect(deskB.locator("main").getByRole("alert")).toContainText(
      /Box 90\d has already been collected/,
    );
    await expect(deskB.getByText(/fetch these from storage/i)).toHaveCount(0);
    await expect(deskB.getByRole("button", { name: "Confirm and fetch" })).toBeDisabled();

    // Desk A's collection is whole: it hands over, and both boxes are owed once.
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
