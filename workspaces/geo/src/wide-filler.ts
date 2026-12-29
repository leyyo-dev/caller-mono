import { DeveloperError } from '@leyyo/core';
import {
  CountryCodeItems,
  CurrencyCodeItems,
  type CountryCode,
  type CurrencyCode,
  type DateWide,
  type FiscalPeriod,
  type FiscalWide,
  type MoneyWide,
  type UnitWide,
} from '@leyyo/caller-types';
import { InvalidWideValueError } from './errors/invalid-wide-value.error.ts';
import { WideRateMissingError } from './errors/wide-rate-missing.error.ts';
import { geo } from './geo.ts';
import { TimeZoneItems } from './literals.ts';
import type {
  DateWideFill,
  FiscalWideFill,
  MoneyWideFill,
  UnitWideFill,
  WideFiller,
  WideFiscalYear,
  WideUnitFactor,
} from './types.ts';

/** A decimal number kept exactly: `digits / 10 ** scale`. */
interface Decimal {
  readonly digits: bigint;
  readonly scale: number;
}

/** The widgets whose values are filled. */
type WideWidget = 'money-wide' | 'unit-wide' | 'date-wide' | 'fiscal-wide';

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i;
const INSTANT = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const OFFSET = /^GMT(?:([+-])(\d{2}):(\d{2})(?::(\d{2}))?)?$/;
const MAX_PRECISION = 12;
const UNIT_SIGNIFICANT_DIGITS = 12;
/** Beyond it a number or a rate is no amount of money; keeps the exact arithmetic small. */
const MAX_SCALE = 400;
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
/** The last day every month has, so a fiscal period starts on the same day of every month. */
const MAX_START_DAY = 28;
const COUNTRIES: readonly string[] = CountryCodeItems;
const CURRENCIES: readonly string[] = CurrencyCodeItems;

class WideFillerImpl implements WideFiller {
  /** The offset readers of the zones used so far; only zones that passed the check get in. */
  private readonly _formats = new Map<string, Intl.DateTimeFormat>();

  async fillMoney(value: unknown, fill: MoneyWideFill): Promise<MoneyWide> {
    const widget = 'money-wide';
    const input = this._input(widget, value);
    const amount = this._amount(widget, input);
    const currency = input['currency'];
    if (!this._isCurrency(currency)) {
      throw new InvalidWideValueError({ widget, part: 'currency' });
    }
    const precision = this._precision(widget, fill.precision);
    const shown = this._shown(widget, currency, fill.selected, (c) => this._isCurrency(c));
    const others = shown.filter((c) => c !== currency);
    const rates = others.length === 0 ? {} : await fill.rates.rates(currency, others);
    const exact = this._decimal(amount);
    const values: Partial<Record<CurrencyCode, number>> = {};
    for (const target of shown) {
      if (target === currency) {
        values[target] = amount;
        continue;
      }
      const rate = this._rate(rates?.[target]);
      if (exact === undefined || rate === undefined) {
        throw new WideRateMissingError({ from: currency, to: target });
      }
      const rounded = this._round(
        { digits: exact.digits * rate.digits, scale: exact.scale + rate.scale },
        precision ?? geo.findCurrency(target)?.digits ?? 0,
      );
      if (rounded.digits > MAX_SAFE || rounded.digits < -MAX_SAFE) {
        throw new InvalidWideValueError({ widget, part: 'amount' });
      }
      values[target] = this._number(rounded);
    }
    return Object.freeze({ amount, currency, values: Object.freeze(values) });
  }

  async fillUnit(value: unknown, fill: UnitWideFill): Promise<UnitWide> {
    const widget = 'unit-wide';
    const input = this._input(widget, value);
    const amount = this._amount(widget, input);
    const unit = input['unit'];
    const entered = typeof unit === 'string' ? await fill.lookup.find(unit) : undefined;
    if (typeof unit !== 'string' || entered === undefined) {
      throw new InvalidWideValueError({ widget, part: 'unit' });
    }
    this._checkFactor(unit, entered);
    const precision = this._precision(widget, fill.precision);
    const base = amount * entered.factor + (entered.offset ?? 0);
    const values: Record<string, number> = {};
    for (const target of this._shown(widget, unit, fill.selected, (u) => typeof u === 'string')) {
      if (target === unit) {
        values[target] = amount;
        continue;
      }
      const found = await fill.lookup.find(target);
      if (found === undefined) {
        throw this._unknownSelected(widget, target);
      }
      this._checkFactor(target, found);
      if (found.kind !== entered.kind) {
        // The shown units are of one kind (the field's); the entered one is the stranger.
        throw new InvalidWideValueError({ widget, part: 'unit' });
      }
      const converted = (base - (found.offset ?? 0)) / found.factor;
      if (!Number.isFinite(converted)) {
        throw new InvalidWideValueError({ widget, part: 'amount' });
      }
      const exact = precision === undefined ? undefined : this._decimal(converted);
      values[target] =
        exact === undefined || precision === undefined
          ? Number(converted.toPrecision(UNIT_SIGNIFICANT_DIGITS))
          : this._number(this._round(exact, precision));
    }
    return Object.freeze({ amount, unit, values: Object.freeze(values) });
  }

  fillDate(value: unknown, fill: DateWideFill = {}): DateWide {
    const widget = 'date-wide';
    const input = this._input(widget, value);
    const instantMs = this._instantMs(input['date']);
    if (instantMs === undefined) {
      throw new InvalidWideValueError({ widget, part: 'date' });
    }
    const timeZone = input['timeZone'];
    if (!this._isTimeZone(timeZone)) {
      throw new InvalidWideValueError({ widget, part: 'timeZone' });
    }
    const values: Record<string, string> = {};
    for (const zone of this._shown(widget, timeZone, fill.selected, (z) => this._isTimeZone(z))) {
      const offsetSeconds = this._offsetSeconds(zone, instantMs);
      values[zone] =
        this._wallTime(instantMs + offsetSeconds * 1000) + this._offsetText(offsetSeconds);
    }
    return Object.freeze({
      date: `${this._wallTime(instantMs)}Z`,
      timeZone,
      values: Object.freeze(values),
    });
  }

  async fillFiscal(value: unknown, fill: FiscalWideFill): Promise<FiscalWide> {
    const widget = 'fiscal-wide';
    const input = this._input(widget, value);
    const date = input['date'];
    if (!this._isDay(date)) {
      throw new InvalidWideValueError({ widget, part: 'date' });
    }
    const country = input['country'];
    if (!this._isCountry(country)) {
      throw new InvalidWideValueError({ widget, part: 'country' });
    }
    const values: Partial<Record<CountryCode, FiscalPeriod>> = {};
    for (const target of this._shown(widget, country, fill.selected, (c) => this._isCountry(c))) {
      const year = await fill.calendar.find(target);
      if (year === undefined) {
        // An entered country without a calendar is the client's mistake, a selected one the field's.
        throw target === country
          ? new InvalidWideValueError({ widget, part: 'country' })
          : this._unknownSelected(widget, target);
      }
      this._checkFiscalYear(target, year);
      values[target] = this._fiscalPeriod(date, year);
    }
    return Object.freeze({ date, country, values: Object.freeze(values) });
  }

  /** Where a checked day falls in a fiscal year. */
  private _fiscalPeriod(date: string, fiscal: WideFiscalYear): FiscalPeriod {
    const [year = 0, month = 0, day = 0] = date.split('-').map(Number);
    const startDay = fiscal.startDay ?? 1;
    // Whole periods since the fiscal year that starts in this calendar year; below zero before it.
    const periods = month - fiscal.startMonth - (day < startDay ? 1 : 0);
    const index = (periods + 12) % 12;
    const startYear = periods < 0 ? year - 1 : year;
    const isCalendarYear = fiscal.startMonth === 1 && startDay === 1;
    return Object.freeze({
      year: isCalendarYear || fiscal.isNamedAfterStart === true ? startYear : startYear + 1,
      quarter: Math.floor(index / 3) + 1,
      period: index + 1,
    });
  }

  /**
   * What the client sent, as a record to read the entered parts from.
   * @throws {InvalidWideValueError}.
   */
  private _input(widget: WideWidget, value: unknown): Readonly<Record<string, unknown>> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new InvalidWideValueError({ widget, part: 'value' });
    }
    return value as Readonly<Record<string, unknown>>;
  }

  /**
   * The entered amount.
   * @throws {InvalidWideValueError}.
   */
  private _amount(widget: WideWidget, input: Readonly<Record<string, unknown>>): number {
    const amount = input['amount'];
    if (typeof amount !== 'number' || !Number.isFinite(amount)) {
      throw new InvalidWideValueError({ widget, part: 'amount' });
    }
    return amount;
  }

  /**
   * The items to fill: `selected` in its order without repeats, then the entered one when it is
   * not among them.
   * @throws {DeveloperError} `leyyo.caller.wide.unknown-selected`.
   */
  private _shown<T extends string>(
    widget: WideWidget,
    entered: T,
    selected: readonly T[] | undefined,
    isKnown: (item: unknown) => boolean,
  ): readonly T[] {
    const shown = new Set<T>();
    for (const item of selected ?? []) {
      if (!isKnown(item)) {
        throw this._unknownSelected(widget, item);
      }
      shown.add(item);
    }
    shown.add(entered);
    return [...shown];
  }

  /** The developer error of a `selected` item the helper cannot fill. */
  private _unknownSelected(widget: WideWidget, item: unknown): DeveloperError {
    return new DeveloperError(
      'leyyo.caller.wide.unknown-selected',
      `selected of a ${widget} field names ${String(item)}, which cannot be filled`,
      {
        widget,
        selected: String(item),
        hint: 'selected lists what a -wide field shows: ISO 4217 codes in upper case for money-wide, ids of the unit lookup for unit-wide, IANA time zones of the engine for date-wide, ISO 3166-1 alpha-2 codes the calendar knows for fiscal-wide.',
        fix: 'Correct the selected option of the field, or add the unit to the lookup given to wideFiller.fillUnit, or the country to the calendar given to wideFiller.fillFiscal.',
      },
    );
  }

  /**
   * The digits after the decimal point asked for, `undefined` when none were.
   * @throws {DeveloperError} `leyyo.caller.wide.invalid-precision`.
   */
  private _precision(widget: WideWidget, precision: number | undefined): number | undefined {
    if (
      precision !== undefined &&
      (!Number.isInteger(precision) || precision < 0 || precision > MAX_PRECISION)
    ) {
      throw new DeveloperError(
        'leyyo.caller.wide.invalid-precision',
        `precision of a ${widget} field is ${String(precision)}`,
        {
          widget,
          precision,
          hint: `precision is the number of digits after the decimal point of the filled values: a whole number from 0 to ${String(MAX_PRECISION)}.`,
          fix: 'Correct the precision option of the field, or leave it out: money then takes the minor unit of each currency, units 12 significant digits.',
        },
      );
    }
    return precision;
  }

  /**
   * Refuses a factor of the lookup that cannot convert.
   * @throws {DeveloperError} `leyyo.caller.wide.invalid-unit-factor`.
   */
  private _checkFactor(unit: string, found: WideUnitFactor): void {
    const offset = found.offset ?? 0;
    if (!Number.isFinite(found.factor) || found.factor <= 0 || !Number.isFinite(offset)) {
      throw new DeveloperError(
        'leyyo.caller.wide.invalid-unit-factor',
        `The unit lookup gives ${unit} a factor that cannot convert`,
        {
          unit,
          factor: found.factor,
          offset,
          hint: 'A unit converts as base = amount * factor + offset: the factor is a finite number above zero, the offset a finite number.',
          fix: `Correct what WideUnitLookup.find('${unit}') answers, e.g. { factor: 1000 } for km when the base unit is m.`,
        },
      );
    }
  }

  /**
   * Refuses a fiscal year of the calendar that no day can be placed in.
   * @throws {DeveloperError} `leyyo.caller.wide.invalid-fiscal-year`.
   */
  private _checkFiscalYear(country: CountryCode, fiscal: WideFiscalYear): void {
    const { startMonth, startDay = 1 } = fiscal;
    const isWithin = (value: number, max: number): boolean =>
      Number.isInteger(value) && value >= 1 && value <= max;
    if (!isWithin(startMonth, 12) || !isWithin(startDay, MAX_START_DAY)) {
      throw new DeveloperError(
        'leyyo.caller.wide.invalid-fiscal-year',
        `The fiscal calendar gives ${country} a year that starts on no day of every year`,
        {
          country,
          startMonth,
          startDay,
          hint: `A fiscal year starts in a month from 1 to 12, on a day from 1 to ${String(MAX_START_DAY)}, the days every month has; its twelve periods start on that day of each month.`,
          fix: `Correct what WideFiscalCalendar.find('${country}') answers, e.g. { startMonth: 4 } for a year from 1 April.`,
        },
      );
    }
  }

  /** Whether `value` is a day that exists, as `YYYY-MM-DD`. */
  private _isDay(value: unknown): value is string {
    if (typeof value !== 'string' || !DAY.test(value)) {
      return false;
    }
    const ms = Date.parse(value);
    // JavaScript rolls 02-30 over into March, so the day is written back and compared.
    return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(value);
  }

  private _isCountry(value: unknown): value is CountryCode {
    return typeof value === 'string' && COUNTRIES.includes(value);
  }

  private _isCurrency(value: unknown): value is CurrencyCode {
    return typeof value === 'string' && CURRENCIES.includes(value);
  }

  /** Whether `value` is an IANA zone (an alias too) that the engine can compute with. */
  private _isTimeZone(value: unknown): value is string {
    if (typeof value !== 'string') {
      return false;
    }
    if (this._formats.has(value)) {
      return true;
    }
    if (!TimeZoneItems.includes(value) && geo.findTimeZone(value)?.name !== value) {
      return false;
    }
    try {
      this._formats.set(
        value,
        new Intl.DateTimeFormat('en-US', { timeZone: value, timeZoneName: 'longOffset' }),
      );
      return true;
    } catch {
      // A RangeError: the engine's time zone data has no zone of this name.
      return false;
    }
  }

  /** The offset of a checked zone from UTC at a moment, in seconds. */
  private _offsetSeconds(zone: string, instantMs: number): number {
    const name = this._formats
      .get(zone)
      ?.formatToParts(instantMs)
      .find((p) => p.type === 'timeZoneName')?.value;
    const [, sign, hours, minutes, seconds] = OFFSET.exec(name ?? '') ?? [];
    const total = Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0);
    return sign === '-' ? -total : total;
  }

  /** `+03:00`, `-05:00`; with seconds only for an old local mean time (`+01:56:56`). */
  private _offsetText(offsetSeconds: number): string {
    const total = Math.abs(offsetSeconds);
    const parts = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
    const texts = (parts[2] === 0 ? parts.slice(0, 2) : parts).map((p) =>
      String(p).padStart(2, '0'),
    );
    return `${offsetSeconds < 0 ? '-' : '+'}${texts.join(':')}`;
  }

  /** `2026-12-11T01:30:00` of a time in milliseconds read as UTC, with `.123` only when not zero. */
  private _wallTime(ms: number): string {
    return new Date(ms)
      .toISOString()
      .slice(0, -1)
      .replace(/\.000$/, '');
  }

  /**
   * The moment of an ISO 8601 instant in milliseconds, `undefined` when the text is not one or
   * names a day or a time that does not exist.
   */
  private _instantMs(value: unknown): number | undefined {
    const match = typeof value === 'string' ? INSTANT.exec(value) : null;
    if (match === null) {
      return undefined;
    }
    const [, minute, second = '00', fraction = '', zone = 'Z'] = match;
    // Read once as UTC to check the fields (JavaScript rolls 02-30 over into March), then moved
    // by the offset.
    const wallMs = Date.parse(
      `${String(minute)}:${second}.${fraction.padEnd(3, '0').slice(0, 3)}Z`,
    );
    if (
      Number.isNaN(wallMs) ||
      !new Date(wallMs).toISOString().startsWith(`${String(minute)}:${second}`)
    ) {
      return undefined;
    }
    if (zone === 'Z') {
      return wallMs;
    }
    const hours = Number(zone.slice(1, 3));
    const minutes = Number(zone.slice(4, 6));
    if (hours > 23 || minutes > 59) {
      return undefined;
    }
    const offsetMs = (hours * 60 + minutes) * 60_000;
    return zone.startsWith('-') ? wallMs + offsetMs : wallMs - offsetMs;
  }

  /** A rate of the source as an exact decimal, `undefined` unless it is above zero. */
  private _rate(rate: number | string | undefined): Decimal | undefined {
    const exact =
      typeof rate === 'number' && Number.isFinite(rate)
        ? this._decimal(rate)
        : typeof rate === 'string'
          ? this._decimal(rate.trim())
          : undefined;
    return exact !== undefined && exact.digits > 0n ? exact : undefined;
  }

  /**
   * A number (by its shortest decimal form, `0.1` is one tenth) or a decimal text as an exact
   * decimal; `undefined` for a text that is not a decimal number or is far beyond any amount.
   */
  private _decimal(value: number | string): Decimal | undefined {
    const match = DECIMAL.exec(String(value));
    if (match === null) {
      return undefined;
    }
    const [, sign, whole = '0', fraction = '', exponent = '0'] = match;
    const scale = fraction.length - Number(exponent);
    if (Math.abs(scale) > MAX_SCALE || whole.length > MAX_SCALE) {
      return undefined;
    }
    const digits = BigInt(`${whole}${fraction}`) * 10n ** BigInt(Math.max(-scale, 0));
    return { digits: sign === '-' ? -digits : digits, scale: Math.max(scale, 0) };
  }

  /** `value` with at most `places` digits after the decimal point, half away from zero. */
  private _round(value: Decimal, places: number): Decimal {
    if (value.scale <= places) {
      return value;
    }
    const divisor = 10n ** BigInt(value.scale - places);
    const rest = value.digits % divisor;
    const isAwayFromZero = (rest < 0n ? -rest : rest) * 2n >= divisor;
    const step = isAwayFromZero ? (value.digits < 0n ? -1n : 1n) : 0n;
    return { digits: value.digits / divisor + step, scale: places };
  }

  /** The nearest number to an exact decimal. */
  private _number(value: Decimal): number {
    return Number(`${String(value.digits)}e-${String(value.scale)}`);
  }
}

/**
 * Fills the `values` of the `-wide` fields on save:
 * `order.price = await wideFiller.fillMoney(order.price, { rates, selected: ['USD', 'EUR'] })`.
 */
export const wideFiller: WideFiller = new WideFillerImpl();
