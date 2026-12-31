/*
 * Firestore writes for quotes and invoices.
 *
 * Numbering: the first save of a quote or invoice runs a transaction on
 * counters/quotes or counters/invoices and writes the number on the same
 * document. Concurrent saves retry, so numbers stay unique and are not
 * skipped by a race.
 *
 * Create invoice from an accepted quote is also one transaction. The quote
 * stores invoiceId. A second call returns that same invoice.
 */
(function (root) {
  const Docs = (typeof module !== "undefined" && module.exports)
    ? require("./docs.js")
    : root.BillingDocs;
  const Money = (typeof module !== "undefined" && module.exports)
    ? require("./money.js")
    : root.BillingMoney;
  const Defaults = (typeof module !== "undefined" && module.exports)
    ? require("./defaults.js")
    : root.BillingDefaults;

  function stamp(uid, isNew) {
    const fb = (typeof firebase !== "undefined") ? firebase : null;
    const now = (fb && fb.firestore && fb.firestore.FieldValue)
      ? fb.firestore.FieldValue.serverTimestamp()
      : new Date().toISOString();
    if (isNew) return { createdAt: now, updatedAt: now, createdBy: uid, updatedBy: uid };
    return { updatedAt: now, updatedBy: uid };
  }

  function clean(payload) {
    const body = { ...payload };
    delete body.id;
    return body;
  }

  async function nextNumber(tx, db, kind) {
    const counterRef = db.doc("counters/" + kind);
    const snap = await tx.get(counterRef);
    const next = snap.exists ? Number(snap.data().next) || 1001 : 1001;
    tx.set(counterRef, { next: next + 1 }, { merge: true });
    return { seq: next, number: Docs.formatNumber(kind, next) };
  }

  async function saveNew(db, kind, payload, me) {
    const docRef = db.collection(kind).doc();
    const saved = await db.runTransaction(async tx => {
      const assigned = await nextNumber(tx, db, kind);
      const body = {
        ...clean(payload),
        kind: kind === "invoices" ? "invoice" : "quote",
        number: assigned.number,
        numberSeq: assigned.seq,
        ...stamp(me.uid, true),
      };
      tx.set(docRef, body);
      return { id: docRef.id, ...body };
    });
    return saved;
  }

  async function saveDraft(db, kind, id, payload, me) {
    const body = { ...clean(payload), ...stamp(me.uid, false) };
    delete body.number;
    delete body.numberSeq;
    delete body.createdAt;
    delete body.createdBy;
    await db.doc(kind + "/" + id).set(body, { merge: true });
  }

  async function createInvoiceFromQuote(db, quoteId, me, today) {
    return db.runTransaction(async tx => {
      const quoteRef = db.doc("quotes/" + quoteId);
      const quoteSnap = await tx.get(quoteRef);
      if (!quoteSnap.exists) throw new Error("Quote not found");
      const quote = { id: quoteSnap.id, ...quoteSnap.data() };
      if (quote.invoiceId) {
        const existing = await tx.get(db.doc("invoices/" + quote.invoiceId));
        if (existing.exists) return { id: existing.id, ...existing.data() };
      }
      if (quote.status !== "accepted") throw new Error("Only an accepted quote can become an invoice");
      const settingsSnap = await tx.get(db.doc("billing/settings"));
      const settings = settingsSnap.exists ? settingsSnap.data() : Defaults.DEFAULT_SETTINGS;
      const assigned = await nextNumber(tx, db, "invoices");
      const invoiceRef = db.collection("invoices").doc();
      const body = {
        ...Docs.invoiceFromQuote(quote, settings, today, Money),
        number: assigned.number,
        numberSeq: assigned.seq,
        ...stamp(me.uid, true),
      };
      tx.set(invoiceRef, body);
      tx.set(quoteRef, { invoiceId: invoiceRef.id, ...stamp(me.uid, false) }, { merge: true });
      return { id: invoiceRef.id, ...body };
    });
  }

  const api = { saveNew, saveDraft, createInvoiceFromQuote };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BillingStore = api;
})(this);
