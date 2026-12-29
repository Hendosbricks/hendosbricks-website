// End-to-end test of the API using the in-memory store. Run: node test/api.test.mjs
process.env.HENDOS_TEST_MEMORY = "1";
process.env.HENDOS_SETUP_KEY = "test-setup-key";
import assert from "node:assert/strict";
const { default: api } = await import("../netlify/functions/api.mjs");
const { handler: submission } = await import("../netlify/functions/submission-created.mjs");

let cookie = "";
async function call(method, path, body, opts = {}) {
  const headers = { origin: opts.origin || "https://hendosbricks.au" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie && !opts.noCookie) headers.cookie = cookie;
  const res = await api(new Request("https://hendosbricks.au/api" + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
  const set = res.headers.get("set-cookie");
  if (set && !opts.noCookie) cookie = set.split(";")[0];
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}

let r = await call("GET", "/status");
assert.equal(r.data.setUp, false);
assert.equal((await call("GET", "/quotes")).status, 401, "locked before setup");
assert.equal((await call("POST", "/setup", { setupKey: "wrong", password: "longenough1" })).status, 403, "wrong setup key");
assert.equal((await call("POST", "/setup", { setupKey: "test-setup-key", password: "short" })).status, 400, "short password");
r = await call("POST", "/setup", { setupKey: "test-setup-key", password: "brickwork-2026" });
assert.equal(r.status, 200); assert.ok(cookie.startsWith("hendos_session="));
assert.equal((await call("POST", "/setup", { setupKey: "test-setup-key", password: "hijack-attempt" }, { noCookie: true })).status, 409, "no second setup without login");

// cross-site post is blocked
assert.equal((await call("POST", "/quotes", {}, { origin: "https://evil.example" })).status, 403);

// logout / login / wrong password
await call("POST", "/logout");
cookie = "";
assert.equal((await call("POST", "/login", { password: "nope" })).status, 401);
r = await call("POST", "/login", { password: "brickwork-2026" });
assert.equal(r.status, 200);

// a website form submission becomes an enquiry
const sub = await submission({ body: JSON.stringify({ payload: { form_name: "quote", id: "abc", created_at: "2026-12-29T01:00:00Z",
  data: { name: "Sam Taylor", phone: "0400 000 000", email: "sam@example.com", address: "1 Test St, Werribee VIC 3030", project: "Outdoor brick fireplace",
    details: "Want a fireplace near the pergola", photo_1: { url: "https://example.com/p.jpg", filename: "yard.jpg" } } } }) });
assert.equal(sub.statusCode, 200);
const spam = await submission({ body: JSON.stringify({ payload: { form_name: "quote", data: { name: "bot", "bot-field": "x" } } }) });
assert.equal(spam.body, "ignored");
r = await call("GET", "/enquiries");
assert.equal(r.data.length, 1); const enq = r.data[0];
assert.equal(enq.photos.length, 1); assert.equal(enq.status, "new");

// quote from enquiry
r = await call("POST", "/quotes", { enquiryId: enq.id });
assert.equal(r.status, 201); const q = r.data;
assert.equal(q.number, "Q-0001"); assert.equal(q.customer.name, "Sam Taylor"); assert.equal(q.title, "Outdoor brick fireplace");
assert.equal((await call("GET", "/enquiries")).data[0].status, "quoted");
r = await call("PUT", "/quotes/" + q.id, { items: [{ description: "Fireplace with chimney", qty: 1, unitCents: 1100000 }, { description: "Footing", qty: 2, unitCents: 55000 }] });
assert.equal(r.data.totalCents, 1210000); assert.equal(r.data.gstCents, 110000); assert.equal(r.data.exGstCents, 1100000);

// draft is hidden from the public, sent is visible
const pub = (t) => call("GET", "/public/doc?t=" + t, undefined, { noCookie: true });
assert.equal((await pub(q.token)).status, 404, "draft hidden");
assert.equal((await pub("x".repeat(32))).status, 404, "unknown token");
await call("POST", `/quotes/${q.id}/status`, { status: "sent" });
r = await pub(q.token);
assert.equal(r.status, 200); assert.equal(r.data.kind, "quote"); assert.equal(r.data.business.abn, "57 581 787 678");
assert.equal(r.data.doc.token, undefined, "token not echoed"); assert.equal(r.data.doc.history, undefined, "history hidden");
assert.ok((await call("GET", "/quotes/" + q.id)).data.viewedAt, "viewed recorded");

// customer accepts
r = await call("POST", "/public/accept?t=" + q.token, { name: "Sam" }, { noCookie: true });
assert.equal(r.status, 200);
assert.equal((await call("GET", "/quotes/" + q.id)).data.status, "accepted");

// invoice from quote, then locked quote
r = await call("POST", `/quotes/${q.id}/invoice`);
assert.equal(r.status, 201); const inv = r.data;
assert.equal(inv.number, "INV-0001"); assert.equal(inv.totalCents, 1210000); assert.equal(inv.status, "unpaid");
assert.equal((await call("POST", `/quotes/${q.id}/invoice`)).data.id, inv.id, "no duplicate invoice");
assert.equal((await call("PUT", "/quotes/" + q.id, { title: "changed" })).status, 409, "invoiced quote locked");
r = await pub(inv.token);
assert.equal(r.data.kind, "invoice");

// pay, export, void rules
r = await call("POST", `/invoices/${inv.id}/paid`, { paidDate: "2027-01-05", method: "Bank transfer" });
assert.equal(r.data.status, "paid");
assert.equal((await call("PUT", "/invoices/" + inv.id, { title: "x" })).status, 409, "paid invoice locked");
r = await call("GET", "/export/invoices.csv");
assert.equal(r.status, 200); assert.match(r.data, /INV-0001,.*paid,2027-01-05,Sam Taylor/); assert.match(r.data, /12100\.00,1100\.00,11000\.00,Q-0001/);

// standalone invoice + void keeps it
r = await call("POST", "/invoices", { customer: { name: "Cash job" }, items: [{ description: "Repair", qty: 1, unitCents: 33000 }] });
assert.equal(r.data.number, "INV-0002"); assert.equal(r.data.gstCents, 3000);
r = await call("POST", `/invoices/${r.data.id}/void`, { reason: "duplicate" });
assert.equal(r.data.status, "void");
assert.equal((await call("GET", "/invoices")).data.length, 2, "void invoices kept");

// draft delete only
r = await call("POST", "/quotes", {});
assert.equal(r.data.number, "Q-0002");
assert.equal((await call("DELETE", "/quotes/" + r.data.id)).status, 200);
assert.equal((await call("DELETE", "/quotes/" + q.id)).status, 409);

// settings + password change rotates sessions
r = await call("PUT", "/settings", { paymentInstructions: "BSB 000-000 Acc 12345678", invoiceDueDays: 14 });
assert.equal(r.data.invoiceDueDays, 14);
const oldCookie = cookie;
r = await call("POST", "/setup", { password: "new-password-99" });
assert.equal(r.status, 200);
const saved = cookie; cookie = oldCookie;
assert.equal((await call("GET", "/quotes", undefined)).status, 401, "old session invalid after password change");
cookie = saved;
assert.equal((await call("GET", "/quotes")).status, 200);

// lockout after repeated failures
cookie = "";
for (let i = 0; i < 8; i++) await call("POST", "/login", { password: "bad" + i });
assert.equal((await call("POST", "/login", { password: "new-password-99" })).status, 429, "locked out");

console.log("All API tests passed");
