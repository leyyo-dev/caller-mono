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

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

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
  @Field('text') @IsCountry() country!: string; // 'TR'
  @Field('text') @IsCurrency() currency!: string; // 'TRY'
  @Field('text') @IsTimeZone() timeZone!: string; // 'Europe/Istanbul'
}
```

Codes are looked up in any case (`tr`, `TUR`, `792`); the validators take only the canonical
form (alpha-2 / alpha codes in upper case, IANA names).

## Exchange currencies

`ExchangeCurrency` (`'try' | 'usd' | 'eur' | 'inr'`, FQN `leyyo.caller.ExchangeCurrency`) lists
the currencies every amount of an exchange portion is stored in (`@Exchange` of `@leyyo/entity`).
`ExchangeCurrencyItems` is its runtime list; the names are in `assets/i18n/en.json`. The list may
grow, never shrink: a test fails when a published value is gone.
