// Password login with a signed session cookie. The password is stored only as an scrypt hash.
import crypto from "node:crypto";
import { getJSON, putJSON } from "./db.mjs";

const COOKIE = "hendos_session";
const SESSION_DAYS = 30;
const MAX_FAILS = 8;          // failed logins allowed...
const LOCK_MINUTES = 15;      // ...before a short lockout

function scrypt(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

function b64url(buf) { return Buffer.from(buf).toString("base64url"); }

export function randomToken(bytes = 24) { return b64url(crypto.randomBytes(bytes)); }

export async function isSetUp() {
  return Boolean(await getJSON("meta/auth"));
}

export async function setPassword(password) {
  if (typeof password !== "string" || password.length < 10) {
    throw Object.assign(new Error("Password must be at least 10 characters."), { status: 400 });
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const auth = {
    salt,
    hash: scrypt(password, salt),
    // a new secret on every password change logs out every existing session
    secret: crypto.randomBytes(32).toString("hex"),
    fails: 0,
    lockedUntil: 0,
    updatedAt: new Date().toISOString(),
  };
  await putJSON("meta/auth", auth);
  return auth;
}

export async function checkPassword(password) {
  const auth = await getJSON("meta/auth");
  if (!auth) return { ok: false, reason: "not-set-up" };
  const now = Date.now();
  if (auth.lockedUntil && auth.lockedUntil > now) return { ok: false, reason: "locked" };
  const given = Buffer.from(scrypt(String(password || ""), auth.salt), "hex");
  const stored = Buffer.from(auth.hash, "hex");
  const ok = given.length === stored.length && crypto.timingSafeEqual(given, stored);
  if (ok) {
    auth.fails = 0; auth.lockedUntil = 0;
  } else {
    auth.fails = (auth.fails || 0) + 1;
    if (auth.fails >= MAX_FAILS) { auth.lockedUntil = now + LOCK_MINUTES * 60000; auth.fails = 0; }
  }
  await putJSON("meta/auth", auth);
  return { ok, reason: ok ? null : (auth.lockedUntil > now ? "locked" : "wrong"), auth };
}

function sign(payload, secret) {
  const body = b64url(JSON.stringify(payload));
  const mac = b64url(crypto.createHmac("sha256", secret).update(body).digest());
  return `${body}.${mac}`;
}

export function sessionCookie(auth) {
  const exp = Date.now() + SESSION_DAYS * 86400000;
  const value = sign({ exp }, auth.secret);
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

export function clearCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export async function isLoggedIn(req) {
  const header = req.headers.get("cookie") || "";
  const match = header.split(/;\s*/).find((c) => c.startsWith(COOKIE + "="));
  if (!match) return false;
  const value = match.slice(COOKIE.length + 1);
  const [body, mac] = value.split(".");
  if (!body || !mac) return false;
  const auth = await getJSON("meta/auth");
  if (!auth) return false;
  const expected = b64url(crypto.createHmac("sha256", auth.secret).update(body).digest());
  const a = Buffer.from(mac); const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(body, "base64url").toString());
    return typeof exp === "number" && exp > Date.now();
  } catch { return false; }
}

export function setupKeyMatches(given) {
  const expected = process.env.HENDOS_SETUP_KEY || "";
  if (!expected || typeof given !== "string") return false;
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}
