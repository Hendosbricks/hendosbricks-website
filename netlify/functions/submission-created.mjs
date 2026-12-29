// Netlify calls this automatically whenever a website form is submitted (Netlify Forms "submission-created" event).
// It copies the quote request into the enquiries list in the admin area. Netlify's own email notification still goes out.
import crypto from "node:crypto";
import { connectLambda } from "@netlify/blobs";
import { putJSON } from "../lib/db.mjs";

const str = (v, max = 300) => String(v ?? "").slice(0, max).trim();

export const handler = async (event) => {
  try {
    if (process.env.HENDOS_TEST_MEMORY !== "1") connectLambda(event);
    const body = JSON.parse(event.body || "{}");
    const p = body.payload || {};
    if ((p.form_name || p.data?.["form-name"]) !== "quote") return { statusCode: 200, body: "ignored" };
    const d = p.data || {};
    if (d["bot-field"]) return { statusCode: 200, body: "ignored" };
    const photos = [];
    for (const key of ["photo_1", "photo_2"]) {
      const f = d[key];
      if (f && typeof f === "object" && f.url) photos.push({ url: String(f.url), name: str(f.filename, 200) });
      else if (typeof f === "string" && /^https:\/\//.test(f)) photos.push({ url: f, name: key });
    }
    const enquiry = {
      id: crypto.randomUUID(),
      source: "website",
      netlifySubmissionId: str(p.id, 80),
      receivedAt: p.created_at || new Date().toISOString(),
      status: "new",
      name: str(d.name, 120),
      phone: str(d.phone, 40),
      email: str(d.email, 160),
      address: str(d.address, 300),
      project: str(d.project, 120),
      inspectionTime: str(d.inspection_time, 200),
      details: str(d.details, 4000),
      photos,
    };
    await putJSON(`enquiries/${enquiry.id}`, enquiry);
    return { statusCode: 200, body: "saved" };
  } catch (err) {
    console.error("submission-created failed", err);
    return { statusCode: 200, body: "error logged" }; // never block the visitor's submission
  }
};
