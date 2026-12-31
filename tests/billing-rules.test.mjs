// Billing security-rule tests. Run with: npm test (Firestore emulator).
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, deleteDoc, updateDoc } from "firebase/firestore";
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
    await setDoc(doc(db, "quoteLinks/secret-token"), { quoteId: "q1" });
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
  await assertFails(getDoc(doc(db, "quoteLinks/secret-token")));
  await assertFails(setDoc(doc(db, "billing/settings"), { businessName: "Hacked" }));
  await assertFails(setDoc(doc(db, "billingCustomers/c2"), { name: "Nope" }));
});

test("signed-in non-owners cannot read or write billing data", async () => {
  const stranger = user("stranger-uid", "stranger@example.com");
  await assertFails(getDoc(doc(stranger, "billing/settings")));
  await assertFails(setDoc(doc(stranger, "billingCustomers/c2"), { name: "Nope" }));
  await assertFails(getDoc(doc(stranger, "quoteLinks/secret-token")));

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
});

test("a sent quote cannot have its lines edited, but can be accepted", async () => {
  const owner = user("owner-uid", "owner@example.com");
  await assertFails(updateDoc(doc(owner, "quotes/q-sent"), { customerName: "Changed", totalCents: 1 }));
  await assertSucceeds(updateDoc(doc(owner, "quotes/q-sent"), { status: "accepted" }));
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
