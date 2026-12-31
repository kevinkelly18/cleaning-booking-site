/*
 * Public quote page. Reads one quote link and can accept or decline it.
 * It does not write quotes or invoices.
 */
(function () {
  const Money = window.BillingMoney;
  const Docs = window.BillingDocs;
  const page = document.getElementById("quotePage");
  const dlg = document.getElementById("quoteDlg");
  const token = new URLSearchParams(location.search).get("t") || "";

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function show(html) {
    page.innerHTML = html;
  }

  function header() {
    return `<div class="brand">
      <img src="favicon.svg" alt="">
      <div>
        <h1>Kristally Klean</h1>
        <p class="note">Langley, BC</p>
      </div>
    </div>`;
  }

  function confirmResponse(kind) {
    return new Promise(resolve => {
      const decline = kind === "declined";
      dlg.innerHTML = `<form method="dialog">
        <h2>${decline ? "Decline this quote?" : "Accept this quote?"}</h2>
        <p>${decline ? "Kristally Klean will see that you declined." : "Kristally Klean will see that you accepted."}</p>
        ${decline ? `<label>Message, if you want<textarea id="declineNote" maxlength="300" placeholder="Optional"></textarea></label>` : ""}
        <div class="dlg-actions">
          <button class="btn" type="button" data-no>Cancel</button>
          <button class="btn ${decline ? "danger" : "primary"}" type="button" data-yes>${decline ? "Decline quote" : "Accept quote"}</button>
        </div>
      </form>`;
      const done = value => { dlg.close(); resolve(value); };
      dlg.querySelector("[data-no]").onclick = () => done(null);
      dlg.querySelector("[data-yes]").onclick = () => {
        const note = decline ? String(dlg.querySelector("#declineNote").value || "").trim() : "";
        done({ note });
      };
      dlg.showModal();
    });
  }

  function quoteView(link, canRespond) {
    const greeting = link.customerFirstName ? "Hi " + esc(link.customerFirstName) + "," : "Hello,";
    const thanks = link.status === "accepted"
      ? "Thank you. This quote is accepted."
      : link.status === "declined"
        ? "Thank you. This quote is declined."
        : "";
    return `${header()}
      <div class="panel">
        <p>${greeting}</p>
        <h2>Quote ${esc(link.number || "")}</h2>
        <p class="note">Date ${esc(link.issueDate || "")}</p>
        <p>${esc(Docs.cleanTypeLabel(link.cleanType))}</p>
        <p>${esc(Docs.cleanLevelLabel(link.cleanLevel))}</p>
        <p>${esc(String(link.hours ?? ""))} hours at ${esc(Money.formatCad(link.rateCents || 0))} per hour</p>
        <p class="total">Total ${esc(Money.formatCad(link.totalCents || 0))}</p>
        ${link.notes ? `<p>${esc(link.notes)}</p>` : ""}
        <p class="note">Valid until ${esc(link.expiresOn || "")}</p>
        <p class="note">${esc(link.phone || "604-928-5845")} · ${esc(link.email || "krista0509@hotmail.com")}</p>
      </div>
      ${thanks ? `<div class="panel"><p>${esc(thanks)}</p></div>` : ""}
      ${canRespond ? `<div class="actions">
        <button class="btn primary" type="button" data-accept>Accept</button>
        <button class="btn danger" type="button" data-decline>Decline</button>
      </div>` : ""}`;
  }

  async function respond(db, status, note) {
    const patch = {
      status,
      respondedAt: firebase.firestore.FieldValue.serverTimestamp(),
    };
    if (status === "declined" && note) patch.responseNote = note.slice(0, 300);
    await db.doc("quoteLinks/" + token).update(patch);
  }

  async function start() {
    if (!/^[a-f0-9]{32,64}$/.test(token)) {
      show(`${header()}<div class="panel"><p>This quote link is not valid.</p></div>`);
      return;
    }
    const fb = window.startFirebase();
    if (!fb) {
      show(`${header()}<div class="panel"><p>This quote cannot be opened right now. Call or text 604-928-5845.</p></div>`);
      return;
    }
    const ref = fb.db.doc("quoteLinks/" + token);
    let snap;
    try {
      snap = await ref.get();
    } catch (e) {
      show(`${header()}<div class="panel"><p>This quote link is no longer available.</p></div>`);
      return;
    }
    if (!snap.exists) {
      show(`${header()}<div class="panel"><p>This quote link is no longer available.</p></div>`);
      return;
    }
    const link = snap.data();
    const today = Docs.todayYmd();
    const expired = link.status === "sent" && link.expiresOn && link.expiresOn < today;
    if (expired) {
      show(`${header()}<div class="panel"><p>This quote has expired. Call or text 604-928-5845 if you still want a price.</p></div>`);
      return;
    }
    const canRespond = link.status === "sent";
    show(quoteView(link, canRespond));
    page.onclick = async ev => {
      const accept = ev.target.closest("[data-accept]");
      const decline = ev.target.closest("[data-decline]");
      if (!accept && !decline) return;
      const choice = await confirmResponse(decline ? "declined" : "accepted");
      if (!choice) return;
      try {
        await respond(fb.db, decline ? "declined" : "accepted", choice.note);
        const fresh = await ref.get();
        show(quoteView(fresh.data(), false));
      } catch (e) {
        console.error(e);
        show(`${header()}<div class="panel"><p>Could not save your answer. Please try again, or call 604-928-5845.</p></div>`);
      }
    };
  }

  start();
})();
