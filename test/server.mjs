process.env.HENDOS_TEST_MEMORY = "1";
process.env.HENDOS_SETUP_KEY = "test-setup-key";
import http from "node:http"; import fs from "node:fs"; import path from "node:path";
const { default: api } = await import("../netlify/functions/api.mjs");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".csv": "text/csv" };
http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost:8790");
  if (url.pathname.startsWith("/api/")) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const r = await api(new Request(url, { method: req.method, headers: req.headers, body: ["GET","HEAD"].includes(req.method) ? undefined : body }));
    const h = Object.fromEntries(r.headers); res.writeHead(r.status, h); res.end(Buffer.from(await r.arrayBuffer())); return;
  }
  let p = path.join("public", decodeURIComponent(url.pathname));
  if (p.endsWith("/")) p += "index.html";
  if (!fs.existsSync(p)) { res.writeHead(404); res.end("nf"); return; }
  res.writeHead(200, { "content-type": types[path.extname(p)] || "application/octet-stream" }); fs.createReadStream(p).pipe(res);
}).listen(8790, () => console.log("up"));
