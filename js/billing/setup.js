/*
 * First-time billing setup for a signed-in owner.
 * The members/{uid} record is created first. Billing rules require that
 * record before any billing settings or service write.
 *
 * Settings migration: Stage 1 saved billing/settings with the public Gmail
 * address. Quotes and invoices use krista0509@hotmail.com for contact and
 * e-transfer. The migration runs once, marked by settingsVersion. It changes
 * the email only when it is still the old Gmail address, and it changes
 * payment instructions only when they are exactly the old default text.
 */
(function (root) {
  const OLD_EMAIL = "kristallyklean@gmail.com";
  const OLD_PAY = "Please pay by e-transfer to kristallyklean@gmail.com, or by cash or cheque.";
  const SETTINGS_VERSION = 1;

  function stamp(uid, isNew) {
    const now = (typeof firebase !== "undefined" && firebase.firestore)
      ? firebase.firestore.FieldValue.serverTimestamp()
      : new Date().toISOString();
    if (isNew) return { createdAt: now, updatedAt: now, createdBy: uid, updatedBy: uid };
    return { updatedAt: now, updatedBy: uid };
  }

  function settingsMigration(data, defaults) {
    if (!data || Number(data.settingsVersion) >= SETTINGS_VERSION) return null;
    const patch = { settingsVersion: SETTINGS_VERSION };
    if (data.email === OLD_EMAIL) patch.email = defaults.DEFAULT_SETTINGS.email;
    if (data.paymentInstructions === OLD_PAY) {
      patch.paymentInstructions = defaults.DEFAULT_SETTINGS.paymentInstructions;
    }
    return patch;
  }

  async function ensureSetup(db, me, defaults) {
    const memberRef = db.doc("members/" + me.uid);
    const memberSnap = await memberRef.get();
    if (!memberSnap.exists) {
      await memberRef.set({ role: "owner", email: me.email, ...stamp(me.uid, true) });
    }
    const settingsRef = db.doc("billing/settings");
    const settingsSnap = await settingsRef.get();
    if (!settingsSnap.exists) {
      await settingsRef.set({
        ...defaults.DEFAULT_SETTINGS,
        settingsVersion: SETTINGS_VERSION,
        offeredServices: defaults.defaultServiceCatalog(),
        ...stamp(me.uid, true),
      });
    } else {
      const data = settingsSnap.data() || {};
      const patch = settingsMigration(data, defaults) || {};
      const merged = defaults.mergeServiceCatalog(data.offeredServices);
      const before = JSON.stringify(data.offeredServices || null);
      const after = JSON.stringify(merged);
      if (before !== after) patch.offeredServices = merged;
      if (Object.keys(patch).length) await settingsRef.set({ ...patch, ...stamp(me.uid, false) }, { merge: true });
    }
    const svcSnap = await db.collection("billingServices").limit(1).get();
    if (svcSnap.empty) {
      const batch = db.batch();
      defaults.DEFAULT_SERVICES.forEach(svc => {
        const { id, ...rest } = svc;
        batch.set(db.doc("billingServices/" + id), { ...rest, ...stamp(me.uid, true) });
      });
      await batch.commit();
    }
  }

  const api = { ensureSetup, settingsMigration, SETTINGS_VERSION };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BillingSetup = api;
})(this);
