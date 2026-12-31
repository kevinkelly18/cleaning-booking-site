// Firestore numbering and quote-to-invoice transactions. Needs the emulator.
import firebase from "firebase/compat/app";
import "firebase/compat/auth";
import "firebase/compat/firestore";
import { createRequire } from "node:module";
import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const Store = require("../js/billing/store.js");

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
  for (const [k, v] of Object.entries(data)) {
    fields[k] = typeof v === "number" ? { integerValue: String(v) } : { stringValue: String(v) };
  }
  const res = await fetch(`${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) throw new Error(await res.text());
}

async function signInOwner() {
  const email = "owner@example.com";
  const password = "OwnerPass12";
  let cred;
  try {
    cred = await firebase.auth().createUserWithEmailAndPassword(email, password);
  } catch (e) {
    cred = await firebase.auth().signInWithEmailAndPassword(email, password);
  }
  const uid = cred.user.uid;
  await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:update?key=demo-key`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
    body: JSON.stringify({ localId: uid, emailVerified: true }),
  });
  await firebase.auth().signOut();
  await firebase.auth().signInWithEmailAndPassword(email, password);
  await firebase.auth().currentUser.getIdToken(true);
  await adminSet("staff/" + email, { role: "owner" });
  await adminSet("members/" + uid, { role: "owner", email });
  return { uid, email };
}

before(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST && !FIRESTORE) throw new Error("emulator required");
});

let me;
beforeEach(async () => {
  await clearAll();
  me = await signInOwner();
});

function draftQuote() {
  return {
    kind: "quote",
    status: "draft",
    customerId: "fake-pat",
    customerName: "Pat Example",
    customerEmail: "pat.example@example.com",
    customerPhone: "555-0101",
    serviceAddress: { label: "Home", line1: "100 Fake Street", line2: "", city: "Langley" },
    lines: [{ description: "Move-out clean, Deep clean", qty: 2.33, rateCents: 4750, taxable: false, amountCents: 11068, serviceId: null }],
    notes: "",
    issueDate: "2026-03-01",
    expiryDate: "2026-03-31",
    taxEnabled: false,
    taxName: "GST",
    taxRateBps: 500,
    cleanType: "moveout",
    cleanLevel: "deep",
    subtotalCents: 11068,
    taxableSubtotalCents: 0,
    taxCents: 0,
    totalCents: 11068,
  };
}

test("first save assigns Q-1001 and the next quote gets Q-1002", async () => {
  const db = firebase.firestore();
  const a = await Store.saveNew(db, "quotes", draftQuote(), me);
  const b = await Store.saveNew(db, "quotes", draftQuote(), me);
  assert.equal(a.number, "Q-1001");
  assert.equal(b.number, "Q-1002");
  const counter = await db.doc("counters/quotes").get();
  assert.equal(counter.data().next, 1003);
});

test("simultaneous quote creation gives unique numbers", async () => {
  const db = firebase.firestore();
  const results = await Promise.all([
    Store.saveNew(db, "quotes", draftQuote(), me),
    Store.saveNew(db, "quotes", draftQuote(), me),
    Store.saveNew(db, "quotes", draftQuote(), me),
    Store.saveNew(db, "quotes", draftQuote(), me),
  ]);
  const numbers = results.map(r => r.number).sort();
  assert.deepEqual(numbers, ["Q-1001", "Q-1002", "Q-1003", "Q-1004"]);
  assert.equal(new Set(numbers).size, 4);
});

test("creating an invoice from an accepted quote twice still makes one invoice", async () => {
  const db = firebase.firestore();
  const quote = await Store.saveNew(db, "quotes", { ...draftQuote(), status: "accepted" }, me);
  const first = await Store.createInvoiceFromQuote(db, quote.id, me, "2026-03-04");
  const second = await Store.createInvoiceFromQuote(db, quote.id, me, "2026-03-04");
  assert.equal(first.id, second.id);
  assert.equal(first.number, "INV-1001");
  const invoices = await db.collection("invoices").get();
  assert.equal(invoices.size, 1);
  const savedQuote = await db.doc("quotes/" + quote.id).get();
  assert.equal(savedQuote.data().invoiceId, first.id);
  assert.equal(first.cleanType, "moveout");
  assert.equal(first.cleanLevel, "deep");
  assert.equal(first.lines.length, 1);
  assert.equal(first.lines[0].qty, 2.33);
  assert.equal(first.lines[0].rateCents, 4750);
  assert.equal(first.lines[0].description, "Move-out clean, Deep clean");
  assert.equal(first.totalCents, 11068);
});
