/*
 * Shared money helpers for quotes and invoices (Stage 2 uses these).
 * All amounts are whole cents as integers. Never store dollars as floats.
 *
 * Line total: round(qty * rateCents), half up to the nearest cent.
 * Hours and quantity use the same rule. 2.33 hours at $47.50 is 11068 cents.
 * Tax is computed once on the taxable subtotal:
 *   round(taxableSubtotalCents * rateBps / 10000)
 * Screen, PDF, and later customer pages all call these functions.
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
    const raw = line && line.qty != null && line.qty !== "" ? line.qty : (line && line.hours);
    const qty = Number(raw);
    if (!Number.isFinite(qty)) return 0;
    // Scale to 4 decimal places so 2.33 does not drift in binary floating point.
    const scaled = Math.round(qty * 10000);
    return Math.round((scaled * rate) / 10000);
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

  function applyPayments(totalCents, amounts) {
    const total = asInt(totalCents);
    let paid = 0;
    for (const raw of amounts || []) {
      if (!Number.isInteger(raw)) throw new Error("Payment must be whole cents");
      if (raw <= 0) throw new Error("Payment must be more than zero");
      paid += raw;
      if (paid > total) throw new Error("That payment is more than the balance due");
    }
    const balanceCents = total - paid;
    const status = paid === 0 ? "sent" : (balanceCents === 0 ? "paid" : "partly_paid");
    return { amountPaidCents: paid, balanceCents, status };
  }

  const api = { parseCad, formatCad, lineTotalCents, computeTotals, applyPayments };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BillingMoney = api;
})(this);
