import { CHANNELS, EXP, FIXED, OUTLETS, STOCKKEYS, SUGG } from '../data/constants.js';
import { num, safePpk } from './utils.js';

export const matchOutlet = (x, outlet) => !outlet || outlet === 'all' || (x.outlet || OUTLETS[0]) === outlet;

export function computeSale(s, drinks, fees) {
  const drkById = id => (drinks || []).find(d => d.id === id);
  let cpSales = 0, cpCost = 0, cpPcs = 0;
  for (const l of Object.values(s.lines || {})) {
    const ppk = safePpk(l.ppk);
    const pcs = l.pk * ppk + l.pc;
    cpPcs += pcs;
    cpSales += l.pk * l.spk + l.pc * l.spc + (l.adj || 0);
    cpCost += pcs * l.bpk / ppk;
  }
  let drSales = 0, drCost = 0, drQty = 0;
  for (const [id, d] of Object.entries(s.drinks || {})) {
    const m = drkById(id);
    drSales += d.amt;
    drQty += d.q;
    drCost += d.q * (d.c != null ? d.c : (m ? m.cost : 0));
  }
  const sales = cpSales + drSales;
  const gross = sales - cpCost - drCost;
  const e = s.exp || {};
  let opex = 0, cashExp = 0;
  for (const [k, v] of Object.entries(e)) {
    cashExp += v;
    if (!STOCKKEYS.includes(k)) opex += v;
  }
  const c = s.cash || {};
  const F = fees || {};
  let feeTotal = 0;
  const feeBy = {};
  for (const ch of CHANNELS) {
    const pc = num(F[ch.k]);
    if (!pc) continue;
    const base = ch.kind === 'transfer' ? (c[ch.amt] || 0) : (F[ch.k + 'Base'] === 'col' ? (c[ch.col] || 0) : (c[ch.due] || 0));
    const f = base * pc / 100;
    if (f) { feeBy[ch.k] = f; feeTotal += f; }
  }
  const dues = (c.due || 0) + (c.remain || 0) + (c.fpDue || 0) + (c.foodiDue || 0);
  const coll = (c.prevDue || 0) + (c.prevRemain || 0) + (c.fpCol || 0) + (c.foodiCol || 0);
  const out = (c.pos || 0) + (c.bkash || 0) + (c.brac || 0) + (c.otherTr || 0) + (c.wdCash || 0) + (c.wdBank || 0);
  const expected = sales - cashExp - dues + coll + (c.prevCash || 0) - out;
  const hasCounted = c.counted != null && c.counted !== '' && isFinite(parseFloat(c.counted));
  const diff = hasCounted ? num(c.counted) - expected : null;
  return { cpSales, cpCost, cpPcs, drSales, drCost, drQty, sales, gross, opex, fees: feeTotal, feeBy, cashExp, net: gross - opex - feeTotal, expected, diff, margin: sales ? gross / sales : 0 };
}

export function calcPur(p) {
  let cp = 0, sup = 0, packsCount = 0;
  for (const l of Object.values(p.lines || {})) { cp += l.q * l.rate; packsCount += l.q; }
  for (const l of Object.values(p.sup || {})) sup += l.q * l.rate;
  let dr = 0, dq = 0;
  for (const l of Object.values(p.dr || {})) { dr += l.q * l.rate; dq += l.q; }
  return { cp, sup, dr, dq, packs: packsCount, total: cp + sup + dr };
}

export function computeStock(data, asOf, excl, outlet) {
  asOf = asOf || '9999-99-99';
  const r = {};
  const allOut = !outlet || outlet === 'all';
  for (const p of data.products || []) r[p.id] = { p, open: allOut ? (p.openPcs || 0) : 0, bought: 0, sold: 0, adj: 0, tb: 0, ts: 0 };
  const add = (date, id, k, q) => {
    const o = r[id];
    if (!o || date > asOf) return;
    if (k === 'bought') o.tb += q;
    if (k === 'sold') o.ts += q;
    if (date === asOf) o[k] += q;
    else o.open += (k === 'sold' ? -q : q);
  };
  for (const u of data.purchases || []) {
    if (!matchOutlet(u, outlet)) continue;
    for (const [id, l] of Object.entries(u.lines || {})) if (r[id]) add(u.date, id, 'bought', num(l.q) * safePpk(l.ppk || r[id].p.ppk));
  }
  for (const s of data.sales || []) {
    if (!matchOutlet(s, outlet)) continue;
    for (const [id, l] of Object.entries(s.lines || {})) add(s.date, id, 'sold', num(l.pk) * safePpk(l.ppk) + num(l.pc));
  }
  for (const c of data.counts || []) {
    if (excl && excl.includes(c.id)) continue;
    if (!allOut && c.outlet && c.outlet !== 'all' && c.outlet !== outlet) continue;
    add(c.date, c.pid, 'adj', c.delta);
  }
  const fSales = (data.sales || []).filter(s => s.date <= asOf && matchOutlet(s, outlet));
  const dates = [...new Set(fSales.map(s => s.date))].sort().slice(-14);
  for (const o of Object.values(r)) {
    const ppk = safePpk(o.p.ppk);
    o.stock = o.open + o.bought - o.sold + o.adj;
    let sold14 = 0;
    for (const s of fSales) if (dates.includes(s.date)) { const l = (s.lines || {})[o.p.id]; if (l) sold14 += num(l.pk) * safePpk(l.ppk) + num(l.pc); }
    o.avg = dates.length ? sold14 / dates.length : 0;
    o.cover = o.avg > 0 ? o.stock / o.avg : null;
    const min = (o.p.minPk || 0) * ppk;
    o.status = o.stock <= 0 ? 'out' : (o.stock <= min ? 'low' : 'ok');
    o.value = Math.max(o.stock, 0) * o.p.bpk / ppk;
    o.sval = Math.max(o.stock, 0) * o.p.spk / ppk;
  }
  return r;
}

export function computeDrinksStock(data, asOf, excl, outlet) {
  asOf = asOf || '9999-99-99';
  const r = {};
  const allOut = !outlet || outlet === 'all';
  for (const d of data.drinks || []) r[d.id] = { d, open: 0, bought: 0, sold: 0, adj: 0, tb: 0, ts: 0 };
  const add = (date, id, k, q) => {
    const o = r[id];
    if (!o || date > asOf) return;
    if (k === 'bought') o.tb += q;
    if (k === 'sold') o.ts += q;
    if (date === asOf) o[k] += q;
    else o.open += (k === 'sold' ? -q : q);
  };
  for (const u of data.purchases || []) {
    if (!matchOutlet(u, outlet)) continue;
    for (const [id, l] of Object.entries(u.dr || {})) add(u.date, id, 'bought', num(l.q));
  }
  for (const s of data.sales || []) {
    if (!matchOutlet(s, outlet)) continue;
    for (const [id, l] of Object.entries(s.drinks || {})) add(s.date, id, 'sold', num(l.q));
  }
  for (const c of data.counts || []) {
    if (excl && excl.includes(c.id)) continue;
    if (!allOut && c.outlet && c.outlet !== 'all' && c.outlet !== outlet) continue;
    add(c.date, c.pid, 'adj', c.delta);
  }
  for (const o of Object.values(r)) {
    const min = num(o.d.minQty || 0);
    o.stock = o.open + o.bought - o.sold + o.adj;
    o.status = o.stock <= 0 ? 'out' : (o.stock <= min && min > 0 ? 'low' : 'ok');
    o.value = Math.max(o.stock, 0) * num(o.d.cost);
    o.sval = Math.max(o.stock, 0) * num(o.d.sell);
  }
  return r;
}

export function computeProductStats(sales, products, drinks) {
  const prodById = id => (products || []).find(p => p.id === id);
  const drkById = id => (drinks || []).find(d => d.id === id);
  const PR = {};
  for (const s of sales) {
    for (const [id, l] of Object.entries(s.lines || {})) {
      const p = prodById(id);
      const o = PR['p' + id] = PR['p' + id] || { name: p ? p.name : id, cat: 'cp', qty: 0, sales: 0, profit: 0 };
      const ppk = safePpk(l.ppk);
      const pcs = l.pk * ppk + l.pc;
      const sl = l.pk * l.spk + l.pc * l.spc + (l.adj || 0);
      o.qty += pcs; o.sales += sl; o.profit += sl - pcs * l.bpk / ppk;
    }
    for (const [id, d] of Object.entries(s.drinks || {})) {
      const m = drkById(id);
      const o = PR['d' + id] = PR['d' + id] || { name: m ? m.name : id, cat: 'drink', qty: 0, sales: 0, profit: 0 };
      o.qty += d.q; o.sales += d.amt; o.profit += d.amt - d.q * (d.c != null ? d.c : (m ? m.cost : 0));
    }
  }
  return PR;
}

export function computeCostModel(sales, purs, drinks, fees) {
  const M = { sales: 0, cp: 0, dr: 0, cpCost: 0, drCost: 0, gross: 0, opex: 0, fees: 0, sup: 0, opexBy: {}, feeBy: {}, supBy: {}, byDay: {} };
  for (const s of sales) {
    const c = computeSale(s, drinks, fees);
    M.sales += c.sales; M.cp += c.cpSales; M.dr += c.drSales; M.cpCost += c.cpCost; M.drCost += c.drCost;
    M.gross += c.gross; M.opex += c.opex; M.fees += c.fees;
    for (const [k, v] of Object.entries(s.exp || {})) if (!STOCKKEYS.includes(k)) M.opexBy[k] = (M.opexBy[k] || 0) + v;
    for (const [k, v] of Object.entries(c.feeBy)) M.feeBy[k] = (M.feeBy[k] || 0) + v;
    const b = M.byDay[s.date] = M.byDay[s.date] || { sales: 0, gross: 0, net: 0 };
    b.sales += c.sales; b.gross += c.gross; b.net += c.net;
  }
  for (const u of purs) for (const [id, l] of Object.entries(u.sup || {})) {
    const a = l.q * l.rate;
    M.supBy[id] = (M.supBy[id] || 0) + a;
    M.sup += a;
  }
  if (M.sup && M.sales) for (const b of Object.values(M.byDay)) b.net -= M.sup * b.sales / M.sales;
  M.goods = M.cpCost + M.drCost;
  M.total = M.goods + M.opex + M.fees + M.sup;
  M.net = M.sales - M.total;
  M.days = Object.keys(M.byDay).sort();
  return M;
}

export function computeChannelStats(sales, drinks, fees) {
  const out = CHANNELS.map(ch => ({ ch, due: 0, col: 0, amt: 0, fee: 0 }));
  for (const s of sales) {
    const c = s.cash || {};
    const cs = computeSale(s, drinks, fees);
    for (const o of out) {
      const ch = o.ch;
      if (ch.kind === 'transfer') o.amt += c[ch.amt] || 0;
      else { o.due += c[ch.due] || 0; o.col += c[ch.col] || 0; }
      o.fee += cs.feeBy[ch.k] || 0;
    }
  }
  return out;
}

export function computeCostSections(M, supplies) {
  return [
    { name: 'Product cost (food and drinks sold)', c: '--c1', items: [['CP food cost', M.cpCost], ['Drinks cost', M.drCost]] },
    { name: 'Shop running costs', c: '--c2', items: EXP.filter(e => e[2] === 'run').map(e => [e[1], M.opexBy[e[0]] || 0]) },
    { name: 'Staff and admin', c: '--c3', items: EXP.filter(e => e[2] === 'adm').map(e => [e[1], M.opexBy[e[0]] || 0]) },
    { name: 'Transaction fees', c: '--c4', items: CHANNELS.map(ch => [ch.name, M.feeBy[ch.k] || 0]) },
    { name: 'Bags, sauces and supplies', c: '--c5', items: (supplies || []).map(p => [p.name, M.supBy[p.id] || 0]) }
  ].map(x => ({ ...x, total: x.items.reduce((a, i) => a + i[1], 0) }));
}

export function computeOwnerModel(sales, drinks, fees) {
  const sorted = [...sales].sort((a, b) => a.date.localeCompare(b.date));
  const F = fees || {};
  const openSeen = new Set();
  let opening = 0;
  for (const s of sorted) {
    const ok = s.outlet || OUTLETS[0];
    if (!openSeen.has(ok)) { openSeen.add(ok); opening += (s.cash || {}).prevCash || 0; }
  }
  const R = { cashSales: 0, custColl: 0, remColl: 0, opening, wdCash: 0, wdBank: 0, diff: 0 };
  const T = {
    fp: { col: 0, due: 0, fee: 0 },
    foodi: { col: 0, due: 0, fee: 0 },
    bkash: { amt: 0, fee: 0 },
    brac: { amt: 0, fee: 0 },
    pos: { amt: 0, fee: 0 },
    otherTr: { amt: 0, fee: 0 },
    credit: { due: 0, col: 0 },
    remain: { due: 0, col: 0 }
  };
  for (const s of sorted) {
    const c = s.cash || {};
    const cs = computeSale(s, drinks, F);
    const dues = (c.due || 0) + (c.remain || 0) + (c.fpDue || 0) + (c.foodiDue || 0);
    const trans = (c.pos || 0) + (c.bkash || 0) + (c.brac || 0) + (c.otherTr || 0);
    R.cashSales += cs.sales - cs.cashExp - dues - trans;
    R.custColl += c.prevDue || 0;
    R.remColl += c.prevRemain || 0;
    R.wdCash += c.wdCash || 0;
    R.wdBank += c.wdBank || 0;
    if (cs.diff != null) R.diff += cs.diff;
    T.fp.col += c.fpCol || 0; T.fp.due += c.fpDue || 0; T.fp.fee += cs.feeBy.fp || 0;
    T.foodi.col += c.foodiCol || 0; T.foodi.due += c.foodiDue || 0; T.foodi.fee += cs.feeBy.foodi || 0;
    for (const k of ['bkash', 'brac', 'pos', 'otherTr']) { T[k].amt += c[k] || 0; T[k].fee += cs.feeBy[k] || 0; }
    T.credit.due += c.due || 0; T.remain.due += c.remain || 0;
  }
  const plat = (k, label) => {
    const t = T[k];
    const pc = num(F[k]) / 100;
    const wait = t.due - t.col;
    const waitFee = F[k + 'Base'] === 'col' ? 0 : wait * pc;
    const colFee = Math.max(t.fee - Math.max(waitFee, 0), 0);
    return { label, col: t.col, colFee, wait, waitFee };
  };
  R.fp = plat('fp', 'Foodpanda');
  R.foodi = plat('foodi', 'Foodi');
  R.bank = [['bKash to bank', T.bkash], ['BRAC QR to bank', T.brac], ['POS to bank', T.pos], ['Other transfers', T.otherTr]].map(([l, t]) => ({ label: l, amt: t.amt, fee: t.fee }));
  R.recvRows = [...R.bank, { label: R.fp.label + ' (paid out)', amt: R.fp.col, fee: R.fp.colFee }, { label: R.foodi.label + ' (paid out)', amt: R.foodi.col, fee: R.foodi.colFee }];
  R.electronic = R.recvRows.reduce((a, r) => a + r.amt - r.fee, 0);
  R.handed = R.wdCash + R.wdBank;
  R.received = R.handed + R.electronic;
  R.cashRows = [
    ['Cash from sales, after daily costs', R.cashSales],
    ['Previous day cash (first report per outlet)', R.opening],
    ['Customer due collected', R.custColl],
    ['Previous remaining collected', R.remColl],
    ['Cash count difference', R.diff]
  ];
  R.cashDue = R.cashRows.reduce((a, r) => a + r[1], 0);
  R.cashLeft = R.cashDue - R.handed;
  R.waitRows = [
    { label: 'Foodpanda, waiting to be paid', amt: R.fp.wait, fee: R.fp.waitFee },
    { label: 'Foodi, waiting to be paid', amt: R.foodi.wait, fee: R.foodi.waitFee },
    { label: 'Customer due not yet collected', amt: T.credit.due - R.custColl, fee: 0 },
    { label: 'Remaining balance not yet collected', amt: T.remain.due - R.remColl, fee: 0 }
  ];
  R.waiting = R.waitRows.reduce((a, r) => a + r.amt - r.fee, 0);
  R.totalDue = R.cashLeft + R.waiting;
  return R;
}

export function computeOutItems(B) {
  const M = B.M;
  const items = [{ key: 'goods', label: 'Product cost (food and drinks)', ratio: M.sales ? M.goods / M.sales : 0, kind: 'goods' }];
  for (const e of EXP.filter(x => x[2] !== 'stock')) {
    items.push({ key: e[0], label: e[1], perDay: (M.opexBy[e[0]] || 0) / B.n, kind: FIXED.includes(e[0]) ? 'fixed' : 'var' });
  }
  for (const ch of CHANNELS) {
    const t = M.feeBy[ch.k] || 0;
    if (t) items.push({ key: 'fee_' + ch.k, label: 'Fee: ' + ch.name, perDay: t / B.n, kind: 'var' });
  }
  items.push({ key: 'sup', label: 'Bags, sauces and supplies', perDay: M.sup / B.n, kind: 'var' });
  return items;
}

export function projectMonth(B, items, year, m0, outCfg) {
  const cfg = outCfg || { growth: 0, over: {}, red: {} };
  const days = new Date(year, m0 + 1, 0).getDate();
  const g = num(cfg.growth) / 100;
  const sales = (B.M.sales / B.n) * days * (1 + g);
  const rows = items.map(it => {
    let amt = it.kind === 'goods' ? sales * it.ratio : it.perDay * days * (it.kind === 'var' ? 1 + g : 1);
    const ov = (cfg.over || {})[it.key];
    if (ov !== undefined && ov !== '') amt = num(ov);
    const rd = (cfg.red || {})[it.key];
    const red = rd !== undefined && rd !== '' ? num(rd) : (SUGG[it.key] || 0);
    return { ...it, amt, red, planned: amt * (1 - red / 100) };
  });
  const cost = rows.reduce((a, r) => a + r.amt, 0);
  const plan = rows.reduce((a, r) => a + r.planned, 0);
  return {
    days, sales, rows, cost, plan,
    net: sales - cost, netPlan: sales - plan,
    label: new Date(year, m0, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
  };
}
