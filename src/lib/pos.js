import { ALL_PERMS, DEFAULT_STAFF_PERMS, OUTLETS, PAY_METHODS } from '../data/constants.js';
import { num, safePpk } from './utils.js';

export function normalizePermissions(role, perms) {
  if (role === 'owner') return [...ALL_PERMS];
  if (!Array.isArray(perms)) return [...DEFAULT_STAFF_PERMS];
  return perms.filter(p => ALL_PERMS.includes(p));
}

export function normalizeOutlets(profile) {
  if (!profile) return ['any'];
  if (profile.role === 'owner') return ['any'];
  if (Array.isArray(profile.outlets) && profile.outlets.length) {
    const clean = profile.outlets.map(x => String(x || '').trim()).filter(Boolean);
    if (clean.includes('any')) return ['any'];
    if (clean.length) return clean;
  }
  const single = String(profile.outlet || 'any').trim();
  return single ? [single] : ['any'];
}

export function canAccessSection(profile, section) {
  if (!profile) return false;
  if (profile.role === 'owner' && profile.active !== false) return true;
  if (!profile.active) return false;
  return normalizePermissions(profile.role, profile.permissions).includes(section);
}

export function allowedOutletsFor(profile, allOutlets) {
  const list = Array.isArray(allOutlets) && allOutlets.length ? allOutlets : OUTLETS;
  if (!profile || profile.role === 'owner') return list;
  const assigned = normalizeOutlets(profile);
  if (assigned.includes('any')) return list;
  const filtered = list.filter(o => assigned.includes(o));
  return filtered.length ? filtered : assigned;
}

export function canAccessOutlet(profile, outlet) {
  if (!profile || profile.role === 'owner') return true;
  const assigned = normalizeOutlets(profile);
  if (assigned.includes('any')) return true;
  return assigned.includes(outlet);
}

export function nextOrderNo(orders, date) {
  let max = 0;
  for (const o of orders || []) {
    if (o.date !== date) continue;
    const n = parseInt(String(o.num || '').replace(/\D/g, ''), 10);
    if (isFinite(n) && n > max) max = n;
  }
  return '#' + String(max + 1).padStart(3, '0');
}

export function calcPosOrder(order, products, drinks) {
  const prodById = id => (products || []).find(p => p.id === id);
  const drkById = id => (drinks || []).find(d => d.id === id);
  let cpSales = 0, cpCost = 0, cpPcs = 0;
  for (const [id, l] of Object.entries((order && order.lines) || {})) {
    const p = prodById(id) || {};
    const ppk = safePpk(l.ppk != null ? l.ppk : p.ppk);
    const pk = num(l.pk);
    const pc = num(l.pc);
    const spk = l.spk != null ? num(l.spk) : num(p.spk);
    const spc = l.spc != null ? num(l.spc) : num(p.spc);
    const bpk = l.bpk != null ? num(l.bpk) : num(p.bpk);
    const pcs = pk * ppk + pc;
    cpPcs += pcs;
    cpSales += pk * spk + pc * spc;
    cpCost += pcs * bpk / ppk;
  }
  let drSales = 0, drCost = 0, drQty = 0;
  for (const [id, d] of Object.entries((order && order.drinks) || {})) {
    const m = drkById(id) || {};
    const q = num(d.q);
    const sell = d.sell != null ? num(d.sell) : num(m.sell);
    const amt = d.amt != null ? num(d.amt) : q * sell;
    const cost = d.c != null ? num(d.c) : num(m.cost);
    drQty += q;
    drSales += amt;
    drCost += q * cost;
  }
  const subtotal = cpSales + drSales;
  const discount = Math.max(0, num(order && order.discount));
  const total = Math.max(0, subtotal - discount);
  const gross = total - cpCost - drCost;
  const payMethod = (order && order.payMethod) || 'cash';
  const paid = order && order.paid != null && order.paid !== '' ? num(order.paid) : total;
  const change = payMethod === 'cash' ? Math.max(0, paid - total) : 0;
  const itemCount = Object.values((order && order.lines) || {}).reduce((a, l) => a + num(l.pk) + num(l.pc), 0)
    + Object.values((order && order.drinks) || {}).reduce((a, d) => a + num(d.q), 0);
  return { cpSales, cpCost, cpPcs, drSales, drCost, drQty, subtotal, discount, total, gross, paid, change, itemCount, payMethod };
}

export function getOpenPosOrders(posOrders, sales, date, outlet) {
  const settledIds = new Set();
  for (const s of sales || []) {
    for (const pid of s.posIds || []) settledIds.add(pid);
  }
  return (posOrders || []).filter(o => {
    if (!o || o.status === 'void') return false;
    if (o.settledSaleId || settledIds.has(o.id)) return false;
    if (date && o.date !== date) return false;
    if (outlet && outlet !== 'all' && (o.outlet || OUTLETS[0]) !== outlet) return false;
    return true;
  });
}

export function aggregatePosToSale(orders, opts) {
  const o = opts || {};
  const products = o.products || [];
  const drinks = o.drinks || [];
  const prodById = id => products.find(p => p.id === id);
  const drkById = id => drinks.find(d => d.id === id);
  const base = o.existingSale || null;
  const merge = !!o.merge && !!base;

  const lines = {};
  const drMap = {};
  const exp = merge ? { ...(base.exp || {}) } : {};
  const cash = merge ? { ...(base.cash || {}) } : {};
  let totalDiscount = 0;
  const posIds = merge ? [...(base.posIds || [])] : [];

  if (merge) {
    for (const [id, l] of Object.entries(base.lines || {})) lines[id] = { ...l };
    for (const [id, d] of Object.entries(base.drinks || {})) drMap[id] = { ...d };
  }

  for (const ord of orders || []) {
    if (!ord || ord.status === 'void') continue;
    posIds.push(ord.id);
    const calc = calcPosOrder(ord, products, drinks);
    totalDiscount += calc.discount;

    for (const [id, l] of Object.entries(ord.lines || {})) {
      const p = prodById(id) || {};
      const ppk = safePpk(l.ppk != null ? l.ppk : p.ppk);
      const bpk = l.bpk != null ? num(l.bpk) : num(p.bpk);
      const spk = l.spk != null ? num(l.spk) : num(p.spk);
      const spc = l.spc != null ? num(l.spc) : num(p.spc);
      const cur = lines[id] = lines[id] || { pk: 0, pc: 0, adj: 0, ppk, bpk, spk, spc };
      cur.pk += num(l.pk);
      cur.pc += num(l.pc);
    }

    for (const [id, d] of Object.entries(ord.drinks || {})) {
      const m = drkById(id) || {};
      const q = num(d.q);
      if (!q) continue;
      const sell = d.sell != null ? num(d.sell) : num(m.sell);
      const amt = d.amt != null ? num(d.amt) : q * sell;
      const c = d.c != null ? num(d.c) : num(m.cost);
      const cur = drMap[id] = drMap[id] || { q: 0, amt: 0, c };
      cur.q += q;
      cur.amt += amt;
    }

    const pm = PAY_METHODS.find(x => x.k === (ord.payMethod || 'cash'));
    if (pm && pm.cashKey && calc.total > 0) {
      cash[pm.cashKey] = num(cash[pm.cashKey]) + calc.total;
    }
  }

  // Apply POS discounts once: deduct from first CP line adj (keeps sales & profit exact),
  // or if no CP lines exist, record as discount under waste expense.
  if (totalDiscount > 0) {
    const firstCp = Object.keys(lines)[0];
    if (firstCp) {
      lines[firstCp].adj = num(lines[firstCp].adj) - totalDiscount;
    } else {
      exp.waste = num(exp.waste) + totalDiscount;
    }
  }

  // Preserve base expenses/prevCash/counted when replacing an existing report
  if (!merge && base) {
    if (base.exp) Object.assign(exp, base.exp);
    if (base.cash) {
      if (base.cash.prevCash != null) cash.prevCash = base.cash.prevCash;
      if (base.cash.wdCash != null) cash.wdCash = base.cash.wdCash;
      if (base.cash.wdBank != null) cash.wdBank = base.cash.wdBank;
      if (base.cash.counted != null) cash.counted = base.cash.counted;
      for (const k of ['prevDue', 'prevRemain', 'fpCol', 'foodiCol', 'otherTr']) {
        if (base.cash[k] != null) cash[k] = base.cash[k];
      }
    }
  }

  const uniquePosIds = [...new Set(posIds)];
  const noteParts = [];
  if (base && base.note) noteParts.push(base.note);
  noteParts.push(`POS closed (${(orders || []).filter(x => x && x.status !== 'void').length} orders)`);

  return {
    id: o.id || (base && base.id) || ('s_pos_' + String(o.date || '') + '_' + String(o.outlet || OUTLETS[0]).replace(/\W+/g, '')),
    outlet: o.outlet || (base && base.outlet) || OUTLETS[0],
    date: o.date || (base && base.date) || '',
    staff: o.staff || (base && base.staff) || 'POS',
    lines,
    drinks: drMap,
    exp,
    cash,
    note: noteParts.filter(Boolean).join(' · '),
    src: merge && base.src !== 'pos' ? 'mixed' : 'pos',
    posIds: uniquePosIds,
    posCount: uniquePosIds.length
  };
}

/**
 * Returns unified sales list that includes open (unsettled) POS orders as virtual
 * sales records ONLY for (date, outlet) pairs without an existing manual report,
 * guaranteeing zero double-counting across Dash, Stock, and Outlook.
 */
export function buildEffectiveSales(sales, posOrders, products, drinks) {
  const real = Array.isArray(sales) ? sales : [];
  const open = getOpenPosOrders(posOrders, real);
  if (!open.length) return real;

  const existingKeys = new Set(real.map(s => `${s.date}|${s.outlet || OUTLETS[0]}`));
  const groups = {};
  for (const ord of open) {
    const k = `${ord.date}|${ord.outlet || OUTLETS[0]}`;
    if (existingKeys.has(k)) continue;
    (groups[k] = groups[k] || { date: ord.date, outlet: ord.outlet || OUTLETS[0], orders: [] }).orders.push(ord);
  }

  const virtual = Object.values(groups).map(g => ({
    ...aggregatePosToSale(g.orders, { date: g.date, outlet: g.outlet, products, drinks, staff: 'POS (open)' }),
    virtualPos: true
  }));
  return [...real, ...virtual];
}

export function findPosConflicts(sales, posOrders) {
  const open = getOpenPosOrders(posOrders, sales);
  if (!open.length) return [];
  const manualKeys = new Set((sales || []).map(s => `${s.date}|${s.outlet || OUTLETS[0]}`));
  const seen = {};
  for (const ord of open) {
    const k = `${ord.date}|${ord.outlet || OUTLETS[0]}`;
    if (!manualKeys.has(k)) continue;
    (seen[k] = seen[k] || { date: ord.date, outlet: ord.outlet || OUTLETS[0], orders: [] }).orders.push(ord);
  }
  return Object.values(seen);
}

/**
 * Builds a sanitized day-end sales report prefill from open POS orders so staff
 * can add daily costs, cash counted, and transfers without retyping items.
 * Never includes buy prices or profit figures.
 */
export function buildPosDayEndPrefill(posOrders, date, outlet, products, drinks, existingSales) {
  const open = getOpenPosOrders(posOrders, existingSales || [], date, outlet);
  const lines = {};
  const drMap = {};
  const cash = {};
  const posIds = [];
  let totalDiscount = 0;
  let total = 0;
  let cashTotal = 0;

  for (const ord of open) {
    posIds.push(ord.id);
    const c = calcPosOrder(ord, products, drinks);
    total += c.total;
    totalDiscount += c.discount;
    if ((ord.payMethod || 'cash') === 'cash') cashTotal += c.total;

    for (const [id, l] of Object.entries(ord.lines || {})) {
      const cur = lines[id] = lines[id] || { pk: 0, pc: 0, adj: 0 };
      cur.pk += num(l.pk);
      cur.pc += num(l.pc);
    }
    for (const [id, d] of Object.entries(ord.drinks || {})) {
      const q = num(d.q);
      if (!q) continue;
      const cur = drMap[id] = drMap[id] || { q: 0 };
      cur.q += q;
    }
    const pm = PAY_METHODS.find(x => x.k === (ord.payMethod || 'cash'));
    if (pm && pm.cashKey && c.total > 0) {
      cash[pm.cashKey] = Math.round((num(cash[pm.cashKey]) + c.total) * 100) / 100;
    }
  }

  const exp = {};
  if (totalDiscount > 0) {
    const firstCp = Object.keys(lines)[0];
    if (firstCp) {
      lines[firstCp].adj = Math.round((num(lines[firstCp].adj) - totalDiscount) * 100) / 100;
    } else {
      exp.waste = Math.round(totalDiscount * 100) / 100;
    }
  }

  return {
    count: open.length,
    total: Math.round(total * 100) / 100,
    cashTotal: Math.round(cashTotal * 100) / 100,
    digitalTotal: Math.round((total - cashTotal) * 100) / 100,
    discount: Math.round(totalDiscount * 100) / 100,
    lines,
    drinks: drMap,
    cash,
    exp,
    posIds,
    note: open.length ? `POS day-end (${open.length} orders)` : ''
  };
}

/**
 * Offline sync queue deduplication: keeps latest mutation per (col, id).
 */
export function enqueueSyncOp(queue, op) {
  const list = Array.isArray(queue) ? [...queue] : [];
  const key = `${op.col}|${op.id}`;
  const idx = list.findIndex(x => `${x.col}|${x.id}` === key);
  const entry = {
    col: op.col,
    id: op.id,
    op: op.op,
    obj: op.op === 'upsert' ? JSON.parse(JSON.stringify(op.obj)) : null,
    at: op.at || Date.now()
  };
  if (idx >= 0) {
    if (list[idx].op === 'upsert' && entry.op === 'delete') {
      list[idx] = entry;
    } else {
      list[idx] = entry;
    }
  } else {
    list.push(entry);
  }
  return list;
}
