// Billing backup helpers. Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const Backup = require("../js/billing/backup.js");

test("backup filename includes the date", () => {
  assert.equal(Backup.filename("2026-12-31"), "kristally-klean-billing-backup-2026-12-31.json");
});

test("a backup is due when none exists or the last one is 30 days old", () => {
  assert.equal(Backup.isDue("", "2026-12-31"), true);
  assert.equal(Backup.isDue(null, "2026-12-31"), true);
  assert.equal(Backup.isDue("2026-12-02", "2026-12-31"), false);
  assert.equal(Backup.isDue("2026-12-01", "2026-12-31"), true);
  assert.equal(Backup.isDue("2026-11-01", "2026-12-31"), true);
});

test("backup file holds the billing collections and no door or key fields", () => {
  const file = Backup.buildBackup({
    exportedAt: "2026-12-31T12:00:00.000Z",
    settings: { businessName: "Kristally Klean", lastBackupAt: "2026-12-01" },
    customers: [{ id: "c1", name: "Pat Example", phone: "555-0101" }],
    services: [{ id: "regular", name: "Regular clean" }],
    quotes: [{ id: "q1", number: "Q-1001" }],
    invoices: [{ id: "i1", number: "INV-1001" }],
    payments: [{ id: "p1", amountCents: 4000 }],
    recurring: [{ id: "r1", frequency: "weekly" }],
    quoteLinks: [{ id: "a".repeat(64), customerFirstName: "Pat" }],
    counters: [{ id: "quotes", next: 1002 }],
  });
  assert.equal(file.exportedAt, "2026-12-31T12:00:00.000Z");
  assert.equal(file.settings.businessName, "Kristally Klean");
  assert.equal(file.customers[0].name, "Pat Example");
  assert.equal(file.services[0].name, "Regular clean");
  assert.equal(file.quotes[0].number, "Q-1001");
  assert.equal(file.invoices[0].number, "INV-1001");
  assert.equal(file.payments[0].amountCents, 4000);
  assert.equal(file.recurring[0].frequency, "weekly");
  assert.equal(file.quoteLinks[0].customerFirstName, "Pat");
  assert.equal(file.counters[0].next, 1002);
  const text = JSON.stringify(file);
  assert.equal(text.includes("doorCode"), false);
  assert.equal(text.includes("alarmCode"), false);
  assert.equal(text.includes("keyLocation"), false);
});

test("the how to guide is plain and covers the launch steps", () => {
  const guide = readFileSync(new URL("../docs/invoices-guide.md", import.meta.url), "utf8");
  assert.equal(guide.includes("\u2014"), false);
  assert.match(guide, /krista0509@hotmail\.com/);
  for (const heading of [
    "Set up services",
    "Add a customer",
    "Make and send a quote",
    "Share the quote link",
    "Turn an accepted quote into an invoice",
    "Send the PDF",
    "Record an e-transfer or cash payment",
    "Overdue",
    "Recurring cleans",
    "Search and export",
    "Backup",
  ]) {
    assert.match(guide, new RegExp(heading));
  }
});
