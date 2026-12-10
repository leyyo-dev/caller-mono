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

The literals of the Leyyo caller packages that a front end needs, without Node.js or the core.
`@leyyo/caller-geo` re-exports them and gives them their FQNs and texts.

- `CurrencyCode` / `CurrencyCodeItems`: every ISO 4217 code, in upper case (`TRY`, `USD`, ...);
  FQN `leyyo.caller.CurrencyCode`. A front end shows their names with `Intl.DisplayNames`
  (`type: 'currency'`).
- `ExchangeCurrency` / `ExchangeCurrencyItems`: the currencies every multi-currency amount is
  stored in (`TRY`, `USD`, `EUR`, `INR`), a part of `CurrencyCode`; the list may grow but
  never shrinks.
- The package imports only its own files (caller-t366), so it builds for a browser as it is.
