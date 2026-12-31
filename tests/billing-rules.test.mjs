// Billing security-rule tests. Run with: npm test (Firestore emulator).
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, deleteDoc } from "firebase/firestore";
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
