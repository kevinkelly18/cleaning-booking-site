/*
 * Default billing settings, services, and document shapes for later stages.
 *
 * Later documents (quotes, invoices) copy customer and service fields at
 * creation time. Changing a service or customer later must never rewrite
 * an existing quote or invoice.
 *
 * Numbering: counters/quotes and counters/invoices hold the next number.
 * Q-1001 and INV-1001 are assigned on first save, in a Firestore transaction
 * that writes the counter and the document together.
 *
 * Roles: members/{uid} with role "owner" now. A future "staff" role can be
 * added on the same documents without changing Stage 1 owner checks.
 */
(function (root) {
  const BRAND = {
    accent: "#1d6b45",
    accentFg: "#ffffff",
    accentSoft: "#e5f2ea",
    lemon: "#f3e2a8",
    bg: "#f4efe6",
    fg: "#1c2822",
    logoPath: "favicon.svg",
  };

  const DEFAULT_SETTINGS = {
    businessName: "Kristally Klean",
    phone: "604-928-5845",
    email: "krista0509@hotmail.com",
    locationLine: "Langley, BC",
    logoPath: BRAND.logoPath,
    brandColors: { ...BRAND },
    paymentInstructions: "Please pay by e-transfer to krista0509@hotmail.com, or by cash or cheque.",
    settingsVersion: 1,
    defaultTerms: "Due on receipt",
    quoteExpiryDays: 30,
    overdueAfterDays: 14,
    taxEnabled: false,
    taxName: "GST",
    taxRateBps: 500,
  };

  // Hourly services. No default rate is stored. The rate is entered on each quote.
  // These older billingServices docs stay in place so existing data is not wiped.
  const DEFAULT_SERVICES = [
    { id: "regular", name: "Regular / standard clean", unit: "per hour", taxable: false, active: true, sortOrder: 1 },
    { id: "deep", name: "Deep clean", unit: "per hour", taxable: false, active: true, sortOrder: 2 },
    { id: "move", name: "Move-in / move-out clean", unit: "per hour", taxable: false, active: true, sortOrder: 3 },
    { id: "office", name: "Office / commercial clean", unit: "per hour", taxable: false, active: true, sortOrder: 4 },
    { id: "windows", name: "Windows", unit: "per hour", taxable: false, active: true, sortOrder: 5 },
  ];

  // Offered clean types. Checked means offered. Price stays hours times the hourly rate.
  const DEFAULT_SERVICE_TYPES = [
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
  ];

  function cleanServiceName(value) {
    return String(value || "").trim().replace(/\s+/g, " ").slice(0, 60);
  }

  function defaultServiceCatalog() {
    return DEFAULT_SERVICE_TYPES.map(name => ({ name, offered: true, custom: false }));
  }

  function mergeServiceCatalog(existing) {
    const defaults = defaultServiceCatalog();
    if (!Array.isArray(existing) || !existing.length) return defaults;
    const seen = new Set();
    const kept = [];
    for (const item of existing) {
      const raw = cleanServiceName(item && item.name);
      if (!raw) continue;
      const key = raw.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const preset = DEFAULT_SERVICE_TYPES.find(name => name.toLowerCase() === key);
      kept.push({
        name: preset || raw,
        offered: item.offered !== false,
        custom: preset ? false : true,
      });
    }
    for (const item of defaults) {
      if (!seen.has(item.name.toLowerCase())) kept.push(item);
    }
    return kept;
  }

  const RATE_HINT = "$40 to $60 per hour";

  function emptyAddress() {
    return { label: "Home", line1: "", line2: "", city: "Langley" };
  }

  function emptyCustomer() {
    return {
      name: "",
      phone: "",
      email: "",
      serviceAddresses: [emptyAddress()],
      billingAddress: null,
      notes: "",
      archived: false,
    };
  }

  const api = {
    BRAND,
    DEFAULT_SETTINGS,
    DEFAULT_SERVICES,
    DEFAULT_SERVICE_TYPES,
    RATE_HINT,
    emptyAddress,
    emptyCustomer,
    cleanServiceName,
    defaultServiceCatalog,
    mergeServiceCatalog,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BillingDefaults = api;
})(this);
