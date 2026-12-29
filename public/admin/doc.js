// Renders a quote or tax invoice. Shared by the customer page and the admin preview.
window.HendosDoc = (function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (c) => "$" + (Number(c || 0) / 100).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const date = (ymd) => {
    if (!ymd) return "";
    const d = new Date(ymd.length === 10 ? ymd + "T00:00:00" : ymd);
    return d.toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" });
  };
  const addDays = (ymd, n) => { const d = new Date(ymd + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + Number(n || 0)); return d.toISOString().slice(0, 10); };
  const lines = (s) => esc(s).replace(/\n/g, "<br>");

  function render(kind, doc, biz, opts = {}) {
    const isInvoice = kind === "invoice";
    const heading = isInvoice ? (biz.gstRegistered ? "Tax invoice" : "Invoice") : "Quote";
    const c = doc.customer || {};
    const rows = (doc.items || []).map((it) => {
      const line = Math.round(it.qty * it.unitCents);
      return `<tr><td>${lines(it.description)}${it.gst === false && biz.gstRegistered ? ' <span class="muted">(no GST)</span>' : ""}</td>` +
        `<td class="num">${esc(it.qty)}</td><td class="num">${money(it.unitCents)}</td><td class="num">${money(line)}</td></tr>`;
    }).join("");
    const status = isInvoice
      ? (doc.status === "paid" ? `<span class="stamp paid">Paid ${esc(date(doc.paidDate))}</span>` : doc.status === "void" ? '<span class="stamp void">Cancelled</span>' : "")
      : (doc.status === "accepted" ? `<span class="stamp paid">Accepted ${esc(date(doc.acceptedAt))}</span>` : doc.status === "declined" ? '<span class="stamp void">Declined</span>' : "");
    const meta = isInvoice
      ? `<div><span>Invoice number</span><strong>${esc(doc.number)}</strong></div>
         <div><span>Issue date</span><strong>${esc(date(doc.issueDate))}</strong></div>
         <div><span>Due date</span><strong>${esc(date(doc.dueDate))}</strong></div>
         ${doc.quoteNumber ? `<div><span>Quote</span><strong>${esc(doc.quoteNumber)}</strong></div>` : ""}`
      : `<div><span>Quote number</span><strong>${esc(doc.number)}</strong></div>
         <div><span>Date</span><strong>${esc(date(doc.issueDate))}</strong></div>
         <div><span>Valid until</span><strong>${esc(date(addDays(doc.issueDate, doc.validDays)))}</strong></div>`;
    const gstLine = biz.gstRegistered
      ? `<tr><td colspan="3">GST included</td><td class="num">${money(doc.gstCents)}</td></tr>
         <tr><td colspan="3">Total excluding GST</td><td class="num">${money(doc.exGstCents)}</td></tr>`
      : "";
    const pay = isInvoice && doc.status === "unpaid" && biz.paymentInstructions
      ? `<section class="pay"><h3>How to pay</h3><p>${lines(biz.paymentInstructions)}</p><p class="muted">Please use <strong>${esc(doc.number)}</strong> as the payment reference.</p></section>` : "";
    const accept = opts.acceptable
      ? `<form id="accept-form" class="accept no-print"><h3>Happy to go ahead?</h3>
           <label>Your name <input name="name" autocomplete="name" required maxlength="120"></label>
           <button class="btn btn-call" type="submit">Accept quote</button>
           <p class="muted">Or call Luke on ${esc(biz.phone)}.</p></form>` : "";
    return `
      <header class="doc-head">
        <div class="biz">
          <div class="brand"><svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true"><rect x="2" y="4" width="16" height="8" rx="1" fill="#A63D24"/><rect x="21" y="4" width="17" height="8" rx="1" fill="#A63D24"/><rect x="2" y="15" width="7" height="8" rx="1" fill="#A63D24"/><rect x="31" y="15" width="7" height="8" rx="1" fill="#A63D24"/><path d="M12 38 V22 a8 8 0 0 1 16 0 V38" fill="#1F1A17"/><path d="M20 35 c-4 0 -5 -4 -2 -7 c0 2 2 2 2 0 c0 -2 1 -3 2 -4 c0 3 3 4 3 7 c0 3 -2 4 -5 4z" fill="#E07A52"/></svg>
            <div><strong>${esc(biz.tradingName)}</strong><span>${esc(biz.legalName)}</span></div></div>
          <p>ABN ${esc(biz.abn)}<br>${esc(biz.address)}<br>${esc(biz.phone)} · ${esc(biz.email)}${biz.website ? "<br>" + esc(biz.website) : ""}</p>
        </div>
        <div class="title"><h1>${heading}</h1>${status}</div>
      </header>
      <section class="parties">
        <div><h3>${isInvoice ? "Bill to" : "Prepared for"}</h3><p><strong>${esc(c.name)}</strong><br>${lines(c.address)}${c.phone ? "<br>" + esc(c.phone) : ""}${c.email ? "<br>" + esc(c.email) : ""}</p></div>
        <div class="meta">${meta}</div>
      </section>
      ${doc.title ? `<h2 class="job">${esc(doc.title)}</h2>` : ""}
      <table class="items">
        <thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Price${biz.gstRegistered ? " (inc GST)" : ""}</th><th class="num">Amount</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="4" class="muted">No items yet</td></tr>'}</tbody>
        <tfoot>
          <tr class="total"><td colspan="3">Total${biz.gstRegistered ? " (includes GST)" : ""}</td><td class="num">${money(doc.totalCents)}</td></tr>
          ${gstLine}
        </tfoot>
      </table>
      ${doc.notes ? `<section><h3>Notes</h3><p>${lines(doc.notes)}</p></section>` : ""}
      ${pay}
      ${doc.terms ? `<section class="terms"><h3>${isInvoice ? "Terms" : "Terms of this quote"}</h3><p>${lines(doc.terms)}</p></section>` : ""}
      ${accept}`;
  }
  return { render, esc, money, date };
})();
