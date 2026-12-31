// Quote and invoice document helpers. Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const M = require("../js/billing/money.js");
const D = require("../js/billing/docs.js");

const settings = {
  businessName: "Kristally Klean",
  phone: "604-928-5845",
  email: "krista0509@hotmail.com",
  locationLine: "Langley, BC",
  paymentInstructions: "Please pay by e-transfer to krista0509@hotmail.com, or by cash or cheque.",
  defaultTerms: "Due on receipt",
  quoteExpiryDays: 30,
  taxEnabled: false,
  taxName: "GST",
  taxRateBps: 500,
  logoPath: "favicon.svg",
  brandColors: { accent: "#1d6b45", lemon: "#f3e2a8", bg: "#f4efe6" },
};

test("line from a service copies name and taxable flag at creation", () => {
  const line = D.lineFromService({ id: "deep", name: "Deep clean", taxable: true }, 2.5, 5000);
  assert.equal(line.serviceId, "deep");
  assert.equal(line.description, "Deep clean");
  assert.equal(line.taxable, true);
  assert.equal(line.qty, 2.5);
  assert.equal(line.rateCents, 5000);
  const later = { id: "deep", name: "Deep clean plus", taxable: false };
  assert.equal(line.description, "Deep clean");
  assert.equal(line.taxable, true);
  assert.notEqual(later.name, line.description);
});

test("priced lines use the shared money helper, including 2.33 hours at $47.50", () => {
  const lines = D.priceLines([
    { description: "Regular / standard clean", qty: 2.33, rateCents: 4750, taxable: false },
    { description: "Windows", qty: 1.5, rateCents: 4000, taxable: true },
  ], M);
  assert.equal(lines[0].amountCents, 11068);
  assert.equal(lines[1].amountCents, 6000);
  const off = D.totalsFor(lines, { enabled: false, name: "GST", rateBps: 500 }, M);
  assert.equal(off.taxCents, 0);
  assert.equal(off.totalCents, 17068);
  const on = D.totalsFor(lines, { enabled: true, name: "GST", rateBps: 500 }, M);
  assert.equal(on.taxableSubtotalCents, 6000);
  assert.equal(on.taxCents, 300);
  assert.equal(on.totalCents, 17368);
});

test("a sent quote past its expiry date displays as Expired", () => {
  const quote = { status: "sent", expiryDate: "2026-01-10" };
  assert.equal(D.displayQuoteStatus(quote, "2026-01-11"), "expired");
  assert.equal(D.displayQuoteStatus(quote, "2026-01-10"), "sent");
  assert.equal(D.displayQuoteStatus({ status: "accepted", expiryDate: "2026-01-01" }, "2026-02-01"), "accepted");
  assert.equal(D.displayQuoteStatus({ status: "declined", expiryDate: "2026-01-01" }, "2026-02-01"), "declined");
});

test("home totals count outstanding invoices, quotes awaiting reply, and drafts", () => {
  const quotes = [
    { status: "draft", totalCents: 1000 },
    { status: "sent", expiryDate: "2026-12-31", totalCents: 2500 },
    { status: "sent", expiryDate: "2026-01-01", totalCents: 9000 },
    { status: "accepted", totalCents: 4000 },
  ];
  const invoices = [
    { status: "draft", totalCents: 3000, amountPaidCents: 0 },
    { status: "sent", totalCents: 8000, amountPaidCents: 0 },
    { status: "void", totalCents: 7000, amountPaidCents: 0 },
  ];
  const t = D.homeTotals(quotes, invoices, "2026-06-01");
  assert.equal(t.outstandingCents, 8000);
  assert.equal(t.awaitingReplyCents, 2500);
  assert.equal(t.draftCents, 4000);
  assert.equal(t.draftCount, 2);
});

test("marking sent builds a snapshot and locks later service edits out of the document", () => {
  const doc = {
    kind: "quote",
    number: "Q-1001",
    status: "draft",
    customerName: "Pat Example",
    serviceAddress: { label: "Home", line1: "100 Fake Street", line2: "", city: "Langley" },
    lines: [{ description: "Deep clean", qty: 2, rateCents: 5000, taxable: false, amountCents: 10000 }],
    notes: "Side door.",
    expiryDate: "2026-02-01",
    issueDate: "2026-01-02",
    cleanType: "moveout",
    cleanLevel: "deep",
  };
  const snap = D.buildSnapshot(doc, settings, M);
  assert.equal(snap.business.businessName, "Kristally Klean");
  assert.equal(snap.business.locationLine, "Langley, BC");
  assert.equal(snap.business.email, "krista0509@hotmail.com");
  assert.equal(snap.business.streetAddress, undefined);
  assert.equal(snap.customer.name, "Pat Example");
  assert.equal(snap.lines[0].description, "Deep clean");
  assert.equal(snap.tax.enabled, false);
  assert.equal(snap.totals.totalCents, 10000);
  assert.equal(snap.paymentInstructions.includes("krista0509@hotmail.com"), true);
  assert.equal(snap.cleanType, "moveout");
  assert.equal(snap.cleanLevel, "deep");
  assert.equal(D.cleanListLabel(doc), "Move-out, Deep");
});

test("missing clean choices fall back to home and standard, and bad values are not kept", () => {
  assert.equal(D.normalizeCleanType(undefined), "home");
  assert.equal(D.normalizeCleanLevel("deep"), "deep");
  assert.equal(D.normalizeCleanType("garage"), "home");
  assert.equal(D.cleanTypeLabel("office"), "Office cleaning");
  assert.equal(D.cleanLevelLabel("standard"), "Standard clean");
  const fallback = D.buildSnapshot({ kind: "quote", lines: [] }, {}, M);
  assert.equal(fallback.business.email, "krista0509@hotmail.com");
  assert.equal(fallback.paymentInstructions.includes("krista0509@hotmail.com"), true);
  assert.equal(fallback.cleanType, "home");
  assert.equal(fallback.cleanLevel, "standard");
});

test("invoice from an accepted quote copies lines and starts as one draft", () => {
  const quote = {
    id: "q1",
    number: "Q-1001",
    status: "accepted",
    customerId: "fake-pat",
    customerName: "Pat Example",
    customerEmail: "pat.example@example.com",
    customerPhone: "555-0101",
    serviceAddress: { label: "Home", line1: "100 Fake Street", line2: "", city: "Langley" },
    lines: [{ description: "Deep clean", qty: 2.5, rateCents: 5000, taxable: false, amountCents: 12500, serviceId: "deep" }],
    notes: "",
    taxEnabled: false,
    taxName: "GST",
    taxRateBps: 500,
    cleanType: "office",
    cleanLevel: "deep",
  };
  const inv = D.invoiceFromQuote(quote, settings, "2026-03-04", M);
  assert.equal(inv.status, "draft");
  assert.equal(inv.quoteId, "q1");
  assert.equal(inv.issueDate, "2026-03-04");
  assert.equal(inv.dueDate, "2026-03-04");
  assert.equal(inv.terms, "Due on receipt");
  assert.equal(inv.amountPaidCents, 0);
  assert.equal(inv.lines[0].qty, 2.5);
  assert.equal(inv.totalCents, 12500);
  assert.equal(inv.cleanType, "office");
  assert.equal(inv.cleanLevel, "deep");
});

test("a public quote link keeps only the customer-safe snapshot", () => {
  const link = D.publicQuoteLink({
    id: "q1",
    number: "Q-1001",
    issueDate: "2026-03-01",
    expiryDate: "2026-03-31",
    customerName: "Pat Example",
    customerPhone: "555-0101",
    customerEmail: "pat.example@example.com",
    serviceAddress: { label: "Home", line1: "100 Fake Street", city: "Langley" },
    cleanType: "moveout",
    cleanLevel: "deep",
    lines: [{ qty: 2.33, rateCents: 4750 }],
    totalCents: 11068,
    notes: "Please use the side gate.",
  }, () => false);
  assert.equal(link.customerFirstName, "Pat");
  assert.equal(link.email, "krista0509@hotmail.com");
  assert.equal(link.locationLine, "Langley, BC");
  assert.equal(link.hours, 2.33);
  assert.equal(link.rateCents, 4750);
  assert.equal(link.totalCents, 11068);
  assert.equal(link.notes, "Please use the side gate.");
  assert.equal(link.customerPhone, undefined);
  assert.equal(link.customerEmail, undefined);
  assert.equal(link.serviceAddress, undefined);
  assert.equal(link.customerName, undefined);
  const blocked = D.publicQuoteLink({ customerName: "Pat Example", notes: "Door code 4521", lines: [] }, text => /door code/i.test(text));
  assert.equal(blocked.notes, "");
  const fromLine = D.publicQuoteLink({
    customerName: "Pat Example",
    lines: [{ qty: 2.33, rateCents: 4750 }],
  }, () => false);
  assert.equal(fromLine.totalCents, 11068);
});

test("document numbers use Q-1001 and INV-1001", () => {
  assert.equal(D.formatNumber("quotes", 1001), "Q-1001");
  assert.equal(D.formatNumber("invoices", 1001), "INV-1001");
});

test("one job line is priced once, including 2.33 hours at $47.50", () => {
  const doc = {
    cleanType: "moveout",
    cleanLevel: "deep",
    lines: [{ description: "old", qty: 2.33, rateCents: 4750, taxable: false }],
  };
  D.syncJobLine(doc);
  assert.equal(doc.lines.length, 1);
  assert.equal(doc.lines[0].description, "Move-out clean, Deep clean");
  const priced = D.priceLines(doc.lines, M);
  assert.equal(priced[0].amountCents, 11068);
  assert.equal(M.formatCad(priced[0].amountCents), "$110.68");
  const totals = D.totalsFor(priced, { enabled: false, name: "GST", rateBps: 500 }, M);
  assert.equal(totals.totalCents, 11068);
  doc.cleanType = "home";
  doc.cleanLevel = "standard";
  D.syncJobLine(doc);
  assert.equal(doc.lines[0].description, "Home cleaning, Standard clean");
  assert.equal(doc.lines[0].qty, 2.33);
  assert.equal(doc.lines[0].rateCents, 4750);
});

test("accepted quote copies type, level, hours, and rate into one invoice line", () => {
  const quote = {
    id: "q1",
    number: "Q-1001",
    status: "accepted",
    customerId: "fake-pat",
    customerName: "Pat Example",
    cleanType: "moveout",
    cleanLevel: "deep",
    lines: [{ description: "Move-out clean, Deep clean", qty: 2.33, rateCents: 4750, taxable: false, amountCents: 11068 }],
    taxEnabled: false,
    taxName: "GST",
    taxRateBps: 500,
  };
  const inv = D.invoiceFromQuote(quote, settings, "2026-03-04", M);
  assert.equal(inv.lines.length, 1);
  assert.equal(inv.cleanType, "moveout");
  assert.equal(inv.cleanLevel, "deep");
  assert.equal(inv.lines[0].qty, 2.33);
  assert.equal(inv.lines[0].rateCents, 4750);
  assert.equal(inv.lines[0].description, "Move-out clean, Deep clean");
  assert.equal(inv.totalCents, 11068);
});
