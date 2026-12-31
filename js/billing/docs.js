/*
 * Quote and invoice document helpers.
 * Screen totals, PDF totals, and later customer pages all use money.js.
 *
 * Numbers are assigned on first save, inside a Firestore transaction, so
 * drafts already have Q-1001 or INV-1001. A failed save does not consume a
 * number because the counter and the document are written together.
 *
 * Changing a service later never rewrites a line. The line copies the
 * service name and taxable flag when the line is created.
 */
(function (root) {
  const QUOTE_STATUSES = ["draft", "sent", "accepted", "declined"];
  const INVOICE_STATUSES = ["draft", "sent", "void", "partly_paid", "paid", "overdue"];
  const CLEAN_TYPES = ["home", "office", "moveout"];
  const CLEAN_LEVELS = ["standard", "deep"];
  const BILLING_EMAIL = "krista0509@hotmail.com";
  const BILLING_PAY = "Please pay by e-transfer to krista0509@hotmail.com, or by cash or cheque.";

  function normalizeCleanType(value) {
    return CLEAN_TYPES.indexOf(value) >= 0 ? value : "home";
  }

  function normalizeCleanLevel(value) {
    return CLEAN_LEVELS.indexOf(value) >= 0 ? value : "standard";
  }

  function cleanTypeLabel(value) {
    const type = normalizeCleanType(value);
    if (type === "office") return "Office cleaning";
    if (type === "moveout") return "Move-out clean";
    return "Home cleaning";
  }

  function cleanLevelLabel(value) {
    return normalizeCleanLevel(value) === "deep" ? "Deep clean" : "Standard clean";
  }

  function cleanServiceName(value) {
    return String(value || "").trim().replace(/\s+/g, " ").slice(0, 60);
  }

  function normalizeServices(list) {
    const out = [];
    const seen = new Set();
    for (const item of Array.isArray(list) ? list : []) {
      const name = cleanServiceName(item);
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(name);
      if (out.length >= 24) break;
    }
    return out;
  }

  function legacyServices(doc) {
    const type = normalizeCleanType(doc && doc.cleanType);
    const level = normalizeCleanLevel(doc && doc.cleanLevel);
    const names = [];
    if (type === "office") names.push("Office clean");
    else if (type === "moveout") names.push("Move-out clean");
    else names.push("Regular clean");
    names.push(level === "deep" ? "Deep clean" : "Standard clean");
    return names;
  }

  function servicesFromDoc(doc) {
    const chosen = normalizeServices(doc && doc.services);
    if (chosen.length) return chosen;
    return legacyServices(doc);
  }

  function servicesLabel(doc) {
    return servicesFromDoc(doc).join(", ");
  }

  function legacyChoiceFromServices(services) {
    const list = normalizeServices(services);
    let cleanType = "home";
    if (list.includes("Move-out clean") || list.includes("Move-in clean")) cleanType = "moveout";
    else if (list.includes("Office clean") || list.includes("Commercial clean")) cleanType = "office";
    const cleanLevel = list.includes("Deep clean") ? "deep" : "standard";
    return { cleanType, cleanLevel };
  }

  function cleanListLabel(doc) {
    return servicesLabel(doc);
  }

  function formatNumber(kind, seq) {
    const prefix = kind === "invoices" ? "INV-" : "Q-";
    return prefix + String(seq);
  }

  function lineFromService(service, qty, rateCents) {
    return {
      serviceId: service && service.id ? service.id : null,
      description: service && service.name ? service.name : "",
      qty: qty == null ? "" : qty,
      rateCents: rateCents == null ? null : rateCents,
      taxable: !!(service && service.taxable),
    };
  }

  function customLine() {
    return { serviceId: null, description: "", qty: "", rateCents: null, taxable: false };
  }

  function jobDescription(docOrType, cleanLevel) {
    if (docOrType && typeof docOrType === "object") return servicesLabel(docOrType);
    return servicesLabel({ cleanType: docOrType, cleanLevel });
  }

  function isLegacyLines(lines) {
    return Array.isArray(lines) && lines.length > 1;
  }

  function jobLine(doc, taxable) {
    const existing = doc && doc.lines && doc.lines[0] ? doc.lines[0] : {};
    return {
      serviceId: null,
      description: servicesLabel(doc),
      qty: existing.qty == null ? "" : existing.qty,
      rateCents: existing.rateCents == null || existing.rateCents === "" ? null : existing.rateCents,
      taxable: taxable == null ? !!existing.taxable : !!taxable,
    };
  }

  function syncJobLine(doc) {
    if (!doc || isLegacyLines(doc.lines)) return doc;
    const line = jobLine(doc);
    doc.lines = [line];
    return doc;
  }

  function priceLines(lines, money) {
    return (lines || []).map(line => {
      const qty = line.qty === "" || line.qty == null ? 0 : Number(line.qty);
      const rateCents = line.rateCents == null || line.rateCents === "" ? 0 : money.parseCad(
        typeof line.rateCents === "number" ? (line.rateCents / 100).toFixed(2) : line.rateCents
      );
      const cents = typeof line.rateCents === "number" ? line.rateCents : (rateCents == null ? 0 : rateCents);
      const amountCents = money.lineTotalCents({ qty, rateCents: cents });
      return { ...line, qty, rateCents: cents, amountCents };
    });
  }

  function totalsFor(lines, tax, money) {
    const priced = (lines || []).map(line => ({
      amountCents: line.amountCents != null ? line.amountCents : money.lineTotalCents(line),
      taxable: !!line.taxable,
    }));
    return money.computeTotals(priced, tax);
  }

  function displayQuoteStatus(quote, today) {
    const status = quote && quote.status ? quote.status : "draft";
    if (status === "accepted" || status === "declined" || status === "draft") return status;
    if (status === "sent" && quote.expiryDate && today && quote.expiryDate < today) return "expired";
    return status;
  }

  function daysBetween(fromYmd, toYmd) {
    const a = String(fromYmd || "").split("-").map(Number);
    const b = String(toYmd || "").split("-").map(Number);
    if (a.length !== 3 || b.length !== 3 || a.some(n => !n) || b.some(n => !n)) return 0;
    const start = Date.UTC(a[0], a[1] - 1, a[2]);
    const end = Date.UTC(b[0], b[1] - 1, b[2]);
    return Math.round((end - start) / 86400000);
  }

  function invoiceSentYmd(invoice) {
    if (!invoice) return "";
    if (invoice.sentDate && /^\d{4}-\d{2}-\d{2}$/.test(invoice.sentDate)) return invoice.sentDate;
    if (invoice.sentAt && typeof invoice.sentAt.toDate === "function") return todayYmd(invoice.sentAt.toDate());
    if (typeof invoice.sentAt === "string" && invoice.sentAt.length >= 10) return invoice.sentAt.slice(0, 10);
    return invoice.issueDate || "";
  }

  function invoiceBalanceCents(invoice) {
    if (!invoice) return 0;
    if (Number.isInteger(invoice.balanceCents)) return Math.max(0, invoice.balanceCents);
    const total = Number(invoice.totalCents) || 0;
    const paid = Number(invoice.amountPaidCents) || 0;
    return Math.max(0, total - paid);
  }

  function displayInvoiceStatus(invoice, today, overdueAfterDays) {
    const status = (invoice && invoice.status) || "draft";
    if (status === "draft" || status === "void" || status === "paid") return status;
    if (invoiceBalanceCents(invoice) <= 0) return status === "partly_paid" ? "paid" : status;
    if (!today) return status;
    const days = overdueAfterDays == null ? 14 : Number(overdueAfterDays);
    const sent = invoiceSentYmd(invoice);
    if (sent && Number.isFinite(days) && daysBetween(sent, today) >= days) return "overdue";
    return status;
  }

  function homeTotals(quotes, invoices, today, opts) {
    const options = opts || {};
    const overdueAfterDays = options.overdueAfterDays == null ? 14 : options.overdueAfterDays;
    let outstandingCents = 0;
    let awaitingReplyCents = 0;
    let draftCents = 0;
    let draftCount = 0;
    let overdueCount = 0;
    let paidThisMonthCents = 0;
    for (const quote of quotes || []) {
      const status = displayQuoteStatus(quote, today);
      const total = Number(quote.totalCents) || 0;
      if (status === "draft") { draftCents += total; draftCount += 1; }
      if (status === "sent") awaitingReplyCents += total;
    }
    for (const invoice of invoices || []) {
      const stored = (invoice && invoice.status) || "draft";
      const shown = displayInvoiceStatus(invoice, today, overdueAfterDays);
      const total = Number(invoice.totalCents) || 0;
      if (stored === "draft") { draftCents += total; draftCount += 1; }
      if (stored === "sent" || stored === "partly_paid" || stored === "overdue") {
        outstandingCents += invoiceBalanceCents(invoice);
      }
      if (shown === "overdue") overdueCount += 1;
    }
    const month = String(today || "").slice(0, 7);
    for (const payment of options.payments || []) {
      if (month && String(payment.date || "").slice(0, 7) === month) {
        paidThisMonthCents += Number(payment.amountCents) || 0;
      }
    }
    return { outstandingCents, awaitingReplyCents, draftCents, draftCount, overdueCount, paidThisMonthCents };
  }

  function amountHaystack(cents) {
    const n = Number(cents) || 0;
    const dollars = (n / 100).toFixed(2);
    return [String(n), dollars, "$" + dollars].join(" ");
  }

  function matchesSearch(doc, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return true;
    const hay = [
      doc && doc.customerName,
      doc && doc.name,
      doc && doc.number,
      servicesLabel(doc),
      amountHaystack(doc && doc.totalCents),
      amountHaystack(doc && doc.balanceCents),
    ].join(" ").toLowerCase();
    return hay.includes(q);
  }

  function csvCell(value) {
    const text = String(value ?? "");
    if (/[",\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
    return text;
  }

  function csvMoney(cents) {
    const n = Number(cents) || 0;
    const sign = n < 0 ? "-" : "";
    const abs = Math.abs(n);
    return sign + Math.floor(abs / 100) + "." + String(abs % 100).padStart(2, "0");
  }

  function inDateRange(ymd, from, to) {
    const day = String(ymd || "");
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  }

  function methodLabel(method) {
    if (method === "cash") return "Cash";
    if (method === "cheque") return "Cheque";
    return "E-transfer";
  }

  function invoicesCsv(invoices, from, to) {
    const header = ["Number", "Date", "Customer name", "Services", "Hours", "Rate", "Total", "Paid", "Balance", "Status"];
    const rows = (invoices || []).filter(inv => inDateRange(inv.issueDate, from, to)).map(inv => {
      const line = inv.lines && inv.lines[0] ? inv.lines[0] : {};
      return [
        inv.number || "",
        inv.issueDate || "",
        inv.customerName || "",
        servicesLabel(inv),
        line.qty == null ? "" : line.qty,
        csvMoney(line.rateCents || 0),
        csvMoney(inv.totalCents || 0),
        csvMoney(inv.amountPaidCents || 0),
        csvMoney(invoiceBalanceCents(inv)),
        inv.status || "",
      ].map(csvCell).join(",");
    });
    return [header.join(","), ...rows].join("\n") + "\n";
  }

  function paymentsCsv(payments, invoices, from, to) {
    const byId = {};
    for (const inv of invoices || []) byId[inv.id] = inv;
    const header = ["Date", "Invoice number", "Customer name", "Method", "Amount"];
    const rows = (payments || []).filter(pay => inDateRange(pay.date, from, to)).map(pay => {
      const inv = byId[pay.invoiceId] || {};
      return [
        pay.date || "",
        pay.invoiceNumber || inv.number || "",
        pay.customerName || inv.customerName || "",
        methodLabel(pay.method),
        csvMoney(pay.amountCents || 0),
      ].map(csvCell).join(",");
    });
    return [header.join(","), ...rows].join("\n") + "\n";
  }

  function businessFromSettings(settings) {
    const s = settings || {};
    return {
      businessName: s.businessName || "Kristally Klean",
      phone: s.phone || "604-928-5845",
      email: s.email || BILLING_EMAIL,
      locationLine: s.locationLine || "Langley, BC",
      logoPath: s.logoPath || "favicon.svg",
      brandColors: s.brandColors || { accent: "#1d6b45", lemon: "#f3e2a8", bg: "#f4efe6" },
    };
  }

  function buildSnapshot(doc, settings, money) {
    const tax = {
      enabled: !!(doc.taxEnabled != null ? doc.taxEnabled : settings && settings.taxEnabled),
      name: doc.taxName || (settings && settings.taxName) || "GST",
      rateBps: doc.taxRateBps != null ? doc.taxRateBps : ((settings && settings.taxRateBps) || 0),
    };
    const lines = priceLines(doc.lines || [], money);
    const totals = totalsFor(lines, tax, money);
    return {
      business: businessFromSettings(settings),
      customer: {
        name: doc.customerName || "",
        phone: doc.customerPhone || "",
        email: doc.customerEmail || "",
      },
      serviceAddress: doc.serviceAddress || null,
      lines,
      notes: doc.notes || "",
      tax,
      totals,
      paymentInstructions: (settings && settings.paymentInstructions) || BILLING_PAY,
      cleanType: normalizeCleanType(doc.cleanType),
      cleanLevel: normalizeCleanLevel(doc.cleanLevel),
      services: servicesFromDoc(doc),
      terms: doc.terms || (settings && settings.defaultTerms) || "Due on receipt",
      number: doc.number || "",
      issueDate: doc.issueDate || "",
      expiryDate: doc.expiryDate || "",
      dueDate: doc.dueDate || "",
      serviceDate: doc.serviceDate || "",
      kind: doc.kind || "quote",
    };
  }

  function invoiceFromQuote(quote, settings, today, money) {
    const tax = {
      enabled: !!quote.taxEnabled,
      name: quote.taxName || "GST",
      rateBps: quote.taxRateBps || 0,
    };
    const services = servicesFromDoc(quote);
    const lines = priceLines(quote.lines || [], money);
    if (!isLegacyLines(lines) && lines[0]) lines[0] = { ...lines[0], description: services.join(", ") };
    const totals = totalsFor(lines, tax, money);
    return {
      kind: "invoice",
      status: "draft",
      quoteId: quote.id || null,
      quoteNumber: quote.number || "",
      customerId: quote.customerId || "",
      customerName: quote.customerName || "",
      customerEmail: quote.customerEmail || "",
      customerPhone: quote.customerPhone || "",
      serviceAddress: quote.serviceAddress || null,
      cleanType: normalizeCleanType(quote.cleanType),
      cleanLevel: normalizeCleanLevel(quote.cleanLevel),
      services,
      lines,
      notes: quote.notes || "",
      issueDate: today,
      dueDate: today,
      serviceDate: quote.serviceDate || today,
      terms: (settings && settings.defaultTerms) || "Due on receipt",
      taxEnabled: tax.enabled,
      taxName: tax.name,
      taxRateBps: tax.rateBps,
      subtotalCents: totals.subtotalCents,
      taxableSubtotalCents: totals.taxableSubtotalCents,
      taxCents: totals.taxCents,
      totalCents: totals.totalCents,
      amountPaidCents: 0,
      balanceCents: totals.totalCents,
    };
  }

  function addDays(ymd, days) {
    const [y, m, d] = String(ymd).split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + Number(days || 0)));
    return dt.toISOString().slice(0, 10);
  }

  function firstName(name) {
    const part = String(name || "").trim().split(/\s+/)[0] || "";
    return part.slice(0, 40);
  }

  function customerNotes(notes, looksLikeSecret) {
    const text = String(notes || "").trim();
    if (!text) return "";
    if (looksLikeSecret && looksLikeSecret(text)) return "";
    return text.slice(0, 500);
  }

  function snapshotTotalCents(quote, hours, rateCents) {
    if (quote && Number.isInteger(quote.totalCents)) return quote.totalCents;
    if (!Number.isFinite(hours) || !Number.isInteger(rateCents)) return 0;
    // Same half-up cent rounding as money.js, used when the open quote has not copied its total yet.
    const scaled = Math.round(hours * 10000);
    return Math.round((scaled * rateCents) / 10000);
  }

  function publicQuoteLink(quote, looksLikeSecret) {
    const line = quote && quote.lines && quote.lines[0] ? quote.lines[0] : {};
    const hours = line.qty === "" || line.qty == null ? 0 : Number(line.qty);
    const rateCents = Number.isInteger(line.rateCents) ? line.rateCents : 0;
    const safeHours = Number.isFinite(hours) ? hours : 0;
    return {
      quoteId: quote.id || "",
      number: quote.number || "",
      issueDate: quote.issueDate || "",
      businessName: "Kristally Klean",
      locationLine: "Langley, BC",
      phone: "604-928-5845",
      email: BILLING_EMAIL,
      customerFirstName: firstName(quote.customerName),
      cleanType: normalizeCleanType(quote.cleanType),
      cleanLevel: normalizeCleanLevel(quote.cleanLevel),
      services: servicesFromDoc(quote),
      hours: safeHours,
      rateCents,
      totalCents: snapshotTotalCents(quote, safeHours, rateCents),
      notes: customerNotes(quote.notes, looksLikeSecret),
      status: "sent",
      expiresOn: quote.expiryDate || "",
    };
  }

  function todayYmd(date) {
    const d = date || new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + day;
  }

  const api = {
    QUOTE_STATUSES,
    INVOICE_STATUSES,
    CLEAN_TYPES,
    CLEAN_LEVELS,
    BILLING_EMAIL,
    BILLING_PAY,
    normalizeCleanType,
    normalizeCleanLevel,
    cleanTypeLabel,
    cleanLevelLabel,
    cleanListLabel,
    cleanServiceName,
    normalizeServices,
    servicesFromDoc,
    servicesLabel,
    legacyChoiceFromServices,
    jobDescription,
    isLegacyLines,
    jobLine,
    syncJobLine,
    formatNumber,
    lineFromService,
    customLine,
    priceLines,
    totalsFor,
    displayQuoteStatus,
    displayInvoiceStatus,
    invoiceBalanceCents,
    invoiceSentYmd,
    homeTotals,
    matchesSearch,
    methodLabel,
    invoicesCsv,
    paymentsCsv,
    buildSnapshot,
    invoiceFromQuote,
    businessFromSettings,
    addDays,
    todayYmd,
    firstName,
    customerNotes,
    publicQuoteLink,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BillingDocs = api;
})(this);
