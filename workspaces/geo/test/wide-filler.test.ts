import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import {
  wideFiller,
  type CountryCode,
  type CurrencyCode,
  type WideFiscalCalendar,
  type WideFiscalYear,
  type WideRateSource,
  type WideUnitFactor,
  type WideUnitLookup,
} from '@leyyo/caller-geo';

/** A rate source over a fixed table, which remembers what it was asked. */
function rateSource(table: Partial<Record<CurrencyCode, number | string>> | undefined): {
  readonly source: WideRateSource;
  readonly asked: [CurrencyCode, readonly CurrencyCode[]][];
} {
  const asked: [CurrencyCode, readonly CurrencyCode[]][] = [];
  return {
    asked,
    source: {
      rates: (from, to) => {
        asked.push([from, to]);
        return table;
      },
    },
  };
}

const UNITS: Readonly<Record<string, WideUnitFactor>> = {
  m: { factor: 1, kind: 'length' },
  km: { factor: 1000, kind: 'length' },
  mi: { factor: 1609.344, kind: 'length' },
  kg: { factor: 1000, kind: 'weight' },
  k: { factor: 1, kind: 'temperature' },
  c: { factor: 1, offset: 273.15, kind: 'temperature' },
  f: { factor: 5 / 9, offset: 273.15 - (32 * 5) / 9, kind: 'temperature' },
  broken: { factor: 0, kind: 'length' },
};
const lookup: WideUnitLookup = { find: (unit) => UNITS[unit] };

const invalid = (widget: string, part: string): ((error: unknown) => true) =>
  testMatch.error({ name: 'InvalidWideValueError', params: { widget, part } });

describe('wideFiller.fillMoney', () => {
  test('[caller-t416] fills the amount in the selected currencies at the rates of the service, each in its minor unit', async () => {
    const { source, asked } = rateSource({ USD: '0.0291', JPY: 4.5678, KWD: '0.0089123' });
    const filled = await wideFiller.fillMoney(
      { amount: 1250.5, currency: 'TRY' },
      { rates: source, selected: ['USD', 'TRY', 'JPY', 'KWD', 'USD'] },
    );
    testMatch.same(filled, {
      amount: 1250.5,
      currency: 'TRY',
      values: { USD: 36.39, TRY: 1250.5, JPY: 5712, KWD: 11.145 },
    });
    assert.deepEqual(Object.keys(filled.values), ['USD', 'TRY', 'JPY', 'KWD']);
    testMatch.same(asked, [['TRY', ['USD', 'JPY', 'KWD']]]);
  });

  test('[caller-t417] converts in exact decimals and rounds half away from zero, to precision when given', async () => {
    const { source } = rateSource({ EUR: '1', USD: 3, GBP: '0.5' });
    const fill = { rates: source, selected: ['EUR', 'USD', 'GBP'] } as const;
    // 1.005 * 100 is 100.49999999999999 in binary floating point: Math.round gives 1.
    assert.equal(
      (await wideFiller.fillMoney({ amount: 1.005, currency: 'TRY' }, fill)).values.EUR,
      1.01,
    );
    assert.equal(
      (await wideFiller.fillMoney({ amount: -1.005, currency: 'TRY' }, fill)).values.EUR,
      -1.01,
    );
    // 0.1 * 3 is 0.30000000000000004 in binary floating point.
    assert.equal(
      (await wideFiller.fillMoney({ amount: 0.1, currency: 'TRY' }, fill)).values.USD,
      0.3,
    );
    assert.equal(
      (await wideFiller.fillMoney({ amount: 0.25, currency: 'TRY' }, fill)).values.GBP,
      0.13,
    );
    const precise = await wideFiller.fillMoney(
      { amount: 0.25, currency: 'TRY' },
      { ...fill, precision: 4 },
    );
    testMatch.same(precise.values, { EUR: 0.25, USD: 0.75, GBP: 0.125, TRY: 0.25 });
  });

  test('[caller-t418] drops the values a client sent and asks no rates for the entered currency alone', async () => {
    const { source, asked } = rateSource(undefined);
    const sent = { amount: 10, currency: 'EUR', values: { EUR: 999, USD: 1_000_000 }, rateAt: 'x' };
    const filled = await wideFiller.fillMoney(sent, { rates: source });
    testMatch.same(filled, { amount: 10, currency: 'EUR', values: { EUR: 10 } });
    assert.equal(asked.length, 0);
    assert.ok(Object.isFrozen(filled) && Object.isFrozen(filled.values));
    testMatch.same(sent.values, { EUR: 999, USD: 1_000_000 });
  });

  test('[caller-t419] refuses a value that is not money, a missing rate and a wrong selected or precision', async () => {
    const { source } = rateSource({ USD: '0.03', EUR: 0, GBP: 'many' });
    const fill = { rates: source };
    await assert.rejects(wideFiller.fillMoney('10 EUR', fill), invalid('money-wide', 'value'));
    await assert.rejects(wideFiller.fillMoney(null, fill), invalid('money-wide', 'value'));
    for (const amount of ['10', Number.NaN, Number.POSITIVE_INFINITY, undefined]) {
      await assert.rejects(
        wideFiller.fillMoney({ amount, currency: 'TRY' }, fill),
        invalid('money-wide', 'amount'),
      );
    }
    for (const currency of ['try', 'XYZ', 949, undefined]) {
      await assert.rejects(
        wideFiller.fillMoney({ amount: 1, currency }, fill),
        invalid('money-wide', 'currency'),
      );
    }
    await assert.rejects(
      wideFiller.fillMoney({ amount: 1e300, currency: 'TRY' }, { ...fill, selected: ['USD'] }),
      invalid('money-wide', 'amount'),
    );
    for (const to of ['EUR', 'GBP', 'INR'] as const) {
      await assert.rejects(
        wideFiller.fillMoney({ amount: 1, currency: 'TRY' }, { ...fill, selected: [to] }),
        testMatch.error({
          name: 'WideRateMissingError',
          params: { from: 'TRY', to, $status: 503 },
        }),
      );
    }
    await assert.rejects(
      wideFiller.fillMoney(
        { amount: 1, currency: 'TRY' },
        { rates: rateSource(undefined).source, selected: ['USD'] },
      ),
      testMatch.error({ name: 'WideRateMissingError' }),
    );
    await assert.rejects(
      wideFiller.fillMoney(
        { amount: 1, currency: 'TRY' },
        { ...fill, selected: ['usd' as CurrencyCode] },
      ),
      testMatch.error({ code: 'leyyo.caller.wide.unknown-selected' }),
    );
    for (const precision of [-1, 1.5, 13]) {
      await assert.rejects(
        wideFiller.fillMoney({ amount: 1, currency: 'TRY' }, { ...fill, precision }),
        testMatch.error({ code: 'leyyo.caller.wide.invalid-precision' }),
      );
    }
  });
});

describe('wideFiller.fillUnit', () => {
  test('[caller-t420] fills the amount in the selected units from the unit lookup, offsets included', async () => {
    const length = await wideFiller.fillUnit(
      { amount: 3, unit: 'km', values: { km: 1, mi: 1, m: 1 } },
      { lookup, selected: ['m', 'mi'] },
    );
    testMatch.same(length, {
      amount: 3,
      unit: 'km',
      values: { m: 3000, mi: 1.86411357671, km: 3 },
    });
    assert.ok(Object.isFrozen(length) && Object.isFrozen(length.values));
    const heat = await wideFiller.fillUnit(
      { amount: 36.6, unit: 'c' },
      { lookup, selected: ['c', 'f', 'k'], precision: 2 },
    );
    testMatch.same(heat.values, { c: 36.6, f: 97.88, k: 309.75 });
    const alone = await wideFiller.fillUnit({ amount: 0.1, unit: 'kg' }, { lookup });
    testMatch.same(alone.values, { kg: 0.1 });
  });

  test('[caller-t421] refuses a unit outside the lookup or of another kind, and a lookup that cannot convert', async () => {
    const fill = { lookup, selected: ['m', 'km'] };
    await assert.rejects(wideFiller.fillUnit([], fill), invalid('unit-wide', 'value'));
    await assert.rejects(
      wideFiller.fillUnit({ amount: '3', unit: 'km' }, fill),
      invalid('unit-wide', 'amount'),
    );
    for (const unit of ['parsec', 7, undefined, 'kg']) {
      await assert.rejects(
        wideFiller.fillUnit({ amount: 3, unit }, fill),
        invalid('unit-wide', 'unit'),
      );
    }
    await assert.rejects(
      wideFiller.fillUnit({ amount: 3, unit: 'km' }, { lookup, selected: ['parsec'] }),
      testMatch.error({
        code: 'leyyo.caller.wide.unknown-selected',
        params: { selected: 'parsec' },
      }),
    );
    await assert.rejects(
      wideFiller.fillUnit({ amount: 3, unit: 'km' }, { lookup, selected: ['broken'] }),
      testMatch.error({ code: 'leyyo.caller.wide.invalid-unit-factor' }),
    );
    await assert.rejects(
      wideFiller.fillUnit({ amount: 3, unit: 'km' }, { lookup, precision: 20 }),
      testMatch.error({ code: 'leyyo.caller.wide.invalid-precision' }),
    );
  });
});

describe('wideFiller.fillDate', () => {
  test('[caller-t422] fills the moment in the selected IANA zones with the offset each has then', () => {
    const winter = wideFiller.fillDate(
      { date: '2026-12-10T22:30:00Z', timeZone: 'Europe/Istanbul' },
      { selected: ['America/New_York', 'Asia/Kolkata', 'UTC', 'Asia/Istanbul'] },
    );
    testMatch.same(winter, {
      date: '2026-12-10T22:30:00Z',
      timeZone: 'Europe/Istanbul',
      values: {
        'America/New_York': '2026-12-10T17:30:00-05:00',
        'Asia/Kolkata': '2026-12-11T04:00:00+05:30',
        UTC: '2026-12-10T22:30:00+00:00',
        'Asia/Istanbul': '2026-12-11T01:30:00+03:00',
        'Europe/Istanbul': '2026-12-11T01:30:00+03:00',
      },
    });
    assert.ok(Object.isFrozen(winter) && Object.isFrozen(winter.values));
    // Daylight saving time: New York is at -04:00 in July.
    const summer = wideFiller.fillDate({
      date: '2026-07-01T12:00:00.250Z',
      timeZone: 'America/New_York',
    });
    testMatch.same(summer.values, { 'America/New_York': '2026-07-01T08:00:00.250-04:00' });
  });

  test('[caller-t423] answers the date as the instant in UTC and drops the values a client sent', () => {
    const filled = wideFiller.fillDate({
      date: '2026-12-11T01:30+03:00',
      timeZone: 'Europe/Istanbul',
      values: { 'Europe/Istanbul': '1999-01-01T00:00:00+03:00', 'Europe/Berlin': 'x' },
    });
    testMatch.same(filled, {
      date: '2026-12-10T22:30:00Z',
      timeZone: 'Europe/Istanbul',
      values: { 'Europe/Istanbul': '2026-12-11T01:30:00+03:00' },
    });
    assert.equal(
      wideFiller.fillDate({ date: '2026-03-01T00:00:00-05:00', timeZone: 'UTC' }).date,
      '2026-03-01T05:00:00Z',
    );
  });

  test('[caller-t424] refuses a date that is no instant and a zone that is not an IANA one', () => {
    const timeZone = 'Europe/Istanbul';
    assert.throws(() => wideFiller.fillDate(undefined), invalid('date-wide', 'value'));
    for (const date of [
      '2026-12-10',
      '2026-12-10T22:30:00',
      '2026-02-30T10:00:00Z',
      '2026-12-10T24:00:00Z',
      '2026-12-10T10:60:00Z',
      '2026-12-10T10:00:00+25:00',
      '10.12.2026 22:30',
      1_796_941_800_000,
      new Date(),
    ]) {
      assert.throws(() => wideFiller.fillDate({ date, timeZone }), invalid('date-wide', 'date'));
    }
    for (const zone of ['+03:00', 'Mars/Olympus', 'europe/istanbul', '', 3, undefined]) {
      assert.throws(
        () => wideFiller.fillDate({ date: '2026-12-10T22:30:00Z', timeZone: zone }),
        invalid('date-wide', 'timeZone'),
      );
    }
    assert.throws(
      () =>
        wideFiller.fillDate(
          { date: '2026-12-10T22:30:00Z', timeZone },
          { selected: ['Europe/Berlin', 'GMT+3'] },
        ),
      testMatch.error({
        code: 'leyyo.caller.wide.unknown-selected',
        params: { selected: 'GMT+3' },
      }),
    );
  });
});

describe('wideFiller.fillFiscal', () => {
  const YEARS: Readonly<Partial<Record<CountryCode, WideFiscalYear>>> = {
    TR: { startMonth: 1 },
    IN: { startMonth: 4 },
    GB: { startMonth: 4, startDay: 6 },
    ZA: { startMonth: 3, isNamedAfterStart: true },
  };
  const calendar: WideFiscalCalendar = { find: (country) => YEARS[country] };

  test('[caller-t499] fills the fiscal year, quarter and period of the day in the selected countries', async () => {
    const filled = await wideFiller.fillFiscal(
      { date: '2026-12-11', country: 'TR', values: { TR: { year: 1, quarter: 1, period: 1 } } },
      { calendar, selected: ['IN', 'ZA'] },
    );
    testMatch.same(filled, {
      date: '2026-12-11',
      country: 'TR',
      values: {
        IN: { year: 2027, quarter: 3, period: 9 },
        ZA: { year: 2026, quarter: 4, period: 10 },
        TR: { year: 2026, quarter: 4, period: 12 },
      },
    });
    assert.ok(Object.isFrozen(filled) && Object.isFrozen(filled.values));
  });

  test('[caller-t500] a fiscal year turns on its own day, also when the lookup is asynchronous', async () => {
    const later: WideFiscalCalendar = { find: (country) => Promise.resolve(YEARS[country]) };
    const cases: [string, CountryCode, number, number, number][] = [
      ['2026-01-01', 'TR', 2026, 1, 1],
      ['2026-03-31', 'IN', 2026, 4, 12],
      ['2026-04-01', 'IN', 2027, 1, 1],
      ['2026-04-05', 'GB', 2026, 4, 12],
      ['2026-04-06', 'GB', 2027, 1, 1],
      ['2026-01-05', 'GB', 2026, 3, 9],
      ['2028-02-29', 'ZA', 2027, 4, 12],
    ];
    for (const [date, country, year, quarter, period] of cases) {
      const filled = await wideFiller.fillFiscal({ date, country }, { calendar: later });
      testMatch.same(filled.values, { [country]: { year, quarter, period } });
    }
  });

  test('[caller-t501] refuses a day that does not exist, a country without a fiscal year and a wrong calendar', async () => {
    const date = '2026-12-11';
    await assert.rejects(
      wideFiller.fillFiscal(null, { calendar }),
      invalid('fiscal-wide', 'value'),
    );
    for (const day of ['2026-02-30', '2026-13-01', '2026-12-11T00:00:00Z', '11.12.2026', 3]) {
      await assert.rejects(
        wideFiller.fillFiscal({ date: day, country: 'TR' }, { calendar }),
        invalid('fiscal-wide', 'date'),
      );
    }
    for (const country of ['tr', 'XX', 'US', undefined]) {
      await assert.rejects(
        wideFiller.fillFiscal({ date, country }, { calendar }),
        invalid('fiscal-wide', 'country'),
      );
    }
    await assert.rejects(
      wideFiller.fillFiscal({ date, country: 'TR' }, { calendar, selected: ['US'] }),
      testMatch.error({
        code: 'leyyo.caller.wide.unknown-selected',
        params: { widget: 'fiscal-wide', selected: 'US' },
      }),
    );
    for (const year of [{ startMonth: 0 }, { startMonth: 13 }, { startMonth: 4, startDay: 31 }]) {
      await assert.rejects(
        wideFiller.fillFiscal({ date, country: 'TR' }, { calendar: { find: () => year } }),
        testMatch.error({
          code: 'leyyo.caller.wide.invalid-fiscal-year',
          params: { country: 'TR' },
        }),
      );
    }
  });
});
