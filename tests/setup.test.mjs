// Fresh owner setup. A staff owner with no members doc must finish ensureSetup.
import firebase from "firebase/compat/app";
import "firebase/compat/auth";
import "firebase/compat/firestore";
import { createRequire } from "node:module";
import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const Setup = require("../js/billing/setup.js");
const Defaults = require("../js/billing/defaults.js");

const PROJECT = "demo-crew";
const AUTH = "http://127.0.0.1:9099";
const FIRESTORE = "http://127.0.0.1:8080";

if (!firebase.apps.length) {
  firebase.initializeApp({ projectId: PROJECT, apiKey: "demo-key" });
  firebase.auth().useEmulator(AUTH, { disableWarnings: true });
  firebase.firestore().useEmulator("127.0.0.1", 8080);
}
globalThis.firebase = firebase;

after(async () => {
  await firebase.app().delete();
});

async function clearAll() {
  await fetch(`${FIRESTORE}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: "DELETE" });
}

async function adminSet(path, data) {
  const fields = {};
  for (const [k, v] of Object.entries(data)) fields[k] = { stringValue: String(v) };
  const res = await fetch(`${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) throw new Error(await res.text());
}

beforeEach(async () => {
  await clearAll();
  await adminSet("staff/fresh.owner@example.com", { role: "owner" });
});

async function signInFreshOwner() {
  const email = "fresh.owner@example.com";
  const password = "OwnerPass12";
  const cred = await firebase.auth().createUserWithEmailAndPassword(email, password);
  await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:update?key=demo-key`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
    body: JSON.stringify({ localId: cred.user.uid, emailVerified: true }),
  });
  await firebase.auth().signOut();
  await firebase.auth().signInWithEmailAndPassword(email, password);
  await firebase.auth().currentUser.getIdToken(true);
  return { uid: firebase.auth().currentUser.uid, email };
}

test("a fresh owner with only staff/{email} can complete ensureSetup", async () => {
  const me = await signInFreshOwner();
  const db = firebase.firestore();
  const before = await db.doc("members/" + me.uid).get();
  assert.equal(before.exists, false);

  await Setup.ensureSetup(db, me, Defaults);

  const member = await db.doc("members/" + me.uid).get();
  assert.equal(member.exists, true);
  assert.equal(member.data().role, "owner");
  const settings = await db.doc("billing/settings").get();
  assert.equal(settings.exists, true);
  assert.equal(settings.data().locationLine, "Langley, BC");
  assert.equal(settings.data().email, "krista0509@hotmail.com");
  assert.equal(settings.data().settingsVersion, 1);
  const services = await db.collection("billingServices").get();
  assert.equal(services.size, 5);
  const catalog = settings.data().offeredServices || [];
  assert.equal(catalog.length, 16);
  assert.equal(catalog[0].name, "Regular clean");
  assert.equal(catalog[15].name, "Blinds");
  assert.equal(catalog.every(item => item.offered === true), true);
});

test("ensureSetup adds the offered service list without wiping existing services", async () => {
  const me = await signInFreshOwner();
  const db = firebase.firestore();
  await db.doc("members/" + me.uid).set({ role: "owner", email: me.email });
  await db.doc("billing/settings").set({
    businessName: "Kristally Klean",
    email: "krista0509@hotmail.com",
    locationLine: "Langley, BC",
    settingsVersion: 1,
  });
  await db.doc("billingServices/regular").set({ name: "Regular / standard clean", active: true });
  await db.doc("billingServices/custom-old").set({ name: "Garage sweep", active: false });

  await Setup.ensureSetup(db, me, Defaults);
  const settings = await db.doc("billing/settings").get();
  const catalog = settings.data().offeredServices || [];
  assert.equal(catalog.length, 16);
  assert.equal(catalog.every(item => item.offered === true), true);
  const old = await db.doc("billingServices/custom-old").get();
  assert.equal(old.exists, true);
  assert.equal(old.data().name, "Garage sweep");
  const regular = await db.doc("billingServices/regular").get();
  assert.equal(regular.data().name, "Regular / standard clean");
});

test("ensureSetup migrates the old billing email and default payment text once", async () => {
  const me = await signInFreshOwner();
  const db = firebase.firestore();
  await db.doc("members/" + me.uid).set({ role: "owner", email: me.email });
  await db.doc("billing/settings").set({
    businessName: "Kristally Klean",
    email: "kristallyklean@gmail.com",
    paymentInstructions: "Please pay by e-transfer to kristallyklean@gmail.com, or by cash or cheque.",
    locationLine: "Langley, BC",
  });

  await Setup.ensureSetup(db, me, Defaults);
  const migrated = await db.doc("billing/settings").get();
  assert.equal(migrated.data().email, "krista0509@hotmail.com");
  assert.equal(migrated.data().paymentInstructions, "Please pay by e-transfer to krista0509@hotmail.com, or by cash or cheque.");
  assert.equal(migrated.data().settingsVersion, 1);
  assert.equal(migrated.data().locationLine, "Langley, BC");

  await db.doc("billing/settings").set({
    email: "custom@example.com",
    paymentInstructions: "Pay by cheque only.",
  }, { merge: true });
  await Setup.ensureSetup(db, me, Defaults);
  const again = await db.doc("billing/settings").get();
  assert.equal(again.data().email, "custom@example.com");
  assert.equal(again.data().paymentInstructions, "Pay by cheque only.");
  assert.equal(again.data().settingsVersion, 1);
});

test("ensureSetup leaves custom billing email and payment text alone", async () => {
  const me = await signInFreshOwner();
  const db = firebase.firestore();
  await db.doc("members/" + me.uid).set({ role: "owner", email: me.email });
  await db.doc("billing/settings").set({
    businessName: "Kristally Klean",
    email: "office@example.com",
    paymentInstructions: "Please pay by cheque to the office.",
    locationLine: "Langley, BC",
  });

  await Setup.ensureSetup(db, me, Defaults);
  const settings = await db.doc("billing/settings").get();
  assert.equal(settings.data().email, "office@example.com");
  assert.equal(settings.data().paymentInstructions, "Please pay by cheque to the office.");
  assert.equal(settings.data().settingsVersion, 1);
});

test("billing settings cannot be written before the members doc exists", async () => {
  await signInFreshOwner();
  const db = firebase.firestore();
  await assert.rejects(() => db.doc("billing/settings").set({ businessName: "Kristally Klean" }));
});
