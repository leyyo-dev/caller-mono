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

## Exchange currencies

`ExchangeCurrency` (`'try' | 'usd' | 'eur' | 'inr'`, FQN `leyyo.caller.ExchangeCurrency`) lists
the currencies every multi-currency amount is stored in (`MoneyDimension`, `@Exchange` of
`@leyyo/entity`).
`ExchangeCurrencyItems` is its runtime list; the names are in `assets/i18n/en.json`. The list may
grow, never shrink: a test fails when a published value is gone (caller-t126).
