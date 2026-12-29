// Hendos quotes & invoices API. Everything under /api/ except /api/public/* and login/setup needs a session.
import crypto from "node:crypto";
import { getJSON, putJSON, listJSON, nextNumber, db } from "../lib/db.mjs";
import { isSetUp, setPassword, checkPassword, sessionCookie, clearCookie, isLoggedIn, randomToken, setupKeyMatches } from "../lib/auth.mjs";
import { cleanItems, totals } from "../lib/money.mjs";
import { DEFAULT_SETTINGS } from "../lib/defaults.mjs";

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
const fail = (message, status = 400) => json({ error: message }, status);

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" }); // YYYY-MM-DD
const addDays = (ymd, days) => {
  const d = new Date(ymd + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
};
const pad = (n) => String(n).padStart(4, "0");
const str = (v, max = 300) => String(v ?? "").slice(0, max).trim();

function cleanCustomer(c = {}) {
  return { name: str(c.name, 120), phone: str(c.phone, 40), email: str(c.email, 160), address: str(c.address, 300) };
}

async function getSettings() {
  return { ...DEFAULT_SETTINGS, ...((await getJSON("meta/settings")) || {}) };
}

async function readBody(req) {
  const type = req.headers.get("content-type") || "";
  if (!type.includes("application/json")) return null;
  try { return await req.json(); } catch { return null; }
}

// Block cross-site form posts: state-changing requests must be JSON from this same site.
function sameOrigin(req) {
  const origin = req.headers.get("origin");
  if (!origin) return true; // same-origin fetches from some browsers omit Origin on same-site requests
  try { return new URL(origin).host === new URL(req.url).host; } catch { return false; }
}

function withTotals(doc, settings) {
  return { ...doc, ...totals(doc.items || [], settings.gstRegistered) };
}

function publicSettings(s) {
  const { legalName, tradingName, abn, gstRegistered, phone, email, address, website, paymentInstructions, quoteTerms, invoiceTerms } = s;
  return { legalName, tradingName, abn, gstRegistered, phone, email, address, website, paymentInstructions, quoteTerms, invoiceTerms };
}

// ---------- quotes ----------
async function saveQuote(input, existing, settings) {
  const now = new Date().toISOString();
  const q = existing ? { ...existing } : {
    id: crypto.randomUUID(),
    number: "Q-" + pad(await nextNumber("quote")),
    token: randomToken(),
    status: "draft",
    createdAt: now,
    issueDate: today(),
    validDays: settings.quoteValidDays,
    history: [{ at: now, event: "created" }],
  };
  if (input.customer) q.customer = cleanCustomer(input.customer);
  if (input.items) q.items = cleanItems(input.items);
  if (input.title !== undefined) q.title = str(input.title, 160);
  if (input.notes !== undefined) q.notes = str(input.notes, 4000);
  if (input.terms !== undefined) q.terms = str(input.terms, 4000);
  if (input.issueDate) q.issueDate = str(input.issueDate, 10);
  if (input.validDays !== undefined) q.validDays = Math.max(1, Math.min(365, Number(input.validDays) || 30));
  if (input.enquiryId !== undefined) q.enquiryId = str(input.enquiryId, 80);
  q.customer ||= cleanCustomer();
  q.items ||= [];
  q.terms ??= settings.quoteTerms;
  q.updatedAt = now;
  await putJSON(`quotes/${q.id}`, q);
  return q;
}

async function quoteToInvoice(q, settings) {
  if (q.invoiceId) {
    const inv = await getJSON(`invoices/${q.invoiceId}`);
    if (inv && inv.status !== "void") return inv;
  }
  const now = new Date().toISOString();
  const issueDate = today();
  const inv = {
    id: crypto.randomUUID(),
    number: "INV-" + pad(await nextNumber("invoice")),
    token: randomToken(),
    status: "unpaid",
    quoteId: q.id,
    quoteNumber: q.number,
    title: q.title || "",
    customer: { ...q.customer },
    items: q.items.map((i) => ({ ...i })),
    notes: "",
    terms: settings.invoiceTerms,
    issueDate,
    dueDate: addDays(issueDate, settings.invoiceDueDays),
    createdAt: now,
    updatedAt: now,
    payments: [],
    history: [{ at: now, event: "created from " + q.number }],
  };
  await putJSON(`invoices/${inv.id}`, inv);
  q.invoiceId = inv.id;
  q.history = [...(q.history || []), { at: now, event: "invoiced as " + inv.number }];
  await putJSON(`quotes/${q.id}`, q);
  return inv;
}

// ---------- CSV ----------
function csvCell(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const dollars = (c) => (c / 100).toFixed(2);

// ---------- router ----------
export default async (req) => {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api/, "").replace(/\/+$/, "") || "/";
  const method = req.method.toUpperCase();
  const seg = path.split("/").filter(Boolean);

  if (method !== "GET" && !sameOrigin(req)) return fail("Not allowed", 403);

  try {
    // ---- public: customer document view and acceptance ----
    if (seg[0] === "public") {
      const token = url.searchParams.get("t") || "";
      if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return fail("Not found", 404);
      const tokenIndex = await getJSON(`tokens/${token}`);
      if (!tokenIndex) return fail("Not found", 404);
      const doc = await getJSON(`${tokenIndex.kind}s/${tokenIndex.id}`);
      if (!doc || doc.token !== token) return fail("Not found", 404);
      const settings = await getSettings();
      if (method === "GET" && seg[1] === "doc") {
        const staff = await isLoggedIn(req);
        if (tokenIndex.kind === "quote" && doc.status === "draft" && !staff) return fail("This quote isn't ready yet.", 404);
        if (doc.status === "void" && !staff) return fail("This invoice has been cancelled.", 410);
        if (!doc.viewedAt && !staff) { doc.viewedAt = new Date().toISOString(); await putJSON(`${tokenIndex.kind}s/${doc.id}`, doc); }
        const { history, enquiryId, token: _t, ...safe } = doc;
        return json({ kind: tokenIndex.kind, doc: withTotals(safe, settings), business: publicSettings(settings) });
      }
      if (method === "POST" && seg[1] === "accept" && tokenIndex.kind === "quote") {
        const body = (await readBody(req)) || {};
        if (doc.status === "accepted") return json({ ok: true, status: "accepted" });
        if (doc.status !== "sent") return fail("This quote can't be accepted online. Please call us.", 409);
        const now = new Date().toISOString();
        doc.status = "accepted";
        doc.acceptedAt = now;
        doc.acceptedName = str(body.name, 120);
        doc.history = [...(doc.history || []), { at: now, event: `accepted online${doc.acceptedName ? " by " + doc.acceptedName : ""}` }];
        await putJSON(`quotes/${doc.id}`, doc);
        return json({ ok: true, status: "accepted" });
      }
      return fail("Not found", 404);
    }

    // ---- setup and login ----
    if (path === "/status" && method === "GET") {
      return json({ setUp: await isSetUp(), loggedIn: await isLoggedIn(req), setupKeyConfigured: Boolean(process.env.HENDOS_SETUP_KEY) });
    }
    if (path === "/setup" && method === "POST") {
      const body = await readBody(req);
      if (!body) return fail("Bad request");
      const already = await isSetUp();
      if (already && !(await isLoggedIn(req))) return fail("Already set up. Log in to change the password.", 409);
      if (!already && !setupKeyMatches(body.setupKey)) return fail("That setup key doesn't match.", 403);
      const auth = await setPassword(body.password);
      return json({ ok: true }, 200, { "set-cookie": sessionCookie(auth) });
    }
    if (path === "/login" && method === "POST") {
      const body = await readBody(req);
      if (!body) return fail("Bad request");
      const r = await checkPassword(body.password);
      if (r.ok) return json({ ok: true }, 200, { "set-cookie": sessionCookie(r.auth) });
      if (r.reason === "locked") return fail("Too many tries. Wait 15 minutes and try again.", 429);
      if (r.reason === "not-set-up") return fail("Not set up yet.", 409);
      return fail("Wrong password.", 401);
    }
    if (path === "/logout" && method === "POST") return json({ ok: true }, 200, { "set-cookie": clearCookie() });

    // ---- everything below needs a session ----
    if (!(await isLoggedIn(req))) return fail("Please log in.", 401);
    const settings = await getSettings();

    // settings
    if (path === "/settings") {
      if (method === "GET") return json(settings);
      if (method === "PUT") {
        const b = (await readBody(req)) || {};
        const next = { ...settings };
        for (const k of ["legalName", "tradingName", "abn", "phone", "email", "address", "website"]) if (b[k] !== undefined) next[k] = str(b[k], 200);
        for (const k of ["paymentInstructions", "quoteTerms", "invoiceTerms"]) if (b[k] !== undefined) next[k] = str(b[k], 4000);
        if (b.gstRegistered !== undefined) next.gstRegistered = Boolean(b.gstRegistered);
        if (b.quoteValidDays !== undefined) next.quoteValidDays = Math.max(1, Math.min(365, Number(b.quoteValidDays) || 30));
        if (b.invoiceDueDays !== undefined) next.invoiceDueDays = Math.max(0, Math.min(120, Number(b.invoiceDueDays) || 7));
        await putJSON("meta/settings", next);
        return json(next);
      }
    }

    // enquiries
    if (seg[0] === "enquiries") {
      if (method === "GET" && seg.length === 1) {
        const list = await listJSON("enquiries/");
        list.sort((a, b) => (b.receivedAt || "").localeCompare(a.receivedAt || ""));
        return json(list);
      }
      if (method === "PATCH" && seg[1]) {
        const e = await getJSON(`enquiries/${seg[1]}`);
        if (!e) return fail("Not found", 404);
        const b = (await readBody(req)) || {};
        if (["new", "contacted", "quoted", "won", "lost", "spam"].includes(b.status)) e.status = b.status;
        if (b.note !== undefined) e.note = str(b.note, 2000);
        await putJSON(`enquiries/${e.id}`, e);
        return json(e);
      }
      if (method === "POST" && seg.length === 1) {
        // manual enquiry, e.g. from a phone call
        const b = (await readBody(req)) || {};
        const e = {
          id: crypto.randomUUID(), source: "manual", receivedAt: new Date().toISOString(), status: "new",
          name: str(b.name, 120), phone: str(b.phone, 40), email: str(b.email, 160), address: str(b.address, 300),
          project: str(b.project, 120), details: str(b.details, 4000), photos: [],
        };
        await putJSON(`enquiries/${e.id}`, e);
        return json(e, 201);
      }
    }

    // quotes
    if (seg[0] === "quotes") {
      if (method === "GET" && seg.length === 1) {
        const list = (await listJSON("quotes/")).map((q) => withTotals(q, settings));
        list.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
        return json(list);
      }
      if (method === "POST" && seg.length === 1) {
        const b = (await readBody(req)) || {};
        if (b.enquiryId) {
          const e = await getJSON(`enquiries/${b.enquiryId}`);
          if (e) {
            b.customer ||= { name: e.name, phone: e.phone, email: e.email, address: e.address };
            b.title ??= e.project || "";
            b.notes ??= "";
            if (e.status === "new" || e.status === "contacted") { e.status = "quoted"; await putJSON(`enquiries/${e.id}`, e); }
          }
        }
        const q = await saveQuote(b, null, settings);
        await putJSON(`tokens/${q.token}`, { kind: "quote", id: q.id });
        return json(withTotals(q, settings), 201);
      }
      const q = seg[1] && (await getJSON(`quotes/${seg[1]}`));
      if (!q) return fail("Not found", 404);
      if (method === "GET" && seg.length === 2) return json(withTotals(q, settings));
      if (method === "PUT" && seg.length === 2) {
        if (q.status === "accepted" && q.invoiceId) return fail("This quote has been invoiced. Edit the invoice instead.", 409);
        const saved = await saveQuote((await readBody(req)) || {}, q, settings);
        return json(withTotals(saved, settings));
      }
      if (method === "POST" && seg[2] === "status") {
        const b = (await readBody(req)) || {};
        if (!["draft", "sent", "accepted", "declined"].includes(b.status)) return fail("Unknown status");
        const now = new Date().toISOString();
        q.status = b.status;
        if (b.status === "sent" && !q.sentAt) q.sentAt = now;
        if (b.status === "accepted" && !q.acceptedAt) q.acceptedAt = now;
        q.history = [...(q.history || []), { at: now, event: "marked " + b.status }];
        await putJSON(`quotes/${q.id}`, q);
        return json(withTotals(q, settings));
      }
      if (method === "POST" && seg[2] === "invoice") {
        const inv = await quoteToInvoice(q, settings);
        await putJSON(`tokens/${inv.token}`, { kind: "invoice", id: inv.id });
        return json(withTotals(inv, settings), 201);
      }
      if (method === "POST" && seg[2] === "copy") {
        const copy = await saveQuote({ customer: q.customer, items: q.items, title: q.title, notes: q.notes, terms: q.terms }, null, settings);
        await putJSON(`tokens/${copy.token}`, { kind: "quote", id: copy.id });
        return json(withTotals(copy, settings), 201);
      }
      if (method === "DELETE" && seg.length === 2) {
        if (q.status !== "draft") return fail("Only draft quotes can be deleted. Mark it declined instead.", 409);
        await db().delete(`quotes/${q.id}`);
        await db().delete(`tokens/${q.token}`);
        return json({ ok: true });
      }
    }

    // invoices
    if (seg[0] === "invoices") {
      if (method === "GET" && seg.length === 1) {
        const list = (await listJSON("invoices/")).map((i) => withTotals(i, settings));
        list.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
        return json(list);
      }
      if (method === "POST" && seg.length === 1) {
        // invoice without a quote
        const b = (await readBody(req)) || {};
        const fake = { id: null, number: "", customer: cleanCustomer(b.customer), items: cleanItems(b.items || []), title: str(b.title, 160), history: [] };
        const now = new Date().toISOString();
        const issueDate = today();
        const inv = {
          id: crypto.randomUUID(), number: "INV-" + pad(await nextNumber("invoice")), token: randomToken(), status: "unpaid",
          quoteId: null, quoteNumber: "", title: fake.title, customer: fake.customer, items: fake.items, notes: "",
          terms: settings.invoiceTerms, issueDate, dueDate: addDays(issueDate, settings.invoiceDueDays),
          createdAt: now, updatedAt: now, payments: [], history: [{ at: now, event: "created" }],
        };
        await putJSON(`invoices/${inv.id}`, inv);
        await putJSON(`tokens/${inv.token}`, { kind: "invoice", id: inv.id });
        return json(withTotals(inv, settings), 201);
      }
      const inv = seg[1] && (await getJSON(`invoices/${seg[1]}`));
      if (!inv) return fail("Not found", 404);
      if (method === "GET" && seg.length === 2) return json(withTotals(inv, settings));
      if (method === "PUT" && seg.length === 2) {
        if (inv.status !== "unpaid") return fail("Only unpaid invoices can be edited.", 409);
        const b = (await readBody(req)) || {};
        if (b.customer) inv.customer = cleanCustomer(b.customer);
        if (b.items) inv.items = cleanItems(b.items);
        if (b.title !== undefined) inv.title = str(b.title, 160);
        if (b.notes !== undefined) inv.notes = str(b.notes, 4000);
        if (b.terms !== undefined) inv.terms = str(b.terms, 4000);
        if (b.issueDate) inv.issueDate = str(b.issueDate, 10);
        if (b.dueDate) inv.dueDate = str(b.dueDate, 10);
        inv.updatedAt = new Date().toISOString();
        await putJSON(`invoices/${inv.id}`, inv);
        return json(withTotals(inv, settings));
      }
      if (method === "POST" && seg[2] === "paid") {
        const b = (await readBody(req)) || {};
        const now = new Date().toISOString();
        inv.status = "paid";
        inv.paidDate = str(b.paidDate, 10) || today();
        inv.paidMethod = str(b.method, 60);
        inv.history = [...(inv.history || []), { at: now, event: `marked paid ${inv.paidDate}${inv.paidMethod ? " (" + inv.paidMethod + ")" : ""}` }];
        await putJSON(`invoices/${inv.id}`, inv);
        return json(withTotals(inv, settings));
      }
      if (method === "POST" && seg[2] === "unpaid") {
        const now = new Date().toISOString();
        inv.status = "unpaid"; delete inv.paidDate; delete inv.paidMethod;
        inv.history = [...(inv.history || []), { at: now, event: "marked unpaid" }];
        await putJSON(`invoices/${inv.id}`, inv);
        return json(withTotals(inv, settings));
      }
      if (method === "POST" && seg[2] === "void") {
        const b = (await readBody(req)) || {};
        const now = new Date().toISOString();
        inv.status = "void";
        inv.voidReason = str(b.reason, 300);
        inv.history = [...(inv.history || []), { at: now, event: "voided" + (inv.voidReason ? ": " + inv.voidReason : "") }];
        await putJSON(`invoices/${inv.id}`, inv);
        return json(withTotals(inv, settings));
      }
    }

    // export for the accountant
    if (path === "/export/invoices.csv" && method === "GET") {
      const list = (await listJSON("invoices/")).map((i) => withTotals(i, settings));
      list.sort((a, b) => (a.issueDate || "").localeCompare(b.issueDate || "") || (a.number || "").localeCompare(b.number || ""));
      const rows = [["Invoice", "Issue date", "Due date", "Status", "Paid date", "Customer", "Customer email", "Customer address", "Description", "Total inc GST", "GST", "Total ex GST", "Quote"]];
      for (const i of list) {
        rows.push([i.number, i.issueDate, i.dueDate, i.status, i.paidDate || "", i.customer?.name, i.customer?.email, i.customer?.address,
          i.title || (i.items[0]?.description || ""), dollars(i.totalCents), dollars(i.gstCents), dollars(i.exGstCents), i.quoteNumber || ""]);
      }
      const csv = rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
      return new Response(csv, {
        headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="hendos-invoices-${today()}.csv"`, "cache-control": "no-store" },
      });
    }

    return fail("Not found", 404);
  } catch (err) {
    if (!err.status) console.error(err);
    return fail(err.status ? err.message : "Something went wrong. Try again.", err.status || 500);
  }
};

export const config = { path: "/api/*" };
