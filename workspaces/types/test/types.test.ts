import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import {
  CurrencyCodeItems,
  ExchangeCurrencyItems,
  LocaleCodeItems,
  type DateWide,
  type FiscalWide,
  type FiscalWideInput,
  type MoneyWide,
  type MoneyWideInput,
  type UnitWide,
} from '@leyyo/caller-types';
import * as geo from '@leyyo/caller-geo';

describe('caller types', () => {
  test('[caller-t366] the package imports only its own files, and @leyyo/caller-geo gives the same lists', () => {
    const dir = new URL('../src/', import.meta.url);
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
      const source = readFileSync(new URL(file, dir), 'utf8');
      for (const [, from] of source.matchAll(/from '([^']+)'/g)) {
        assert.ok(from?.startsWith('./'), `${file} imports ${String(from)}`);
      }
    }
    assert.equal(geo.CurrencyCodeItems, CurrencyCodeItems);
    assert.equal(geo.ExchangeCurrencyItems, ExchangeCurrencyItems);
    assert.equal(geo.LocaleCodeItems, LocaleCodeItems);
    assert.ok(ExchangeCurrencyItems.every((i) => CurrencyCodeItems.includes(i)));
  });

  test('[caller-t378] the -wide values keep what the user entered; only values come from the backend', () => {
    const sent: MoneyWideInput = { amount: 1250, currency: 'EUR' };
    const money: MoneyWide = { ...sent, values: { EUR: 1250, USD: 1350.54 } };
    const unit: UnitWide = { amount: 3, unit: 'km', values: { km: 3, mi: 1.86 } };
    const date: DateWide = {
      date: '2026-12-10T22:30:00Z',
      timeZone: 'Europe/Istanbul',
      values: {
        'Europe/Istanbul': '2026-12-11T01:30:00+03:00',
        'America/New_York': '2026-12-10T17:30:00-05:00',
      },
    };
    assert.deepEqual(
      [money.values.EUR, unit.values['km'], date.timeZone],
      [1250, 3, 'Europe/Istanbul'],
    );
  });

  test('[caller-t379] a fiscal-wide value keeps the day and the country entered', () => {
    const sent: FiscalWideInput = { date: '2026-12-11', country: 'TR' };
    const fiscal: FiscalWide = {
      ...sent,
      values: {
        TR: { year: 2026, quarter: 4, period: 12 },
        IN: { year: 2027, quarter: 3, period: 9 },
      },
    };
    assert.deepEqual([fiscal.values.TR?.quarter, fiscal.values.IN?.year], [4, 2027]);
  });
});
