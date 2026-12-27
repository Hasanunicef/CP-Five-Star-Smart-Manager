import { describe, expect, it } from 'vitest';
import {
  bucket,
  bucketLabel,
  csvCell,
  esc,
  fmtLocalDT,
  fromB64,
  inRange,
  money,
  niceStep,
  num,
  packs,
  pct,
  safePpk,
  short,
  toB64,
  weekStart
} from '../src/lib/utils.js';

describe('utils', () => {
  it('escapes HTML characters safely', () => {
    expect(esc('<script>"\'&')).toBe('&lt;script&gt;&quot;&#39;&amp;');
  });

  it('parses numbers and guards safePpk', () => {
    expect(num('42.5')).toBe(42.5);
    expect(num('abc')).toBe(0);
    expect(safePpk(0)).toBe(1);
    expect(safePpk(-3)).toBe(1);
    expect(safePpk(8)).toBe(8);
  });

  it('formats money, short numbers, percentages, and packs', () => {
    expect(money(1250)).toBe('৳1,250');
    expect(money(-500)).toBe('-৳500');
    expect(short(150000)).toBe('1.5L');
    expect(short(12500)).toBe('13k');
    expect(pct(0.256)).toBe('25.6%');
    expect(packs(17, 8)).toBe('2 pk 1 pc');
    expect(packs(-9, 8)).toBe('-1 pk 1 pc');
    expect(packs(0, 0)).toBe('0 pc');
  });

  it('neutralizes CSV formula injection and escapes quotes', () => {
    expect(csvCell('=SUM(A1)')).toBe('"\'=SUM(A1)"');
    expect(csvCell('+123')).toBe('"\'+123"');
    expect(csvCell('-50')).toBe('"\'-50"');
    expect(csvCell('@cmd')).toBe('"\'@cmd"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  });

  it('round-trips UTF-8 Bengali strings through Base64', () => {
    const sample = JSON.stringify({ name: 'চিকেন বার্গার', price: '৳১৫০' });
    expect(fromB64(toB64(sample))).toBe(sample);
  });

  it('formats local timestamps and computes week/month buckets', () => {
    const ts = new Date(2026, 11, 27, 9, 5, 3).getTime();
    expect(fmtLocalDT(ts)).toBe('2026-12-27 09:05:03');
    expect(weekStart('2026-12-27')).toBe('2026-12-26');
    expect(bucket('2026-12-27', 'month')).toBe('2026-12');
    expect(bucketLabel('2026-12', 'month')).toMatch(/Dec 26/);
    expect(inRange('2026-12-15', { from: '2026-12-01', to: '2026-12-31' })).toBe(true);
    expect(inRange('2026-11-30', { from: '2026-12-01', to: '2026-12-31' })).toBe(false);
    expect(niceStep(23)).toBe(50);
  });
});
