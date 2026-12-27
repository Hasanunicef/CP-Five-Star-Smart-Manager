import { describe, expect, it } from 'vitest';
import { SEED } from '../src/data/seed.js';
import {
  calcPur,
  computeCostModel,
  computeDrinksStock,
  computeOutItems,
  computeOwnerModel,
  computeProductStats,
  computeSale,
  computeStock,
  matchOutlet,
  projectMonth
} from '../src/lib/calc.js';

const drinks = [
  { id: 'd01', name: 'Mojo 250 ml', sell: 20, cost: 17, minQty: 10 },
  { id: 'd02', name: 'Water 500 ml', sell: 20, cost: 14, minQty: 5 }
];

const products = [
  { id: 'p01', name: 'Crispy Chicken', ppk: 8, bpk: 580, spk: 880, spc: 110, minPk: 2, openPcs: 0 },
  { id: 'p02', name: 'Drum Stick', ppk: 10, bpk: 670, spk: 1100, spc: 110, minPk: 1, openPcs: 0 }
];

describe('seed integrity', () => {
  it('contains no real sales or purchase data and fixes Chicken Sandwich ppk', () => {
    expect(SEED.sales).toEqual([]);
    expect(SEED.purchases).toEqual([]);
    const sandwich = SEED.products.find(p => p.id === 'p18');
    expect(sandwich.ppk).toBe(1);
    expect(sandwich.spk).toBe(120);
  });
});

describe('computeSale & calcPur', () => {
  it('calculates sales, profit, fees, and preserves counted === 0 cash check', () => {
    const sale = {
      id: 's1',
      date: '2026-12-20',
      outlet: 'Beach Cafe 1',
      lines: { p01: { pk: 2, pc: 1, adj: -10, ppk: 8, bpk: 560, spk: 880, spc: 110 } },
      drinks: { d01: { q: 5, amt: 100, c: 17 } },
      exp: { oil: 200, buyCP: 500 },
      cash: { fpDue: 400, bkash: 100, counted: 0 }
    };
    const fees = { fp: 20, bkash: 2 };
    const r = computeSale(sale, drinks, fees);

    // CP: 2*880 + 110 - 10 = 1860, Drinks: 100 => 1960
    expect(r.cpSales).toBe(1860);
    expect(r.drSales).toBe(100);
    expect(r.sales).toBe(1960);
    // Cost: 17*(560/8)=1190, Drinks: 85 => 1275, Gross: 685
    expect(r.cpCost).toBe(1190);
    expect(r.gross).toBe(685);
    // Opex excludes stock payments (buyCP)
    expect(r.opex).toBe(200);
    expect(r.cashExp).toBe(700);
    // Fees: 20% of 400 = 80, 2% of 100 = 2 => 82
    expect(r.fees).toBe(82);
    expect(r.net).toBe(685 - 200 - 82);
    // Expected cash: 1960 - 700 - 400 - 100 = 760; counted = 0 => diff = -760
    expect(r.expected).toBe(760);
    expect(r.diff).toBe(-760);
  });

  it('guards against zero ppk without returning NaN or Infinity', () => {
    const r = computeSale(
      { lines: { p01: { pk: 1, pc: 0, adj: 0, ppk: 0, bpk: 100, spk: 150, spc: 150 } }, drinks: {}, exp: {}, cash: {} },
      drinks,
      {}
    );
    expect(Number.isFinite(r.cpCost)).toBe(true);
    expect(r.cpCost).toBe(100);
  });

  it('totals purchase sections accurately', () => {
    const p = calcPur({
      lines: { p01: { q: 2, rate: 580 } },
      sup: { s01: { q: 3, rate: 100 } },
      dr: { d01: { q: 10, rate: 17 } }
    });
    expect(p).toEqual({ cp: 1160, sup: 300, dr: 170, dq: 10, packs: 2, total: 1630 });
  });
});

describe('stock & outlet isolation', () => {
  it('uses purchase ppk snapshots and isolates stock by outlet', () => {
    const data = {
      products: [{ ...products[0], ppk: 12 }], // changed from 8 to 12 later
      drinks,
      purchases: [
        { date: '2026-12-19', outlet: 'Beach Cafe 1', lines: { p01: { q: 2, rate: 580, ppk: 8 } }, dr: { d01: { q: 5, rate: 17 } } }
      ],
      sales: [
        { date: '2026-12-20', outlet: 'Beach Cafe 1', lines: { p01: { pk: 2, pc: 1, ppk: 8, bpk: 580, spk: 880, spc: 110 } }, drinks: {} }
      ],
      counts: []
    };
    const st1 = computeStock(data, null, null, 'Beach Cafe 1');
    const st2 = computeStock(data, null, null, 'Beach Cafe 2');
    expect(st1.p01.stock).toBe(-1); // 2*8 - (2*8+1)
    expect(st2.p01.stock).toBe(0);
    expect(matchOutlet({ outlet: 'Beach Cafe 1' }, 'Beach Cafe 2')).toBe(false);
    expect(matchOutlet({ outlet: 'Beach Cafe 1' }, 'all')).toBe(true);

    const dst1 = computeDrinksStock(data, null, null, 'Beach Cafe 1');
    expect(dst1.d01.stock).toBe(5);
    expect(dst1.d01.status).toBe('low'); // 5 <= minQty 10
    expect(dst1.d02.status).toBe('out');
  });
});

describe('costModel, productStats, ownerModel & outlook', () => {
  it('sums opening cash across outlets and computes signed waiting dues', () => {
    const sales = [
      {
        date: '2026-12-20',
        outlet: 'Beach Cafe 1',
        lines: { p01: { pk: 1, pc: 0, ppk: 8, bpk: 580, spk: 880, spc: 110 } },
        drinks: {},
        exp: { oil: 100 },
        cash: { prevCash: 300, fpDue: 200, fpCol: 500, wdCash: 400 }
      },
      {
        date: '2026-12-20',
        outlet: 'Beach Cafe 2',
        lines: { p02: { pk: 1, pc: 0, ppk: 10, bpk: 670, spk: 1100, spc: 110 } },
        drinks: {},
        exp: {},
        cash: { prevCash: 500 }
      }
    ];
    const purs = [{ date: '2026-12-20', outlet: 'Beach Cafe 1', sup: { s01: { q: 1, rate: 200 } } }];
    const M = computeCostModel(sales, purs, drinks, { fp: 10 });
    expect(M.sales).toBe(1980);
    expect(M.sup).toBe(200);
    expect(M.fees).toBe(20);

    const PR = computeProductStats(sales, products, drinks);
    expect(PR.pp01.sales).toBe(880);
    expect(PR.pp02.profit).toBe(430);

    const O = computeOwnerModel(sales, drinks, { fp: 10 });
    expect(O.opening).toBe(800); // 300 + 500 across two outlets
    expect(O.fp.wait).toBe(-300); // 200 due - 500 collected (signed, not clamped)

    const items = computeOutItems({ M, n: 1, cal: 1, sales });
    const proj = projectMonth({ M, n: 1, cal: 1, sales }, items, 2026, 11, { growth: 0, over: {}, red: {} });
    expect(proj.days).toBe(31);
    expect(proj.sales).toBe(1980 * 31);
  });
});
