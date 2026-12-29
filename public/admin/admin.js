// Hendos admin: enquiries, quotes and invoices. Plain JavaScript, no build step.
(function () {
  const $app = document.getElementById("app");
  const { esc, money, date } = window.HendosDoc;
  let settings = null;

  // ---------- helpers ----------
  async function api(path, opts = {}) {
    const init = { method: opts.method || "GET", headers: {}, credentials: "same-origin" };
    if (opts.body !== undefined) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(opts.body); }
    const r = await fetch("/api" + path, init);
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && !opts.noRedirect) { boot(); throw new Error("Please log in."); }
    if (!r.ok) throw new Error(data.error || "Something went wrong.");
    return data;
  }
  function toast(msg) {
    const t = document.getElementById("toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 2600);
  }
  const todayYmd = () => new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" });
  const cents = (v) => { const n = parseFloat(String(v || "").replace(/[$,\s]/g, "")); return Number.isFinite(n) ? Math.round(n * 100) : 0; };
  const dollarsInput = (c) => (c ? (c / 100).toFixed(2) : "");
  const docLink = (token) => location.origin + "/view/?t=" + token;
  function setNav(name) {
    document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === name));
  }
  function fail(err) { toast(err.message || String(err)); }
  function invoiceState(i) {
    if (i.status === "unpaid" && i.dueDate && i.dueDate < todayYmd()) return "overdue";
    return i.status;
  }

  // ---------- boot / login ----------
  async function boot() {
    document.getElementById("bar").hidden = true;
    const s = await api("/status", { noRedirect: true }).catch(() => ({}));
    if (!s.setUp) return renderSetup(s);
    if (!s.loggedIn) return renderLogin();
    document.getElementById("bar").hidden = false;
    settings = await api("/settings");
    route();
  }

  function renderSetup(s) {
    $app.innerHTML = `<form class="login" id="f">
      <h1>Set up Hendos admin</h1>
      ${s.setupKeyConfigured ? "" : '<p class="warn">The setup key hasn\'t been added in Netlify yet. Add the HENDOS_SETUP_KEY environment variable, redeploy, then come back.</p>'}
      <label class="f">Setup key <span>The word saved in Netlify as HENDOS_SETUP_KEY</span><input name="setupKey" required autocomplete="off"></label>
      <label class="f">New password <span>At least 10 characters</span><input name="password" type="password" minlength="10" required autocomplete="new-password"></label>
      <label class="f">Type it again<input name="password2" type="password" minlength="10" required autocomplete="new-password"></label>
      <button class="btn btn-call" type="submit">Create password</button>
      <p class="error" id="err"></p></form>`;
    document.getElementById("f").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      if (fd.get("password") !== fd.get("password2")) return (document.getElementById("err").textContent = "The two passwords don't match.");
      try { await api("/setup", { method: "POST", body: { setupKey: fd.get("setupKey"), password: fd.get("password") }, noRedirect: true }); boot(); }
      catch (err) { document.getElementById("err").textContent = err.message; }
    };
  }

  function renderLogin() {
    $app.innerHTML = `<form class="login" id="f"><h1>Hendos admin</h1>
      <label class="f">Password<input name="password" type="password" required autocomplete="current-password" autofocus></label>
      <button class="btn btn-call" type="submit">Log in</button><p class="error" id="err"></p></form>`;
    document.getElementById("f").onsubmit = async (e) => {
      e.preventDefault();
      try { await api("/login", { method: "POST", body: { password: new FormData(e.target).get("password") }, noRedirect: true }); boot(); }
      catch (err) { document.getElementById("err").textContent = err.message; }
    };
  }

  document.getElementById("logout").onclick = async () => { await api("/logout", { method: "POST" }).catch(() => {}); boot(); };

  // ---------- router ----------
  function route() {
    const [, section = "enquiries", id] = (location.hash || "#/enquiries").split("/");
    setNav(section);
    const views = { enquiries: id ? enquiryView : enquiriesView, quotes: id ? quoteView : quotesView, invoices: id ? invoiceView : invoicesView, settings: settingsView };
    (views[section] || enquiriesView)(id).catch(fail);
    window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", () => { if (settings) route(); });

  // ---------- enquiries ----------
  let enquiryFilter = "open";
  async function enquiriesView() {
    $app.innerHTML = '<p class="muted">Loading enquiries…</p>';
    const list = await api("/enquiries");
    const open = (e) => ["new", "contacted", "quoted"].includes(e.status);
    const shown = list.filter((e) => enquiryFilter === "all" || (enquiryFilter === "open" ? open(e) : e.status === enquiryFilter));
    $app.innerHTML = `<div class="head"><h1>Enquiries</h1><a class="btn btn-call btn-sm" href="#/enquiries/new">Add a phone enquiry</a></div>
      <div class="filters">${["open", "new", "won", "lost", "all"].map((f) => `<button data-f="${f}" class="${f === enquiryFilter ? "on" : ""}">${f}</button>`).join("")}</div>
      <div class="list">${shown.map((e) => `<a class="row" href="#/enquiries/${e.id}">
        <div><div class="who">${esc(e.name || "No name")} <span class="pill ${e.status}">${esc(e.status)}</span></div>
        <div class="sub">${esc(e.project || "")}${e.address ? " · " + esc(e.address) : ""}</div></div>
        <div class="sub">${esc(date(e.receivedAt))}</div></a>`).join("") || '<p class="muted">No enquiries here yet. Quote requests from the website appear here automatically.</p>'}</div>`;
    $app.querySelectorAll("[data-f]").forEach((b) => (b.onclick = () => { enquiryFilter = b.dataset.f; enquiriesView().catch(fail); }));
  }

  async function enquiryView(id) {
    if (id === "new") {
      $app.innerHTML = `<div class="head"><h1>Add a phone enquiry</h1></div><form class="card" id="f"><div class="grid">
        <label class="f">Name<input name="name" required></label><label class="f">Phone<input name="phone" type="tel"></label>
        <label class="f">Email<input name="email" type="email"></label><label class="f">Address<input name="address"></label>
        <label class="f">What they want built<input name="project"></label></div>
        <label class="f" style="margin-top:12px">Details<textarea name="details"></textarea></label>
        <div class="actions"><button class="btn btn-call" type="submit">Save enquiry</button><a class="btn btn-ghost" href="#/enquiries">Cancel</a></div></form>`;
      document.getElementById("f").onsubmit = async (e) => {
        e.preventDefault();
        try { const en = await api("/enquiries", { method: "POST", body: Object.fromEntries(new FormData(e.target)) }); location.hash = "#/enquiries/" + en.id; } catch (err) { fail(err); }
      };
      return;
    }
    const e = (await api("/enquiries")).find((x) => x.id === id);
    if (!e) { $app.innerHTML = '<p>Enquiry not found.</p>'; return; }
    $app.innerHTML = `<div class="head"><h1>${esc(e.name || "Enquiry")}</h1><a href="#/enquiries">All enquiries</a></div>
      <div class="card"><div class="grid">
        <div><strong>Phone</strong><br>${e.phone ? `<a href="tel:${esc(e.phone)}">${esc(e.phone)}</a>` : "–"}</div>
        <div><strong>Email</strong><br>${e.email ? `<a href="mailto:${esc(e.email)}">${esc(e.email)}</a>` : "–"}</div>
        <div><strong>Address</strong><br>${esc(e.address || "–")}</div>
        <div><strong>Wants</strong><br>${esc(e.project || "–")}</div>
        <div><strong>Best time to inspect</strong><br>${esc(e.inspectionTime || "–")}</div>
        <div><strong>Received</strong><br>${esc(date(e.receivedAt))} · ${esc(e.source)}</div></div>
        ${e.details ? `<p style="margin-top:14px">${esc(e.details).replace(/\n/g, "<br>")}</p>` : ""}
        ${e.photos && e.photos.length ? `<div class="photos" style="margin-top:12px">${e.photos.map((p, i) => `<a href="${esc(p.url)}" target="_blank" rel="noopener">Photo ${i + 1}</a>`).join("")}</div>` : ""}
      </div>
      <div class="card"><div class="grid">
        <label class="f">Status<select id="st">${["new", "contacted", "quoted", "won", "lost", "spam"].map((s) => `<option ${s === e.status ? "selected" : ""}>${s}</option>`).join("")}</select></label>
        <label class="f">Private note<textarea id="note">${esc(e.note || "")}</textarea></label></div>
        <div class="actions"><button class="btn btn-ghost btn-sm" id="save">Save</button><button class="btn btn-call btn-sm" id="q">Create a quote</button></div></div>`;
    document.getElementById("save").onclick = async () => {
      try { await api("/enquiries/" + e.id, { method: "PATCH", body: { status: document.getElementById("st").value, note: document.getElementById("note").value } }); toast("Saved"); } catch (err) { fail(err); }
    };
    document.getElementById("q").onclick = async () => {
      try { const q = await api("/quotes", { method: "POST", body: { enquiryId: e.id } }); location.hash = "#/quotes/" + q.id; } catch (err) { fail(err); }
    };
  }

  // ---------- quotes ----------
  async function quotesView() {
    $app.innerHTML = '<p class="muted">Loading quotes…</p>';
    const list = await api("/quotes");
    $app.innerHTML = `<div class="head"><h1>Quotes</h1><button class="btn btn-call btn-sm" id="new">New quote</button></div>
      <div class="list">${list.map((q) => `<a class="row" href="#/quotes/${q.id}">
        <div><div class="who">${esc(q.number)} · ${esc(q.customer?.name || "No customer")} <span class="pill ${q.status}">${esc(q.status)}</span>${q.invoiceId ? ' <span class="pill paid">invoiced</span>' : ""}</div>
        <div class="sub">${esc(q.title || "")} · ${esc(date(q.issueDate))}${q.viewedAt ? " · seen by customer" : ""}</div></div>
        <div class="amt">${money(q.totalCents)}</div></a>`).join("") || '<p class="muted">No quotes yet.</p>'}</div>`;
    document.getElementById("new").onclick = async () => {
      try { const q = await api("/quotes", { method: "POST", body: {} }); location.hash = "#/quotes/" + q.id; } catch (err) { fail(err); }
    };
  }

  function itemsEditor(items) {
    const row = (it = { description: "", qty: 1, unitCents: 0, gst: true }) => `<tr>
      <td class="desc"><textarea data-k="description" rows="1" placeholder="e.g. Outdoor brick fireplace with chimney and cowl">${esc(it.description)}</textarea></td>
      <td class="qty"><input data-k="qty" type="number" min="0" step="any" value="${esc(it.qty)}" aria-label="Quantity"></td>
      <td class="price"><input data-k="price" inputmode="decimal" value="${esc(dollarsInput(it.unitCents))}" placeholder="0.00" aria-label="Price inc GST"></td>
      <td class="amt"></td><td class="x"><button type="button" title="Remove line" aria-label="Remove line">×</button></td></tr>`;
    return {
      html: `<table class="items-edit"><thead><tr><th>Description</th><th>Qty</th><th>Price inc GST</th><th style="text-align:right">Amount</th><th></th></tr></thead>
        <tbody>${(items.length ? items : [undefined]).map(row).join("")}</tbody></table>
        <button type="button" class="btn btn-ghost btn-sm" data-add>Add a line</button>
        <div class="sum"><div class="big" data-total></div><div class="muted" data-gst></div></div>`,
      bind(root, onChange) {
        const tbody = root.querySelector("tbody");
        const recalc = () => {
          let total = 0;
          tbody.querySelectorAll("tr").forEach((tr) => {
            const q = Number(tr.querySelector('[data-k="qty"]').value) || 0;
            const line = Math.round(q * cents(tr.querySelector('[data-k="price"]').value));
            tr.querySelector(".amt").textContent = money(line); total += line;
          });
          root.querySelector("[data-total]").textContent = "Total " + money(total);
          root.querySelector("[data-gst]").textContent = settings.gstRegistered ? "Includes GST of " + money(Math.round(total / 11)) : "";
          onChange && onChange();
        };
        root.querySelector("[data-add]").onclick = () => { tbody.insertAdjacentHTML("beforeend", row()); recalc(); tbody.lastElementChild.querySelector("textarea").focus(); };
        tbody.addEventListener("input", recalc);
        tbody.addEventListener("click", (e) => { if (e.target.closest(".x button")) { e.target.closest("tr").remove(); recalc(); } });
        recalc();
      },
      read(root) {
        return [...root.querySelectorAll("tbody tr")].map((tr) => ({
          description: tr.querySelector('[data-k="description"]').value,
          qty: Number(tr.querySelector('[data-k="qty"]').value) || 0,
          unitCents: cents(tr.querySelector('[data-k="price"]').value),
          gst: true,
        })).filter((i) => i.description.trim() || i.unitCents);
      },
    };
  }

  function customerFields(c = {}) {
    return `<div class="grid">
      <label class="f">Customer name<input data-c="name" value="${esc(c.name || "")}"></label>
      <label class="f">Phone<input data-c="phone" type="tel" value="${esc(c.phone || "")}"></label>
      <label class="f">Email<input data-c="email" type="email" value="${esc(c.email || "")}"></label>
      <label class="f">Address <span>needed on invoices of $1,000 or more</span><input data-c="address" value="${esc(c.address || "")}"></label></div>`;
  }
  const readCustomer = (root) => Object.fromEntries([...root.querySelectorAll("[data-c]")].map((i) => [i.dataset.c, i.value]));

  function shareButtons(kind, doc) {
    const link = docLink(doc.token);
    const biz = settings.tradingName;
    const msg = kind === "quote"
      ? `Hi ${doc.customer?.name ? doc.customer.name.split(" ")[0] : "there"}, here's your quote ${doc.number} from ${biz}: ${link}`
      : `Hi ${doc.customer?.name ? doc.customer.name.split(" ")[0] : "there"}, here's tax invoice ${doc.number} from ${biz}, due ${date(doc.dueDate)}: ${link}`;
    const subj = (kind === "quote" ? "Quote " : "Tax invoice ") + doc.number + " from " + biz;
    return `<a class="btn btn-ghost btn-sm" data-share href="${doc.customer?.phone ? `sms:${esc(doc.customer.phone.replace(/\s/g, ""))}?&body=${encodeURIComponent(msg)}` : "#"}" ${doc.customer?.phone ? "" : "data-nophone"}>Send by text</a>
      <a class="btn btn-ghost btn-sm" data-share href="mailto:${esc(doc.customer?.email || "")}?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(msg)}">Send by email</a>
      <button class="btn btn-ghost btn-sm" data-copy="${esc(link)}" data-share>Copy link</button>
      <a class="btn btn-ghost btn-sm" href="${esc(link)}" target="_blank" rel="noopener">Open / print PDF</a>`;
  }

  function bindShare(root, before) {
    root.querySelectorAll("[data-share]").forEach((el) => el.addEventListener("click", async (e) => {
      if (el.hasAttribute("data-nophone")) { e.preventDefault(); return toast("Add the customer's phone number first."); }
      if (before) await before();
      if (el.dataset.copy) { e.preventDefault(); navigator.clipboard.writeText(el.dataset.copy).then(() => toast("Link copied"), () => prompt("Copy this link:", el.dataset.copy)); }
    }));
  }

  async function quoteView(id) {
    const q = await api("/quotes/" + id);
    const locked = Boolean(q.invoiceId);
    const ed = itemsEditor(q.items || []);
    $app.innerHTML = `<div class="head"><h1>${esc(q.number)} <span class="pill ${q.status}">${esc(q.status)}</span></h1><a href="#/quotes">All quotes</a></div>
      ${locked ? `<p class="warn">This quote has been turned into an invoice. <a href="#/invoices/${q.invoiceId}">Open the invoice</a>.</p>` : ""}
      <form class="card" id="f">${customerFields(q.customer)}
        <label class="f" style="margin-top:12px">Job title <span>e.g. Outdoor brick fireplace, Point Cook</span><input id="title" value="${esc(q.title || "")}"></label>
        <h3 style="margin-top:18px">Items</h3>${ed.html}
        <div class="grid" style="margin-top:12px"><label class="f">Quote date<input id="issueDate" type="date" value="${esc(q.issueDate)}"></label>
          <label class="f">Valid for (days)<input id="validDays" type="number" min="1" value="${esc(q.validDays)}"></label></div>
        <label class="f" style="margin-top:12px">Notes for the customer<textarea id="notes">${esc(q.notes || "")}</textarea></label>
        <label class="f" style="margin-top:12px">Terms<textarea id="terms">${esc(q.terms || "")}</textarea></label>
        <div class="actions"><button class="btn btn-call" type="submit" ${locked ? "disabled" : ""}>Save</button></div></form>
      <div class="card"><h3>Send and track</h3>
        <div class="actions">${shareButtons("quote", q)}</div>
        <div class="actions">
          ${q.status !== "sent" ? '<button class="btn btn-ghost btn-sm" data-status="sent">Mark as sent</button>' : ""}
          ${q.status !== "accepted" ? '<button class="btn btn-ghost btn-sm" data-status="accepted">Mark accepted</button>' : ""}
          ${q.status !== "declined" ? '<button class="btn btn-ghost btn-sm" data-status="declined">Mark declined</button>' : ""}
          <button class="btn btn-call btn-sm" id="toInv">${locked ? "Open invoice" : "Turn into invoice"}</button>
          <button class="btn btn-ghost btn-sm" id="copy">Copy to a new quote</button>
          ${q.status === "draft" ? '<button class="btn btn-ghost btn-sm" id="del">Delete draft</button>' : ""}
        </div>
        ${q.acceptedName ? `<p>Accepted online by <strong>${esc(q.acceptedName)}</strong> on ${esc(date(q.acceptedAt))}.</p>` : ""}
        <ul class="history">${(q.history || []).map((h) => `<li>${esc(date(h.at))}: ${esc(h.event)}</li>`).join("")}</ul></div>
      <div class="preview" id="pv"></div>`;
    const form = document.getElementById("f");
    const preview = () => {
      const items = ed.read(form);
      let total = 0; items.forEach((i) => (total += Math.round(i.qty * i.unitCents)));
      const gst = settings.gstRegistered ? Math.round(total / 11) : 0;
      const doc = { ...q, customer: readCustomer(form), items, title: document.getElementById("title").value, notes: document.getElementById("notes").value,
        terms: document.getElementById("terms").value, issueDate: document.getElementById("issueDate").value, validDays: Number(document.getElementById("validDays").value) || 30,
        totalCents: total, gstCents: gst, exGstCents: total - gst };
      document.getElementById("pv").innerHTML = '<h3 style="margin-bottom:8px">Preview</h3><div class="doc">' + window.HendosDoc.render("quote", doc, settings) + "</div>";
    };
    ed.bind(form, preview);
    form.addEventListener("input", preview);
    const save = async () => api("/quotes/" + q.id, { method: "PUT", body: { customer: readCustomer(form), items: ed.read(form), title: document.getElementById("title").value,
      notes: document.getElementById("notes").value, terms: document.getElementById("terms").value, issueDate: document.getElementById("issueDate").value, validDays: document.getElementById("validDays").value } });
    form.onsubmit = async (e) => { e.preventDefault(); try { await save(); toast("Quote saved"); } catch (err) { fail(err); } };
    bindShare($app, async () => {
      if (locked) return;
      try { await save(); if (q.status === "draft") { await api(`/quotes/${q.id}/status`, { method: "POST", body: { status: "sent" } }); q.status = "sent"; } } catch (err) { fail(err); }
    });
    $app.querySelectorAll("[data-status]").forEach((b) => (b.onclick = async () => {
      try { if (!locked) await save(); await api(`/quotes/${q.id}/status`, { method: "POST", body: { status: b.dataset.status } }); quoteView(id).catch(fail); toast("Updated"); } catch (err) { fail(err); }
    }));
    document.getElementById("toInv").onclick = async () => {
      if (locked) { location.hash = "#/invoices/" + q.invoiceId; return; }
      if (!confirmText("Turn this quote into a tax invoice? The quote will be locked.")) return;
      try { await save(); const inv = await api(`/quotes/${q.id}/invoice`, { method: "POST" }); location.hash = "#/invoices/" + inv.id; } catch (err) { fail(err); }
    };
    document.getElementById("copy").onclick = async () => { try { const c = await api(`/quotes/${q.id}/copy`, { method: "POST" }); location.hash = "#/quotes/" + c.id; } catch (err) { fail(err); } };
    const del = document.getElementById("del");
    if (del) del.onclick = async () => { if (!confirmText("Delete this draft quote?")) return; try { await api("/quotes/" + q.id, { method: "DELETE" }); location.hash = "#/quotes"; } catch (err) { fail(err); } };
  }

  // Inline confirmation without a browser dialog: second click within 4 seconds confirms.
  function confirmText(msg) {
    const now = Date.now();
    if (confirmText._msg === msg && now - confirmText._at < 4000) { confirmText._msg = null; return true; }
    confirmText._msg = msg; confirmText._at = now; toast(msg + " Tap again to confirm.");
    return false;
  }

  // ---------- invoices ----------
  let invFilter = "unpaid";
  async function invoicesView() {
    $app.innerHTML = '<p class="muted">Loading invoices…</p>';
    const list = await api("/invoices");
    const owing = list.filter((i) => i.status === "unpaid").reduce((s, i) => s + i.totalCents, 0);
    const shown = list.filter((i) => invFilter === "all" || (invFilter === "overdue" ? invoiceState(i) === "overdue" : i.status === invFilter));
    $app.innerHTML = `<div class="head"><h1>Invoices</h1><div class="actions" style="margin:0">
        <a class="btn btn-ghost btn-sm" href="/api/export/invoices.csv">Download for accountant (CSV)</a>
        <button class="btn btn-call btn-sm" id="new">New invoice</button></div></div>
      <p class="muted">Owing: <strong>${money(owing)}</strong></p>
      <div class="filters">${["unpaid", "overdue", "paid", "void", "all"].map((f) => `<button data-f="${f}" class="${f === invFilter ? "on" : ""}">${f}</button>`).join("")}</div>
      <div class="list">${shown.map((i) => `<a class="row" href="#/invoices/${i.id}">
        <div><div class="who">${esc(i.number)} · ${esc(i.customer?.name || "No customer")} <span class="pill ${invoiceState(i)}">${esc(invoiceState(i))}</span></div>
        <div class="sub">${esc(i.title || "")} · due ${esc(date(i.dueDate))}</div></div>
        <div class="amt">${money(i.totalCents)}</div></a>`).join("") || '<p class="muted">No invoices here.</p>'}</div>`;
    $app.querySelectorAll("[data-f]").forEach((b) => (b.onclick = () => { invFilter = b.dataset.f; invoicesView().catch(fail); }));
    document.getElementById("new").onclick = async () => { try { const i = await api("/invoices", { method: "POST", body: {} }); location.hash = "#/invoices/" + i.id; } catch (err) { fail(err); } };
  }

  async function invoiceView(id) {
    const inv = await api("/invoices/" + id);
    const editable = inv.status === "unpaid";
    const ed = itemsEditor(inv.items || []);
    const needsAddress = inv.totalCents >= 100000 && !(inv.customer?.name && inv.customer?.address);
    $app.innerHTML = `<div class="head"><h1>${esc(inv.number)} <span class="pill ${invoiceState(inv)}">${esc(invoiceState(inv))}</span></h1><a href="#/invoices">All invoices</a></div>
      ${!settings.paymentInstructions ? '<p class="warn">Add your bank details under <a href="#/settings">Settings</a> so customers know how to pay.</p>' : ""}
      ${needsAddress ? '<p class="warn">Invoices of $1,000 or more need the customer\'s name and address.</p>' : ""}
      ${inv.quoteId ? `<p class="muted">From quote <a href="#/quotes/${inv.quoteId}">${esc(inv.quoteNumber)}</a></p>` : ""}
      <form class="card" id="f">${customerFields(inv.customer)}
        <label class="f" style="margin-top:12px">Job title<input id="title" value="${esc(inv.title || "")}"></label>
        <h3 style="margin-top:18px">Items</h3>${ed.html}
        <div class="grid" style="margin-top:12px"><label class="f">Issue date<input id="issueDate" type="date" value="${esc(inv.issueDate)}"></label>
          <label class="f">Due date<input id="dueDate" type="date" value="${esc(inv.dueDate)}"></label></div>
        <label class="f" style="margin-top:12px">Notes<textarea id="notes">${esc(inv.notes || "")}</textarea></label>
        <label class="f" style="margin-top:12px">Terms<textarea id="terms">${esc(inv.terms || "")}</textarea></label>
        <div class="actions"><button class="btn btn-call" type="submit" ${editable ? "" : "disabled"}>Save</button></div></form>
      <div class="card"><h3>Send and record payment</h3>
        <div class="actions">${inv.status !== "void" ? shareButtons("invoice", inv) : ""}</div>
        <div class="actions">
          ${inv.status === "unpaid" ? `<label class="f" style="max-width:180px">Paid on<input id="paidDate" type="date" value="${todayYmd()}"></label>
            <label class="f" style="max-width:200px">How<select id="paidMethod"><option>Bank transfer</option><option>Cash</option><option>Card</option><option>Other</option></select></label>
            <button class="btn btn-call btn-sm" id="paid" style="align-self:flex-end">Mark paid</button>` : ""}
          ${inv.status === "paid" ? '<button class="btn btn-ghost btn-sm" id="unpaid">Mark unpaid again</button>' : ""}
          ${inv.status !== "void" ? '<button class="btn btn-ghost btn-sm" id="void">Cancel (void) invoice</button>' : ""}
        </div>
        <p class="muted" style="margin-top:10px">Invoices are never deleted. Voided ones stay on record, as the ATO requires records to be kept for 5 years.</p>
        <ul class="history">${(inv.history || []).map((h) => `<li>${esc(date(h.at))}: ${esc(h.event)}</li>`).join("")}</ul></div>
      <div class="preview" id="pv"></div>`;
    const form = document.getElementById("f");
    if (!editable) form.querySelectorAll("input,textarea,button").forEach((el) => (el.disabled = true));
    const preview = () => {
      const items = ed.read(form);
      let total = 0; items.forEach((i) => (total += Math.round(i.qty * i.unitCents)));
      const gst = settings.gstRegistered ? Math.round(total / 11) : 0;
      const doc = { ...inv, customer: readCustomer(form), items, title: document.getElementById("title").value, notes: document.getElementById("notes").value,
        terms: document.getElementById("terms").value, issueDate: document.getElementById("issueDate").value, dueDate: document.getElementById("dueDate").value,
        totalCents: total, gstCents: gst, exGstCents: total - gst };
      document.getElementById("pv").innerHTML = '<h3 style="margin-bottom:8px">Preview</h3><div class="doc">' + window.HendosDoc.render("invoice", doc, settings) + "</div>";
    };
    ed.bind(form, preview);
    form.addEventListener("input", preview);
    const save = async () => editable && api("/invoices/" + inv.id, { method: "PUT", body: { customer: readCustomer(form), items: ed.read(form), title: document.getElementById("title").value,
      notes: document.getElementById("notes").value, terms: document.getElementById("terms").value, issueDate: document.getElementById("issueDate").value, dueDate: document.getElementById("dueDate").value } });
    form.onsubmit = async (e) => { e.preventDefault(); try { await save(); toast("Invoice saved"); invoiceView(id).catch(fail); } catch (err) { fail(err); } };
    bindShare($app, async () => { try { await save(); } catch (err) { fail(err); } });
    const paid = document.getElementById("paid");
    if (paid) paid.onclick = async () => {
      try { await save(); await api(`/invoices/${inv.id}/paid`, { method: "POST", body: { paidDate: document.getElementById("paidDate").value, method: document.getElementById("paidMethod").value } }); toast("Marked paid"); invoiceView(id).catch(fail); } catch (err) { fail(err); }
    };
    const unpaid = document.getElementById("unpaid");
    if (unpaid) unpaid.onclick = async () => { try { await api(`/invoices/${inv.id}/unpaid`, { method: "POST" }); invoiceView(id).catch(fail); } catch (err) { fail(err); } };
    const voidBtn = document.getElementById("void");
    if (voidBtn) voidBtn.onclick = async () => {
      if (!confirmText("Void this invoice? It stays on record but can't be paid.")) return;
      try { await api(`/invoices/${inv.id}/void`, { method: "POST", body: {} }); invoiceView(id).catch(fail); } catch (err) { fail(err); }
    };
  }

  // ---------- settings ----------
  async function settingsView() {
    const s = await api("/settings");
    $app.innerHTML = `<div class="head"><h1>Settings</h1></div>
      <form class="card" id="f"><h3>Business details on quotes and invoices</h3>
        <p class="muted">The business is the trust, so invoices show the trust's legal name and ABN. Check these with your accountant.</p>
        <div class="grid" style="margin-top:10px">
          <label class="f">Legal name<input name="legalName" value="${esc(s.legalName)}"></label>
          <label class="f">Trading name<input name="tradingName" value="${esc(s.tradingName)}"></label>
          <label class="f">ABN<input name="abn" value="${esc(s.abn)}"></label>
          <label class="f">Phone<input name="phone" value="${esc(s.phone)}"></label>
          <label class="f">Email<input name="email" value="${esc(s.email)}"></label>
          <label class="f">Address<input name="address" value="${esc(s.address)}"></label>
          <label class="f">Website<input name="website" value="${esc(s.website)}"></label>
          <label class="f">Registered for GST<select name="gstRegistered"><option value="true" ${s.gstRegistered ? "selected" : ""}>Yes</option><option value="false" ${s.gstRegistered ? "" : "selected"}>No</option></select></label>
          <label class="f">Quotes valid for (days)<input name="quoteValidDays" type="number" min="1" value="${esc(s.quoteValidDays)}"></label>
          <label class="f">Invoices due after (days)<input name="invoiceDueDays" type="number" min="0" value="${esc(s.invoiceDueDays)}"></label>
        </div>
        <label class="f" style="margin-top:12px">How customers pay <span>Bank name, BSB and account number, as you want them shown on invoices</span><textarea name="paymentInstructions">${esc(s.paymentInstructions)}</textarea></label>
        <label class="f" style="margin-top:12px">Standard quote terms<textarea name="quoteTerms">${esc(s.quoteTerms)}</textarea></label>
        <label class="f" style="margin-top:12px">Standard invoice terms<textarea name="invoiceTerms">${esc(s.invoiceTerms)}</textarea></label>
        <div class="actions"><button class="btn btn-call" type="submit">Save settings</button></div></form>
      <form class="card" id="pw"><h3>Change password</h3><div class="grid" style="margin-top:10px">
        <label class="f">New password <span>At least 10 characters</span><input name="password" type="password" minlength="10" required autocomplete="new-password"></label>
        <label class="f">Type it again<input name="password2" type="password" minlength="10" required autocomplete="new-password"></label></div>
        <div class="actions"><button class="btn btn-ghost" type="submit">Change password</button></div></form>`;
    document.getElementById("f").onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target));
      body.gstRegistered = body.gstRegistered === "true";
      try { settings = await api("/settings", { method: "PUT", body }); toast("Settings saved"); } catch (err) { fail(err); }
    };
    document.getElementById("pw").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      if (fd.get("password") !== fd.get("password2")) return toast("The two passwords don't match.");
      try { await api("/setup", { method: "POST", body: { password: fd.get("password") } }); toast("Password changed"); e.target.reset(); } catch (err) { fail(err); }
    };
  }

  boot();
})();
