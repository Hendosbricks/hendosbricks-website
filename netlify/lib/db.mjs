// Storage layer: Netlify Blobs in production, an in-memory map when testing.
import { getStore } from "@netlify/blobs";

const memory = new Map();
const memoryStore = {
  async get(key, opts) {
    if (!memory.has(key)) return null;
    const v = memory.get(key);
    return opts && opts.type === "json" ? JSON.parse(v) : v;
  },
  async setJSON(key, value) { memory.set(key, JSON.stringify(value)); },
  async set(key, value) { memory.set(key, String(value)); },
  async delete(key) { memory.delete(key); },
  async list({ prefix = "" } = {}) {
    return { blobs: [...memory.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) };
  },
};

export function db() {
  if (process.env.HENDOS_TEST_MEMORY === "1") return memoryStore;
  return getStore({ name: "hendos", consistency: "strong" });
}

export async function getJSON(key) {
  return (await db().get(key, { type: "json" })) || null;
}

export async function putJSON(key, value) {
  await db().setJSON(key, value);
  return value;
}

export async function listJSON(prefix) {
  const store = db();
  const { blobs } = await store.list({ prefix });
  const items = await Promise.all(blobs.map((b) => store.get(b.key, { type: "json" })));
  return items.filter(Boolean);
}

export async function nextNumber(kind) {
  const counters = (await getJSON("meta/counters")) || {};
  const n = (counters[kind] || 0) + 1;
  counters[kind] = n;
  await putJSON("meta/counters", counters);
  return n;
}
