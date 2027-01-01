/*
 * Client access codes, day-of grants, and logged job hours.
 *
 * Codes live in clientAccess/{clientId}. Cleaners never read that collection.
 * The owner app copies codes onto accessGrants/{jobId} for assigned jobs.
 * Rules open a grant only on the job day in Pacific time, with a few hours
 * of tolerance around midnight so daylight saving does not lock a cleaner out.
 *
 * Window, in UTC, for job date D:
 *   opens  at 04:00 UTC on D  (3 hours before the earlier Pacific midnight)
 *   closes at 11:00 UTC on D+1 (3 hours after the later Pacific midnight)
 * A cleaner cannot read codes at noon the day before or noon the day after.
 */
(function (root) {
  const ACCESS_FIELDS = ["doorCode", "alarmCode", "alarmNotes", "keyLocation", "lockbox", "gateCode", "otherNotes"];

  function nthSundayUtc(year, monthIndex, nth, hourUtc) {
    const first = new Date(Date.UTC(year, monthIndex, 1));
    const day = 1 + ((7 - first.getUTCDay()) % 7) + (nth - 1) * 7;
    return Date.UTC(year, monthIndex, day, hourUtc, 0, 0);
  }

  // America/Vancouver: PDT (UTC-7) from the second Sunday in March at 2:00
  // local until the first Sunday in November at 2:00 local. Otherwise PST.
  function pacificOffsetHours(date) {
    const year = date.getUTCFullYear();
    const start = nthSundayUtc(year, 2, 2, 10);
    const end = nthSundayUtc(year, 10, 1, 9);
    const time = date.getTime();
    return time >= start && time < end ? -7 : -8;
  }

  function pacificYmd(date) {
    const when = date || new Date();
    const shifted = new Date(when.getTime() + pacificOffsetHours(when) * 3600000);
    const y = shifted.getUTCFullYear();
    const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
    const d = String(shifted.getUTCDate()).padStart(2, "0");
    return y + "-" + m + "-" + d;
  }

  function utcMidnight(ymd) {
    const parts = String(ymd || "").split("-").map(Number);
    return Date.UTC(parts[0], parts[1] - 1, parts[2]);
  }

  function grantWindow(ymd) {
    const start = utcMidnight(ymd);
    return {
      opens: start + 4 * 3600000,
      closes: start + 24 * 3600000 + 11 * 3600000,
    };
  }

  function grantOpenAt(ymd, now) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd || ""))) return false;
    const window = grantWindow(ymd);
    const time = (now || new Date()).getTime();
    return time >= window.opens && time < window.closes;
  }

  function emptyAccess() {
    const out = {};
    ACCESS_FIELDS.forEach(key => { out[key] = ""; });
    return out;
  }

  function cleanAccess(input) {
    const out = emptyAccess();
    ACCESS_FIELDS.forEach(key => {
      out[key] = String((input && input[key]) || "").trim().slice(0, 200);
    });
    return out;
  }

  function hasCodes(input) {
    const clean = cleanAccess(input);
    return ACCESS_FIELDS.some(key => clean[key]);
  }

  function grantPayload(job, access) {
    return {
      jobId: job.id || "",
      clientId: job.clientId || "",
      employeeIds: (job.staff || []).filter(Boolean).slice(0, 8),
      date: job.date || "",
      ...cleanAccess(access),
      updatedAt: new Date().toISOString(),
    };
  }

  function loggedHours(start, end) {
    if (!start || !end) return 0;
    const ms = Date.parse(end) - Date.parse(start);
    if (!Number.isFinite(ms) || ms < 0) return 0;
    return ms / 3600000;
  }

  // Minutes past a half-hour mark before the next half hour is counted.
  const HALF_HOUR_GRACE_MINUTES = 10;

  function countedHoursFromMs(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return 0;
    const halfMs = 30 * 60 * 1000;
    const graceMs = HALF_HOUR_GRACE_MINUTES * 60 * 1000;
    const blocks = Math.floor(ms / halfMs);
    const past = ms - blocks * halfMs;
    return (past >= graceMs ? blocks + 1 : blocks) / 2;
  }

  function roundHalfHour(hours) {
    return countedHoursFromMs(Math.round((Number(hours) || 0) * 3600000));
  }

  function clockOpen(log) {
    return !!(log && log.start && !log.end);
  }

  function workedMs(log, now) {
    if (!log || !log.start) return 0;
    const start = Date.parse(log.start);
    const end = log.end ? Date.parse(log.end) : (now || new Date()).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
    return end - start;
  }

  function formatClock(ms) {
    const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    const pad = n => String(n).padStart(2, "0");
    return pad(hours) + ":" + pad(minutes) + ":" + pad(seconds);
  }

  function paidHours(log) {
    if (!log || !log.start || !log.end) return 0;
    const ms = Date.parse(log.end) - Date.parse(log.start);
    if (!Number.isFinite(ms) || ms < 0) return 0;
    return countedHoursFromMs(ms);
  }

  function quarterMinutes(hours, minutes) {
    const total = (Number(hours) || 0) * 60 + (Number(minutes) || 0);
    return Math.max(0, Math.round(total / 15) * 15);
  }

  function quoteHours(quote) {
    const lines = quote && Array.isArray(quote.lines) ? quote.lines : [];
    return lines.reduce((sum, line) => sum + (Number(line && line.qty) || 0), 0);
  }

  function estimateMinutes(job, quoteHourCount) {
    if (job && Number(job.estimatedMinutes) > 0) return Math.round(Number(job.estimatedMinutes));
    if (Number(quoteHourCount) > 0) return Math.round(Number(quoteHourCount) * 60);
    return Math.round((Number(job && job.duration) || 0) * 60);
  }

  function aimLabel(minutes) {
    const total = Math.max(0, Math.round(Number(minutes) || 0));
    const hours = Math.floor(total / 60);
    const mins = total % 60;
    if (hours && mins) return hours + " h " + mins + " min";
    if (hours) return hours + " h";
    return mins + " min";
  }

  function estimateProgress(worked, estimate) {
    const estimateMin = Math.max(0, Number(estimate) || 0);
    const workedMin = Math.floor((Number(worked) || 0) / 60000);
    const left = estimateMin - workedMin;
    const percent = estimateMin ? Math.min(100, Math.round(((Number(worked) || 0) / (estimateMin * 60000)) * 100)) : 0;
    if (left < 0) return { tone: "over", label: "Over by " + Math.abs(left) + " min", percent: 100, left };
    if (left <= 15) return { tone: "soon", label: left + " min left", percent, left };
    return { tone: "ok", label: left + " min left", percent, left };
  }

  function estimateDiff(estimate, actualHours) {
    const estimateMin = Math.max(0, Math.round(Number(estimate) || 0));
    const actualMin = Math.max(0, Math.round((Number(actualHours) || 0) * 60));
    const diff = actualMin - estimateMin;
    let diffLabel = "On estimate";
    if (diff > 0) diffLabel = diff + " min over";
    if (diff < 0) diffLabel = Math.abs(diff) + " min under";
    return {
      estimateLabel: aimLabel(estimateMin),
      actualLabel: aimLabel(actualMin),
      diffLabel,
      diffMinutes: diff,
    };
  }

  function csvCell(value) {
    const text = String(value ?? "");
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function hoursCsv(rows) {
    const header = ["Date", "Cleaner", "Client", "Service", "Start", "Finish", "Hours", "Edited"];
    const lines = (rows || []).map(row => [
      row.date || "",
      row.cleanerName || "",
      row.clientName || "",
      row.service || "",
      row.start || "",
      row.finish || "",
      row.hours == null ? "" : row.hours,
      row.edited ? "Edited" : "",
    ].map(csvCell).join(","));
    return [header.join(","), ...lines].join("\n") + "\n";
  }

  function invoiceDraftFromJob(input) {
    const job = input.job || {};
    const customer = input.customer || {};
    const hours = Number(input.hours) || 0;
    const rateCents = Number(input.rateCents) || 0;
    const totalCents = Math.round(hours * rateCents);
    const service = String(job.service || "Regular clean").slice(0, 60) || "Regular clean";
    return {
      kind: "invoice",
      status: "draft",
      customerId: customer.id || "",
      customerName: customer.name || "",
      customerEmail: customer.email || "",
      customerPhone: customer.phone || "",
      serviceAddress: customer.serviceAddress || null,
      services: [service],
      cleanType: "home",
      cleanLevel: "standard",
      lines: [{
        serviceId: null,
        description: service,
        qty: hours,
        rateCents,
        taxable: false,
        amountCents: totalCents,
      }],
      notes: "",
      issueDate: input.today || "",
      dueDate: input.today || "",
      serviceDate: job.date || input.today || "",
      terms: "Due on receipt",
      taxEnabled: false,
      taxName: "GST",
      taxRateBps: 0,
      subtotalCents: totalCents,
      taxableSubtotalCents: 0,
      taxCents: 0,
      totalCents,
      amountPaidCents: 0,
      jobId: job.id || "",
    };
  }

  const api = {
    ACCESS_FIELDS,
    pacificYmd,
    grantWindow,
    grantOpenAt,
    emptyAccess,
    cleanAccess,
    hasCodes,
    grantPayload,
    loggedHours,
    HALF_HOUR_GRACE_MINUTES,
    roundHalfHour,
    clockOpen,
    workedMs,
    formatClock,
    paidHours,
    quarterMinutes,
    quoteHours,
    estimateMinutes,
    aimLabel,
    estimateProgress,
    estimateDiff,
    hoursCsv,
    invoiceDraftFromJob,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CrewAccess = api;
})(this);
