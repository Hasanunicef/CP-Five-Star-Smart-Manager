export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const num = v => { v = parseFloat(v); return isFinite(v) ? v : 0; };

export const safePpk = v => { const n = num(v); return n > 0 ? n : 1; };

export const money = n => (n < 0 ? '-' : '') + '৳' + Math.round(Math.abs(n)).toLocaleString('en-IN');

export const short = n => {
  const a = Math.abs(n);
  return (n < 0 ? '-' : '') + (a >= 100000 ? (a / 100000).toFixed(a >= 1000000 ? 0 : 1) + 'L' : a >= 1000 ? (a / 1000).toFixed(a >= 10000 ? 0 : 1) + 'k' : Math.round(a));
};

export const pct = n => (isFinite(n) ? (n * 100).toFixed(1) : '0.0') + '%';

export const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

export const fmtLocalDT = t => {
  const d = new Date(t);
  return iso(d) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0');
};

export const csvCell = x => {
  let s = String(x ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
};

export const toB64 = str => {
  const b = new TextEncoder().encode(str);
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
};

export const fromB64 = b64 => {
  const s = atob(b64);
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return new TextDecoder().decode(b);
};

export const pd = s => { const [a, b, c] = s.split('-').map(Number); return new Date(a, b - 1, c); };

export const today = () => iso(new Date());

export const dshow = s => pd(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export const dlong = s => pd(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

export const packs = (pcs, ppk) => {
  ppk = safePpk(ppk);
  const n = Math.floor(Math.abs(pcs) / ppk);
  const l = Math.round(Math.abs(pcs) - n * ppk);
  return (pcs < 0 ? '-' : '') + (n ? n + ' pk' : '') + (n && l ? ' ' : '') + (l || !n ? l + ' pc' : '');
};

export const inRange = (d, r) => d >= r.from && d <= r.to;

export function weekStart(s) {
  const d = pd(s);
  const k = (d.getDay() + 1) % 7;
  d.setDate(d.getDate() - k);
  return iso(d);
}

export function bucket(date, grain) {
  return grain === 'day' ? date : grain === 'week' ? weekStart(date) : date.slice(0, 7);
}

export function bucketLabel(b, grain) {
  return grain === 'month' ? pd(b + '-01').toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }) : grain === 'week' ? 'Wk ' + dshow(b) : dshow(b);
}

export function niceStep(r) {
  const p = Math.pow(10, Math.floor(Math.log10(r || 1)));
  const f = r / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}
