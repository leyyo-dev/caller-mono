<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                    ░██░██
                    ░██░██
 ░███████  ░██████  ░██░██ ░███████ ░██░████
░██    ░██      ░██ ░██░██░██    ░██░███
░██        ░███████ ░██░██░█████████░██
░██    ░██░██   ░██ ░██░██░██       ░██
 ░███████  ░█████░██░██░██ ░███████ ░██

   ░██
   ░██
░████████░██    ░██░████████  ░███████  ░███████
   ░██   ░██    ░██░██    ░██░██    ░██░██
   ░██   ░██    ░██░██    ░██░█████████ ░███████
   ░██   ░██   ░███░███   ░██░██              ░██
    ░████ ░█████░██░██░█████  ░███████  ░███████
                ░██░██
          ░███████ ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 caller
🟩 types
🟩 currency
🟩 stable

🟦 typescript

🟥 x-js-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

The literals of the Leyyo caller packages that a front end needs, without Node.js or the core.
`@leyyo/caller-geo` re-exports them and gives them their FQNs and texts.

- `CountryCode` / `CountryCodeItems`: every ISO 3166-1 alpha-2 code, in upper case (`TR`, `US`,
  ...), with `XK` (Kosovo, user-assigned but in common use); FQN `leyyo.caller.CountryCode`. A front
  end shows their names with `Intl.DisplayNames` (`{ type: 'region' }`).
- `CurrencyCode` / `CurrencyCodeItems`: every ISO 4217 code in use, in upper case (`TRY`, `USD`, ...);
  FQN `leyyo.caller.CurrencyCode`. A front end shows their names with `Intl.DisplayNames`
  (`type: 'currency'`).
- `ExchangeCurrency` / `ExchangeCurrencyItems`: the currencies every multi-currency amount is
  stored in (`TRY`, `USD`, `EUR`, `INR`), a part of `CurrencyCode`; the list may grow but
  never shrinks.
- `LocaleCode` / `LocaleCodeItems`: a language and a country as BCP 47 writes them (`tr-TR`,
  `en-GB`, 461 pairs), for how a user reads dates, numbers and money; FQN
  `leyyo.caller.LocaleCode`. An application offers the few it supports, checked by the type:
  `const LOCALES = ['tr-TR', 'en-GB'] as const satisfies readonly LocaleCode[]`. A front end shows
  their names with `Intl.DisplayNames` (`{ type: 'language' }`). The list may grow but never shrinks.
- The package imports only its own files (caller-t366), so it builds for a browser as it is.
- `TimeZone`: an IANA time zone id (`Europe/Istanbul`), a plain string: the zone database changes
  several times a year, so `Intl.supportedValuesOf('timeZone')` is the list to check against.
  `UnitId`: the id of an item of a field's unit lookup (`km`).
- `MoneyWide`, `UnitWide`, `DateWide` (caller-t378): the values of the `-wide` widgets of
  `@leyyo/doc-types`. The user enters `amount` and `currency`, `amount` and `unit`, or `date` and
  `timeZone`; only `values` is filled by the backend on save: the amount in every shown currency or
  unit, the same moment in every shown zone (ISO 8601 local time with the zone's offset; `date` is
  an ISO 8601 instant in UTC, texts and not `Date`s, which keep no offset), the entered one
  included, so a report reads one field
  (`values.USD`). A client sends `MoneyWideInput`,
  `UnitWideInput` or `DateWideInput`, the same without `values`; whatever `values` it sent anyway
  is dropped and filled again.
- `FiscalWide`, `FiscalPeriod` (caller-t379): the value of the `fiscal-wide` widget. The user
  enters a day (`date`, `YYYY-MM-DD`) and the `country` it is for; the backend fills `values`, the
  `year`, `quarter` and `period` of that day in the fiscal year of every shown country, the entered
  one included (`wideFiller.fillFiscal` of `@leyyo/caller-geo`, caller-t499). A client sends
  `FiscalWideInput`, without `values`.
