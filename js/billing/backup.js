/*
 * Owner billing backup. One JSON file of the billing collections.
 * Restore is not part of this version.
 */
(function (root) {
  const SECRET_KEYS = ["doorCode", "alarmCode", "keyLocation", "doorCodes", "alarmCodes", "keyLocations", "accessCode", "lockboxCode", "garageCode", "gateCode"];

  function filename(ymd) {
    return "kristally-klean-billing-backup-" + ymd + ".json";
  }

  function parseYmd(value) {
    const text = String(value || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
    const parts = text.split("-").map(Number);
    return Date.UTC(parts[0], parts[1] - 1, parts[2]);
  }

  function isDue(lastBackupAt, today) {
    const last = parseYmd(lastBackupAt);
    const now = parseYmd(today);
    if (last == null || now == null) return true;
    return Math.round((now - last) / 86400000) >= 30;
  }

  function plain(value) {
    if (value && typeof value.toDate === "function") return value.toDate().toISOString();
    if (Array.isArray(value)) return value.map(plain);
    if (value && typeof value === "object") {
      const out = {};
      for (const [key, item] of Object.entries(value)) {
        if (SECRET_KEYS.includes(key)) continue;
        out[key] = plain(item);
      }
      return out;
    }
    return value;
  }

  function buildBackup(data) {
    const src = data || {};
    return {
      exportedAt: src.exportedAt || "",
      settings: plain(src.settings || {}),
      customers: plain(src.customers || []),
      services: plain(src.services || []),
      quotes: plain(src.quotes || []),
      invoices: plain(src.invoices || []),
      payments: plain(src.payments || []),
      recurring: plain(src.recurring || []),
      quoteLinks: plain(src.quoteLinks || []),
      counters: plain(src.counters || []),
    };
  }

  const api = { filename, isDue, buildBackup, plain };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BillingBackup = api;
})(this);
