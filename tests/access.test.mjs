// Cleaner hours, Pacific job day, and invoice draft helpers. Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Access = require("../js/access.js");

test("Pacific job day uses America/Vancouver", () => {
  // 2026-12-31 07:30 UTC is still 2026-12-30 in Pacific winter time.
  assert.equal(Access.pacificYmd(new Date("2026-12-31T07:30:00Z")), "2026-12-30");
  assert.equal(Access.pacificYmd(new Date("2026-12-31T08:30:00Z")), "2026-12-31");
  // 2026-07-01 06:30 UTC is still 2026-06-30 in Pacific summer time.
  assert.equal(Access.pacificYmd(new Date("2026-07-01T06:30:00Z")), "2026-06-30");
  assert.equal(Access.pacificYmd(new Date("2026-07-01T07:30:00Z")), "2026-07-01");
});

test("code window covers the Pacific job day and stays closed at noon the day before and after", () => {
  const day = "2026-06-15";
  assert.equal(Access.grantOpenAt(day, new Date("2026-06-14T19:00:00Z")), false); // noon PDT the day before
  assert.equal(Access.grantOpenAt(day, new Date("2026-06-15T19:00:00Z")), true); // noon PDT on the job day
  assert.equal(Access.grantOpenAt(day, new Date("2026-06-16T19:00:00Z")), false); // noon PDT the day after
  assert.equal(Access.grantOpenAt("2026-12-15", new Date("2026-12-14T20:00:00Z")), false); // noon PST the day before
  assert.equal(Access.grantOpenAt("2026-12-15", new Date("2026-12-15T20:00:00Z")), true);
  assert.equal(Access.grantOpenAt("2026-12-15", new Date("2026-12-16T20:00:00Z")), false);
});

test("logged hours are clock out minus clock in, in half-hour blocks with a 10 minute grace", () => {
  const hours = Access.loggedHours("2026-12-31T17:00:00.000Z", "2026-12-31T19:20:00.000Z");
  assert.equal(Math.round(hours * 100) / 100, 2.33);
  assert.equal(Access.HALF_HOUR_GRACE_MINUTES, 10);
  const start = "2026-12-31T17:00:00.000Z";
  const at = minutes => new Date(Date.parse(start) + minutes * 60000).toISOString();
  assert.equal(Access.paidHours({ start, end: at(120) }), 2);
  assert.equal(Access.paidHours({ start, end: at(129) }), 2);
  assert.equal(Access.paidHours({ start, end: at(130) }), 2.5);
  assert.equal(Access.paidHours({ start, end: at(150) }), 2.5);
  assert.equal(Access.paidHours({ start, end: at(159) }), 2.5);
  assert.equal(Access.paidHours({ start, end: at(160) }), 3);
  assert.equal(Access.paidHours({ start, end: at(5) }), 0);
  assert.equal(Access.paidHours({ start, end: at(10) }), 0.5);
  assert.equal(Access.roundHalfHour(2), 2);
  assert.equal(Access.roundHalfHour(2 + 9 / 60), 2);
  assert.equal(Access.roundHalfHour(2 + 10 / 60), 2.5);
  assert.equal(Access.roundHalfHour(2.5), 2.5);
  assert.equal(Access.roundHalfHour(2.5 + 9 / 60), 2.5);
  assert.equal(Access.roundHalfHour(2.5 + 10 / 60), 3);
  assert.equal(Access.roundHalfHour(5 / 60), 0);
  assert.equal(Access.roundHalfHour(10 / 60), 0.5);
});

test("a running job clock is computed from the saved start", () => {
  const log = {
    start: "2026-12-31T17:00:00.000Z",
    end: "",
    breakMinutes: 10,
    breakStartedAt: "2026-12-31T18:00:00.000Z",
  };
  const now = new Date("2026-12-31T18:05:00.000Z");
  assert.equal(Access.clockOpen(log), true);
  assert.equal(Access.workedMs(log, now), 65 * 60 * 1000);
  assert.equal(Access.formatClock(Access.workedMs(log, now)), "01:05:00");
  assert.equal(Access.formatClock(3 * 3600000 + 5 * 60000 + 7 * 1000), "03:05:07");
});

test("worked hours at clock out are clock out minus clock in, in half-hour blocks", () => {
  const log = {
    start: "2026-12-31T17:00:00.000Z",
    end: "2026-12-31T19:20:00.000Z",
    breakMinutes: 15,
    workedHours: 2,
  };
  assert.equal(Access.paidHours(log), 2.5);
  assert.equal(Access.paidHours({ start: log.start, end: "" }), 0);
});

test("estimate defaults from duration, then a linked quote, and formats as aim time", () => {
  assert.equal(Access.estimateMinutes({ duration: 2 }), 120);
  assert.equal(Access.estimateMinutes({ duration: 2, estimatedMinutes: 210 }), 210);
  assert.equal(Access.estimateMinutes({ duration: 2 }, 3.5), 210);
  assert.equal(Access.estimateMinutes({ duration: 2, estimatedMinutes: 90 }, 3.5), 90);
  assert.equal(Access.aimLabel(210), "3 h 30 min");
  assert.equal(Access.aimLabel(180), "3 h");
  assert.equal(Access.aimLabel(45), "45 min");
  assert.equal(Access.quarterMinutes(3, 30), 210);
  assert.equal(Access.quarterMinutes(3, 20), 195);
});

test("clock against the estimate shows time left, then the last 15 minutes, then over", () => {
  const early = Access.estimateProgress(60 * 60 * 1000, 120);
  assert.equal(early.tone, "ok");
  assert.equal(early.label, "60 min left");
  assert.equal(early.percent, 50);
  const soon = Access.estimateProgress(110 * 60 * 1000, 120);
  assert.equal(soon.tone, "soon");
  assert.equal(soon.label, "10 min left");
  const over = Access.estimateProgress(135 * 60 * 1000, 120);
  assert.equal(over.tone, "over");
  assert.equal(over.label, "Over by 15 min");
  assert.equal(over.percent, 100);
});

test("owner hours compare estimate and actual in minutes", () => {
  const diff = Access.estimateDiff(120, 2.5);
  assert.equal(diff.estimateLabel, "2 h");
  assert.equal(diff.actualLabel, "2 h 30 min");
  assert.equal(diff.diffLabel, "30 min over");
  assert.equal(Access.estimateDiff(180, 2.5).diffLabel, "30 min under");
});

test("a grant copies codes and the assigned cleaners, and nothing about money", () => {
  const grant = Access.grantPayload({
    id: "j1",
    clientId: "c1",
    date: "2026-12-31",
    staff: ["maria"],
    price: 150,
  }, {
    doorCode: "4521",
    alarmCode: "9988",
    alarmNotes: "Front panel",
    keyLocation: "",
    lockbox: "12",
    gateCode: "",
    otherNotes: "",
  });
  assert.equal(grant.doorCode, "4521");
  assert.deepEqual(grant.employeeIds, ["maria"]);
  assert.equal(grant.date, "2026-12-31");
  assert.equal(grant.price, undefined);
  assert.equal(JSON.stringify(grant).includes("150"), false);
});

test("hours export leaves out codes and money", () => {
  const csv = Access.hoursCsv([{
    date: "2026-12-31",
    cleanerName: "Maria",
    clientName: "Pat Example",
    service: "Regular clean",
    start: "9:00 am",
    finish: "11:15 am",
    hours: 2.25,
    edited: true,
    doorCode: "4521",
    price: 150,
  }]);
  assert.match(csv, /Maria/);
  assert.match(csv, /Edited/);
  assert.equal(csv.includes("4521"), false);
  assert.equal(csv.includes("150"), false);
  assert.equal(csv.toLowerCase().includes("door"), false);
  assert.equal(csv.toLowerCase().includes("break"), false);
});

test("invoice draft from a finished job uses the counted hours and stays a draft", () => {
  const draft = Access.invoiceDraftFromJob({
    job: {
      id: "j1",
      date: "2026-12-31",
      service: "Deep clean",
      timeLog: { start: "2026-12-31T17:00:00.000Z", end: "2026-12-31T19:20:00.000Z" },
    },
    customer: { id: "bc1", name: "Pat Example", email: "pat.example@example.com", phone: "555-0101" },
    hours: 2,
    rateCents: 5000,
    today: "2026-12-31",
  });
  assert.equal(draft.status, "draft");
  assert.equal(draft.services[0], "Deep clean");
  assert.equal(draft.lines[0].qty, 2);
  assert.equal(draft.lines[0].rateCents, 5000);
  assert.equal(draft.totalCents, 10000);
  assert.equal(draft.jobId, "j1");
  assert.equal(JSON.stringify(draft).includes("door"), false);
});
