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
  assert.equal(D.cleanListLabel(doc), "Move-out clean, Deep clean");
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

test("an unpaid invoice becomes overdue after the setting number of days", () => {
  const invoice = { status: "sent", issueDate: "2026-12-01", sentDate: "2026-12-01", totalCents: 11068, amountPaidCents: 0, balanceCents: 11068 };
  assert.equal(D.displayInvoiceStatus(invoice, "2026-12-14", 14), "sent");
  assert.equal(D.displayInvoiceStatus(invoice, "2026-12-15", 14), "overdue");
  assert.equal(D.displayInvoiceStatus({ ...invoice, status: "partly_paid", amountPaidCents: 4000, balanceCents: 7068 }, "2026-12-15", 14), "overdue");
  assert.equal(D.displayInvoiceStatus({ ...invoice, status: "paid", amountPaidCents: 11068, balanceCents: 0 }, "2026-12-20", 14), "paid");
  assert.equal(D.displayInvoiceStatus({ ...invoice, status: "void" }, "2026-12-20", 14), "void");
  assert.equal(D.displayInvoiceStatus({ ...invoice, status: "draft" }, "2026-12-20", 14), "draft");
});

test("home summary counts total owed, overdue invoices, and payments this month", () => {
  const invoices = [
    { status: "sent", sentDate: "2026-12-01", issueDate: "2026-12-01", totalCents: 11068, amountPaidCents: 0, balanceCents: 11068 },
    { status: "partly_paid", sentDate: "2026-12-20", issueDate: "2026-12-20", totalCents: 8000, amountPaidCents: 3000, balanceCents: 5000 },
    { status: "paid", sentDate: "2026-12-02", totalCents: 5000, amountPaidCents: 5000, balanceCents: 0 },
    { status: "void", sentDate: "2026-12-01", totalCents: 7000, amountPaidCents: 0, balanceCents: 7000 },
    { status: "draft", totalCents: 3000, amountPaidCents: 0 },
  ];
  const payments = [
    { date: "2026-12-10", amountCents: 3000 },
    { date: "2026-11-30", amountCents: 2000 },
    { date: "2026-12-22", amountCents: 5000 },
  ];
  const t = D.homeTotals([], invoices, "2026-12-31", { overdueAfterDays: 14, payments });
  assert.equal(t.outstandingCents, 16068);
  assert.equal(t.overdueCount, 1);
  assert.equal(t.paidThisMonthCents, 8000);
});

test("list search matches customer name, document number, and amount", () => {
  const invoice = { customerName: "Pat Example", number: "INV-1002", totalCents: 11068, status: "sent" };
  assert.equal(D.matchesSearch(invoice, "pat"), true);
  assert.equal(D.matchesSearch(invoice, "INV-1002"), true);
  assert.equal(D.matchesSearch(invoice, "inv-1002"), true);
  assert.equal(D.matchesSearch(invoice, "110.68"), true);
  assert.equal(D.matchesSearch(invoice, "$110.68"), true);
  assert.equal(D.matchesSearch(invoice, "Sam"), false);
  const quote = { customerName: "Sam Sample", number: "Q-1001", totalCents: 5000 };
  assert.equal(D.matchesSearch(quote, "Q-1001"), true);
  assert.equal(D.matchesSearch({ name: "Riley Demo" }, "riley"), true);
});

test("invoice and payment exports leave out address, phone, and email", () => {
  const invoices = [{
    number: "INV-1002",
    issueDate: "2026-12-02",
    customerName: "Pat Example",
    customerPhone: "555-0101",
    customerEmail: "pat.example@example.com",
    serviceAddress: { line1: "100 Fake Street" },
    cleanType: "moveout",
    cleanLevel: "deep",
    lines: [{ qty: 2.33, rateCents: 4750 }],
    totalCents: 11068,
    amountPaidCents: 4000,
    balanceCents: 7068,
    status: "partly_paid",
  }];
  const payments = [{
    date: "2026-12-10",
    invoiceNumber: "INV-1002",
    customerName: "Pat Example",
    method: "etransfer",
    amountCents: 4000,
    invoiceId: "inv1",
  }];
  const invoiceCsv = D.invoicesCsv(invoices, "2026-12-01", "2026-12-31");
  const paymentCsv = D.paymentsCsv(payments, invoices, "2026-12-01", "2026-12-31");
  assert.match(invoiceCsv, /INV-1002/);
  assert.match(invoiceCsv, /Pat Example/);
  assert.match(invoiceCsv, /Move-out/);
  assert.match(invoiceCsv, /110\.68/);
  assert.match(invoiceCsv, /40\.00/);
  assert.match(invoiceCsv, /70\.68/);
  assert.equal(invoiceCsv.includes("555-0101"), false);
  assert.equal(invoiceCsv.includes("pat.example@example.com"), false);
  assert.equal(invoiceCsv.includes("100 Fake Street"), false);
  assert.match(paymentCsv, /2026-12-10/);
  assert.match(paymentCsv, /INV-1002/);
  assert.match(paymentCsv, /E-transfer/);
  assert.match(paymentCsv, /40\.00/);
  assert.equal(paymentCsv.includes("555-0101"), false);
  assert.equal(D.invoicesCsv(invoices, "2026-12-03", "2026-12-31").includes("INV-1002"), false);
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
  assert.equal(doc.lines[0].description, "Regular clean, Standard clean");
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

const Defaults = require("../js/billing/defaults.js");

test("default offered services are the 16 clean types, all checked, in order", () => {
  assert.deepEqual(Defaults.DEFAULT_SERVICE_TYPES, [
    "Regular clean",
    "Standard clean",
    "Deep clean",
    "Move-out clean",
    "Move-in clean",
    "Office clean",
    "Commercial clean",
    "Post-construction clean",
    "Vacation rental turnover",
    "Spring clean",
    "Windows",
    "Inside fridge",
    "Inside oven",
    "Inside cabinets",
    "Walls and baseboards",
    "Blinds",
  ]);
  const catalog = Defaults.defaultServiceCatalog();
  assert.equal(catalog.length, 16);
  assert.equal(catalog.every(item => item.offered === true && item.custom === false), true);
  assert.deepEqual(catalog.map(item => item.name), Defaults.DEFAULT_SERVICE_TYPES);
});

test("seeding the catalog adds missing defaults and keeps custom or unchecked services", () => {
  const seeded = Defaults.mergeServiceCatalog(null);
  assert.equal(seeded.length, 16);
  assert.equal(seeded.every(item => item.offered), true);

  const existing = [
    { name: "Deep clean", offered: false, custom: false },
    { name: "Garage sweep", offered: true, custom: true },
  ];
  const merged = Defaults.mergeServiceCatalog(existing);
  assert.equal(merged.find(item => item.name === "Deep clean").offered, false);
  assert.equal(merged.find(item => item.name === "Garage sweep").custom, true);
  assert.equal(merged.find(item => item.name === "Regular clean").offered, true);
  assert.equal(merged.filter(item => item.name === "Deep clean").length, 1);
  assert.equal(merged.length, 17);
});

test("chosen services join into one job description and one price", () => {
  const doc = {
    services: ["Deep clean", "Inside oven", "Windows"],
    lines: [{ description: "old", qty: 2.33, rateCents: 4750, taxable: false }],
  };
  D.syncJobLine(doc);
  assert.equal(doc.lines.length, 1);
  assert.equal(doc.lines[0].description, "Deep clean, Inside oven, Windows");
  assert.equal(D.jobDescription(doc), "Deep clean, Inside oven, Windows");
  assert.equal(D.cleanListLabel(doc), "Deep clean, Inside oven, Windows");
  const priced = D.priceLines(doc.lines, M);
  assert.equal(priced[0].amountCents, 11068);
  const totals = D.totalsFor(priced, { enabled: false, name: "GST", rateBps: 500 }, M);
  assert.equal(totals.totalCents, 11068);
});

test("older cleanType and cleanLevel docs map to the new service names", () => {
  assert.deepEqual(D.servicesFromDoc({ cleanType: "home", cleanLevel: "standard" }), ["Regular clean", "Standard clean"]);
  assert.deepEqual(D.servicesFromDoc({ cleanType: "home", cleanLevel: "deep" }), ["Regular clean", "Deep clean"]);
  assert.deepEqual(D.servicesFromDoc({ cleanType: "office", cleanLevel: "standard" }), ["Office clean", "Standard clean"]);
  assert.deepEqual(D.servicesFromDoc({ cleanType: "moveout", cleanLevel: "deep" }), ["Move-out clean", "Deep clean"]);
  assert.equal(D.jobDescription({ cleanType: "moveout", cleanLevel: "deep" }), "Move-out clean, Deep clean");
  assert.equal(D.cleanListLabel({ cleanType: "home", cleanLevel: "standard" }), "Regular clean, Standard clean");
  const locked = {
    status: "sent",
    cleanType: "home",
    cleanLevel: "standard",
    lines: [{ description: "Home cleaning, Standard clean", qty: 2, rateCents: 5000 }],
  };
  assert.equal(locked.lines[0].description, "Home cleaning, Standard clean");
  assert.equal(D.servicesLabel(locked), "Regular clean, Standard clean");
});

test("search, export, snapshot, and public quote link show the chosen services", () => {
  const doc = {
    kind: "quote",
    number: "Q-1008",
    customerName: "Pat Example",
    services: ["Move-out clean", "Inside fridge"],
    lines: [{ qty: 2.33, rateCents: 4750, taxable: false }],
    totalCents: 11068,
    issueDate: "2026-12-02",
    expiryDate: "2026-12-31",
    notes: "",
  };
  assert.equal(D.matchesSearch(doc, "fridge"), true);
  assert.equal(D.matchesSearch(doc, "blinds"), false);
  const csv = D.invoicesCsv([{ ...doc, kind: "invoice", status: "draft", amountPaidCents: 0, balanceCents: 11068 }], "2026-12-01", "2026-12-31");
  assert.match(csv, /Move-out clean, Inside fridge/);
  const snap = D.buildSnapshot(doc, settings, M);
  assert.deepEqual(snap.services, ["Move-out clean", "Inside fridge"]);
  const link = D.publicQuoteLink({ ...doc, id: "q8", customerName: "Pat Example" }, () => false);
  assert.deepEqual(link.services, ["Move-out clean", "Inside fridge"]);
  assert.equal(link.totalCents, 11068);
  const inv = D.invoiceFromQuote({ ...doc, id: "q8", status: "accepted", taxEnabled: false, taxName: "GST", taxRateBps: 500 }, settings, "2026-12-03", M);
  assert.deepEqual(inv.services, ["Move-out clean", "Inside fridge"]);
  assert.equal(inv.lines[0].description, "Move-out clean, Inside fridge");
  assert.equal(inv.totalCents, 11068);
});
