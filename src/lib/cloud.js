export function validateSupabaseConfig(cfg) {
  const url = String((cfg && cfg.url) || '').trim().replace(/\/+$/, '');
  const anonKey = String((cfg && cfg.anonKey) || '').trim();
  if (!url && !anonKey) return { ok: false, error: 'Enter both Project URL and Anon Key.' };
  if (!/^https:\/\/[a-z0-9-]+\.[a-z0-9.-]+$/i.test(url)) {
    return { ok: false, error: 'Project URL must start with https:// (e.g. https://xyz.supabase.co).' };
  }
  if (anonKey.length < 20) {
    return { ok: false, error: 'Anon Key looks too short. Copy the public anon key from Supabase Settings -> API.' };
  }
  if (/service_role/i.test(anonKey)) {
    return { ok: false, error: 'Never use the service_role key in the browser! Use the public anon key.' };
  }
  return { ok: true, config: { url, anonKey } };
}

export function docToShopRow(col, obj, userId) {
  const outlet = obj && obj.outlet ? String(obj.outlet) : 'all';
  return {
    col,
    id: String(obj.id),
    outlet,
    data: JSON.parse(JSON.stringify(obj)),
    updated_at: new Date().toISOString(),
    updated_by: userId || null
  };
}

export function shopRowsToData(rows, cols) {
  const out = {};
  for (const c of cols) out[c] = [];
  for (const r of rows || []) {
    if (!r || !out[r.col]) continue;
    const d = r.data && typeof r.data === 'object' ? r.data : {};
    out[r.col].push({ ...d, id: r.id });
  }
  return out;
}

export function buildMigrationRows(localData, cols, userId) {
  const rows = [];
  for (const c of cols) {
    for (const obj of (localData && localData[c]) || []) {
      if (!obj || typeof obj !== 'object' || !obj.id) continue;
      rows.push(docToShopRow(c, obj, userId));
    }
  }
  return rows;
}
