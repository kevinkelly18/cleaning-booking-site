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
  const Recurring = (typeof module !== "undefined" && module.exports)
    ? require("./recurring.js")
    : root.BillingRecurring;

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

  function paymentError(message) {
    const err = new Error(message);
    err.code = "payment";
    return err;
  }

  async function recordPayment(db, invoiceId, input, me) {
    const amountCents = input && input.amountCents;
    const method = (input && input.method) || "etransfer";
    if (!["etransfer", "cash", "cheque"].includes(method)) throw paymentError("Choose E-transfer, Cash, or Cheque.");
    const paymentRef = db.collection("payments").doc();
    const invoice = await db.runTransaction(async tx => {
      const invRef = db.doc("invoices/" + invoiceId);
      const snap = await tx.get(invRef);
      if (!snap.exists) throw paymentError("Invoice not found");
      const inv = snap.data();
      if (inv.status === "void") throw paymentError("A void invoice cannot take a payment");
      if (inv.status === "draft") throw paymentError("Mark the invoice as sent before recording a payment");
      const paid = Number(inv.amountPaidCents) || 0;
      let state;
      try {
        state = Money.applyPayments(inv.totalCents, [paid + amountCents]);
      } catch (e) {
        throw paymentError(e.message);
      }
      const body = {
        invoiceId,
        invoiceNumber: inv.number || "",
        customerName: inv.customerName || "",
        amountCents,
        date: (input && input.date) || Docs.todayYmd(),
        method,
        reference: String((input && input.reference) || "").slice(0, 80),
        note: String((input && input.note) || "").slice(0, 300),
        ...stamp(me.uid, true),
      };
      tx.set(paymentRef, body);
      const patch = {
        status: state.status,
        amountPaidCents: state.amountPaidCents,
        balanceCents: state.balanceCents,
        ...stamp(me.uid, false),
      };
      if (state.status === "paid") patch.paidAt = stamp(me.uid, false).updatedAt;
      tx.set(invRef, patch, { merge: true });
      return { id: invoiceId, ...inv, ...state };
    });
    return { payment: { id: paymentRef.id }, invoice };
  }

  async function deletePayment(db, paymentId, me) {
    return db.runTransaction(async tx => {
      const payRef = db.doc("payments/" + paymentId);
      const paySnap = await tx.get(payRef);
      if (!paySnap.exists) throw paymentError("Payment not found");
      const payment = paySnap.data();
      const invRef = db.doc("invoices/" + payment.invoiceId);
      const invSnap = await tx.get(invRef);
      if (!invSnap.exists) throw paymentError("Invoice not found");
      const inv = invSnap.data();
      const paid = Math.max(0, (Number(inv.amountPaidCents) || 0) - (Number(payment.amountCents) || 0));
      const state = Money.applyPayments(inv.totalCents, paid ? [paid] : []);
      tx.delete(payRef);
      tx.set(invRef, {
        status: state.status,
        amountPaidCents: state.amountPaidCents,
        balanceCents: state.balanceCents,
        ...stamp(me.uid, false),
      }, { merge: true });
      return { id: invSnap.id, ...inv, ...state };
    });
  }

  async function createRecurringDraft(db, cleanId, date, me, settings) {
    const invoiceRef = db.doc("invoices/" + Recurring.invoiceId(cleanId, date));
    const cleanRef = db.doc("recurringCleans/" + cleanId);
    return db.runTransaction(async tx => {
      const existing = await tx.get(invoiceRef);
      const cleanSnap = await tx.get(cleanRef);
      if (!cleanSnap.exists) return { created: false };
      const clean = { id: cleanSnap.id, ...cleanSnap.data() };
      const stampNew = stamp(me.uid, true);
      const stampOld = stamp(me.uid, false);
      if (existing.exists) {
        if (clean.nextDate === date) {
          tx.set(cleanRef, { nextDate: Recurring.nextDate(date, clean.frequency), lastOccurrenceDate: date, ...stampOld }, { merge: true });
        }
        return { created: false, id: invoiceRef.id };
      }
      const due = Recurring.dueDates(clean, date, 1);
      if (!due.length || due[0] !== date) return { created: false };
      const assigned = await nextNumber(tx, db, "invoices");
      const body = {
        ...Recurring.draftFromClean(clean, date, settings),
        number: assigned.number,
        numberSeq: assigned.seq,
        ...stampNew,
      };
      tx.set(invoiceRef, body);
      tx.set(cleanRef, {
        nextDate: Recurring.nextDate(date, clean.frequency),
        lastOccurrenceDate: date,
        ...stampOld,
      }, { merge: true });
      return { created: true, id: invoiceRef.id, ...body };
    });
  }

  async function generateRecurringDrafts(db, me, today, settings) {
    const snap = await db.collection("recurringCleans").get();
    const cleans = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    let created = 0;
    for (const clean of cleans) {
      let guard = 0;
      while (created < Recurring.CATCH_UP_CAP && guard < 20) {
        guard += 1;
        const freshSnap = await db.doc("recurringCleans/" + clean.id).get();
        if (!freshSnap.exists) break;
        const fresh = { id: freshSnap.id, ...freshSnap.data() };
        const due = Recurring.dueDates(fresh, today, 1);
        if (!due.length) break;
        const result = await createRecurringDraft(db, fresh.id, due[0], me, settings || Defaults.DEFAULT_SETTINGS);
        if (result && result.created) created += 1;
      }
    }
    let more = false;
    const again = await db.collection("recurringCleans").get();
    for (const doc of again.docs) {
      if (Recurring.dueDates({ id: doc.id, ...doc.data() }, today, 1).length) {
        more = true;
        break;
      }
    }
    return { created, more };
  }

  const api = { saveNew, saveDraft, createInvoiceFromQuote, recordPayment, deletePayment, generateRecurringDrafts };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BillingStore = api;
})(this);
