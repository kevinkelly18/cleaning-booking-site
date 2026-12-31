/*
 * Recurring clean dates and draft invoice shapes.
 * Drafts are created when an owner opens the dashboard. Nothing is sent
 * automatically. The same clean and date always use the same invoice id.
 */
(function (root) {
  const Docs = (typeof module !== "undefined" && module.exports)
    ? require("./docs.js")
    : root.BillingDocs;
  const Money = (typeof module !== "undefined" && module.exports)
    ? require("./money.js")
    : root.BillingMoney;

  const FREQUENCIES = ["weekly", "biweekly", "every4weeks", "monthly"];
  const CATCH_UP_CAP = 6;

  function ymdParts(ymd) {
    const [y, m, d] = String(ymd || "").split("-").map(Number);
    return { y, m, d };
  }

  function formatYmd(y, m, d) {
    return y + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0");
  }

  function daysInMonth(y, m) {
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
  }

  function addDays(ymd, days) {
    const { y, m, d } = ymdParts(ymd);
    const dt = new Date(Date.UTC(y, m - 1, d + Number(days || 0)));
    return dt.toISOString().slice(0, 10);
  }

  function addMonths(ymd, months) {
    const { y, m, d } = ymdParts(ymd);
    const total = (y * 12 + (m - 1)) + Number(months || 0);
    const ny = Math.floor(total / 12);
    const nm = (total % 12) + 1;
    const nd = Math.min(d, daysInMonth(ny, nm));
    return formatYmd(ny, nm, nd);
  }

  function nextDate(ymd, frequency) {
    if (frequency === "biweekly") return addDays(ymd, 14);
    if (frequency === "every4weeks") return addDays(ymd, 28);
    if (frequency === "monthly") return addMonths(ymd, 1);
    return addDays(ymd, 7);
  }

  function dueDates(clean, today, limit) {
    if (!clean || clean.paused) return [];
    const cap = limit == null ? CATCH_UP_CAP : Number(limit);
    const start = clean.startDate || "";
    let date = clean.nextDate || start;
    const out = [];
    let guard = 0;
    while (date && today && date <= today && out.length < cap && guard < 400) {
      guard += 1;
      if (clean.endDate && date > clean.endDate) break;
      if (!start || date >= start) out.push(date);
      date = nextDate(date, clean.frequency);
    }
    return out;
  }

  function planCatchUp(cleans, today, limit) {
    const cap = limit == null ? CATCH_UP_CAP : Number(limit);
    const dates = [];
    let more = false;
    for (const clean of cleans || []) {
      const due = dueDates(clean, today, cap + 1);
      for (const date of due) {
        if (dates.length >= cap) {
          more = true;
          break;
        }
        dates.push({ cleanId: clean.id, date });
      }
      if (more) break;
    }
    if (!more) {
      for (const clean of cleans || []) {
        const due = dueDates(clean, today, cap + 1);
        if (due.length && dates.filter(item => item.cleanId === clean.id).length < due.length) {
          more = true;
          break;
        }
      }
    }
    return { dates, more };
  }

  function invoiceId(cleanId, date) {
    return "r_" + String(cleanId || "") + "_" + String(date || "");
  }

  function draftFromClean(clean, date, settings) {
    const services = Docs.servicesFromDoc(clean);
    const hours = Number(clean && clean.hours) || 0;
    const rateCents = Number.isInteger(clean && clean.rateCents) ? clean.rateCents : 0;
    const tax = {
      enabled: !!(settings && settings.taxEnabled),
      name: (settings && settings.taxName) || "GST",
      rateBps: (settings && settings.taxRateBps) || 0,
    };
    const lines = Docs.priceLines([{
      serviceId: null,
      description: services.join(", "),
      qty: hours,
      rateCents,
      taxable: !!tax.enabled,
    }], Money);
    const totals = Docs.totalsFor(lines, tax, Money);
    const choice = Docs.legacyChoiceFromServices(services);
    return {
      kind: "invoice",
      status: "draft",
      customerId: (clean && clean.customerId) || "",
      customerName: (clean && clean.customerName) || "",
      customerEmail: (clean && clean.customerEmail) || "",
      customerPhone: (clean && clean.customerPhone) || "",
      serviceAddress: (clean && clean.serviceAddress) || null,
      services,
      cleanType: choice.cleanType,
      cleanLevel: choice.cleanLevel,
      lines,
      notes: (clean && clean.notes) || "",
      issueDate: date,
      dueDate: date,
      serviceDate: date,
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
      recurringCleanId: (clean && clean.id) || "",
      occurrenceDate: date,
    };
  }

  function frequencyLabel(frequency) {
    if (frequency === "biweekly") return "Every 2 weeks";
    if (frequency === "every4weeks") return "Every 4 weeks";
    if (frequency === "monthly") return "Monthly";
    return "Weekly";
  }

  const api = {
    FREQUENCIES,
    CATCH_UP_CAP,
    nextDate,
    dueDates,
    planCatchUp,
    invoiceId,
    draftFromClean,
    frequencyLabel,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BillingRecurring = api;
})(this);
