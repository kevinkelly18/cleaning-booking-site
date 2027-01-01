// Access-code and cleaner-hours rules. Run with: npm test (Firestore emulator).
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, getDocs, collection, setDoc, updateDoc, deleteDoc, query, where, writeBatch } from "firebase/firestore";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test, { before, after, beforeEach } from "node:test";

const Access = createRequire(import.meta.url)("../js/access.js");

let env;
before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-crew",
    firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), host: "127.0.0.1", port: 8080 },
  });
});
after(async () => env?.cleanup());

function shiftYmd(ymd, days) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const today = Access.pacificYmd(new Date());
const yesterday = shiftYmd(today, -1);
const tomorrow = shiftYmd(today, 1);
const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hour: "2-digit", hour12: false }).format(new Date(Date.now() - 8 * 3600000)));
// Away from the documented midnight tolerance, yesterday and tomorrow must stay closed.
const farBefore = hour >= 4 && hour < 21 ? yesterday : shiftYmd(today, -2);
const farAfter = hour >= 4 && hour < 21 ? tomorrow : shiftYmd(today, 2);

const codes = {
  doorCode: "4521",
  alarmCode: "9988",
  alarmNotes: "Front panel",
  keyLocation: "Side gate",
  lockbox: "12",
  gateCode: "3344",
  otherNotes: "",
};

function grant(jobId, clientId, employeeIds, date) {
  return { jobId, clientId, employeeIds, date, ...codes, updatedAt: "2026-12-31T12:00:00.000Z" };
}

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, "staff/owner@example.com"), { role: "owner" });
    await setDoc(doc(db, "staff/helper@example.com"), { role: "staff" });
    await setDoc(doc(db, "staff/cleaner@example.com"), { role: "cleaner", employeeId: "maria" });
    await setDoc(doc(db, "staff/other@example.com"), { role: "cleaner", employeeId: "dev" });
    await setDoc(doc(db, "members/owner-uid"), { role: "owner" });
    await setDoc(doc(db, "clients/c1"), { name: "Pat Example", address: "100 Fake Street" });
    await setDoc(doc(db, "clients/c2"), { name: "Sam Sample", address: "200 Demo Avenue" });
    await setDoc(doc(db, "clientAccess/c1"), { ...codes, updatedAt: "2026-12-31T12:00:00.000Z", updatedBy: "owner@example.com" });
    await setDoc(doc(db, "clientAccess/c2"), { ...codes, doorCode: "1111", updatedAt: "2026-12-31T12:00:00.000Z", updatedBy: "owner@example.com" });
    await setDoc(doc(db, "jobs/today"), { date: today, start: "10:00", duration: 2, estimatedMinutes: 120, status: "scheduled", staff: ["maria"], clientId: "c1" });
    await setDoc(doc(db, "jobs/later"), { date: today, start: "14:00", duration: 2, estimatedMinutes: 120, status: "scheduled", staff: ["maria"], clientId: "c1" });
    await setDoc(doc(db, "shifts/old"), { employeeId: "maria", in: "2026-10-01T13:00:00Z", out: "2026-10-01T16:00:00Z", note: "" });
    await setDoc(doc(db, "jobs/before"), { date: farBefore, start: "10:00", status: "scheduled", staff: ["maria"], clientId: "c1" });
    await setDoc(doc(db, "jobs/after"), { date: farAfter, start: "10:00", status: "scheduled", staff: ["maria"], clientId: "c1" });
    await setDoc(doc(db, "jobs/other"), { date: today, start: "13:00", status: "scheduled", staff: ["dev"], clientId: "c2" });
    await setDoc(doc(db, "accessGrants/today"), grant("today", "c1", ["maria"], today));
    await setDoc(doc(db, "accessGrants/before"), grant("before", "c1", ["maria"], farBefore));
    await setDoc(doc(db, "accessGrants/after"), grant("after", "c1", ["maria"], farAfter));
    await setDoc(doc(db, "accessGrants/other"), grant("other", "c2", ["dev"], today));
    await setDoc(doc(db, "jobMoney/today"), { price: 150, payment: "", paidAt: "" });
    await setDoc(doc(db, "employeePay/maria"), { rate: 20 });
    await setDoc(doc(db, "invoices/inv1"), { status: "draft", number: "INV-1001", totalCents: 10000, subtotalCents: 10000, taxCents: 0, taxableSubtotalCents: 0, amountPaidCents: 0, services: ["Deep clean"] });
    await setDoc(doc(db, "billing/settings"), { businessName: "Kristally Klean" });
  });
});

const user = (email, verified = true) =>
  env.authenticatedContext(email, { email, email_verified: verified }).firestore();

test("owners and office can read and edit client codes", async () => {
  const owner = user("owner@example.com");
  const office = user("helper@example.com");
  await assertSucceeds(getDoc(doc(owner, "clientAccess/c1")));
  await assertSucceeds(getDoc(doc(office, "clientAccess/c1")));
  await assertSucceeds(setDoc(doc(owner, "clientAccess/c1"), { ...codes, doorCode: "0000", updatedAt: "2026-12-31T13:00:00.000Z", updatedBy: "owner@example.com" }));
  await assertSucceeds(getDocs(collection(owner, "accessGrants")));
});

test("a cleaner can read codes only for their job on the job day", async () => {
  const cleaner = user("cleaner@example.com");
  await assertSucceeds(getDoc(doc(cleaner, "accessGrants/today")));
  await assertFails(getDoc(doc(cleaner, "accessGrants/before")));
  await assertFails(getDoc(doc(cleaner, "accessGrants/after")));
  await assertFails(getDoc(doc(cleaner, "accessGrants/other")));
  await assertFails(getDoc(doc(cleaner, "clientAccess/c1")));
  await assertFails(getDoc(doc(cleaner, "clientAccess/c2")));
  await assertFails(getDocs(collection(cleaner, "accessGrants")));
  await assertFails(getDocs(query(collection(cleaner, "accessGrants"), where("clientId", "==", "c1"))));
  await assertFails(setDoc(doc(cleaner, "clientAccess/c1"), { ...codes, doorCode: "hack" }));
  await assertFails(updateDoc(doc(cleaner, "accessGrants/today"), { doorCode: "hack" }));
});

test("another cleaner cannot read the first cleaner's codes", async () => {
  const other = user("other@example.com");
  await assertFails(getDoc(doc(other, "accessGrants/today")));
  await assertSucceeds(getDoc(doc(other, "accessGrants/other")));
});

test("a cleaner cannot read money, and the owner can", async () => {
  const cleaner = user("cleaner@example.com");
  const owner = env.authenticatedContext("owner-uid", { email: "owner@example.com", email_verified: true }).firestore();
  await assertFails(getDoc(doc(cleaner, "jobMoney/today")));
  await assertFails(getDoc(doc(cleaner, "employeePay/maria")));
  await assertFails(getDoc(doc(cleaner, "invoices/inv1")));
  await assertFails(getDoc(doc(cleaner, "billing/settings")));
  await assertFails(getDocs(collection(cleaner, "jobMoney")));
  await assertSucceeds(getDoc(doc(owner, "jobMoney/today")));
  await assertSucceeds(getDoc(doc(owner, "employeePay/maria")));
  await assertSucceeds(getDoc(doc(owner, "invoices/inv1")));
  await assertSucceeds(getDoc(doc(owner, "clientAccess/c1")));
});

function timeLog(patch = {}) {
  return {
    start: "",
    end: "",
    workedHours: 0,
    note: "",
    edited: false,
    updatedAt: "2026-12-31T17:00:00.000Z",
    updatedBy: "cleaner@example.com",
    ...patch,
  };
}

async function clockIn(db, jobId, start) {
  const batch = writeBatch(db);
  batch.update(doc(db, "jobs/" + jobId), { timeLog: timeLog({ start, updatedAt: start }) });
  batch.set(doc(db, "jobClocks/maria"), { jobId, startedAt: start });
  await batch.commit();
}

test("a cleaner can clock in to a job and cannot change the price or the estimate", async () => {
  const cleaner = user("cleaner@example.com");
  await assertSucceeds(clockIn(cleaner, "today", "2026-12-31T17:00:00.000Z"));
  await assertFails(updateDoc(doc(cleaner, "jobs/today"), { price: 1 }));
  await assertFails(updateDoc(doc(cleaner, "jobs/today"), { estimatedMinutes: 30 }));
  await assertFails(updateDoc(doc(cleaner, "jobs/today"), { duration: 1 }));
  const ownJob = await getDoc(doc(cleaner, "jobs/today"));
  if (ownJob.data().price != null || ownJob.data().payment != null) throw new Error("cleaner job still has money");
  await assertFails(updateDoc(doc(cleaner, "jobs/other"), {
    timeLog: timeLog({ start: "2026-12-31T17:00:00.000Z" }),
  }));
});

test("a cleaner can clock in to only one job at a time", async () => {
  const cleaner = user("cleaner@example.com");
  await assertSucceeds(clockIn(cleaner, "today", "2026-12-31T17:00:00.000Z"));
  await assertFails(clockIn(cleaner, "later", "2026-12-31T18:00:00.000Z"));
  await assertFails(updateDoc(doc(cleaner, "jobs/later"), {
    timeLog: timeLog({ start: "2026-12-31T18:00:00.000Z", updatedAt: "2026-12-31T18:00:00.000Z" }),
  }));
});

test("clocking out does not need the edited flag, and break fields are rejected", async () => {
  const cleaner = user("cleaner@example.com");
  await assertSucceeds(clockIn(cleaner, "today", "2026-12-31T17:00:00.000Z"));
  await assertFails(updateDoc(doc(cleaner, "jobs/today"), {
    timeLog: {
      ...timeLog({ start: "2026-12-31T17:00:00.000Z", updatedAt: "2026-12-31T18:00:00.000Z" }),
      breakMinutes: 10,
      breakStartedAt: "2026-12-31T18:00:00.000Z",
    },
  }));
  const batch = writeBatch(cleaner);
  batch.update(doc(cleaner, "jobs/today"), {
    timeLog: timeLog({
      start: "2026-12-31T17:00:00.000Z",
      end: "2026-12-31T19:00:00.000Z",
      workedHours: 2,
      note: "Kitchen first",
      updatedAt: "2026-12-31T19:00:00.000Z",
    }),
  });
  batch.delete(doc(cleaner, "jobClocks/maria"));
  await assertSucceeds(batch.commit());
});

test("changing a logged time must be flagged as edited", async () => {
  const cleaner = user("cleaner@example.com");
  await assertSucceeds(clockIn(cleaner, "today", "2026-12-31T17:00:00.000Z"));
  const close = writeBatch(cleaner);
  close.update(doc(cleaner, "jobs/today"), {
    timeLog: timeLog({
      start: "2026-12-31T17:00:00.000Z",
      end: "2026-12-31T19:00:00.000Z",
      workedHours: 2,
      updatedAt: "2026-12-31T19:00:00.000Z",
    }),
  });
  close.delete(doc(cleaner, "jobClocks/maria"));
  await assertSucceeds(close.commit());
  await assertFails(updateDoc(doc(cleaner, "jobs/today"), {
    timeLog: timeLog({
      start: "2026-12-31T16:30:00.000Z",
      end: "2026-12-31T19:00:00.000Z",
      workedHours: 2.5,
      note: "Forgot to start",
      edited: false,
      updatedAt: "2026-12-31T19:05:00.000Z",
    }),
  }));
  await assertSucceeds(updateDoc(doc(cleaner, "jobs/today"), {
    timeLog: timeLog({
      start: "2026-12-31T16:30:00.000Z",
      end: "2026-12-31T19:00:00.000Z",
      workedHours: 2.5,
      note: "Forgot to start",
      edited: true,
      updatedAt: "2026-12-31T19:05:00.000Z",
    }),
  }));
});

test("old shift records stay readable for the owner, and cleaners cannot use them", async () => {
  const cleaner = user("cleaner@example.com");
  const owner = env.authenticatedContext("owner-uid", { email: "owner@example.com", email_verified: true }).firestore();
  await assertFails(getDoc(doc(cleaner, "shifts/old")));
  await assertFails(setDoc(doc(cleaner, "shifts/new"), { employeeId: "maria", in: "2026-12-31T17:00:00Z", out: null, note: "" }));
  await assertSucceeds(getDoc(doc(owner, "shifts/old")));
});

test("signed-out visitors cannot read codes or grants", async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, "clientAccess/c1")));
  await assertFails(getDoc(doc(db, "accessGrants/today")));
  await assertFails(deleteDoc(doc(db, "accessGrants/today")));
});
