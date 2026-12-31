// Recurring clean date math and draft planning. Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const R = require("../js/billing/recurring.js");

test("next dates follow weekly, every 2 weeks, every 4 weeks, and monthly", () => {
  assert.equal(R.nextDate("2026-01-05", "weekly"), "2026-01-12");
  assert.equal(R.nextDate("2026-01-05", "biweekly"), "2026-01-19");
  assert.equal(R.nextDate("2026-01-05", "every4weeks"), "2026-02-02");
  assert.equal(R.nextDate("2026-01-31", "monthly"), "2026-02-28");
  assert.equal(R.nextDate("2026-03-31", "monthly"), "2026-04-30");
});

test("due dates catch up missed occurrences and stop at the end date", () => {
  const clean = {
    startDate: "2026-01-01",
    nextDate: "2026-01-01",
    frequency: "weekly",
    endDate: "2026-01-20",
    paused: false,
  };
  assert.deepEqual(R.dueDates(clean, "2026-01-22", 6), ["2026-01-01", "2026-01-08", "2026-01-15"]);
  assert.deepEqual(R.dueDates({ ...clean, paused: true }, "2026-01-22", 6), []);
});

test("catch-up is capped and reports that more dates remain", () => {
  const clean = {
    startDate: "2026-01-01",
    nextDate: "2026-01-01",
    frequency: "weekly",
    paused: false,
  };
  const plan = R.planCatchUp([clean], "2026-03-01", 6);
  assert.equal(plan.dates.length, 6);
  assert.equal(plan.more, true);
  assert.equal(plan.dates[0].date, "2026-01-01");
  assert.equal(plan.dates[5].date, "2026-02-05");
});

test("recurring invoice ids stay the same for the same clean and date", () => {
  assert.equal(R.invoiceId("clean1", "2026-01-08"), "r_clean1_2026-01-08");
  assert.equal(R.invoiceId("clean1", "2026-01-08"), R.invoiceId("clean1", "2026-01-08"));
});

test("a recurring draft copies services, hours, and the one hourly price", () => {
  const draft = R.draftFromClean({
    id: "clean1",
    customerId: "fake-pat",
    customerName: "Pat Example",
    customerEmail: "pat.example@example.com",
    customerPhone: "555-0101",
    services: ["Regular clean", "Blinds"],
    hours: 2.33,
    rateCents: 4750,
    notes: "Side gate.",
  }, "2026-01-08", { taxEnabled: false, taxName: "GST", taxRateBps: 500, defaultTerms: "Due on receipt" });
  assert.equal(draft.status, "draft");
  assert.equal(draft.kind, "invoice");
  assert.deepEqual(draft.services, ["Regular clean", "Blinds"]);
  assert.equal(draft.lines.length, 1);
  assert.equal(draft.lines[0].description, "Regular clean, Blinds");
  assert.equal(draft.lines[0].qty, 2.33);
  assert.equal(draft.lines[0].rateCents, 4750);
  assert.equal(draft.totalCents, 11068);
  assert.equal(draft.serviceDate, "2026-01-08");
  assert.equal(draft.recurringCleanId, "clean1");
  assert.equal(draft.occurrenceDate, "2026-01-08");
});
