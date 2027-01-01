/*
 * Cleaner team app. Shows only assigned jobs and the cleaner's own hours.
 * The job clock is the only clock. Travel time is not paid.
 * Access codes load only after Show codes, and only from the day-of grant.
 * No rates, totals, prices, invoices, or payments.
 */
(() => {
  const A = window.Avail;
  const Access = window.CrewAccess;
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtTime = hm => { if (!hm) return ""; const [h, m] = hm.split(":").map(Number); return ((h % 12) || 12) + ":" + A.pad(m) + (h < 12 ? " am" : " pm"); };
  const clockTime = iso => { const d = new Date(iso); return fmtTime(A.pad(d.getHours()) + ":" + A.pad(d.getMinutes())); };
  const dayLabel = ds => A.parseYmd(ds).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const endTime = j => { const t = A.mins(j.start) + Math.round((Number(j.duration) || 0) * 60); return fmtTime(A.hm(t % 1440)); };
  const mondayOf = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const hrs = n => (Math.round(n * 100) / 100).toFixed(2);
  const digits = p => String(p || "").replace(/[^\d+]/g, "");
  let toastT; const toast = m => { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 3500); };
  const show = html => { $("#main").innerHTML = html; };

  const fb = window.startFirebase();
  if (!fb) { show(`<div class="banner info">This page isn't connected yet.</div>`); return; }
  const db = fb.db, auth = firebase.auth();
  const S = {
    cfg: A.settings(null), names: {}, jobs: [], me: null, emp: null, clock: null,
    week: mondayOf(new Date()), pw: false, loaded: { jobs: false, clock: false },
    view: "jobs", jobId: null, showCodes: false, grant: null, grantError: "",
    clockOutOpen: false, fixTime: false,
  };

  db.doc("public/settings").get().then(x => { S.cfg = A.settings(x.exists ? x.data() : null); $("#bizName").textContent = S.cfg.name; render(); }).catch(() => {});
  db.collection("publicCleaners").get().then(q => { q.docs.forEach(d => S.names[d.id] = d.data().name); render(); }).catch(() => {});

  const signIn = SignIn.setup({ auth, show, toast, title: "Team sign-in", intro: "For Kristally Klean cleaners. Use the email the owner gave you. There is no public sign-up on this page.", allowRegister: false });
  $("#signOut").addEventListener("click", () => auth.signOut().then(() => location.reload()));
  $("#pwBtn").addEventListener("click", () => { S.pw = !S.pw; render(); if (S.pw) $("#pw1")?.focus(); });

  const unsubs = [];
  auth.onAuthStateChanged(async u => {
    unsubs.splice(0).forEach(f => f());
    if (!u) {
      $("#me").textContent = ""; $("#signOut").hidden = true; $("#pwBtn").hidden = true;
      if (signIn.pending) { signIn.pending = false; return; }
      signIn.show(); return;
    }
    const email = (u.email || "").toLowerCase();
    $("#me").textContent = email; $("#signOut").hidden = false; $("#pwBtn").hidden = false;
    if (!u.emailVerified) { signIn.needsVerify(email); return; }
    let staff = null;
    try { staff = await db.doc("staff/" + email).get(); } catch (e) {}
    const data = staff?.exists ? staff.data() : null;
    if (data && (data.role === "owner" || data.role === "staff")) {
      show(`<section class="panel signin"><h2>You're signed in as the owner</h2><p>This page is for cleaners. Your full dashboard is here:</p><div><a class="btn primary" href="admin.html${location.search}">Open the owner dashboard</a></div></section>`); return;
    }
    if (!data || data.role !== "cleaner" || !data.employeeId) {
      show(`<section class="panel signin"><h2>This account isn't set up yet</h2><p><strong>${esc(email)}</strong> isn't on the team list. Ask the owner to give you app access in the dashboard.</p></section>`); return;
    }
    S.me = { email, emp: data.employeeId };
    try { const e = await db.doc("employees/" + data.employeeId).get(); S.emp = e.exists ? e.data() : null; } catch (e) {}
    show(`<div class="empty">Loading your jobs...</div>`);
    unsubs.push(db.collection("jobs").where("staff", "array-contains", data.employeeId).onSnapshot(q => {
      S.jobs = q.docs.map(d => ({ id: d.id, ...d.data() })); S.loaded.jobs = true; render();
    }, () => show(`<div class="banner bad">We couldn't load your jobs. Please refresh.</div>`)));
    unsubs.push(db.doc("jobClocks/" + data.employeeId).onSnapshot(snap => {
      S.clock = snap.exists ? snap.data() : null; S.loaded.clock = true; render();
    }, () => { S.clock = null; S.loaded.clock = true; render(); }));
  });

  function clientOf(j) {
    return j.site || j.customer || {};
  }

  function checklist(j) {
    const items = Array.isArray(j.checklist) ? j.checklist.filter(Boolean) : [];
    if (items.length) return items;
    return j.service ? [j.service] : [];
  }

  function logOf(j) {
    return j.timeLog || {};
  }

  function openJob() {
    if (S.clock && S.clock.jobId) {
      const clocked = S.jobs.find(j => j.id === S.clock.jobId);
      if (clocked && Access.clockOpen(logOf(clocked))) return clocked;
    }
    return S.jobs.find(j => Access.clockOpen(logOf(j))) || null;
  }

  function aimText(j) {
    const minutes = Access.estimateMinutes(j);
    return minutes ? "Aim for: " + Access.aimLabel(minutes) : "";
  }

  function progressBlock(j) {
    const log = logOf(j);
    if (!Access.clockOpen(log)) return "";
    const estimate = Access.estimateMinutes(j);
    const progress = Access.estimateProgress(Access.workedMs(log, new Date()), estimate);
    return `<div class="estimate ${esc(progress.tone)}" data-estimate="${esc(j.id)}">
      <div class="bar"><span style="width:${progress.percent}%"></span></div>
      <div class="left">${esc(progress.label)}</div>
    </div>`;
  }

  function liveClock(j) {
    const log = logOf(j);
    if (!Access.clockOpen(log)) return "";
    return `<div class="live">
      <div class="state">Clocked in</div>
      <div class="tick" data-clock="${esc(j.id)}">${esc(Access.formatClock(Access.workedMs(log, new Date())))}</div>
      ${progressBlock(j)}
    </div>`;
  }

  function jobCard(j, opts = {}) {
    const c = clientOf(j);
    const aim = aimText(j);
    return `<button class="panel job ${esc(j.status)} ${Access.clockOpen(logOf(j)) ? "running" : ""}" type="button" data-act="open-job" data-id="${esc(j.id)}">
      <div class="top"><h3>${esc(c.name || "Client")}</h3>${j.status === "done" ? `<span class="pill">Done</span>` : Access.clockOpen(logOf(j)) ? `<span class="pill">Clocked in</span>` : ""}</div>
      <div class="when">${opts.showDate ? esc(dayLabel(j.date)) + " · " : ""}${esc(fmtTime(j.start))} to ${esc(endTime(j))}</div>
      ${aim ? `<div class="aim">${esc(aim)}</div>` : ""}
      ${c.address ? `<div class="addr">${esc(c.address)}</div>` : ""}
      <div class="note">${esc(checklist(j).join(", "))}</div>
      ${liveClock(j)}
    </button>`;
  }

  function codeBlock() {
    if (!S.showCodes) return `<button class="btn big" type="button" data-act="show-codes">Show codes</button>`;
    if (S.grantError) return `<p class="note">${esc(S.grantError)}</p>`;
    const g = S.grant || {};
    const rows = [
      ["Door code", g.doorCode],
      ["Alarm code", g.alarmCode],
      ["Alarm notes", g.alarmNotes],
      ["Key location", g.keyLocation],
      ["Lockbox", g.lockbox],
      ["Gate code", g.gateCode],
      ["Other notes", g.otherNotes],
    ].filter(([, value]) => value);
    if (!rows.length) return `<p class="note">No access codes are saved for this client.</p>`;
    return `<div class="codes">${rows.map(([label, value]) => `<div><strong>${esc(label)}</strong><div>${esc(value)}</div></div>`).join("")}</div>`;
  }

  function jobDetail(j) {
    const c = clientOf(j);
    const today = Access.pacificYmd(new Date());
    const log = logOf(j);
    const first = String(c.name || "").trim().split(/\s+/)[0] || "there";
    const sms = `Hi ${first}, it's ${S.emp?.name?.split(/\s+/)[0] || "your cleaner"} from ${S.cfg.name}. I'm on my way and should be there soon!`;
    const running = Access.clockOpen(log);
    const aim = aimText(j);
    return `<section class="panel job">
      <button class="btn" type="button" data-act="back-jobs">Back to jobs</button>
      ${running ? liveClock(j) : ""}
      <h2>${esc(c.name || "Client")}</h2>
      <p class="when">${esc(dayLabel(j.date))} · ${esc(fmtTime(j.start))} to ${esc(endTime(j))}</p>
      ${aim ? `<p class="aim">${esc(aim)}</p>` : ""}
      ${c.address ? `<p class="addr">${esc(c.address)}</p>` : ""}
      <h3>Services</h3>
      <ul>${checklist(j).map(item => `<li>${esc(item)}</li>`).join("")}</ul>
      ${j.notes ? `<h3>Job notes</h3><p class="notes">${esc(j.notes)}</p>` : ""}
      ${(j.site && j.site.petsParking) || j.petsParking ? `<h3>Pets and parking</h3><p>${esc((j.site && j.site.petsParking) || j.petsParking)}</p>` : ""}
      ${j.date === today ? `<h3>Access info</h3>${codeBlock()}` : `<p class="note">Access codes show only on the job day.</p>`}
      <div class="actions">
        ${!log.start ? `<button class="btn primary big" type="button" data-act="clock-in" data-id="${esc(j.id)}">Clock in to this job</button>` : ""}
        ${running && !S.clockOutOpen ? `<button class="btn ok big" type="button" data-act="clock-out-ask" data-id="${esc(j.id)}">Clock out</button>` : ""}
        ${log.start ? `<button class="btn" type="button" data-act="fix-time" data-id="${esc(j.id)}">Fix a forgotten time</button>` : ""}
        ${j.status === "scheduled" && log.end ? `<button class="btn ok" type="button" data-act="done" data-id="${esc(j.id)}">Mark done</button>` : ""}
        ${c.address ? `<a class="btn" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(c.address)}" target="_blank" rel="noopener">Directions</a>` : ""}
        ${c.phone ? `<a class="btn" href="sms:${esc(digits(c.phone))}?&body=${esc(encodeURIComponent(sms))}">Text on my way</a><a class="btn" href="tel:${esc(digits(c.phone))}">Call</a>` : ""}
      </div>
      ${log.start ? `<p class="note">Clocked in ${esc(clockTime(log.start))}${log.end ? " · Clocked out " + esc(clockTime(log.end)) : ""}${log.end ? " · Worked " + esc(hrs(Access.paidHours(log))) + " hours" : ""}${log.edited ? " · Edited" : ""}</p>` : ""}
      ${S.clockOutOpen ? clockOutForm(j) : ""}
      ${S.fixTime ? fixForm(j) : ""}
    </section>`;
  }

  function localValue(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.getFullYear() + "-" + A.pad(d.getMonth() + 1) + "-" + A.pad(d.getDate()) + "T" + A.pad(d.getHours()) + ":" + A.pad(d.getMinutes());
  }

  function clockOutForm(j) {
    const log = logOf(j);
    const preview = { ...log, end: new Date().toISOString() };
    const hours = Access.paidHours(preview);
    return `<form id="clockOutForm" class="panel confirm">
      <h3>Clock out of this job?</h3>
      <p>Worked time so far is ${esc(Access.formatClock(Access.workedMs(preview, new Date())))}. Saved hours will be ${esc(hrs(hours))}.</p>
      <p class="note">Hours are counted in half hours. ${esc(String(Access.HALF_HOUR_GRACE_MINUTES))} minutes or more over counts as the next half hour.</p>
      <div class="field"><label for="clockNote">Short note (optional)</label><input id="clockNote" maxlength="300" value="${esc(log.note || "")}"></div>
      <button class="btn ok big" type="submit">Clock out</button>
      <button class="btn big" type="button" data-act="clock-out-cancel">Stay clocked in</button>
    </form>`;
  }

  function fixForm(j) {
    const log = logOf(j);
    return `<form id="fixForm" class="panel">
      <h3>Fix a forgotten time</h3>
      <div class="field"><label for="fixStart">Clock in</label><input id="fixStart" type="datetime-local" value="${esc(localValue(log.start))}"></div>
      <div class="field"><label for="fixEnd">Clock out</label><input id="fixEnd" type="datetime-local" value="${esc(localValue(log.end))}"></div>
      <div class="field"><label for="fixNote">Short note</label><input id="fixNote" maxlength="300" value="${esc(log.note || "")}"></div>
      <button class="btn primary big" type="submit">Save times</button>
    </form>`;
  }

  function hoursView() {
    const wk0 = S.week, wk1 = addDays(wk0, 7);
    const inWeek = ds => { const d = A.parseYmd(ds); return d >= wk0 && d < wk1; };
    const rows = S.jobs.filter(j => j.timeLog && j.timeLog.start && inWeek(j.date)).sort((a, b) => (a.date + (a.start || "")).localeCompare(b.date + (b.start || "")));
    const total = rows.reduce((sum, j) => sum + Access.paidHours(logOf(j)), 0);
    const isThisWeek = wk0.getTime() === mondayOf(new Date()).getTime();
    return `<section>
      <div class="weeknav">
        <button class="btn" data-act="wk" data-d="-7" type="button">Previous week</button>
        ${isThisWeek ? "" : `<button class="btn" data-act="wk" data-d="0" type="button">This week</button>`}
        <button class="btn" data-act="wk" data-d="7" type="button">Next week</button>
      </div>
      <div class="stats">
        <div class="stat"><div class="v">${esc(hrs(total))}</div><div class="l">worked hours</div></div>
      </div>
      <div class="list" style="margin-top:12px">${rows.length ? rows.map(j => {
        const c = clientOf(j);
        const log = logOf(j);
        const hours = log.end ? hrs(Access.paidHours(log)) + " hours" : "still clocked in";
        return `<article class="panel"><strong>${esc(c.name || "Client")}</strong><div class="note">${esc(dayLabel(j.date))} · ${log.start ? esc(clockTime(log.start)) : ""}${log.end ? " to " + esc(clockTime(log.end)) : ""} · ${esc(hours)}${log.edited ? " · Edited" : ""}</div></article>`;
      }).join("") : `<div class="empty">No job hours logged this week.</div>`}</div>
    </section>`;
  }

  function render() {
    if (!S.me || !S.loaded.jobs || !S.loaded.clock) return;
    const today = Access.pacificYmd(new Date());
    const in14 = Access.pacificYmd(addDays(new Date(), 14));
    const live = S.jobs.filter(j => j.status === "scheduled" || j.status === "done");
    const todays = live.filter(j => j.date === today).sort((a, b) => (a.start || "").localeCompare(b.start || ""));
    const upcoming = S.jobs.filter(j => j.status === "scheduled" && j.date > today && j.date <= in14).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
    const first = (S.emp?.name || "").split(/\s+/)[0];
    const current = S.jobs.find(j => j.id === S.jobId);

    const tabs = `<div class="navtabs">
      <button class="btn ${S.view !== "hours" ? "primary" : ""}" type="button" data-act="view-jobs">My jobs</button>
      <button class="btn ${S.view === "hours" ? "primary" : ""}" type="button" data-act="view-hours">My hours</button>
    </div>`;

    let body = "";
    if (S.view === "job" && current) body = jobDetail(current);
    else if (S.view === "hours") body = hoursView();
    else body = `
      <section><h2>Today</h2><div class="list">${todays.length ? todays.map(j => jobCard(j)).join("") : `<div class="empty">No jobs today.</div>`}</div></section>
      <section><h2>Upcoming</h2><div class="list">${upcoming.length ? upcoming.map(j => jobCard(j, { showDate: true })).join("") : `<div class="empty">Nothing booked for you yet.</div>`}</div></section>`;

    show(`
      ${S.pw ? `<form class="panel signin" id="pwForm" novalidate><h2>Set your password</h2><p class="note">Next time, sign in with ${esc(S.me.email)} and this password.</p>
        <div class="field"><label for="pw1">New password (at least 12 characters)</label><input id="pw1" type="password" autocomplete="new-password" minlength="12"></div>
        <div class="field"><label for="pw2">Type it again</label><input id="pw2" type="password" autocomplete="new-password"></div>
        <div style="display:flex;gap:8px"><button class="btn primary" type="submit">Save password</button><button class="btn" id="pwCancel" type="button">Cancel</button></div></form>` : ""}
      <section class="panel hello">
        <div class="big">${first ? `Hi ${esc(first)}` : "Hi"}</div>
        <p class="note">Clock in when you arrive at the job. Travel time is not paid.</p>
      </section>
      ${tabs}
      ${body}`);
    tickClocks();
  }

  function tickClocks() {
    const now = new Date();
    document.querySelectorAll("[data-clock]").forEach(el => {
      const job = S.jobs.find(j => j.id === el.dataset.clock);
      if (!job) return;
      el.textContent = Access.formatClock(Access.workedMs(logOf(job), now));
    });
    document.querySelectorAll("[data-estimate]").forEach(el => {
      const job = S.jobs.find(j => j.id === el.dataset.estimate);
      if (!job) return;
      const progress = Access.estimateProgress(Access.workedMs(logOf(job), now), Access.estimateMinutes(job));
      el.className = "estimate " + progress.tone;
      const bar = el.querySelector(".bar span");
      const left = el.querySelector(".left");
      if (bar) bar.style.width = progress.percent + "%";
      if (left) left.textContent = progress.label;
    });
  }

  function logPayload(job, patch, edited) {
    const prev = logOf(job);
    const end = patch.end != null ? patch.end : (prev.end || "");
    const start = patch.start != null ? patch.start : (prev.start || "");
    return {
      start,
      end,
      workedHours: end ? Access.paidHours({ start, end }) : 0,
      note: patch.note != null ? String(patch.note).slice(0, 300) : (prev.note || ""),
      edited: !!edited || !!prev.edited,
      updatedAt: new Date().toISOString(),
      updatedBy: S.me.email,
    };
  }

  document.addEventListener("click", async ev => {
    if (ev.target.closest("#pwCancel")) { S.pw = false; render(); return; }
    const el = ev.target.closest("[data-act]"); if (!el || !S.me) return;
    const act = el.dataset.act;
    if (act === "wk") { S.week = el.dataset.d === "0" ? mondayOf(new Date()) : addDays(S.week, Number(el.dataset.d)); return render(); }
    if (act === "view-jobs") { S.view = "jobs"; S.jobId = null; S.showCodes = false; S.grant = null; S.clockOutOpen = false; S.fixTime = false; return render(); }
    if (act === "view-hours") { S.view = "hours"; S.clockOutOpen = false; return render(); }
    if (act === "back-jobs") { S.view = "jobs"; S.jobId = null; S.showCodes = false; S.grant = null; S.fixTime = false; S.clockOutOpen = false; return render(); }
    if (act === "open-job") { S.view = "job"; S.jobId = el.dataset.id; S.showCodes = false; S.grant = null; S.grantError = ""; S.fixTime = false; S.clockOutOpen = false; return render(); }
    if (act === "clock-out-ask") { S.clockOutOpen = true; return render(); }
    if (act === "clock-out-cancel") { S.clockOutOpen = false; return render(); }
    if (act === "fix-time") { S.fixTime = true; S.clockOutOpen = false; return render(); }
    if (act === "show-codes") {
      const job = S.jobs.find(j => j.id === S.jobId);
      if (!job || job.date !== Access.pacificYmd(new Date())) return;
      S.showCodes = true;
      try {
        const snap = await db.doc("accessGrants/" + job.id).get();
        S.grant = snap.exists ? snap.data() : null;
        S.grantError = snap.exists ? "" : "No access codes are saved for this job.";
      } catch (e) {
        S.grant = null;
        S.grantError = "Codes are not available right now.";
      }
      return render();
    }
    el.disabled = true;
    try {
      const job = S.jobs.find(j => j.id === el.dataset.id);
      if (act === "clock-in" && job) {
        const open = openJob();
        if (open && open.id !== job.id) {
          el.disabled = false;
          toast("You are already clocked in to another job. Clock out of that job first.");
          return;
        }
        const start = new Date().toISOString();
        const batch = db.batch();
        batch.update(db.doc("jobs/" + job.id), { timeLog: logPayload(job, { start, end: "", note: logOf(job).note || "" }, false) });
        batch.set(db.doc("jobClocks/" + S.me.emp), { jobId: job.id, startedAt: start });
        await batch.commit();
        toast("Clocked in to this job");
      }
      if (act === "done") { await db.doc("jobs/" + el.dataset.id).update({ status: "done", updatedAt: new Date().toISOString(), doneAt: new Date().toISOString(), doneBy: S.me.email }); toast("Marked done."); }
    } catch (e) { el.disabled = false; toast("That didn't save. Check your connection and try again."); }
  });

  document.addEventListener("submit", async ev => {
    if (ev.target.id === "clockOutForm") {
      ev.preventDefault();
      const job = S.jobs.find(j => j.id === S.jobId);
      if (!job) return;
      try {
        const batch = db.batch();
        batch.update(db.doc("jobs/" + job.id), {
          timeLog: logPayload(job, { end: new Date().toISOString(), note: $("#clockNote").value.trim() }, false),
        });
        batch.delete(db.doc("jobClocks/" + S.me.emp));
        await batch.commit();
        if (job.status === "scheduled") {
          await db.doc("jobs/" + job.id).update({ status: "done", updatedAt: new Date().toISOString(), doneAt: new Date().toISOString(), doneBy: S.me.email });
        }
        S.clockOutOpen = false;
        toast("Clocked out");
      } catch (e) { toast("That didn't save. Check your connection and try again."); }
      return;
    }
    if (ev.target.id === "fixForm") {
      ev.preventDefault();
      const job = S.jobs.find(j => j.id === S.jobId);
      if (!job) return;
      const start = $("#fixStart").value ? new Date($("#fixStart").value).toISOString() : "";
      const end = $("#fixEnd").value ? new Date($("#fixEnd").value).toISOString() : "";
      if (!start) return toast("Enter the clock in time.");
      if (end && end <= start) return toast("Clock out must be after clock in.");
      try {
        const open = openJob();
        if (!end && open && open.id !== job.id) return toast("You are already clocked in to another job. Clock out of that job first.");
        const batch = db.batch();
        const timeLog = logPayload(job, { start, end, note: $("#fixNote").value.trim() }, true);
        batch.update(db.doc("jobs/" + job.id), { timeLog });
        if (!end) batch.set(db.doc("jobClocks/" + S.me.emp), { jobId: job.id, startedAt: start });
        else if (S.clock && S.clock.jobId === job.id) batch.delete(db.doc("jobClocks/" + S.me.emp));
        await batch.commit();
        if (end && job.status === "scheduled") {
          await db.doc("jobs/" + job.id).update({ status: "done", updatedAt: new Date().toISOString(), doneAt: new Date().toISOString(), doneBy: S.me.email });
        }
        S.fixTime = false;
        toast("Times saved.");
      } catch (e) { toast("That didn't save. Check your connection and try again."); }
      return;
    }
    if (ev.target.id !== "pwForm") return;
    ev.preventDefault();
    const a = $("#pw1").value, b = $("#pw2").value;
    if (a.length < 12) return toast("Use at least 12 characters.");
    if (a !== b) return toast("The two passwords don't match.");
    try { await auth.currentUser.updatePassword(a); S.pw = false; render(); toast("Password saved. Use it next time you sign in."); }
    catch (e) { toast(signIn.message(e)); }
  });
  setInterval(() => { if (S.me) tickClocks(); }, 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && S.me) tickClocks(); });
})();
