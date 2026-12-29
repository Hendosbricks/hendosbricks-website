// Money is stored in cents. Line prices are entered GST-inclusive (normal for quotes to homeowners).
export function toCents(v) {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

export function cleanItems(items) {
  if (!Array.isArray(items)) return [];
  return items
    .map((it) => ({
      description: String(it.description ?? "").slice(0, 500).trim(),
      qty: Math.max(0, Number(it.qty) || 0),
      unitCents: Math.max(0, Math.round(Number(it.unitCents) || 0)),
      gst: it.gst === false ? false : true,
    }))
    .filter((it) => it.description || it.unitCents);
}

export function totals(items, gstRegistered = true) {
  let total = 0, gstBase = 0;
  for (const it of items) {
    const line = Math.round(it.qty * it.unitCents);
    total += line;
    if (it.gst) gstBase += line;
  }
  const gst = gstRegistered ? Math.round(gstBase / 11) : 0;
  return { totalCents: total, gstCents: gst, exGstCents: total - gst };
}
