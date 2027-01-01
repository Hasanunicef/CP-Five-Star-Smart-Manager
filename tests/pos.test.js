import { describe, expect, it } from 'vitest';
import {
  aggregatePosToSale,
  allowedOutletsFor,
  buildEffectiveSales,
  buildPosDayEndPrefill,
  calcPosOrder,
  canAccessOutlet,
  canAccessSection,
  enqueueSyncOp,
  findPosConflicts,
  getOpenPosOrders,
  nextOrderNo
} from '../src/lib/pos.js';

const products = [
  { id: 'p01', name: 'Crispy Chicken', ppk: 8, bpk: 560, spk: 880, spc: 110, minPk: 1 },
  { id: 'p02', name: 'Burger', ppk: 10, bpk: 600, spk: 1500, spc: 150, minPk: 1 }
];
const drinks = [
  { id: 'd01', name: 'Mojo 250 ml', sell: 20, cost: 17 }
];

describe('Super Admin permissions & outlet scoping', () => {
  it('grants full access to active owner', () => {
    const owner = { role: 'owner', active: true, permissions: [], outlets: [] };
    expect(canAccessSection(owner, 'staff')).toBe(true);
    expect(canAccessSection(owner, 'pos')).toBe(true);
    expect(canAccessOutlet(owner, 'Beach Cafe 5')).toBe(true);
  });

  it('enforces granular section & multi-outlet permissions for staff', () => {
    const staff = { role: 'staff', active: true, permissions: ['pos', 'stock'], outlets: ['Beach Cafe 2', 'Beach Cafe 3'] };
    expect(canAccessSection(staff, 'pos')).toBe(true);
    expect(canAccessSection(staff, 'stock')).toBe(true);
    expect(canAccessSection(staff, 'setup')).toBe(false);
    expect(canAccessSection(staff, 'staff')).toBe(false);
    expect(canAccessOutlet(staff, 'Beach Cafe 2')).toBe(true);
    expect(canAccessOutlet(staff, 'Beach Cafe 1')).toBe(false);
    expect(allowedOutletsFor(staff, ['Beach Cafe 1', 'Beach Cafe 2', 'Beach Cafe 3'])).toEqual(['Beach Cafe 2', 'Beach Cafe 3']);
  });

  it('blocks inactive/waiting staff from all sections', () => {
    const pending = { role: 'staff', active: false, permissions: ['pos'], outlets: ['any'] };
    expect(canAccessSection(pending, 'pos')).toBe(false);
  });
});

describe('POS calculations & unified sales integration', () => {
  it('generates sequential daily order numbers', () => {
    expect(nextOrderNo([], '2027-01-01')).toBe('#001');
    expect(nextOrderNo([{ date: '2027-01-01', num: '#004' }, { date: '2026-12-31', num: '#012' }], '2027-01-01')).toBe('#005');
  });

  it('computes totals, gross profit, discount, and cash change accurately', () => {
    const r = calcPosOrder({
      lines: { p01: { pk: 0, pc: 2, ppk: 8, bpk: 560, spk: 880, spc: 110 } },
      drinks: { d01: { q: 2, sell: 20, amt: 40, c: 17 } },
      discount: 20,
      payMethod: 'cash',
      paid: 500
    }, products, drinks);
    expect(r.subtotal).toBe(260);
    expect(r.total).toBe(240);
    expect(r.change).toBe(260);
    expect(r.cpCost).toBe(140);
    expect(r.drCost).toBe(34);
    expect(r.gross).toBe(66);
  });

  it('aggregates POS orders into a daily sales record without double-counting', () => {
    const o1 = { id: 'o1', date: '2027-01-01', outlet: 'Beach Cafe 1', status: 'paid', payMethod: 'cash', lines: { p01: { pk: 0, pc: 2, ppk: 8, bpk: 560, spk: 880, spc: 110 } }, drinks: { d01: { q: 1, sell: 20, amt: 20, c: 17 } }, discount: 10 };
    const o2 = { id: 'o2', date: '2027-01-01', outlet: 'Beach Cafe 1', status: 'paid', payMethod: 'bkash', lines: { p01: { pk: 1, pc: 0, ppk: 8, bpk: 560, spk: 880, spc: 110 } }, drinks: {}, discount: 0 };
    const oVoid = { id: 'o3', date: '2027-01-01', outlet: 'Beach Cafe 1', status: 'void', payMethod: 'cash', lines: { p02: { pk: 5, pc: 0 } }, drinks: {} };

    // Before closing: open orders appear as virtual sales automatically
    const effOpen = buildEffectiveSales([], [o1, o2, oVoid], products, drinks);
    expect(effOpen.length).toBe(1);
    expect(effOpen[0].virtualPos).toBe(true);
    expect(effOpen[0].lines.p01.pk).toBe(1);
    expect(effOpen[0].lines.p01.pc).toBe(2);
    expect(effOpen[0].lines.p01.adj).toBe(-10);
    expect(effOpen[0].cash.bkash).toBe(880);

    // After closing into official sales record: no double counting!
    const settled = aggregatePosToSale([o1, o2, oVoid], { date: '2027-01-01', outlet: 'Beach Cafe 1', products, drinks });
    expect(getOpenPosOrders([o1, o2, oVoid], [settled])).toEqual([]);
    const effAfter = buildEffectiveSales([settled], [o1, o2, oVoid], products, drinks);
    expect(effAfter.length).toBe(1);
    expect(effAfter[0].virtualPos).toBeUndefined();
  });

  it('detects manual + open POS conflicts on the same date & outlet', () => {
    const manual = [{ id: 's1', date: '2027-01-01', outlet: 'Beach Cafe 1', lines: {}, drinks: {} }];
    const openPos = [{ id: 'o1', date: '2027-01-01', outlet: 'Beach Cafe 1', status: 'paid', lines: {}, drinks: {} }];
    const conflicts = findPosConflicts(manual, openPos);
    expect(conflicts.length).toBe(1);
    // Does not silently double-count when manual report exists
    expect(buildEffectiveSales(manual, openPos, products, drinks).length).toBe(1);
  });

  it('builds sanitized POS day-end prefill for staff without buy costs', () => {
    const o1 = { id: 'o1', date: '2027-01-01', outlet: 'Beach Cafe 2', status: 'paid', payMethod: 'cash', lines: { p01: { pk: 0, pc: 2, ppk: 8, bpk: 560, spk: 880, spc: 110 } }, drinks: { d01: { q: 2, sell: 20, amt: 40, c: 17 } }, discount: 10 };
    const o2 = { id: 'o2', date: '2027-01-01', outlet: 'Beach Cafe 2', status: 'paid', payMethod: 'bkash', lines: { p01: { pk: 1, pc: 0, ppk: 8, bpk: 560, spk: 880, spc: 110 } }, drinks: {}, discount: 0 };
    const pf = buildPosDayEndPrefill([o1, o2], '2027-01-01', 'Beach Cafe 2', products, drinks, []);
    expect(pf.count).toBe(2);
    expect(pf.total).toBe(1130);
    expect(pf.cashTotal).toBe(250);
    expect(pf.digitalTotal).toBe(880);
    expect(pf.posIds).toEqual(['o1', 'o2']);
    expect(pf.lines.p01).toEqual({ pk: 1, pc: 2, adj: -10 });
    expect(pf.drinks.d01).toEqual({ q: 2 });
    expect(pf.cash.bkash).toBe(880);
    // No buy cost leaked
    expect(pf.lines.p01.bpk).toBeUndefined();
  });
});

describe('offline sync queue', () => {
  it('deduplicates repeated mutations per (col, id)', () => {
    let q = [];
    q = enqueueSyncOp(q, { col: 'pos', id: 'o1', op: 'upsert', obj: { id: 'o1', total: 100 }, at: 1 });
    q = enqueueSyncOp(q, { col: 'pos', id: 'o1', op: 'upsert', obj: { id: 'o1', total: 200 }, at: 2 });
    expect(q.length).toBe(1);
    expect(q[0].obj.total).toBe(200);

    q = enqueueSyncOp(q, { col: 'pos', id: 'o1', op: 'delete', at: 3 });
    expect(q.length).toBe(1);
    expect(q[0].op).toBe('delete');
  });
});
