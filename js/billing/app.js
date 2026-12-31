/*
 * Stage 1 billing, shown inside the admin.html Invoices tab.
 * Quotes and invoices come in Stage 2. Totals stay at zero until then.
 *
 * Changing a customer or service here never rewrites an existing quote or
 * invoice. Later documents copy those fields when they are created.
 *
 * Billing customers live in billingCustomers and stay separate from the
 * booking Clients list.
 */
(function () {
  const D = window.BillingDefaults;
  const Notes = window.BillingNotes;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const $ = s => document.querySelector(s);

  const S = {
    db: null,
    me: null,
    view: "home",
    customerId: null,
    q: "",
    showArchived: false,
    settings: null,
    customers: [],
    services: [],
    save: "idle",
    draft: null,
    codeOk: false,
    open: false,
    started: false,
    isActive: () => false,
  };

  let toastT;
  function toast(m) {
    const t = $("#toast");
    if (!t) return;
    t.textContent = m;
    t.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => { t.hidden = true; }, 3500);
  }

  function stamp(isNew) {
    const now = firebase.firestore.FieldValue.serverTimestamp();
    const uid = S.me.uid;
    if (isNew) return { createdAt: now, updatedAt: now, createdBy: uid, updatedBy: uid };
    return { updatedAt: now, updatedBy: uid };
  }

  function active() {
    return S.open && S.isActive();
  }

  function setSave(state) {
    S.save = state;
    const el = $("#saveState");
    if (!el) return;
    if (state === "saving") { el.className = "save-state"; el.textContent = "Saving..."; el.onclick = null; }
    else if (state === "saved") { el.className = "save-state ok"; el.textContent = "Saved"; el.onclick = null; }
    else if (state === "error") { el.className = "save-state bad"; el.textContent = "Couldn't save, tap to retry"; el.onclick = () => flushSave(true); }
    else { el.className = "save-state"; el.textContent = ""; el.onclick = null; }
  }

  let saveTimer = null;
  let pending = null;
  function queueSave(fn) {
    pending = fn;
    setSave("saving");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => flushSave(false), 650);
  }
  async function flushSave(force) {
    if (!pending) return;
    const job = pending;
    pending = null;
    try {
      await job();
      setSave("saved");
    } catch (e) {
      console.error(e);
      pending = job;
      setSave("error");
      if (force) toast("Couldn't save. Check your connection and tap to retry.");
    }
  }

  function confirmBox(title, body, okLabel) {
    return new Promise(resolve => {
      let dlg = $("#invDlg");
      if (!dlg) {
        dlg = document.createElement("dialog");
        dlg.id = "invDlg";
        document.body.appendChild(dlg);
      }
      dlg.innerHTML = `<form method="dialog" novalidate><h2>${esc(title)}</h2><p>${body}</p>
        <div class="dlg-actions">
          <button class="btn" type="button" data-no>Cancel</button>
          <button class="btn primary" type="button" data-yes>${esc(okLabel || "Yes")}</button>
        </div></form>`;
      const done = v => { dlg.close(); resolve(v); };
      dlg.querySelector("[data-no]").onclick = () => done(false);
      dlg.querySelector("[data-yes]").onclick = () => done(true);
      dlg.showModal();
    });
  }

  function go(view, customerId) {
    S.view = view;
    S.customerId = customerId || null;
    S.draft = null;
    S.save = "idle";
    render();
    window.scrollTo(0, 0);
  }

  async function ensureSetup() {
    // Create the owner's members record first. Billing rules check it before any other billing read or write.
    const memberRef = S.db.doc("members/" + S.me.uid);
    const memberSnap = await memberRef.get();
    if (!memberSnap.exists) {
      await memberRef.set({ role: "owner", email: S.me.email, ...stamp(true) });
    }
    const settingsRef = S.db.doc("billing/settings");
    const settingsSnap = await settingsRef.get();
    if (!settingsSnap.exists) {
      await settingsRef.set({ ...D.DEFAULT_SETTINGS, ...stamp(true) });
    }
    const svcSnap = await S.db.collection("billingServices").limit(1).get();
    if (svcSnap.empty) {
      const batch = S.db.batch();
      D.DEFAULT_SERVICES.forEach(svc => {
        const { id, ...rest } = svc;
        batch.set(S.db.doc("billingServices/" + id), { ...rest, ...stamp(true) });
      });
      await batch.commit();
    }
  }

  function listen() {
    const typing = () => {
      const el = document.activeElement;
      return el && (el.matches("input, textarea, select") || el.closest("#custForm, #setForm, #taxSection, [data-svc]"));
    };
    S.db.doc("billing/settings").onSnapshot(snap => {
      S.settings = snap.exists ? { id: snap.id, ...snap.data() } : { ...D.DEFAULT_SETTINGS };
      if (active() && (S.view === "settings" || S.view === "home") && !typing()) render();
    });
    S.db.collection("billingCustomers").onSnapshot(snap => {
      S.customers = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      if (!active()) return;
      if (S.view === "customers") render();
      if (S.view === "customer") {
        const found = S.customers.find(c => c.id === S.customerId);
        if (!S.draft || (S.customerId !== "new" && found && S.draft._id !== found.id)) {
          S.draft = null;
          render();
        } else if (S.customerId !== "new" && found && S.draft && !S.draft.name && found.name && !typing()) {
          S.draft = null;
          render();
        }
      }
    });
    S.db.collection("billingServices").onSnapshot(snap => {
      S.services = snap.docs.map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (a.sortOrder || 99) - (b.sortOrder || 99) || String(a.name).localeCompare(b.name));
      if (active() && S.view === "services" && !typing()) render();
    });
  }

  function subnav() {
    const cur = S.view === "customer" ? "customers" : S.view;
    return `<nav class="subnav" aria-label="Invoices sections">
      <button type="button" data-inv="home" aria-selected="${cur === "home"}">Home</button>
      <button type="button" data-inv="customers" aria-selected="${cur === "customers"}">Customers</button>
      <button type="button" data-inv="services" aria-selected="${cur === "services"}">Services</button>
      <button type="button" data-inv="settings" aria-selected="${cur === "settings"}">Settings</button>
    </nav>`;
  }

  function homeView() {
    return `
      <div class="preview-banner">Quotes and invoices come next. This stage is customers, services, and settings.</div>
      <div class="stats">
        <div class="stat"><div class="v">$0.00</div><div class="l">Open quotes</div><span class="soon">Coming in stage 2</span></div>
        <div class="stat"><div class="v">$0.00</div><div class="l">Unpaid invoices</div><span class="soon">Coming in stage 2</span></div>
        <div class="stat"><div class="v">$0.00</div><div class="l">Overdue</div><span class="soon">Coming in stage 2</span></div>
        <div class="stat"><div class="v">$0.00</div><div class="l">Paid this month</div><span class="soon">Coming in stage 2</span></div>
      </div>
      <div class="actions">
        <div>
          <button class="btn primary big" type="button" disabled>New quote</button>
          <p class="coming">Coming next</p>
        </div>
        <div>
          <button class="btn primary big" type="button" disabled>New invoice</button>
          <p class="coming">Coming next</p>
        </div>
      </div>
      <div class="panel">
        <h2>This stage</h2>
        <p class="note">Add customers, edit services, and set your business details. Quote and invoice totals will show here in the next stage.</p>
      </div>`;
  }

  function customerMatches(c, q) {
    if (!q) return true;
    const hay = [c.name, c.phone, c.email].join(" ").toLowerCase();
    return hay.includes(q);
  }

  function customersView() {
    const q = S.q.trim().toLowerCase();
    const rows = S.customers
      .filter(c => S.showArchived ? true : !c.archived)
      .filter(c => customerMatches(c, q))
      .sort((a, b) => String(a.name || "").localeCompare(b.name || ""));
    const list = rows.length ? rows.map(c => `
      <button class="card" type="button" data-open="${esc(c.id)}">
        <h3>${esc(c.name || "Unnamed customer")}${c.archived ? " (archived)" : ""}</h3>
        <div class="meta">${esc(c.phone || "No phone")} · ${esc(c.email || "No email")}</div>
      </button>`).join("") : `<div class="empty">${S.customers.length ? "No customers match that search." : "No customers yet. Add the first one to use on quotes later."}</div>`;
    return `
      <div class="section-head">
        <h2>Customers</h2>
        <button class="btn primary" type="button" data-new-customer>Add customer</button>
      </div>
      <input class="search" id="custSearch" type="search" placeholder="Search by name, phone, or email" value="${esc(S.q)}" autocomplete="off">
      <label class="checkline"><input id="showArchived" type="checkbox" ${S.showArchived ? "checked" : ""}> Show archived customers</label>
      <div class="list">${list}</div>`;
  }

  function addressFields(prefix, addr, i) {
    const a = addr || D.emptyAddress();
    return `<div class="addr" data-addr="${i}">
      <div class="field"><label>Label</label><input data-f="${prefix}.${i}.label" value="${esc(a.label || "")}" placeholder="Home, office, rental"></div>
      <div class="field"><label>Address line 1</label><input data-f="${prefix}.${i}.line1" value="${esc(a.line1 || "")}"></div>
      <div class="field"><label>Address line 2</label><input data-f="${prefix}.${i}.line2" value="${esc(a.line2 || "")}"></div>
      <div class="field"><label>City</label><input data-f="${prefix}.${i}.city" value="${esc(a.city || "")}"></div>
      ${prefix === "serviceAddresses" && i > 0 ? `<button class="btn" type="button" data-del-addr="${i}">Remove this address</button>` : ""}
    </div>`;
  }

  function customerFormView() {
    const isNew = S.customerId === "new";
    const existing = isNew ? null : S.customers.find(c => c.id === S.customerId);
    if (!isNew && !existing && S.customers.length) {
      return `<div class="empty">That customer is not in the list. <button class="link" type="button" data-inv="customers">Back to customers</button></div>`;
    }
    if (!S.draft || S.draft._id !== (existing ? existing.id : "new")) {
      S.draft = existing ? JSON.parse(JSON.stringify({
        _id: existing.id,
        name: existing.name || "",
        phone: existing.phone || "",
        email: existing.email || "",
        serviceAddresses: (existing.serviceAddresses && existing.serviceAddresses.length) ? existing.serviceAddresses : [D.emptyAddress()],
        billingAddress: existing.billingAddress || null,
        notes: existing.notes || "",
        archived: !!existing.archived,
      })) : { _id: "new", ...D.emptyCustomer() };
      S.codeOk = false;
    }
    const d = S.draft;
    const codeWarn = Notes.notesLookLikeAccessSecret(d.notes);
    const bill = d.billingAddress;
    return `
      <div class="section-head">
        <h2>${isNew ? "Add customer" : "Edit customer"}</h2>
        <button class="save-state" id="saveState" type="button"></button>
      </div>
      <div class="panel" id="custForm">
        <div class="field"><label for="c-name">Name</label><input id="c-name" data-f="name" value="${esc(d.name)}" autocomplete="name"></div>
        <div class="grid2">
          <div class="field"><label for="c-phone">Phone</label><input id="c-phone" data-f="phone" value="${esc(d.phone)}" inputmode="tel" autocomplete="tel"></div>
          <div class="field"><label for="c-email">Email</label><input id="c-email" data-f="email" value="${esc(d.email)}" inputmode="email" autocomplete="email"></div>
        </div>
        <div>
          <div class="section-head"><h3>Service addresses</h3><button class="btn" type="button" data-add-addr>Add address</button></div>
          <div class="list">${d.serviceAddresses.map((a, i) => addressFields("serviceAddresses", a, i)).join("")}</div>
        </div>
        <label class="checkline"><input id="hasBilling" type="checkbox" ${bill ? "checked" : ""}> Add a billing address if it is different</label>
        ${bill ? addressFields("billingAddress", bill, 0) : ""}
        <div class="field">
          <label for="c-notes">Notes</label>
          <p class="reminder">Never save door codes, alarm codes or where keys are kept.</p>
          <textarea id="c-notes" data-f="notes">${esc(d.notes)}</textarea>
        </div>
        ${codeWarn ? `<div class="warn-box" id="codeWarn">These notes look like they may contain a code. Please remove door codes, alarm codes, and key locations before you save.</div>` : ""}
        <div class="row-actions">
          <button class="btn" type="button" data-inv="customers">Back</button>
          ${!isNew ? `<button class="btn danger" type="button" data-archive>${d.archived ? "Restore customer" : "Archive customer"}</button>` : ""}
        </div>
      </div>`;
  }

  function servicesView() {
    const rows = S.services.length ? S.services.map(s => `
      <div class="panel" data-svc="${esc(s.id)}">
        <div class="section-head">
          <h3>${esc(s.name)}</h3>
          <span class="pill ${s.active === false ? "off" : "on"}">${s.active === false ? "Archived" : "Active"}</span>
        </div>
        <div class="field"><label>Name</label><input data-sf="name" value="${esc(s.name || "")}"></div>
        <p class="note">Charged per hour. Rate is entered on each quote. Typical range: ${esc(D.RATE_HINT)}.</p>
        <label class="checkline"><input data-sf="taxable" type="checkbox" ${s.taxable ? "checked" : ""}> Taxable</label>
        <div class="row-actions">
          <button class="btn" type="button" data-archive-svc="${esc(s.id)}">${s.active === false ? "Restore service" : "Archive service"}</button>
        </div>
        <button class="save-state" type="button" data-svc-save="${esc(s.id)}"></button>
      </div>`).join("") : `<div class="empty">No services yet. The usual cleans will appear here after setup.</div>`;
    return `
      <div class="section-head">
        <h2>Services</h2>
        <button class="btn primary" type="button" data-add-svc>Add service</button>
      </div>
      <p class="note">All services are hourly. Changing a service later does not change quotes or invoices that already exist.</p>
      <div class="list">${rows}</div>`;
  }

  function settingsView() {
    const s = { ...D.DEFAULT_SETTINGS, ...(S.settings || {}) };
    const colors = s.brandColors || D.BRAND;
    const ratePct = ((Number(s.taxRateBps) || 0) / 100).toString();
    return `
      <div class="section-head">
        <h2>Settings</h2>
        <button class="save-state" id="saveState" type="button"></button>
      </div>
      <div class="panel" id="setForm">
        <div class="logo-row">
          <img src="${esc(s.logoPath || D.BRAND.logoPath)}" alt="Kristally Klean logo">
          <div>
            <strong>Logo and brand colours</strong>
            <p class="note">Taken from the current website.</p>
            <span class="swatch" style="background:${esc(colors.accent || D.BRAND.accent)}" title="Accent"></span>
            <span class="swatch" style="background:${esc(colors.lemon || D.BRAND.lemon)}" title="Lemon"></span>
            <span class="swatch" style="background:${esc(colors.bg || D.BRAND.bg)}" title="Background"></span>
          </div>
        </div>
        <div class="field"><label for="s-name">Business name</label><input id="s-name" data-set="businessName" value="${esc(s.businessName)}"></div>
        <div class="grid2">
          <div class="field"><label for="s-phone">Phone</label><input id="s-phone" data-set="phone" value="${esc(s.phone)}"></div>
          <div class="field"><label for="s-email">Email</label><input id="s-email" data-set="email" value="${esc(s.email)}"></div>
        </div>
        <div class="field"><label for="s-loc">Location line</label><input id="s-loc" data-set="locationLine" value="${esc(s.locationLine)}"><p class="note">Documents show the city only. No street address.</p></div>
        <div class="field"><label for="s-pay">Payment instructions</label><textarea id="s-pay" data-set="paymentInstructions">${esc(s.paymentInstructions)}</textarea></div>
        <div class="grid2">
          <div class="field"><label for="s-terms">Default terms</label><input id="s-terms" data-set="defaultTerms" value="${esc(s.defaultTerms)}"></div>
          <div class="field"><label for="s-exp">Quote expiry (days)</label><input id="s-exp" data-set="quoteExpiryDays" type="number" min="1" max="365" value="${esc(s.quoteExpiryDays)}"></div>
        </div>
      </div>
      <div class="panel" id="taxSection">
        <h3>Tax</h3>
        <p class="note">Tax is off because the business is not GST registered. No tax number is shown.</p>
        <label class="checkline"><input id="s-tax" data-set="taxEnabled" type="checkbox" ${s.taxEnabled ? "checked" : ""}> Charge tax on taxable lines</label>
        <div class="grid2">
          <div class="field"><label for="s-taxname">Tax name</label><input id="s-taxname" data-set="taxName" value="${esc(s.taxName)}"></div>
          <div class="field"><label for="s-taxrate">Tax rate (percent)</label><input id="s-taxrate" data-set="taxRatePct" type="number" min="0" max="100" step="0.01" value="${esc(ratePct)}"><p class="note">Saved as basis points. 5% is stored as 500.</p></div>
        </div>
      </div>`;
  }

  function render() {
    if (!active()) return;
    const main = $("#main");
    let body = "";
    if (S.view === "home") body = homeView();
    else if (S.view === "customers") body = customersView();
    else if (S.view === "customer") body = customerFormView();
    else if (S.view === "services") body = servicesView();
    else if (S.view === "settings") body = settingsView();
    main.innerHTML = `<div class="invoices-app">${subnav()}${body}</div>`;
    setSave(S.save);
    const search = $("#custSearch");
    if (search) {
      search.addEventListener("input", () => {
        S.q = search.value;
        render();
        const el = $("#custSearch");
        if (el) { el.focus(); el.selectionStart = el.selectionEnd = el.value.length; }
      });
    }
  }

  function readCustomerDraftFromDom() {
    if (!S.draft) return;
    const name = document.querySelector('[data-f="name"]');
    if (!name) return;
    S.draft.name = document.querySelector('[data-f="name"]').value;
    S.draft.phone = document.querySelector('[data-f="phone"]').value;
    S.draft.email = document.querySelector('[data-f="email"]').value;
    S.draft.notes = document.querySelector('[data-f="notes"]').value;
    S.draft.serviceAddresses = S.draft.serviceAddresses.map((_, i) => ({
      label: document.querySelector(`[data-f="serviceAddresses.${i}.label"]`)?.value || "",
      line1: document.querySelector(`[data-f="serviceAddresses.${i}.line1"]`)?.value || "",
      line2: document.querySelector(`[data-f="serviceAddresses.${i}.line2"]`)?.value || "",
      city: document.querySelector(`[data-f="serviceAddresses.${i}.city"]`)?.value || "",
    }));
    if (S.draft.billingAddress) {
      S.draft.billingAddress = {
        label: document.querySelector('[data-f="billingAddress.0.label"]')?.value || "Billing",
        line1: document.querySelector('[data-f="billingAddress.0.line1"]')?.value || "",
        line2: document.querySelector('[data-f="billingAddress.0.line2"]')?.value || "",
        city: document.querySelector('[data-f="billingAddress.0.city"]')?.value || "",
      };
    }
  }

  async function saveCustomer() {
    readCustomerDraftFromDom();
    const d = S.draft;
    if (!d) return;
    if (!String(d.name || "").trim()) return;
    if (Notes.notesLookLikeAccessSecret(d.notes) && !S.codeOk) {
      const ok = await confirmBox(
        "These notes may contain a code",
        "Never save door codes, alarm codes or where keys are kept. Save these notes anyway?",
        "Save anyway"
      );
      if (!ok) { setSave("idle"); return; }
      S.codeOk = true;
    }
    const body = {
      name: String(d.name || "").trim(),
      phone: String(d.phone || "").trim(),
      email: String(d.email || "").trim(),
      serviceAddresses: d.serviceAddresses,
      billingAddress: d.billingAddress,
      notes: String(d.notes || ""),
      archived: !!d.archived,
    };
    if (d._id === "new") {
      const ref = S.db.collection("billingCustomers").doc();
      await ref.set({ ...body, ...stamp(true) });
      d._id = ref.id;
      S.customerId = ref.id;
    } else {
      await S.db.doc("billingCustomers/" + d._id).set({ ...body, ...stamp(false) }, { merge: true });
    }
  }

  function queueCustomerSave() {
    queueSave(() => saveCustomer());
  }

  function readSettingsFromDom() {
    const s = { ...D.DEFAULT_SETTINGS, ...(S.settings || {}) };
    document.querySelectorAll("[data-set]").forEach(el => {
      const k = el.dataset.set;
      if (k === "taxEnabled") s.taxEnabled = el.checked;
      else if (k === "quoteExpiryDays") s.quoteExpiryDays = Math.max(1, Math.min(365, Number(el.value) || 30));
      else if (k === "taxRatePct") s.taxRateBps = Math.round((Number(el.value) || 0) * 100);
      else s[k] = el.value;
    });
    s.logoPath = D.BRAND.logoPath;
    s.brandColors = { ...D.BRAND };
    delete s.id;
    return s;
  }

  async function saveSettings() {
    const s = readSettingsFromDom();
    const { createdAt, createdBy, ...rest } = s;
    await S.db.doc("billing/settings").set({ ...rest, ...stamp(!S.settings || !S.settings.createdAt) }, { merge: true });
  }

  async function saveService(id, patch) {
    await S.db.doc("billingServices/" + id).set({ ...patch, unit: "per hour", ...stamp(false) }, { merge: true });
  }

  function bind() {
    document.addEventListener("click", async ev => {
      if (!active()) return;
      const sub = ev.target.closest("[data-inv]");
      if (sub) { go(sub.dataset.inv); return; }
      if (ev.target.closest("[data-new-customer]")) { go("customer", "new"); return; }
      const open = ev.target.closest("[data-open]");
      if (open) { go("customer", open.dataset.open); return; }
      if (ev.target.closest("[data-add-addr]")) {
        readCustomerDraftFromDom();
        S.draft.serviceAddresses.push({ label: "", line1: "", line2: "", city: "Langley" });
        render();
        return;
      }
      const del = ev.target.closest("[data-del-addr]");
      if (del) {
        readCustomerDraftFromDom();
        S.draft.serviceAddresses.splice(Number(del.dataset.delAddr), 1);
        render();
        queueCustomerSave();
        return;
      }
      if (ev.target.closest("[data-archive]")) {
        const restore = S.draft && S.draft.archived;
        const ok = await confirmBox(
          restore ? "Restore this customer?" : "Archive this customer?",
          restore ? "They will show in the main list again." : "They will be hidden from the main list. Nothing is deleted.",
          restore ? "Restore" : "Archive"
        );
        if (!ok) return;
        S.draft.archived = !restore;
        queueSave(() => saveCustomer());
        render();
        return;
      }
      if (ev.target.closest("[data-add-svc]")) {
        const ref = S.db.collection("billingServices").doc();
        await ref.set({ name: "New service", unit: "per hour", taxable: false, active: true, sortOrder: 50, ...stamp(true) });
        toast("Service added. Edit the name below.");
        return;
      }
      const arch = ev.target.closest("[data-archive-svc]");
      if (arch) {
        const svc = S.services.find(s => s.id === arch.dataset.archiveSvc);
        if (!svc) return;
        const restore = svc.active === false;
        const ok = await confirmBox(
          restore ? "Restore this service?" : "Archive this service?",
          restore ? "It will be available on new quotes again." : "It will be hidden from new quotes. Existing documents stay the same.",
          restore ? "Restore" : "Archive"
        );
        if (!ok) return;
        queueSave(() => saveService(svc.id, { active: restore }));
      }
    });

    document.addEventListener("input", ev => {
      if (!active()) return;
      if (S.view === "customer" && ev.target.closest("#custForm")) {
        readCustomerDraftFromDom();
        const looks = Notes.notesLookLikeAccessSecret(S.draft.notes);
        let warn = $("#codeWarn");
        if (looks && !warn) {
          warn = document.createElement("div");
          warn.className = "warn-box";
          warn.id = "codeWarn";
          warn.textContent = "These notes look like they may contain a code. Please remove door codes, alarm codes, and key locations before you save.";
          ev.target.closest("#custForm").querySelector(".row-actions")?.before(warn);
        } else if (!looks && warn) {
          warn.remove();
        }
        if (!looks) S.codeOk = false;
        queueCustomerSave();
      }
      if (S.view === "settings" && ev.target.closest("#setForm, #taxSection")) {
        queueSave(() => saveSettings());
      }
      if (S.view === "services" && ev.target.dataset.sf === "name") {
        const id = ev.target.closest("[data-svc]")?.dataset.svc;
        if (id) queueSave(() => saveService(id, { name: ev.target.value }));
      }
    });

    document.addEventListener("change", ev => {
      if (!active()) return;
      if (ev.target.id === "showArchived") { S.showArchived = ev.target.checked; render(); }
      if (ev.target.id === "hasBilling") {
        readCustomerDraftFromDom();
        S.draft.billingAddress = ev.target.checked ? { label: "Billing", line1: "", line2: "", city: "Langley" } : null;
        render();
        queueCustomerSave();
      }
      if (S.view === "settings" && ev.target.dataset.set) queueSave(() => saveSettings());
      if (S.view === "services" && ev.target.dataset.sf === "taxable") {
        const id = ev.target.closest("[data-svc]")?.dataset.svc;
        if (id) queueSave(() => saveService(id, { taxable: ev.target.checked }));
      }
    });
  }

  async function start(opts) {
    S.db = opts.db;
    S.me = opts.me;
    S.isActive = opts.isActive || (() => true);
    $("#main").innerHTML = `<div class="empty">Loading invoices...</div>`;
    try {
      await ensureSetup();
    } catch (e) {
      console.error(e);
      $("#main").innerHTML = `<div class="empty">Could not set up invoices. Check that this account is an owner.</div>`;
      return;
    }
    bind();
    listen();
    S.started = true;
    render();
  }

  async function show(opts) {
    S.isActive = opts.isActive || (() => true);
    S.open = true;
    if (!S.started) {
      await start(opts);
      return;
    }
    const typing = document.activeElement && document.activeElement.matches("input, textarea, select");
    if (!typing) render();
  }

  function hide() {
    S.open = false;
  }

  function isOpen() {
    return S.open;
  }

  window.BillingApp = { show, hide, isOpen, toast };
})();
