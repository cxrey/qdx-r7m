import { describe, it, expect } from 'vitest';
import { formatVolumeShort, formatPrice } from '../formatters';

describe('formatVolumeShort (Volume slider boxes)', () => {
  it('prints whole dollars under $1K — "$0", not "$0K"', () => {
    expect(formatVolumeShort(0)).toBe('$0');
    expect(formatVolumeShort(999.6)).toBe('$1K');
    expect(formatVolumeShort(450)).toBe('$450');
  });

  it('prints thousands and millions compactly', () => {
    expect(formatVolumeShort(15_000)).toBe('$15K');
    expect(formatVolumeShort(1_000)).toBe('$1K');
    expect(formatVolumeShort(1_500_000)).toBe('$1.5M');
    expect(formatVolumeShort(50_000_000)).toBe('$50.0M');
  });
});

describe('formatPrice', () => {
  // Half a tick used to be rounded: 0.25¢ and 99.75¢ read 0.3¢ and 99.8¢, and 99.95¢ read 100.0¢
  it.each([
    [0.5, '50.0¢'], [0.495, '49.5¢'], [0.0025, '0.25¢'], [0.9975, '99.75¢'], [0.0155, '1.55¢'], [0.9845, '98.45¢'],
    [0.9995, '99.95¢'], [0.0005, '0.05¢'], [0.00015, '0.015¢'], [1, '100.0¢'], [0, '0.0¢'], [-0.0025, '-0.25¢'],
  ])('%f is %s', (p, text) => expect(formatPrice(p)).toBe(text));

  it('shows every price on the finest grid exactly, so Yes and No add up to 100¢', () => {
    for (let i = 0; i <= 100_000; i += 7) {
      const [yes, no] = [i / 100_000, 1 - i / 100_000].map((p) => Number(formatPrice(p).slice(0, -1)));
      expect(yes).toBe(i / 1000);
      expect(yes + no).toBeCloseTo(100, 9);
    }
  });

  it('rounds an average entry price to 0.01¢', () => expect(formatPrice(0.4872319)).toBe('48.72¢'));
  it('has a dash for no price', () => { for (const p of [null, undefined, NaN]) expect(formatPrice(p)).toBe('—'); });
});
