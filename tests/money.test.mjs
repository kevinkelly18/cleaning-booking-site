// Money helper tests. Whole cents only. Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const M = createRequire(import.meta.url)("../js/billing/money.js");

test("parseCad reads dollar amounts into whole cents", () => {
  assert.equal(M.parseCad("40"), 4000);
  assert.equal(M.parseCad("40.00"), 4000);
  assert.equal(M.parseCad("$45.50"), 4550);
  assert.equal(M.parseCad("  $1,234.56 "), 123456);
  assert.equal(M.parseCad("0.01"), 1);
  assert.equal(M.parseCad(""), null);
  assert.equal(M.parseCad("abc"), null);
  assert.equal(M.parseCad("12.345"), null);
});

test("formatCad prints CAD from whole cents", () => {
  assert.equal(M.formatCad(0), "$0.00");
  assert.equal(M.formatCad(1), "$0.01");
  assert.equal(M.formatCad(4000), "$40.00");
  assert.equal(M.formatCad(123456), "$1,234.56");
  assert.equal(M.formatCad(-250), "-$2.50");
});

test("line total uses hours times rate, rounded to the nearest cent", () => {
  // 1.5 hours at $45.00 = $67.50
  assert.equal(M.lineTotalCents({ hours: 1.5, rateCents: 4500 }), 6750);
  // 1.33 hours at $45.50 = 6051.5 cents, rounds to 6052 (odd-cent case)
  assert.equal(M.lineTotalCents({ hours: 1.33, rateCents: 4550 }), 6052);
  // 0.1 hours at $33.33 = 333.3 cents, rounds to 333
  assert.equal(M.lineTotalCents({ hours: 0.1, rateCents: 3333 }), 333);
});

test("line total uses quantity times rate cents", () => {
  assert.equal(M.lineTotalCents({ qty: 3, rateCents: 1999 }), 5997);
  assert.equal(M.lineTotalCents({ qty: 1.5, rateCents: 1001 }), 1502);
});

test("odd-cent line total rounds half up: 2.33 hours at $47.50", () => {
  // 2.33 * 4750 = 11067.5 cents, rounds to 11068
  assert.equal(M.lineTotalCents({ qty: 2.33, rateCents: 4750 }), 11068);
  assert.equal(M.lineTotalCents({ hours: 2.33, rateCents: 4750 }), 11068);
});

test("tax off leaves the total equal to the subtotal", () => {
  const lines = [
    { amountCents: 10000, taxable: true },
    { amountCents: 2500, taxable: false },
  ];
  const t = M.computeTotals(lines, { enabled: false, rateBps: 500 });
  assert.equal(t.subtotalCents, 12500);
  assert.equal(t.taxableSubtotalCents, 10000);
  assert.equal(t.taxCents, 0);
  assert.equal(t.totalCents, 12500);
});

test("tax is computed on the taxable subtotal and rounded once", () => {
  // 5% of 10001 cents = 500.05, rounds to 500
  const lines = [{ amountCents: 10001, taxable: true }];
  const t = M.computeTotals(lines, { enabled: true, rateBps: 500, name: "GST" });
  assert.equal(t.taxableSubtotalCents, 10001);
  assert.equal(t.taxCents, 500);
  assert.equal(t.totalCents, 10501);
});

test("mixed taxable lines tax only the taxable part", () => {
  const lines = [
    { amountCents: 8000, taxable: true },
    { amountCents: 4000, taxable: false },
    { amountCents: 333, taxable: true },
  ];
  // taxable 8333 * 5% = 416.65, rounds to 417
  const t = M.computeTotals(lines, { enabled: true, rateBps: 500 });
  assert.equal(t.subtotalCents, 12333);
  assert.equal(t.taxableSubtotalCents, 8333);
  assert.equal(t.taxCents, 417);
  assert.equal(t.totalCents, 12750);
});

test("payments update paid amount, balance, and invoice status", () => {
  const partial = M.applyPayments(11068, [4000]);
  assert.equal(partial.amountPaidCents, 4000);
  assert.equal(partial.balanceCents, 7068);
  assert.equal(partial.status, "partly_paid");
  const full = M.applyPayments(11068, [4000, 7068]);
  assert.equal(full.amountPaidCents, 11068);
  assert.equal(full.balanceCents, 0);
  assert.equal(full.status, "paid");
  const none = M.applyPayments(11068, []);
  assert.equal(none.status, "sent");
  assert.equal(none.balanceCents, 11068);
});

test("an overpayment is rejected and a zero payment is rejected", () => {
  assert.throws(() => M.applyPayments(11068, [11069]), /more than the balance/i);
  assert.throws(() => M.applyPayments(11068, [0]), /more than zero/i);
  assert.throws(() => M.applyPayments(11068, [10.5]), /whole cents/i);
});

test("computeTotals is the one shared function for document totals", () => {
  assert.equal(typeof M.computeTotals, "function");
  const again = M.computeTotals(
    [{ amountCents: 199, taxable: true }],
    { enabled: true, rateBps: 500 }
  );
  // 199 * 5% = 9.95, rounds to 10
  assert.equal(again.taxCents, 10);
  assert.equal(again.totalCents, 209);
});
