/*
 * Shared money helpers for quotes and invoices (Stage 2 uses these).
 * All amounts are whole cents as integers. Never store dollars as floats.
 *
 * Line total:
 *   hourly: round((round(hours * 100) * rateCents) / 100)
 *   quantity: round(qty * rateCents)
 * Tax is computed once on the taxable subtotal:
 *   round(taxableSubtotalCents * rateBps / 10000)
 */
(function (root) {
  function asInt(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return 0;
    return Math.round(v);
  }

  function parseCad(input) {
    if (input == null) return null;
    let s = String(input).trim();
    if (!s) return null;
    s = s.replace(/[$,\s]/g, "");
    if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
    const neg = s.startsWith("-");
    const [dollars, frac = ""] = s.replace("-", "").split(".");
    const cents = Number(dollars) * 100 + Number((frac + "00").slice(0, 2));
    if (!Number.isInteger(cents)) return null;
    return neg ? -cents : cents;
  }

  function formatCad(cents) {
    const n = asInt(cents);
    const sign = n < 0 ? "-" : "";
    const abs = Math.abs(n);
    const dollars = Math.floor(abs / 100);
    const frac = String(abs % 100).padStart(2, "0");
    const grouped = String(dollars).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return sign + "$" + grouped + "." + frac;
  }

  function lineTotalCents(line) {
    const rate = asInt(line && line.rateCents);
    if (line && line.hours != null && line.hours !== "") {
      const hundredths = Math.round(Number(line.hours) * 100);
      if (!Number.isFinite(hundredths)) return 0;
      return Math.round((hundredths * rate) / 100);
    }
    const qty = Number(line && line.qty);
    if (!Number.isFinite(qty)) return 0;
    return Math.round(qty * rate);
  }

  function computeTotals(lines, tax) {
    const list = Array.isArray(lines) ? lines : [];
    let subtotalCents = 0;
    let taxableSubtotalCents = 0;
    for (const line of list) {
      const amount = asInt(line && line.amountCents);
      subtotalCents += amount;
      if (line && line.taxable) taxableSubtotalCents += amount;
    }
    const enabled = !!(tax && tax.enabled);
    const rateBps = asInt(tax && tax.rateBps);
    const taxCents = enabled ? Math.round((taxableSubtotalCents * rateBps) / 10000) : 0;
    return {
      subtotalCents,
      taxableSubtotalCents,
      taxCents,
      totalCents: subtotalCents + taxCents,
      taxName: (tax && tax.name) || "",
      taxRateBps: rateBps,
      taxEnabled: enabled,
    };
  }

  const api = { parseCad, formatCad, lineTotalCents, computeTotals };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BillingMoney = api;
})(this);
