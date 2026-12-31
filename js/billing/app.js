/*
 * Billing, shown inside the admin.html Invoices tab.
 * Stage 2 adds quotes and invoices. Totals use money.js.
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
  const Money = window.BillingMoney;
  const Docs = window.BillingDocs;
  const Store = window.BillingStore;
  const Links = window.BillingLinks;
  const Pdf = window.BillingPdf;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const $ = s => document.querySelector(s);

  const S = {
    db: null,
    me: null,
    view: "home",
    customerId: null,
    q: "",
    showArchived: false,
    statusFilter: "all",
    payments: [],
    exportFrom: "",
    exportTo: "",
    settings: null,
    customers: [],
    services: [],
    quotes: [],
    invoices: [],
    links: [],
    syncing: false,
    save: "idle",
    draft: null,
    editor: null,
    docId: null,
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

  function go(view, id) {
    S.view = view;
    if (view === "customer") S.customerId = id || null;
    else S.customerId = null;
    if (view === "quote" || view === "invoice") S.docId = id || null;
    else S.docId = null;
    S.draft = null;
    S.editor = null;
    S.save = "idle";
    S.q = "";
    S.statusFilter = "all";
    render();
    window.scrollTo(0, 0);
  }

  async function ensureSetup() {
    // Create the owner's members record first. Billing rules check it before any other billing read or write.
    await window.BillingSetup.ensureSetup(S.db, S.me, D);
  }

  function listen() {
    const typing = () => {
      const el = document.activeElement;
      return el && (el.matches("input, textarea, select") || el.closest("#custForm, #setForm, #taxSection, #docForm, [data-svc]"));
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
    S.db.collection("quotes").onSnapshot(snap => {
      S.quotes = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      refreshOpenQuote();
      syncQuoteResponses();
      if (!active()) return;
      if (S.view === "quote" && S.editor && S.editor.status !== "draft") { render(); return; }
      if (typing()) return;
      if (S.view === "quotes" || S.view === "home" || S.view === "quote") render();
    });
    S.db.collection("invoices").onSnapshot(snap => {
      S.invoices = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      refreshOpenInvoice();
      if (!active()) return;
      if (S.view === "invoice" && S.editor && S.editor.status !== "draft") { render(); return; }
      if (typing()) return;
      if (S.view === "invoices" || S.view === "home" || S.view === "invoice") render();
    });
    S.db.collection("payments").onSnapshot(snap => {
      S.payments = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      if (!active() || typing()) return;
      if (S.view === "invoices" || S.view === "home" || S.view === "invoice" || S.view === "export") render();
    });
    S.db.collection("quoteLinks").onSnapshot(snap => {
      S.links = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      syncQuoteResponses();
      if (!active()) return;
      if (S.view === "quote" && S.editor && S.editor.status !== "draft") { render(); return; }
      if (typing()) return;
      if (S.view === "quotes" || S.view === "home" || S.view === "quote") render();
    });
  }

  function refreshOpenQuote() {
    if (!S.editor || S.editor.kind !== "quote" || !S.editor.id || S.editor.status === "draft") return;
    const fresh = S.quotes.find(q => q.id === S.editor.id);
    if (!fresh) return;
    S.editor.status = fresh.status;
    if (fresh.invoiceId) S.editor.invoiceId = fresh.invoiceId;
  }

  function refreshOpenInvoice() {
    if (!S.editor || S.editor.kind !== "invoice" || !S.editor.id || S.editor.status === "draft") return;
    const fresh = S.invoices.find(inv => inv.id === S.editor.id);
    if (!fresh) return;
    S.editor.status = fresh.status;
    S.editor.amountPaidCents = fresh.amountPaidCents;
    S.editor.balanceCents = fresh.balanceCents;
    S.editor.voidReason = fresh.voidReason;
  }

  function overdueDays() {
    const n = Number((S.settings && S.settings.overdueAfterDays) || D.DEFAULT_SETTINGS.overdueAfterDays || 14);
    return Number.isFinite(n) && n > 0 ? n : 14;
  }

  function paymentsFor(invoiceId) {
    return S.payments.filter(p => p.invoiceId === invoiceId)
      .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
  }

  function statusClass(status) {
    return status === "overdue" ? "status overdue" : "status";
  }

  function linkForQuote(quoteId) {
    return S.links.find(link => link.quoteId === quoteId) || null;
  }

  async function syncQuoteResponses() {
    if (S.syncing || !S.db || !S.me) return;
    const pending = S.links.filter(link => {
      if (link.status !== "accepted" && link.status !== "declined") return false;
      const quote = S.quotes.find(q => q.id === link.quoteId);
      return quote && quote.status === "sent";
    });
    if (!pending.length) return;
    S.syncing = true;
    try {
      for (const link of pending) {
        const quote = S.quotes.find(q => q.id === link.quoteId);
        if (!quote || quote.status !== "sent") continue;
        await S.db.doc("quotes/" + quote.id).set({
          status: link.status,
          [link.status === "accepted" ? "acceptedAt" : "declinedAt"]: firebase.firestore.FieldValue.serverTimestamp(),
          ...stamp(false),
        }, { merge: true });
      }
    } catch (e) {
      console.error(e);
    } finally {
      S.syncing = false;
    }
  }

  function subnav() {
    const cur = S.view === "customer" ? "customers" : (S.view === "quote" ? "quotes" : (S.view === "invoice" ? "invoices" : S.view));
    return `<nav class="subnav" aria-label="Invoices sections">
      <button type="button" data-inv="home" aria-selected="${cur === "home"}">Home</button>
      <button type="button" data-inv="quotes" aria-selected="${cur === "quotes"}">Quotes</button>
      <button type="button" data-inv="invoices" aria-selected="${cur === "invoices"}">Invoices</button>
      <button type="button" data-inv="customers" aria-selected="${cur === "customers"}">Customers</button>
      <button type="button" data-inv="services" aria-selected="${cur === "services"}">Services</button>
      <button type="button" data-inv="settings" aria-selected="${cur === "settings"}">Settings</button>
      <button type="button" data-inv="export" aria-selected="${cur === "export"}">Export</button>
    </nav>`;
  }

  function statusLabel(status) {
    const map = { draft: "Draft", sent: "Sent", accepted: "Accepted", declined: "Declined", expired: "Expired", void: "Void", partly_paid: "Partly paid", paid: "Paid", overdue: "Overdue" };
    return map[status] || status;
  }

  function homeView() {
    const today = Docs.todayYmd();
    const t = Docs.homeTotals(S.quotes, S.invoices, today, { overdueAfterDays: overdueDays(), payments: S.payments });
    return `
      <div class="stats">
        <div class="stat"><div class="v">${esc(Money.formatCad(t.outstandingCents))}</div><div class="l">Total owed</div></div>
        <div class="stat"><div class="v">${esc(String(t.overdueCount))}</div><div class="l">Overdue</div></div>
        <div class="stat"><div class="v">${esc(Money.formatCad(t.paidThisMonthCents))}</div><div class="l">Paid this month</div></div>
        <div class="stat"><div class="v">${esc(Money.formatCad(t.awaitingReplyCents))}</div><div class="l">Quotes awaiting reply</div></div>
      </div>
      <div class="actions">
        <button class="btn primary big" type="button" data-new-quote>New quote</button>
        <button class="btn primary big" type="button" data-new-invoice>New invoice</button>
      </div>
      <div class="panel">
        <h2>Quotes and invoices</h2>
        <p class="note">Record a payment on a sent invoice. Unpaid invoices turn overdue after ${esc(String(overdueDays()))} days.</p>
      </div>
      ${recentInvoiceBadges()}
      ${recentQuoteBadges()}`;
  }

  function recentInvoiceBadges() {
    const today = Docs.todayYmd();
    const rows = S.invoices.slice().sort((a, b) => String(b.number || "").localeCompare(String(a.number || ""))).slice(0, 5);
    if (!rows.length) return "";
    return `<div class="panel">
      <h2>Recent invoices</h2>
      <div class="list">${rows.map(doc => {
        const status = Docs.displayInvoiceStatus(doc, today, overdueDays());
        return `<button class="card" type="button" data-open-doc="invoice" data-id="${esc(doc.id)}">
          <h3>${esc(doc.number || "Draft")} · ${esc(doc.customerName || "No customer yet")}</h3>
          <div class="meta"><span class="${statusClass(status)}">${esc(statusLabel(status))}</span> · Balance ${esc(Money.formatCad(Docs.invoiceBalanceCents(doc)))}</div>
        </button>`;
      }).join("")}</div>
    </div>`;
  }

  function recentQuoteBadges() {
    const today = Docs.todayYmd();
    const rows = S.quotes.slice().sort((a, b) => String(b.number || "").localeCompare(String(a.number || ""))).slice(0, 5);
    if (!rows.length) return "";
    return `<div class="panel">
      <h2>Recent quotes</h2>
      <div class="list">${rows.map(doc => {
        const status = Docs.displayQuoteStatus(doc, today);
        return `<button class="card" type="button" data-open-doc="quote" data-id="${esc(doc.id)}">
          <h3>${esc(doc.number || "Draft")} · ${esc(doc.customerName || "No customer yet")}</h3>
          <div class="meta"><span class="status">${esc(statusLabel(status))}</span> · <span class="clean-label">${esc(Docs.cleanListLabel(doc))}</span> · ${esc(Money.formatCad(doc.totalCents || 0))}</div>
        </button>`;
      }).join("")}</div>
    </div>`;
  }

  function statusFilterOptions(kind) {
    const options = kind === "quotes"
      ? [["all", "All statuses"], ["draft", "Draft"], ["sent", "Sent"], ["accepted", "Accepted"], ["declined", "Declined"], ["expired", "Expired"]]
      : kind === "invoices"
        ? [["all", "All statuses"], ["draft", "Draft"], ["sent", "Sent"], ["partly_paid", "Partly paid"], ["paid", "Paid"], ["overdue", "Overdue"], ["void", "Void"]]
        : [["all", "All customers"], ["active", "Active"], ["archived", "Archived"]];
    return options.map(([value, label]) => `<option value="${value}" ${S.statusFilter === value ? "selected" : ""}>${label}</option>`).join("");
  }

  function listTools(kind, placeholder) {
    return `<input class="search" id="listSearch" type="search" placeholder="${esc(placeholder)}" value="${esc(S.q)}" autocomplete="off">
      <div class="field"><label for="statusFilter">Status</label><select id="statusFilter">${statusFilterOptions(kind)}</select></div>`;
  }

  function docListView(kind) {
    const today = Docs.todayYmd();
    const rows = (kind === "quotes" ? S.quotes : S.invoices).slice()
      .sort((a, b) => String(b.number || "").localeCompare(String(a.number || "")))
      .filter(doc => Docs.matchesSearch(doc, S.q))
      .filter(doc => {
        if (S.statusFilter === "all") return true;
        const status = kind === "quotes" ? Docs.displayQuoteStatus(doc, today) : Docs.displayInvoiceStatus(doc, today, overdueDays());
        return status === S.statusFilter;
      });
    const list = rows.length ? rows.map(doc => {
      const status = kind === "quotes" ? Docs.displayQuoteStatus(doc, today) : Docs.displayInvoiceStatus(doc, today, overdueDays());
      const amount = kind === "invoices"
        ? `Balance ${esc(Money.formatCad(Docs.invoiceBalanceCents(doc)))}`
        : esc(Money.formatCad(doc.totalCents || 0));
      return `<button class="card" type="button" data-open-doc="${kind === "quotes" ? "quote" : "invoice"}" data-id="${esc(doc.id)}">
        <h3>${esc(doc.number || "Draft")} · ${esc(doc.customerName || "No customer yet")}</h3>
        <div class="meta"><span class="${statusClass(status)}">${esc(statusLabel(status))}</span> · <span class="clean-label">${esc(Docs.cleanListLabel(doc))}</span> · ${amount}</div>
      </button>`;
    }).join("") : `<div class="empty">${(kind === "quotes" ? S.quotes : S.invoices).length ? "Nothing matches that search." : (kind === "quotes" ? "No quotes yet. Make the first one when a customer asks for a price." : "No invoices yet. Make one here, or create one from an accepted quote.")}</div>`;
    return `
      <div class="section-head">
        <h2>${kind === "quotes" ? "Quotes" : "Invoices"}</h2>
        <button class="btn primary" type="button" data-new-${kind === "quotes" ? "quote" : "invoice"}>${kind === "quotes" ? "New quote" : "New invoice"}</button>
      </div>
      ${listTools(kind, "Search by name, number, or amount")}
      <div class="list">${list}</div>`;
  }

  function blankDoc(kind) {
    const today = Docs.todayYmd();
    const settings = { ...D.DEFAULT_SETTINGS, ...(S.settings || {}) };
    return {
      id: null,
      kind,
      status: "draft",
      number: "",
      customerId: "",
      customerName: "",
      customerEmail: "",
      customerPhone: "",
      serviceAddress: null,
      addressIndex: 0,
      cleanType: "home",
      cleanLevel: "standard",
      lines: [Docs.jobLine({ cleanType: "home", cleanLevel: "standard", lines: [] }, !!settings.taxEnabled)],
      notes: "",
      issueDate: today,
      expiryDate: kind === "quote" ? Docs.addDays(today, settings.quoteExpiryDays || 30) : "",
      dueDate: kind === "invoice" ? today : "",
      serviceDate: kind === "invoice" ? today : "",
      terms: settings.defaultTerms || "Due on receipt",
      taxEnabled: !!settings.taxEnabled,
      taxName: settings.taxName || "GST",
      taxRateBps: settings.taxRateBps || 0,
      amountPaidCents: 0,
    };
  }

  function currentDoc() {
    if (S.editor) return S.editor;
    const list = S.view === "invoice" ? S.invoices : S.quotes;
    const found = list.find(d => d.id === S.docId);
    if (found) {
      S.editor = JSON.parse(JSON.stringify(found));
      return S.editor;
    }
    if (S.docId === "new") {
      S.editor = blankDoc(S.view);
      return S.editor;
    }
    return null;
  }

  function customerOptions(selected) {
    const rows = S.customers.filter(c => !c.archived || c.id === selected);
    return `<option value="">Choose a customer</option>` + rows.map(c =>
      `<option value="${esc(c.id)}" ${c.id === selected ? "selected" : ""}>${esc(c.name || "Unnamed customer")}</option>`
    ).join("");
  }

  function addressOptions(customer, index) {
    const addrs = (customer && customer.serviceAddresses) || [];
    if (!addrs.length) return `<option value="0">No service address yet</option>`;
    return addrs.map((a, i) => `<option value="${i}" ${Number(index) === i ? "selected" : ""}>${esc([a.label, a.line1, a.city].filter(Boolean).join(", "))}</option>`).join("");
  }

  function editorView() {
    const doc = currentDoc();
    if (!doc) return `<div class="empty">That document is not in the list. <button class="link" type="button" data-inv="${S.view === "invoice" ? "invoices" : "quotes"}">Back</button></div>`;
    const locked = doc.status && doc.status !== "draft";
    const customer = S.customers.find(c => c.id === doc.customerId);
    const today = Docs.todayYmd();
    const status = doc.kind === "invoice" ? Docs.displayInvoiceStatus(doc, today, overdueDays()) : Docs.displayQuoteStatus(doc, today);
    if (!locked) Docs.syncJobLine(doc);
    const priced = Docs.priceLines(doc.lines || [], Money);
    const totals = Docs.totalsFor(priced, { enabled: !!doc.taxEnabled, name: doc.taxName, rateBps: doc.taxRateBps }, Money);
    const legacy = Docs.isLegacyLines(doc.lines);
    const job = (doc.lines && doc.lines[0]) || Docs.jobLine(doc, false);
    const jobAmount = priced[0] ? priced[0].amountCents : 0;
    const rateValue = job.rateCents == null || job.rateCents === "" ? "" : (Number(job.rateCents) / 100).toFixed(2);
    const lines = legacy ? (doc.lines || []).map((line, i) => {
      const amount = priced[i] ? priced[i].amountCents : 0;
      if (locked) {
        return `<div class="line"><strong>${esc(line.description || "")}</strong><div class="meta">${esc(String(line.qty ?? ""))} hours · ${esc(Money.formatCad(line.rateCents || 0))} · ${esc(Money.formatCad(amount))}${line.taxable ? " · Taxable" : ""}</div></div>`;
      }
      return `<div class="line" data-line="${i}">
        <div class="field"><label>Description</label><input data-line-f="description" value="${esc(line.description || "")}"></div>
        <div class="grid2">
          <div class="field"><label>Hours</label><input data-line-f="qty" inputmode="decimal" value="${esc(line.qty ?? "")}" placeholder="3.5"></div>
          <div class="field"><label>Hourly rate</label><input data-line-f="rate" inputmode="decimal" value="${line.rateCents == null || line.rateCents === "" ? "" : esc((Number(line.rateCents) / 100).toFixed(2))}" placeholder="${esc(D.RATE_HINT)}"></div>
        </div>
        <label class="checkline"><input data-line-f="taxable" type="checkbox" ${line.taxable ? "checked" : ""}> Taxable</label>
        <div class="line-total">${esc(Money.formatCad(amount))}</div>
      </div>`;
    }).join("") : (locked
      ? `<div class="line"><strong>${esc(job.description || Docs.jobDescription(doc.cleanType, doc.cleanLevel))}</strong><div class="meta">${esc(String(job.qty ?? ""))} hours · ${esc(Money.formatCad(job.rateCents || 0))} · ${esc(Money.formatCad(jobAmount))}${job.taxable ? " · Taxable" : ""}</div></div>`
      : `<div class="line" id="jobSection" data-line="0">
          <h3>Job</h3>
          <p class="note" id="jobDesc">${esc(Docs.jobDescription(doc.cleanType, doc.cleanLevel))}</p>
          <div class="grid2">
            <div class="field"><label for="jobHours">Hours</label><input id="jobHours" data-line-f="qty" inputmode="decimal" value="${esc(job.qty ?? "")}" placeholder="3.5"></div>
            <div class="field"><label for="jobRate">Hourly rate</label><input id="jobRate" data-line-f="rate" inputmode="decimal" value="${esc(rateValue)}" placeholder="${esc(D.RATE_HINT)}"></div>
          </div>
          <label class="checkline"><input id="jobTaxable" data-line-f="taxable" type="checkbox" ${job.taxable ? "checked" : ""}> Taxable</label>
          <div class="line-total" id="jobTotal">Total ${esc(Money.formatCad(jobAmount))}</div>
        </div>`);
    const dis = locked ? "disabled" : "";
    const cleanType = Docs.normalizeCleanType(doc.cleanType);
    const cleanLevel = Docs.normalizeCleanLevel(doc.cleanLevel);
    const typeOptions = [
      ["home", "Home cleaning"],
      ["office", "Office cleaning"],
      ["moveout", "Move-out clean"],
    ].map(([value, label]) => `<option value="${value}" ${cleanType === value ? "selected" : ""}>${label}</option>`).join("");
    const levelOptions = [
      ["standard", "Standard clean"],
      ["deep", "Deep clean"],
    ].map(([value, label]) => `<option value="${value}" ${cleanLevel === value ? "selected" : ""}>${label}</option>`).join("");
    return `
      <div class="section-head">
        <h2>${esc(doc.number || "Draft")} · ${doc.kind === "invoice" ? "Invoice" : "Quote"}</h2>
        <button class="save-state" id="saveState" type="button"></button>
      </div>
      <p><span class="status">${esc(statusLabel(status))}</span> <span class="clean-label">${esc(Docs.cleanListLabel(doc))}</span></p>
      <div class="panel" id="docForm">
        <div class="field"><label>Customer</label><select id="docCustomer" ${dis}>${customerOptions(doc.customerId)}</select></div>
        <div class="field"><label>Service address</label><select id="docAddress" ${dis}>${addressOptions(customer, doc.addressIndex || 0)}</select></div>
        <div class="field"><label for="docCleanType">Type of clean</label><select id="docCleanType" ${dis}>${typeOptions}</select></div>
        <div class="field"><label for="docCleanLevel">Clean level</label><select id="docCleanLevel" ${dis}>${levelOptions}</select></div>
        ${legacy ? `<div class="section-head"><h3>Lines</h3></div>` : ""}
        <div class="list">${lines}</div>
        <div class="grid2">
          <div class="field"><label>Issue date</label><input id="docIssue" type="date" value="${esc(doc.issueDate || "")}" ${dis}></div>
          ${doc.kind === "quote"
            ? `<div class="field"><label>Expiry date</label><input id="docExpiry" type="date" value="${esc(doc.expiryDate || "")}" ${dis}></div>`
            : `<div class="field"><label>Due date</label><input id="docDue" type="date" value="${esc(doc.dueDate || "")}" ${dis}></div>`}
        </div>
        ${doc.kind === "invoice" ? `<div class="field"><label>Service date</label><input id="docService" type="date" value="${esc(doc.serviceDate || "")}" ${dis}></div>` : ""}
        <div class="field">
          <label>Notes</label>
          <p class="reminder">Never save door codes, alarm codes or where keys are kept.</p>
          <textarea id="docNotes" ${dis}>${esc(doc.notes || "")}</textarea>
        </div>
        <div class="panel" id="docTotals">
          ${totals.taxEnabled ? `<div>Subtotal ${esc(Money.formatCad(totals.subtotalCents))}</div><div>${esc(totals.taxName || "Tax")} ${esc(Money.formatCad(totals.taxCents))}</div>` : `<p class="note">Tax is off. No tax line is shown.</p>`}
          <strong>Total ${esc(Money.formatCad(doc.kind === "invoice" && locked ? (doc.totalCents || totals.totalCents) : totals.totalCents))}</strong>
          ${doc.kind === "invoice" && locked ? `<div>Paid ${esc(Money.formatCad(doc.amountPaidCents || 0))}</div><strong>Balance due ${esc(Money.formatCad(Docs.invoiceBalanceCents(doc)))}</strong>` : ""}
        </div>
        ${doc.kind === "invoice" && locked ? paymentPanel(doc) : ""}
        <div class="row-actions">
          <button class="btn" type="button" data-inv="${doc.kind === "invoice" ? "invoices" : "quotes"}">Back</button>
          <button class="btn" type="button" data-pdf>Share PDF</button>
          ${!locked ? `<button class="btn primary" type="button" data-mark-sent>Mark as sent</button>` : ""}
          ${!locked ? `<button class="btn danger" type="button" data-del-draft>Delete draft</button>` : ""}
          ${doc.kind === "quote" && (doc.status === "sent" || doc.status === "accepted" || doc.status === "declined") ? quoteLinkButtons(doc) : ""}
          ${doc.kind === "quote" && doc.status === "sent" ? `<button class="btn primary" type="button" data-accept>Mark accepted</button><button class="btn" type="button" data-decline>Mark declined</button>` : ""}
          ${doc.kind === "quote" && doc.status === "accepted" ? `<button class="btn primary" type="button" data-make-invoice>Create invoice</button>` : ""}
          ${doc.kind === "invoice" && (doc.status === "sent" || doc.status === "partly_paid") && !(doc.amountPaidCents > 0) ? `<button class="btn danger" type="button" data-void>Void invoice</button>` : ""}
        </div>
        ${doc.kind === "invoice" && doc.status === "void" ? `<p class="note">Voided: ${esc(doc.voidReason || "")}</p>` : ""}
        ${doc.kind === "quote" ? quoteLinkPanel(doc) : ""}
      </div>`;
  }

  function paymentPanel(doc) {
    if (doc.status === "void" || doc.status === "draft") return "";
    const balance = Docs.invoiceBalanceCents(doc);
    const rows = paymentsFor(doc.id);
    const today = Docs.todayYmd();
    const amountDefault = (balance / 100).toFixed(2);
    const list = rows.length ? rows.map(p => `<div class="pay-row">
        <div><strong>${esc(Money.formatCad(p.amountCents || 0))}</strong> · ${esc(Docs.methodLabel(p.method))} · ${esc(p.date || "")}</div>
        ${p.reference ? `<div class="note">Reference ${esc(p.reference)}</div>` : ""}
        ${p.note ? `<div class="note">${esc(p.note)}</div>` : ""}
        <button class="btn danger" type="button" data-del-pay="${esc(p.id)}">Delete payment</button>
      </div>`).join("") : `<p class="note">No payments recorded yet.</p>`;
    const form = balance > 0 ? `<div class="panel" id="payForm">
        <h3>Record payment</h3>
        <div class="field"><label for="payAmount">Amount</label><input id="payAmount" inputmode="decimal" value="${esc(amountDefault)}"></div>
        <div class="field"><label for="payDate">Date</label><input id="payDate" type="date" value="${esc(today)}"></div>
        <div class="field"><label for="payMethod">Method</label><select id="payMethod">
          <option value="etransfer" selected>E-transfer</option>
          <option value="cash">Cash</option>
          <option value="cheque">Cheque</option>
        </select></div>
        <div class="field"><label for="payRef">Reference or note</label><input id="payRef" maxlength="80" placeholder="Optional"></div>
        <button class="btn primary" type="button" data-record-pay>Record payment</button>
      </div>` : `<p class="note">This invoice is paid.</p>`;
    return `<div class="panel" id="paymentsBox">
      <h3>Payments</h3>
      ${list}
      ${form}
    </div>`;
  }

  function quoteLinkButtons(doc) {
    const link = linkForQuote(doc.id);
    if (!link) {
      return doc.status === "sent" ? `<button class="btn primary" type="button" data-make-link>Create share link</button>` : "";
    }
    return `<button class="btn" type="button" data-copy-link>Copy link</button>
      <button class="btn" type="button" data-share-link>Share link</button>
      <button class="btn danger" type="button" data-revoke-link>Revoke link</button>`;
  }

  function quoteLinkPanel(doc) {
    const link = linkForQuote(doc.id);
    if (!link) return "";
    const url = Links.quoteUrl(link.id);
    const reply = link.status === "accepted" ? "The customer accepted this quote."
      : link.status === "declined" ? "The customer declined this quote."
      : "This link is ready to send.";
    return `<div class="panel" id="quoteLinkBox">
      <p>${esc(reply)}</p>
      ${link.responseNote ? `<p class="note">Customer message: ${esc(link.responseNote)}</p>` : ""}
      <p class="note" id="quoteLinkUrl">${esc(url)}</p>
    </div>`;
  }

  function customerMatches(c, q) {
    if (!q) return true;
    if (Docs.matchesSearch(c, q)) return true;
    const hay = [c.phone, c.email].join(" ").toLowerCase();
    return hay.includes(String(q).trim().toLowerCase());
  }

  function customersView() {
    const q = S.q.trim().toLowerCase();
    const rows = S.customers
      .filter(c => {
        if (S.statusFilter === "archived") return !!c.archived;
        if (S.statusFilter === "active") return !c.archived;
        return true;
      })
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
      ${listTools("customers", "Search by name, phone, or email")}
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
        <div class="field"><label for="s-overdue">Mark unpaid invoices overdue after N days</label><input id="s-overdue" data-set="overdueAfterDays" type="number" min="1" max="365" value="${esc(s.overdueAfterDays || 14)}"></div>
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
    else if (S.view === "quotes") body = docListView("quotes");
    else if (S.view === "invoices") body = docListView("invoices");
    else if (S.view === "quote" || S.view === "invoice") body = editorView();
    else if (S.view === "customers") body = customersView();
    else if (S.view === "customer") body = customerFormView();
    else if (S.view === "services") body = servicesView();
    else if (S.view === "settings") body = settingsView();
    else if (S.view === "export") body = exportView();
    main.innerHTML = `<div class="invoices-app">${subnav()}${body}</div>`;
    setSave(S.save);
    const search = $("#listSearch");
    if (search) {
      search.addEventListener("input", () => {
        S.q = search.value;
        render();
        const el = $("#listSearch");
        if (el) { el.focus(); el.selectionStart = el.selectionEnd = el.value.length; }
      });
    }
    const filter = $("#statusFilter");
    if (filter) filter.addEventListener("change", () => { S.statusFilter = filter.value; render(); });
  }

  function exportRange() {
    const today = Docs.todayYmd();
    if (!S.exportFrom) S.exportFrom = today.slice(0, 8) + "01";
    if (!S.exportTo) S.exportTo = today;
    return { from: S.exportFrom, to: S.exportTo };
  }

  function exportView() {
    const range = exportRange();
    return `<div class="section-head"><h2>Export</h2></div>
      <div class="panel" id="exportForm">
        <p class="note">Download invoices or payments for a date range. Exports include names and amounts only. No addresses, phones, or emails.</p>
        <div class="grid2">
          <div class="field"><label for="exportFrom">From</label><input id="exportFrom" type="date" value="${esc(range.from)}"></div>
          <div class="field"><label for="exportTo">To</label><input id="exportTo" type="date" value="${esc(range.to)}"></div>
        </div>
        <button class="btn primary" type="button" data-export="invoices">Download invoices CSV</button>
        <button class="btn primary" type="button" data-export="payments">Download payments CSV</button>
      </div>`;
  }

  async function shareCsv(filename, csv) {
    const blob = new Blob([csv], { type: "text/csv" });
    const file = new File([blob], filename, { type: "text/csv" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: filename });
      return;
    }
    Pdf.downloadBlob(blob, filename);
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
      else if (k === "overdueAfterDays") s.overdueAfterDays = Math.max(1, Math.min(365, Number(el.value) || 14));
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

  function readEditorFromDom() {
    const doc = S.editor;
    if (!doc || doc.status !== "draft") return;
    const customerId = $("#docCustomer") ? $("#docCustomer").value : doc.customerId;
    const customer = S.customers.find(c => c.id === customerId);
    doc.customerId = customerId || "";
    if (customer) {
      doc.customerName = customer.name || "";
      doc.customerEmail = customer.email || "";
      doc.customerPhone = customer.phone || "";
      const idx = $("#docAddress") ? Number($("#docAddress").value) || 0 : 0;
      doc.addressIndex = idx;
      doc.serviceAddress = (customer.serviceAddresses && customer.serviceAddresses[idx]) || null;
    }
    if ($("#docCleanType")) doc.cleanType = $("#docCleanType").value;
    if ($("#docCleanLevel")) doc.cleanLevel = $("#docCleanLevel").value;
    doc.cleanType = Docs.normalizeCleanType(doc.cleanType);
    doc.cleanLevel = Docs.normalizeCleanLevel(doc.cleanLevel);
    if ($("#docIssue")) doc.issueDate = $("#docIssue").value;
    if ($("#docExpiry")) doc.expiryDate = $("#docExpiry").value;
    if ($("#docDue")) doc.dueDate = $("#docDue").value;
    if ($("#docService")) doc.serviceDate = $("#docService").value;
    if ($("#docNotes")) doc.notes = $("#docNotes").value;
    doc.lines = (doc.lines || []).map((line, i) => {
      const row = document.querySelector(`[data-line="${i}"]`);
      if (!row) return line;
      const desc = row.querySelector('[data-line-f="description"]');
      const qty = row.querySelector('[data-line-f="qty"]');
      const rate = row.querySelector('[data-line-f="rate"]');
      const taxable = row.querySelector('[data-line-f="taxable"]');
      const service = row.querySelector("[data-line-service]");
      const rateCents = rate && rate.value.trim() ? Money.parseCad(rate.value) : null;
      return {
        ...line,
        serviceId: service && service.value ? service.value : null,
        description: desc ? desc.value : line.description,
        qty: qty ? qty.value : line.qty,
        rateCents,
        taxable: taxable ? taxable.checked : !!line.taxable,
      };
    });
    Docs.syncJobLine(doc);
  }

  function refreshLiveTotal() {
    const doc = S.editor;
    if (!doc) return;
    const priced = Docs.priceLines(doc.lines || [], Money);
    const totals = Docs.totalsFor(priced, { enabled: !!doc.taxEnabled, name: doc.taxName, rateBps: doc.taxRateBps }, Money);
    const jobTotal = $("#jobTotal");
    if (jobTotal) jobTotal.textContent = "Total " + Money.formatCad(priced[0] ? priced[0].amountCents : 0);
    const box = $("#docTotals");
    if (!box) return;
    box.innerHTML = `${totals.taxEnabled ? `<div>Subtotal ${esc(Money.formatCad(totals.subtotalCents))}</div><div>${esc(totals.taxName || "Tax")} ${esc(Money.formatCad(totals.taxCents))}</div>` : `<p class="note">Tax is off. No tax line is shown.</p>`}<strong>Total ${esc(Money.formatCad(totals.totalCents))}</strong>`;
  }

  function editorPayload(doc) {
    const priced = Docs.priceLines(doc.lines || [], Money);
    const totals = Docs.totalsFor(priced, { enabled: !!doc.taxEnabled, name: doc.taxName, rateBps: doc.taxRateBps }, Money);
    const body = {
      kind: doc.kind,
      status: doc.status || "draft",
      customerId: doc.customerId || "",
      customerName: doc.customerName || "",
      customerEmail: doc.customerEmail || "",
      customerPhone: doc.customerPhone || "",
      serviceAddress: doc.serviceAddress || null,
      addressIndex: doc.addressIndex || 0,
      cleanType: Docs.normalizeCleanType(doc.cleanType),
      cleanLevel: Docs.normalizeCleanLevel(doc.cleanLevel),
      lines: priced,
      notes: doc.notes || "",
      issueDate: doc.issueDate || "",
      expiryDate: doc.expiryDate || "",
      dueDate: doc.dueDate || "",
      serviceDate: doc.serviceDate || "",
      terms: doc.terms || "Due on receipt",
      taxEnabled: !!doc.taxEnabled,
      taxName: doc.taxName || "GST",
      taxRateBps: Number(doc.taxRateBps) || 0,
      subtotalCents: totals.subtotalCents,
      taxableSubtotalCents: totals.taxableSubtotalCents,
      taxCents: totals.taxCents,
      totalCents: totals.totalCents,
    };
    if (doc.kind === "invoice") {
      body.amountPaidCents = Number(doc.amountPaidCents) || 0;
      body.balanceCents = totals.totalCents - body.amountPaidCents;
      body.quoteId = doc.quoteId || null;
      body.quoteNumber = doc.quoteNumber || "";
    }
    return body;
  }

  async function saveEditor() {
    readEditorFromDom();
    const doc = S.editor;
    if (!doc || doc.status !== "draft") return;
    if (!doc.customerId) return;
    if (Notes.notesLookLikeAccessSecret(doc.notes) && !S.codeOk) {
      const ok = await confirmBox(
        "These notes may contain a code",
        "Never save door codes, alarm codes or where keys are kept. Save these notes anyway?",
        "Save anyway"
      );
      if (!ok) { setSave("idle"); return; }
      S.codeOk = true;
    }
    const kind = doc.kind === "invoice" ? "invoices" : "quotes";
    const payload = editorPayload(doc);
    if (!doc.id) {
      const saved = await Store.saveNew(S.db, kind, payload, S.me);
      doc.id = saved.id;
      doc.number = saved.number;
      S.docId = saved.id;
    } else {
      await Store.saveDraft(S.db, kind, doc.id, payload, S.me);
    }
  }

  function queueEditorSave() {
    if (!S.editor || S.editor.status !== "draft") return;
    queueSave(() => saveEditor());
  }

  function reasonBox(title, body, okLabel) {
    return new Promise(resolve => {
      let dlg = $("#invDlg");
      if (!dlg) {
        dlg = document.createElement("dialog");
        dlg.id = "invDlg";
        document.body.appendChild(dlg);
      }
      dlg.innerHTML = `<form method="dialog" novalidate><h2>${esc(title)}</h2><p>${esc(body)}</p>
        <label>Reason<textarea id="voidReason"></textarea></label>
        <div class="dlg-actions">
          <button class="btn" type="button" data-no>Cancel</button>
          <button class="btn primary" type="button" data-yes>${esc(okLabel || "Yes")}</button>
        </div></form>`;
      const done = v => { dlg.close(); resolve(v); };
      dlg.querySelector("[data-no]").onclick = () => done(null);
      dlg.querySelector("[data-yes]").onclick = () => done(String(dlg.querySelector("#voidReason").value || "").trim());
      dlg.showModal();
    });
  }

  function bind() {
    document.addEventListener("click", async ev => {
      if (!active()) return;
      const sub = ev.target.closest("[data-inv]");
      if (sub) { go(sub.dataset.inv); return; }
      if (ev.target.closest("[data-new-quote]")) { go("quote", "new"); return; }
      if (ev.target.closest("[data-new-invoice]")) { go("invoice", "new"); return; }
      const openDoc = ev.target.closest("[data-open-doc]");
      if (openDoc) { go(openDoc.dataset.openDoc, openDoc.dataset.id); return; }
      const cleanTypeBtn = ev.target.closest("[data-clean-type]");
      if (cleanTypeBtn && S.editor && S.editor.status === "draft") {
        readEditorFromDom();
        S.editor.cleanType = Docs.normalizeCleanType(cleanTypeBtn.dataset.cleanType);
        Docs.syncJobLine(S.editor);
        render();
        queueEditorSave();
        return;
      }
      const cleanLevelBtn = ev.target.closest("[data-clean-level]");
      if (cleanLevelBtn && S.editor && S.editor.status === "draft") {
        readEditorFromDom();
        S.editor.cleanLevel = Docs.normalizeCleanLevel(cleanLevelBtn.dataset.cleanLevel);
        Docs.syncJobLine(S.editor);
        render();
        queueEditorSave();
        return;
      }
      if (ev.target.closest("[data-mark-sent]")) {
        readEditorFromDom();
        const doc = S.editor;
        if (!doc || !doc.customerId) { toast("Choose a customer before marking this sent."); return; }
        const job = doc.lines && doc.lines[0];
        if (!Docs.isLegacyLines(doc.lines) && (!job || job.qty === "" || job.qty == null || job.rateCents == null)) {
          toast("Enter the hours and hourly rate before marking this sent.");
          return;
        }
        const ok = await confirmBox("Mark as sent?", "After this, the quote or invoice is locked. You can still share the PDF.", "Mark as sent");
        if (!ok) return;
        await flushSave(false);
        await saveEditor();
        const settings = { ...D.DEFAULT_SETTINGS, ...(S.settings || {}) };
        const snap = Docs.buildSnapshot({ ...doc, ...editorPayload(doc) }, settings, Money);
        const kind = doc.kind === "invoice" ? "invoices" : "quotes";
        await S.db.doc(kind + "/" + doc.id).set({
          status: "sent",
          snapshot: snap,
          sentAt: firebase.firestore.FieldValue.serverTimestamp(),
          sentDate: Docs.todayYmd(),
          ...stamp(false),
        }, { merge: true });
        doc.status = "sent";
        doc.sentDate = Docs.todayYmd();
        doc.snapshot = snap;
        render();
        return;
      }
      if (ev.target.closest("[data-del-draft]")) {
        const doc = S.editor;
        if (!doc) return;
        const ok = await confirmBox("Delete this draft?", "This draft will be removed. Sent documents cannot be deleted.", "Delete draft");
        if (!ok) return;
        if (doc.id) await S.db.doc((doc.kind === "invoice" ? "invoices" : "quotes") + "/" + doc.id).delete();
        go(doc.kind === "invoice" ? "invoices" : "quotes");
        return;
      }
      if (ev.target.closest("[data-accept]") || ev.target.closest("[data-decline]")) {
        const doc = S.editor;
        const accepted = !!ev.target.closest("[data-accept]");
        const ok = await confirmBox(accepted ? "Mark this quote accepted?" : "Mark this quote declined?", "Use this if the customer answered by phone or in person.", accepted ? "Mark accepted" : "Mark declined");
        if (!ok) return;
        const status = accepted ? "accepted" : "declined";
        await S.db.doc("quotes/" + doc.id).set({
          status,
          [accepted ? "acceptedAt" : "declinedAt"]: firebase.firestore.FieldValue.serverTimestamp(),
          ...stamp(false),
        }, { merge: true });
        const link = linkForQuote(doc.id);
        if (link && link.status === "sent") {
          await S.db.doc("quoteLinks/" + link.id).set({
            status,
            respondedAt: firebase.firestore.FieldValue.serverTimestamp(),
          }, { merge: true });
        }
        doc.status = status;
        render();
        return;
      }
      if (ev.target.closest("[data-make-link]")) {
        const doc = S.editor;
        if (!doc || doc.kind !== "quote" || doc.status !== "sent") return;
        if (Notes.notesLookLikeAccessSecret(doc.notes)) {
          toast("Remove door codes, alarm codes, and key locations from the notes before you share this quote.");
          return;
        }
        const existing = linkForQuote(doc.id);
        if (existing) { render(); return; }
        const token = Links.newToken();
        const payload = Docs.publicQuoteLink({ ...doc, ...editorPayload(doc), id: doc.id, number: doc.number }, Notes.notesLookLikeAccessSecret);
        await S.db.doc("quoteLinks/" + token).set(payload);
        toast("Share link created.");
        render();
        return;
      }
      if (ev.target.closest("[data-copy-link]")) {
        const link = S.editor && linkForQuote(S.editor.id);
        if (!link) return;
        const url = Links.quoteUrl(link.id);
        try {
          await navigator.clipboard.writeText(url);
          toast("Link copied.");
        } catch (e) {
          toast(url);
        }
        return;
      }
      if (ev.target.closest("[data-share-link]")) {
        const link = S.editor && linkForQuote(S.editor.id);
        if (!link) return;
        const url = Links.quoteUrl(link.id);
        if (navigator.share) {
          try {
            await navigator.share({ title: "Quote " + (link.number || ""), text: "Your quote from Kristally Klean", url });
          } catch (e) {
            if (!e || e.name !== "AbortError") toast("Could not open the share menu.");
          }
        } else {
          try {
            await navigator.clipboard.writeText(url);
            toast("Link copied.");
          } catch (err) {
            toast(url);
          }
        }
        return;
      }
      if (ev.target.closest("[data-revoke-link]")) {
        const link = S.editor && linkForQuote(S.editor.id);
        if (!link) return;
        const ok = await confirmBox("Revoke this link?", "The customer will not be able to open it anymore.", "Revoke link");
        if (!ok) return;
        await S.db.doc("quoteLinks/" + link.id).delete();
        toast("Link revoked.");
        render();
        return;
      }
      if (ev.target.closest("[data-make-invoice]")) {
        const doc = S.editor;
        const inv = await Store.createInvoiceFromQuote(S.db, doc.id, S.me, Docs.todayYmd());
        go("invoice", inv.id);
        return;
      }
      if (ev.target.closest("[data-record-pay]")) {
        const doc = S.editor;
        if (!doc || doc.kind !== "invoice") return;
        const amountCents = Money.parseCad($("#payAmount") ? $("#payAmount").value : "");
        const date = $("#payDate") ? $("#payDate").value : Docs.todayYmd();
        const method = $("#payMethod") ? $("#payMethod").value : "etransfer";
        const reference = $("#payRef") ? $("#payRef").value : "";
        if (amountCents == null || amountCents <= 0) { toast("Enter a payment amount."); return; }
        const balance = Docs.invoiceBalanceCents(doc);
        if (amountCents > balance) { toast("That payment is more than the balance due."); return; }
        const ok = await confirmBox("Record this payment?", "The invoice balance will update from this payment.", "Record payment");
        if (!ok) return;
        try {
          await Store.recordPayment(S.db, doc.id, { amountCents, date, method, reference, note: "" }, S.me);
          toast("Payment recorded.");
        } catch (e) {
          toast(e && e.message ? e.message : "Could not record that payment.");
        }
        return;
      }
      const delPay = ev.target.closest("[data-del-pay]");
      if (delPay) {
        const ok = await confirmBox("Delete this payment?", "The invoice balance will be recalculated.", "Delete payment");
        if (!ok) return;
        try {
          await Store.deletePayment(S.db, delPay.dataset.delPay, S.me);
          toast("Payment deleted.");
        } catch (e) {
          toast(e && e.message ? e.message : "Could not delete that payment.");
        }
        return;
      }
      if (ev.target.closest("[data-void]")) {
        const doc = S.editor;
        const reason = await reasonBox("Void this invoice?", "A void invoice stays on file and cannot be deleted.", "Void invoice");
        if (reason == null) return;
        if (!reason) { toast("Enter a reason to void this invoice."); return; }
        await S.db.doc("invoices/" + doc.id).set({
          status: "void",
          voidReason: reason,
          voidedAt: firebase.firestore.FieldValue.serverTimestamp(),
          ...stamp(false),
        }, { merge: true });
        doc.status = "void";
        doc.voidReason = reason;
        render();
        return;
      }
      const exportBtn = ev.target.closest("[data-export]");
      if (exportBtn) {
        if ($("#exportFrom")) S.exportFrom = $("#exportFrom").value;
        if ($("#exportTo")) S.exportTo = $("#exportTo").value;
        const kind = exportBtn.dataset.export;
        const csv = kind === "payments"
          ? Docs.paymentsCsv(S.payments, S.invoices, S.exportFrom, S.exportTo)
          : Docs.invoicesCsv(S.invoices, S.exportFrom, S.exportTo);
        const filename = (kind === "payments" ? "payments" : "invoices") + "-" + (S.exportFrom || "all") + "-to-" + (S.exportTo || "all") + ".csv";
        try {
          await shareCsv(filename, csv);
        } catch (e) {
          if (!e || e.name !== "AbortError") toast("Could not share that file.");
        }
        return;
      }
      if (ev.target.closest("[data-pdf]")) {
        readEditorFromDom();
        const doc = S.editor || currentDoc();
        try {
          const pdfDoc = doc.kind === "invoice" ? { ...doc, payments: paymentsFor(doc.id) } : doc;
          await Pdf.shareOrDownload(pdfDoc, { ...D.DEFAULT_SETTINGS, ...(S.settings || {}) });
        } catch (e) {
          console.error(e);
          toast("Could not make the PDF. Try again.");
        }
        return;
      }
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
      if ((S.view === "quote" || S.view === "invoice") && ev.target.closest("#docForm")) {
        readEditorFromDom();
        refreshLiveTotal();
        queueEditorSave();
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
      if ((S.view === "quote" || S.view === "invoice") && ev.target.closest("#docForm")) {
        if (ev.target.id === "docCleanType" || ev.target.id === "docCleanLevel") {
          readEditorFromDom();
          Docs.syncJobLine(S.editor);
          render();
          queueEditorSave();
          return;
        }
        if (ev.target.id === "docCustomer") {
          readEditorFromDom();
          const customer = S.customers.find(c => c.id === S.editor.customerId);
          S.editor.addressIndex = 0;
          S.editor.serviceAddress = customer && customer.serviceAddresses ? customer.serviceAddresses[0] : null;
          render();
        } else {
          readEditorFromDom();
          refreshLiveTotal();
        }
        queueEditorSave();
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
