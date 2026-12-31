// Billing security-rule tests. Run with: npm test (Firestore emulator).
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, getDocs, collection, setDoc, deleteDoc, updateDoc, serverTimestamp } from "firebase/firestore";
import { readFileSync } from "node:fs";
import test, { before, after, beforeEach } from "node:test";

let env;
before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-crew",
    firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), host: "127.0.0.1", port: 8080 },
  });
});
after(async () => env?.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, "staff/owner@example.com"), { role: "owner" });
    await setDoc(doc(db, "staff/helper@example.com"), { role: "staff" });
    await setDoc(doc(db, "staff/cleaner@example.com"), { role: "cleaner", employeeId: "maria" });
    await setDoc(doc(db, "members/owner-uid"), { role: "owner", email: "owner@example.com" });
    await setDoc(doc(db, "billing/settings"), { businessName: "Kristally Klean", taxEnabled: false });
    await setDoc(doc(db, "billingCustomers/c1"), { name: "Pat Example", archived: false });
    await setDoc(doc(db, "billingServices/regular"), { name: "Regular / standard clean", active: true });
    await setDoc(doc(db, "public/settings"), { name: "Test Cleaners" });
    await setDoc(doc(db, "quoteLinks/" + "a".repeat(64)), {
      quoteId: "q-sent",
      number: "Q-1002",
      issueDate: "2026-03-01",
      businessName: "Kristally Klean",
      locationLine: "Langley, BC",
      phone: "604-928-5845",
      email: "krista0509@hotmail.com",
      customerFirstName: "Pat",
      cleanType: "home",
      cleanLevel: "standard",
      hours: 2.33,
      rateCents: 4750,
      totalCents: 11068,
      notes: "Please use the side gate.",
      status: "sent",
      expiresOn: "2099-01-01",
    });
    await setDoc(doc(db, "quoteLinks/" + "b".repeat(64)), {
      quoteId: "q-sent",
      number: "Q-1002",
      issueDate: "2026-03-01",
      businessName: "Kristally Klean",
      locationLine: "Langley, BC",
      phone: "604-928-5845",
      email: "krista0509@hotmail.com",
      customerFirstName: "Pat",
      cleanType: "home",
      cleanLevel: "standard",
      hours: 2,
      rateCents: 5000,
      totalCents: 10000,
      notes: "",
      status: "sent",
      expiresOn: "2020-01-01",
    });
    await setDoc(doc(db, "quotes/q-draft"), {
      status: "draft", number: "Q-1001", totalCents: 10000, subtotalCents: 10000, taxCents: 0, taxableSubtotalCents: 0,
      cleanType: "home", cleanLevel: "standard",
    });
    await setDoc(doc(db, "quotes/q-sent"), {
      status: "sent", number: "Q-1002", totalCents: 12000, subtotalCents: 12000, taxCents: 0, taxableSubtotalCents: 0,
      customerName: "Pat Example", cleanType: "home", cleanLevel: "standard",
    });
    await setDoc(doc(db, "invoices/i-draft"), {
      status: "draft", number: "INV-1001", totalCents: 10000, subtotalCents: 10000, taxCents: 0, taxableSubtotalCents: 0, amountPaidCents: 0,
      cleanType: "home", cleanLevel: "standard",
    });
    await setDoc(doc(db, "invoices/i-sent"), {
      status: "sent", number: "INV-1002", totalCents: 15000, subtotalCents: 15000, taxCents: 0, taxableSubtotalCents: 0, amountPaidCents: 0,
      customerName: "Pat Example", cleanType: "home", cleanLevel: "standard",
    });
    await setDoc(doc(db, "counters/quotes"), { next: 1003 });
  });
});

const anon = () => env.unauthenticatedContext().firestore();
const user = (uid, email, verified = true) =>
  env.authenticatedContext(uid, { email, email_verified: verified }).firestore();

test("signed-out visitors cannot read or write billing data", async () => {
  const db = anon();
  await assertSucceeds(getDoc(doc(db, "public/settings")));
  await assertFails(getDoc(doc(db, "billing/settings")));
  await assertFails(getDoc(doc(db, "billingCustomers/c1")));
  await assertFails(getDoc(doc(db, "billingServices/regular")));
  await assertFails(getDoc(doc(db, "members/owner-uid")));
  await assertSucceeds(getDoc(doc(db, "quoteLinks/" + "a".repeat(64))));
  await assertFails(getDocs(collection(db, "quoteLinks")));
  await assertFails(setDoc(doc(db, "billing/settings"), { businessName: "Hacked" }));
  await assertFails(setDoc(doc(db, "billingCustomers/c2"), { name: "Nope" }));
});

test("signed-in non-owners cannot read or write billing data", async () => {
  const stranger = user("stranger-uid", "stranger@example.com");
  await assertFails(getDoc(doc(stranger, "billing/settings")));
  await assertFails(setDoc(doc(stranger, "billingCustomers/c2"), { name: "Nope" }));
  await assertSucceeds(getDoc(doc(stranger, "quoteLinks/" + "a".repeat(64))));
  await assertFails(getDocs(collection(stranger, "quoteLinks")));

  const helper = user("helper-uid", "helper@example.com");
  await assertFails(getDoc(doc(helper, "billing/settings")));
  await assertFails(setDoc(doc(helper, "billingServices/regular"), { name: "Changed" }));

  const cleaner = user("cleaner-uid", "cleaner@example.com");
  await assertFails(getDoc(doc(cleaner, "billingCustomers/c1")));

  const unverifiedOwner = user("owner-uid", "owner@example.com", false);
  await assertFails(getDoc(doc(unverifiedOwner, "billing/settings")));
});

test("a signed-in owner can read and write billing data", async () => {
  const owner = user("owner-uid", "owner@example.com");
  await assertSucceeds(getDoc(doc(owner, "billing/settings")));
  await assertSucceeds(getDoc(doc(owner, "billingCustomers/c1")));
  await assertSucceeds(setDoc(doc(owner, "billing/settings"), { businessName: "Kristally Klean", taxEnabled: false, updatedBy: "owner-uid" }));
  await assertSucceeds(setDoc(doc(owner, "billingCustomers/c1"), { name: "Pat Example", archived: true }));
  await assertSucceeds(setDoc(doc(owner, "billingServices/deep"), { name: "Deep clean", active: true, taxable: false }));
  await assertSucceeds(getDoc(doc(owner, "members/owner-uid")));
  await assertFails(deleteDoc(doc(owner, "billingCustomers/c1")));
  await assertFails(deleteDoc(doc(owner, "billingServices/regular")));
});

test("an existing staff owner can create their own members record", async () => {
  const owner = user("new-owner-uid", "owner@example.com");
  await assertSucceeds(setDoc(doc(owner, "members/new-owner-uid"), { role: "owner", email: "owner@example.com" }));
  await assertFails(setDoc(doc(user("helper-uid", "helper@example.com"), "members/helper-uid"), { role: "owner", email: "helper@example.com" }));
  await assertFails(setDoc(doc(user("stranger-uid", "stranger@example.com"), "members/stranger-uid"), { role: "owner" }));
});

test("existing public booking rules still allow a public settings read", async () => {
  await assertSucceeds(getDoc(doc(anon(), "public/settings")));
});

test("signed-out and non-owners cannot read quotes, invoices, or counters", async () => {
  await assertFails(getDoc(doc(anon(), "quotes/q-draft")));
  await assertFails(getDoc(doc(anon(), "invoices/i-draft")));
  await assertFails(getDoc(doc(anon(), "counters/quotes")));
  const helper = user("helper-uid", "helper@example.com");
  await assertFails(getDoc(doc(helper, "quotes/q-draft")));
  await assertFails(setDoc(doc(helper, "invoices/i-new"), { status: "draft", totalCents: 100, subtotalCents: 100, taxCents: 0, taxableSubtotalCents: 0, amountPaidCents: 0 }));
});

test("owner can create a draft quote with integer cents", async () => {
  const owner = user("owner-uid", "owner@example.com");
  await assertSucceeds(setDoc(doc(owner, "quotes/q-new"), {
    status: "draft", number: "Q-1003", totalCents: 11068, subtotalCents: 11068, taxCents: 0, taxableSubtotalCents: 0,
    cleanType: "home", cleanLevel: "standard",
  }));
  await assertFails(setDoc(doc(owner, "quotes/q-bad"), {
    status: "draft", number: "Q-1004", totalCents: 10.5, subtotalCents: 10.5, taxCents: 0, taxableSubtotalCents: 0,
    cleanType: "home", cleanLevel: "standard",
  }));
  await assertFails(setDoc(doc(owner, "quotes/q-bad-status"), {
    status: "paid", totalCents: 100, subtotalCents: 100, taxCents: 0, taxableSubtotalCents: 0,
    cleanType: "home", cleanLevel: "standard",
  }));
  await assertFails(setDoc(doc(owner, "quotes/q-bad-clean"), {
    status: "draft", number: "Q-1005", totalCents: 100, subtotalCents: 100, taxCents: 0, taxableSubtotalCents: 0,
    cleanType: "garage", cleanLevel: "standard",
  }));
  await assertFails(setDoc(doc(owner, "invoices/i-bad-level"), {
    status: "draft", number: "INV-1003", totalCents: 100, subtotalCents: 100, taxCents: 0, taxableSubtotalCents: 0,
    amountPaidCents: 0, cleanType: "office", cleanLevel: "sparkle",
  }));
  await assertSucceeds(setDoc(doc(owner, "invoices/i-new"), {
    status: "draft", number: "INV-1004", totalCents: 100, subtotalCents: 100, taxCents: 0, taxableSubtotalCents: 0,
    amountPaidCents: 0, cleanType: "moveout", cleanLevel: "deep",
  }));
  await assertSucceeds(setDoc(doc(owner, "quotes/q-services"), {
    status: "draft", number: "Q-1006", totalCents: 11068, subtotalCents: 11068, taxCents: 0, taxableSubtotalCents: 0,
    services: ["Deep clean", "Inside oven", "Windows"],
  }));
  await assertSucceeds(setDoc(doc(owner, "quotes/q-all-defaults"), {
    status: "draft", number: "Q-1007", totalCents: 100, subtotalCents: 100, taxCents: 0, taxableSubtotalCents: 0,
    services: [
      "Regular clean", "Standard clean", "Deep clean", "Move-out clean", "Move-in clean",
      "Office clean", "Commercial clean", "Post-construction clean", "Vacation rental turnover",
      "Spring clean", "Windows", "Inside fridge", "Inside oven", "Inside cabinets",
      "Walls and baseboards", "Blinds",
    ],
  }));
  await assertFails(setDoc(doc(owner, "quotes/q-empty-services"), {
    status: "draft", number: "Q-1008", totalCents: 100, subtotalCents: 100, taxCents: 0, taxableSubtotalCents: 0,
    services: [],
  }));
  await assertFails(setDoc(doc(owner, "quotes/q-long-service"), {
    status: "draft", number: "Q-1009", totalCents: 100, subtotalCents: 100, taxCents: 0, taxableSubtotalCents: 0,
    services: ["x".repeat(61)],
  }));
  await assertFails(setDoc(doc(owner, "invoices/i-too-many-services"), {
    status: "draft", number: "INV-1005", totalCents: 100, subtotalCents: 100, taxCents: 0, taxableSubtotalCents: 0,
    amountPaidCents: 0,
    services: Array.from({ length: 25 }, (_, i) => "Service " + i),
  }));
});

test("a sent quote cannot have its lines edited, but can be accepted", async () => {
  const owner = user("owner-uid", "owner@example.com");
  await assertFails(updateDoc(doc(owner, "quotes/q-sent"), { customerName: "Changed", totalCents: 1 }));
  await assertSucceeds(updateDoc(doc(owner, "quotes/q-sent"), { status: "accepted" }));
});

test("a customer can accept or decline an open quote link and nothing else", async () => {
  const open = "a".repeat(64);
  const expired = "b".repeat(64);
  const db = anon();
  await assertFails(updateDoc(doc(db, "quoteLinks/" + open), { totalCents: 1 }));
  await assertFails(updateDoc(doc(db, "quoteLinks/" + open), {
    status: "accepted",
    respondedAt: serverTimestamp(),
    notes: "changed",
  }));
  await assertFails(updateDoc(doc(db, "quoteLinks/" + expired), {
    status: "accepted",
    respondedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(db, "quoteLinks/" + open), {
    status: "declined",
    respondedAt: serverTimestamp(),
    responseNote: "x".repeat(301),
  }));
  await assertSucceeds(updateDoc(doc(db, "quoteLinks/" + open), {
    status: "declined",
    respondedAt: serverTimestamp(),
    responseNote: "Please call me.",
  }));
  await assertFails(updateDoc(doc(db, "quoteLinks/" + open), {
    status: "accepted",
    respondedAt: serverTimestamp(),
  }));
  await assertFails(getDoc(doc(db, "quotes/q-sent")));
  await assertFails(setDoc(doc(db, "invoices/from-public"), {
    status: "draft", number: "INV-1099", totalCents: 100, subtotalCents: 100, taxCents: 0, taxableSubtotalCents: 0,
    amountPaidCents: 0, cleanType: "home", cleanLevel: "standard",
  }));
});

test("only the owner can create or revoke a quote link", async () => {
  const owner = user("owner-uid", "owner@example.com");
  const token = "c".repeat(64);
  const payload = {
    quoteId: "q-sent",
    number: "Q-1002",
    issueDate: "2026-03-01",
    businessName: "Kristally Klean",
    locationLine: "Langley, BC",
    phone: "604-928-5845",
    email: "krista0509@hotmail.com",
    customerFirstName: "Pat",
    cleanType: "moveout",
    cleanLevel: "deep",
    hours: 3.5,
    rateCents: 5000,
    totalCents: 17500,
    notes: "",
    status: "sent",
    expiresOn: "2099-01-01",
  };
  await assertFails(setDoc(doc(anon(), "quoteLinks/" + token), payload));
  await assertFails(setDoc(doc(owner, "quoteLinks/" + token), { ...payload, customerEmail: "pat.example@example.com" }));
  await assertSucceeds(setDoc(doc(owner, "quoteLinks/" + token), payload));
  await assertSucceeds(setDoc(doc(owner, "quoteLinks/" + "d".repeat(64)), {
    ...payload,
    services: ["Move-out clean", "Inside fridge"],
  }));
  await assertFails(setDoc(doc(owner, "quoteLinks/" + "e".repeat(64)), {
    ...payload,
    services: [],
  }));
  await assertSucceeds(getDocs(collection(owner, "quoteLinks")));
  await assertSucceeds(deleteDoc(doc(owner, "quoteLinks/" + token)));
  await assertFails(deleteDoc(doc(anon(), "quoteLinks/" + "a".repeat(64))));
});

test("only the owner can record a valid payment", async () => {
  const owner = user("owner-uid", "owner@example.com");
  const payment = {
    invoiceId: "i-sent",
    invoiceNumber: "INV-1002",
    customerName: "Pat Example",
    amountCents: 4000,
    date: "2026-12-10",
    method: "etransfer",
    reference: "",
    note: "",
  };
  await assertFails(setDoc(doc(anon(), "payments/p-anon"), payment));
  await assertFails(setDoc(doc(user("stranger-uid", "stranger@example.com"), "payments/p-stranger"), payment));
  await assertFails(setDoc(doc(owner, "payments/p-zero"), { ...payment, amountCents: 0 }));
  await assertFails(setDoc(doc(owner, "payments/p-frac"), { ...payment, amountCents: 10.5 }));
  await assertFails(setDoc(doc(owner, "payments/p-method"), { ...payment, method: "bitcoin" }));
  await assertFails(setDoc(doc(owner, "payments/p-noid"), { ...payment, invoiceId: "" }));
  await assertSucceeds(setDoc(doc(owner, "payments/p-ok"), payment));
  await assertSucceeds(getDoc(doc(owner, "payments/p-ok")));
  await assertFails(getDoc(doc(anon(), "payments/p-ok")));
  await assertSucceeds(deleteDoc(doc(owner, "payments/p-ok")));
  await assertFails(deleteDoc(doc(anon(), "payments/p-ok")));
});

test("only the owner can update invoice paid fields", async () => {
  const owner = user("owner-uid", "owner@example.com");
  await assertFails(updateDoc(doc(anon(), "invoices/i-sent"), {
    status: "partly_paid", amountPaidCents: 4000, balanceCents: 11000,
  }));
  await assertFails(updateDoc(doc(owner, "invoices/i-sent"), {
    status: "partly_paid", amountPaidCents: 4000, balanceCents: 11000, customerName: "Changed",
  }));
  await assertSucceeds(updateDoc(doc(owner, "invoices/i-sent"), {
    status: "partly_paid", amountPaidCents: 4000, balanceCents: 11000,
  }));
  await assertSucceeds(updateDoc(doc(owner, "invoices/i-sent"), {
    status: "paid", amountPaidCents: 15000, balanceCents: 0,
  }));
  await assertSucceeds(updateDoc(doc(owner, "invoices/i-sent"), {
    status: "sent", amountPaidCents: 0, balanceCents: 15000,
  }));
});

test("only the owner can save a valid recurring clean", async () => {
  const owner = user("owner-uid", "owner@example.com");
  const clean = {
    customerId: "c1",
    customerName: "Pat Example",
    customerEmail: "pat.example@example.com",
    customerPhone: "555-0101",
    services: ["Regular clean", "Blinds"],
    hours: 2.5,
    rateCents: 5000,
    frequency: "weekly",
    startDate: "2026-01-01",
    endDate: "",
    paused: false,
    notes: "Side gate.",
    nextDate: "2026-01-01",
  };
  await assertFails(setDoc(doc(anon(), "recurringCleans/r-anon"), clean));
  await assertFails(setDoc(doc(user("stranger-uid", "stranger@example.com"), "recurringCleans/r-stranger"), clean));
  await assertFails(setDoc(doc(owner, "recurringCleans/r-code"), { ...clean, doorCode: "4521" }));
  await assertFails(setDoc(doc(owner, "recurringCleans/r-freq"), { ...clean, frequency: "daily" }));
  await assertSucceeds(setDoc(doc(owner, "recurringCleans/r-ok"), clean));
  await assertSucceeds(getDoc(doc(owner, "recurringCleans/r-ok")));
  await assertFails(getDoc(doc(anon(), "recurringCleans/r-ok")));
  await assertSucceeds(deleteDoc(doc(owner, "recurringCleans/r-ok")));
});

test("numbering counters cannot be rewound, skipped, or reused", async () => {
  const owner = user("owner-uid", "owner@example.com");
  await assertFails(updateDoc(doc(owner, "counters/quotes"), { next: 1000 }));
  await assertFails(updateDoc(doc(owner, "counters/quotes"), { next: 1003 }));
  await assertFails(updateDoc(doc(owner, "counters/quotes"), { next: 1005 }));
  await assertFails(setDoc(doc(owner, "counters/invoices"), { next: 1001 }));
  await assertFails(setDoc(doc(owner, "counters/invoices"), { next: 1100 }));
  await assertSucceeds(setDoc(doc(owner, "counters/invoices"), { next: 1002 }));
  await assertSucceeds(updateDoc(doc(owner, "counters/quotes"), { next: 1004 }));
  await assertFails(updateDoc(doc(owner, "counters/quotes"), { next: 1004 }));
  await assertFails(setDoc(doc(anon(), "counters/quotes"), { next: 1002 }));
});

test("draft numbers stay fixed and access-code fields are rejected", async () => {
  const owner = user("owner-uid", "owner@example.com");
  await assertFails(updateDoc(doc(owner, "quotes/q-draft"), { number: "Q-1099" }));
  await assertFails(updateDoc(doc(owner, "invoices/i-draft"), { number: "INV-1099" }));
  await assertFails(setDoc(doc(owner, "quotes/q-code"), {
    status: "draft", number: "Q-1010", totalCents: 100, subtotalCents: 100, taxCents: 0, taxableSubtotalCents: 0,
    cleanType: "home", cleanLevel: "standard", doorCode: "4521",
  }));
  await assertFails(setDoc(doc(owner, "invoices/i-code"), {
    status: "draft", number: "INV-1010", totalCents: 100, subtotalCents: 100, taxCents: 0, taxableSubtotalCents: 0,
    amountPaidCents: 0, cleanType: "home", cleanLevel: "standard", alarmCode: "9911",
  }));
  await assertFails(setDoc(doc(owner, "billingCustomers/c-code"), { name: "Pat Example", keyLocation: "under the mat" }));
  await assertFails(setDoc(doc(owner, "billing/settings"), { businessName: "Kristally Klean", doorCode: "4521" }));
});

test("a payment cannot be larger than the invoice balance", async () => {
  const owner = user("owner-uid", "owner@example.com");
  const payment = {
    invoiceId: "i-sent",
    invoiceNumber: "INV-1002",
    customerName: "Pat Example",
    amountCents: 15001,
    date: "2026-12-10",
    method: "cash",
    reference: "",
    note: "",
  };
  await assertFails(setDoc(doc(owner, "payments/p-over"), payment));
  await assertSucceeds(setDoc(doc(owner, "payments/p-full"), { ...payment, amountCents: 15000 }));
});

test("the owner cannot add private details to a quote link or use a short token", async () => {
  const owner = user("owner-uid", "owner@example.com");
  const open = "a".repeat(64);
  await assertFails(updateDoc(doc(owner, "quoteLinks/" + open), { customerEmail: "pat.example@example.com" }));
  await assertFails(updateDoc(doc(owner, "quoteLinks/" + open), { customerFirstName: "Patricia Example", notes: "Call 555-0101" }));
  await assertSucceeds(updateDoc(doc(owner, "quoteLinks/" + open), {
    status: "accepted",
    respondedAt: serverTimestamp(),
  }));
  const payload = {
    quoteId: "q-sent",
    number: "Q-1002",
    issueDate: "2026-03-01",
    businessName: "Kristally Klean",
    locationLine: "Langley, BC",
    phone: "604-928-5845",
    email: "krista0509@hotmail.com",
    customerFirstName: "Pat",
    cleanType: "home",
    cleanLevel: "standard",
    hours: 2,
    rateCents: 5000,
    totalCents: 10000,
    notes: "",
    status: "sent",
    expiresOn: "2099-01-01",
  };
  await assertFails(setDoc(doc(owner, "quoteLinks/" + "f".repeat(32)), payload));
  await assertFails(setDoc(doc(owner, "quoteLinks/" + "g".repeat(64)), { ...payload, doorCode: "4521" }));
});

test("a sent invoice can be voided with a reason and cannot be deleted", async () => {
  const owner = user("owner-uid", "owner@example.com");
  await assertFails(updateDoc(doc(owner, "invoices/i-sent"), { customerName: "Changed" }));
  await assertFails(updateDoc(doc(owner, "invoices/i-sent"), { status: "void" }));
  await assertSucceeds(updateDoc(doc(owner, "invoices/i-sent"), { status: "void", voidReason: "Entered twice" }));
  await assertFails(deleteDoc(doc(owner, "invoices/i-sent")));
  await assertSucceeds(deleteDoc(doc(owner, "invoices/i-draft")));
  await assertSucceeds(deleteDoc(doc(owner, "quotes/q-draft")));
  await assertFails(deleteDoc(doc(owner, "quotes/q-sent")));
});
