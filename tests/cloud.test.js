import { describe, expect, it } from 'vitest';
import { COLS } from '../src/data/constants.js';
import {
  buildMigrationRows,
  DEFAULT_CLOUD_CONFIG,
  docToShopRow,
  shopRowsToData,
  validateSupabaseConfig
} from '../src/lib/cloud.js';

describe('supabase cloud helpers', () => {
  it('ships valid public default cloud config without secret keys', () => {
    expect(validateSupabaseConfig(DEFAULT_CLOUD_CONFIG).ok).toBe(true);
    expect(DEFAULT_CLOUD_CONFIG.anonKey).toMatch(/^sb_publishable_/);
  });

  it('validates Supabase Project URL and public publishable key safely', () => {
    expect(validateSupabaseConfig({ url: '', anonKey: '' }).ok).toBe(false);
    expect(validateSupabaseConfig({ url: 'http://bad.supabase.co', anonKey: 'a'.repeat(30) }).ok).toBe(false);
    expect(validateSupabaseConfig({ url: 'https://demo.supabase.co', anonKey: 'short' }).ok).toBe(false);
    expect(validateSupabaseConfig({ url: 'https://demo.supabase.co', anonKey: 'service_role_' + 'x'.repeat(30) }).ok).toBe(false);
    expect(validateSupabaseConfig({ url: 'https://demo.supabase.co', anonKey: 'sb_secret_' + 'x'.repeat(30) }).ok).toBe(false);

    const valid = validateSupabaseConfig({
      url: 'https://my-shop.supabase.co/',
      anonKey: 'sb_publishable_1234567890abcdefghij'
    });
    expect(valid.ok).toBe(true);
    expect(valid.config.url).toBe('https://my-shop.supabase.co');
  });

  it('round-trips local collections to/from Supabase shop_docs rows', () => {
    const local = {
      products: [{ id: 'p01', name: 'Crispy Chicken', ppk: 8 }],
      drinks: [],
      supplies: [],
      sales: [{ id: 's1', date: '2026-12-27', outlet: 'Beach Cafe 2', lines: {} }],
      purchases: [],
      counts: [],
      settings: [{ id: 'fees', fp: 20 }],
      audit: []
    };

    const rows = buildMigrationRows(local, COLS, 'uid-owner-1');
    expect(rows.length).toBe(3);
    expect(rows.find(r => r.id === 's1').outlet).toBe('Beach Cafe 2');
    expect(rows.find(r => r.id === 'p01').outlet).toBe('all');
    expect(rows.find(r => r.id === 'p01').updated_by).toBe('uid-owner-1');

    const rebuilt = shopRowsToData(rows, COLS);
    expect(rebuilt.products).toEqual(local.products);
    expect(rebuilt.sales).toEqual(local.sales);
    expect(rebuilt.settings).toEqual(local.settings);
    expect(rebuilt.drinks).toEqual([]);
  });

  it('creates valid row snapshot without mutating source object', () => {
    const src = { id: 'x1', outlet: 'Beach Cafe 3', nested: { a: 1 } };
    const row = docToShopRow('sales', src, 'u1');
    src.nested.a = 99;
    expect(row.data.nested.a).toBe(1);
    expect(row.col).toBe('sales');
    expect(row.outlet).toBe('Beach Cafe 3');
  });
});
