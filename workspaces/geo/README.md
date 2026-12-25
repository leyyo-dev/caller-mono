<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                    ░██░██
                    ░██░██
 ░███████  ░██████  ░██░██ ░███████ ░██░████    ░████████ ░███████  ░███████
░██    ░██      ░██ ░██░██░██    ░██░███░██████░██    ░██░██    ░██░██    ░██
░██        ░███████ ░██░██░█████████░██        ░██    ░██░█████████░██    ░██
░██    ░██░██   ░██ ░██░██░██       ░██        ░██   ░███░██       ░██    ░██
 ░███████  ░█████░██░██░██ ░███████ ░██         ░█████░██ ░███████  ░███████
                                                      ░██
                                                ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 geo
🟩 country
🟩 currency
🟩 timezone
🟩 stable

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

# @leyyo/caller-geo

Countries (ISO 3166-1), currencies (ISO 4217) and time zones (IANA) for Node.js, with validators
for DTO fields. It wraps and re-exports `i18n-iso-countries`, `currency-codes`,
`country-to-currency` and `countries-and-timezones`; applications import them from here, never
add them themselves.

```bash
npm install @leyyo/core @leyyo/caller-geo
```

```ts
import { geo, IsCountry, IsCurrency, IsTimeZone } from '@leyyo/caller-geo';

geo.findCountry('TR'); // { code: 'TR', alpha3: 'TUR', numeric: '792', name: 'Türkiye', currency: 'TRY', timeZones: [...] }
geo.countryName('DE', 'tr'); // 'Almanya'
geo.findCurrency('EUR')?.countries; // ['AD', 'AT', 'BE', ...]
geo.findTimeZone('Europe/Istanbul')?.utcOffsetMinutes; // 180

class AddressDto {
  @Field('leyyo.core.PlainText')
  @IsCountry()
  country!: string; // 'TR'
  @Field('leyyo.core.PlainText')
  @IsCurrency()
  currency!: string; // 'TRY'
  @Field('leyyo.core.PlainText')
  @IsTimeZone()
  timeZone!: string; // 'Europe/Istanbul'
}
```

Codes are looked up in any case (`tr`, `TUR`, `792`); the validators take only the canonical
form (alpha-2 / alpha codes in upper case, IANA names).

`@IsCountry` here (`leyyo.caller.IsCountry`) is not the one of `@leyyo/rule-format`
(`leyyo.rule.IsCountry`), and the same holds for `@IsCurrency`:

| Validator                | Accepts                                                               | Checked against   |
| ------------------------ | --------------------------------------------------------------------- | ----------------- |
| `leyyo.caller.IsCountry` | alpha-2 in upper case only (`TR`)                                     | the data of `geo` |
| `leyyo.rule.IsCountry`   | alpha-2, or alpha-3 with `{ alpha: 3 }`; lower case passes too (`tr`) | validator.js      |

Use this one when the value is looked up with `geo` afterwards (the same data, so a code that
passes is always found, caller-t346) or must be stored in one form. Use the one of `@leyyo/rule-format` for a
plain code field that needs alpha-3 or a looser case, or when the application does not need `geo`;
it also puts its pattern and samples into the schema.

## Currency codes

`CurrencyCode` and `ExchangeCurrency` live in `@leyyo/caller-types`, which imports neither
Node.js nor the core, so a front end uses the same lists; this package re-exports them, gives
them their FQNs and holds their texts.

`CountryCode` (FQN `leyyo.caller.CountryCode`) is every alpha-2 code `geo.countries()` knows, in
upper case (a test keeps them equal, caller-t367), `XK` included; its English names are the texts
of the literal (caller-t368). `@IsCountry()` checks the same codes.

`CurrencyCode` (FQN `leyyo.caller.CurrencyCode`) is every ISO 4217 alpha code, in upper case as
the standard writes it (`'TRY'`, `'USD'`, 179 codes from the data of `currency-codes`; a test
keeps them equal, caller-t364). `CurrencyCodeItems` is its runtime list, for a list to pick from or
a check; the English names are in `assets/i18n/en.json` (caller-t365). It agrees with
`@IsCurrency()`, which takes the same upper-case codes. Every currency field takes its values from
it.

## Exchange currencies

`ExchangeCurrency` (`'TRY' | 'USD' | 'EUR' | 'INR'`, FQN `leyyo.caller.ExchangeCurrency`) lists
the currencies every multi-currency amount is stored in (`MoneyDimension`, `@Exchange` of
`@leyyo/entity`); it is a part of `CurrencyCode`, upper case like it (until 2026-12-10 it was lower
case). `ExchangeCurrencyItems` is its runtime list; the names are in `assets/i18n/en.json`. The list
may grow, never shrink: a test fails when a published value is gone (caller-t126).

## Locales

`LocaleCode` (FQN `leyyo.caller.LocaleCode`, in `@leyyo/caller-types`) is a language and a country as
BCP 47 writes them: `tr-TR`, `en-GB`. It says how a user reads dates, numbers and money; the language
of the texts is `leyyo.core.LanguageCode`. The list holds the 460 pairs of `LanguageCode` and
`CountryCode` that CLDR 48 has data for, and `nb-NO`, which browsers send and engines read as
`no-NO`. It is a fixed list and not the engine's, so the front end, the backend and every Node.js
version have the same one; it may grow, never shrink (caller-t478). A tag with a script (`sr-Latn-RS`) or
of a language without a two-letter code is not in it: such a field is a text with `@IsLocale()` of
`@leyyo/rule-format`. The English names are in `assets/i18n/en.json` (caller-t479).

## Time zones

`TimeZoneItems` (FQN `leyyo.caller.TimeZone`) is the list of IANA time zones of the running
engine, `Intl.supportedValuesOf('timeZone')` (caller-t380): the lookup of a time zone field. The
time zone database changes several times a year, so the list is the engine's and not a fixed one;
`TimeZone` of `@leyyo/caller-types` stays a string. The ids have no texts: they are read as they
are (`Europe/Istanbul`). A language is `leyyo.core.LanguageCode` of `@leyyo/core`.

## Wide values

A `-wide` field (`money-wide`, `unit-wide`, `date-wide` of `@leyyo/doc-types`) stores what the user
entered and, in `values`, the same in every shown currency, unit or time zone (`MoneyWide`,
`UnitWide`, `DateWide` of `@leyyo/caller-types`). `wideFiller` fills `values` on save, so no
service writes that arithmetic itself:

```ts
import { ExchangeCurrencyItems, wideFiller, type WideRateSource } from '@leyyo/caller-geo';

// The rates are the service's: its own table, its rate service; which day's is its business.
const rates: WideRateSource = { rates: (from, to) => rateService.of(today(), from, to) };
const lookup = { find: (unit: string) => lengthUnits.get(unit) }; // { factor: 1000, kind: 'length' }

order.price = await wideFiller.fillMoney(body.price, { rates, selected: ExchangeCurrencyItems });
// { amount: 1250.5, currency: 'TRY', values: { TRY: 1250.5, USD: 36.39, EUR: 33.51, INR: 3063.73 } }
order.distance = await wideFiller.fillUnit(body.distance, { lookup, selected: ['km', 'mi'] });
// { amount: 3, unit: 'km', values: { km: 3, mi: 1.86411357671 } }
order.dueAt = wideFiller.fillDate(body.dueAt, {
  selected: ['Europe/Istanbul', 'America/New_York'],
});
// { date: '2026-12-10T22:30:00Z', timeZone: 'Europe/Istanbul',
//   values: { 'Europe/Istanbul': '2026-12-11T01:30:00+03:00', 'America/New_York': '2026-12-10T17:30:00-05:00' } }
```

With `@leyyo/entity` it belongs in the hooks that run before a write, e.g. an observer:

```ts
@EntityObserver(Order)
class OrderWideObserver implements RecordHooks<Order> {
  readonly rates = inject(RateService);
  async beforeInsert(order: Order): Promise<void> {
    order.price = await wideFiller.fillMoney(order.price, {
      rates: this.rates,
      selected: ['USD', 'EUR'],
    });
  }
  beforeUpdate = this.beforeInsert;
}
```

What every method does (caller-t416 to caller-t424):

- **Derived, never trusted.** The value is taken as the client sent it (`unknown`); only the
  entered parts are read (`amount` and `currency`, `amount` and `unit`, `date` and `timeZone`).
  `values` and every other key it came with are dropped, and a new, frozen value is answered.
- **What is filled.** `selected` (the `selected` option of the field) in its order, then the
  entered one when `selected` lacks it; without `selected`, the entered one alone. The entered
  amount is kept as it is (`values[currency] === amount`).
- **Nothing built in.** No rates and no network: the service gives a `WideRateSource` and a
  `WideUnitLookup`. The rates are asked once per value, only for the other currencies.

| Method      | Arithmetic                                                                                                                                                      | Rounding                                                                                                                                                                             |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `fillMoney` | exact decimals (`BigInt`), no binary floating point: the amount by its shortest decimal form, the rate as a decimal text (`'0.0291'`, preferred) or a number    | once, on the product, half away from zero (`0.125` → `0.13`, `-0.125` → `-0.13`), to the minor unit of the target currency by ISO 4217 (`USD` 2, `JPY` 0, `KWD` 3) or to `precision` |
| `fillUnit`  | `(amount * factor + offset - targetOffset) / targetFactor`, in floating point like every physical quantity (`offset` for units that do not start at zero, `°C`) | 12 significant digits, so no noise such as `0.30000000000000004` is stored; with `precision`, that many decimals, half away from zero                                                |
| `fillDate`  | the offset each zone has at that moment (daylight saving time included), from the time zone data of the engine (`Intl`)                                         | none: ISO 8601 local time with seconds, a fraction only when there is one, `+00:00` for UTC; `date` is answered as the instant in UTC (`Z`)                                          |

What is refused:

| Case                                                                                                                                                                                      | Error                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| The value is not an object; the amount is not a finite number; the currency is not an upper-case ISO 4217 code; the unit is not of the lookup, or of another `kind` than a shown one      | `InvalidWideValueError` (422), params `widget` and `part`                      |
| The date is not an ISO 8601 instant with `Z` or an offset (`2026-02-30`, `24:00` and a time without a zone included); the zone is not an IANA name the engine knows (`+03:00` is no zone) | `InvalidWideValueError` (422)                                                  |
| A converted amount of money too large to keep exactly (above `Number.MAX_SAFE_INTEGER` in its smallest digit)                                                                             | `InvalidWideValueError` (422), `part: 'amount'`                                |
| The rate source gives no rate, or one that is not above zero, for a shown currency                                                                                                        | `WideRateMissingError` (503), params `from` and `to`                           |
| `selected` names a currency, unit or zone that cannot be filled                                                                                                                           | `DeveloperError` `leyyo.caller.wide.unknown-selected`                          |
| `precision` is not a whole number from 0 to 12; the lookup gives a factor that is not above zero                                                                                          | `DeveloperError` `leyyo.caller.wide.invalid-precision`, `.invalid-unit-factor` |

The error never carries the value itself. A zone name is kept as it was given, so an alias
(`Asia/Istanbul`) stays the key it was selected by. Money amounts are JavaScript numbers in the
major unit, as `MoneyWide` defines them; `fiscal-wide` is not filled here.
