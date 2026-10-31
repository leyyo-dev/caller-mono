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
░██ ░██████  ░████████  ░████████░██    ░██ ░██████  ░████████ ░███████
░██      ░██ ░██    ░██░██    ░██░██    ░██      ░██░██    ░██░██    ░██
░██ ░███████ ░██    ░██░██    ░██░██    ░██ ░███████░██    ░██░█████████
░██░██   ░██ ░██    ░██░██   ░███░██   ░███░██   ░██░██   ░███░██
░██ ░█████░██░██    ░██ ░█████░██ ░█████░██ ░█████░██░█████░██ ░███████
                              ░██                          ░██
                        ░███████                     ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 caller
🟩 middleware
🟩 language
🟩 accept-language
🟩 i18n

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/caller-language

The language of the caller from `Accept-Language`, matched against the languages the application
speaks with `@formatjs/intl-localematcher` (re-exported as `match`).
The matched locale also becomes the language of the call of leyyo/core (`callLanguage`), so
error answers come in the caller's language and outgoing calls carry it.

## Setup

```bash
npm install @leyyo/core @leyyo/server @leyyo/caller @leyyo/caller-language
```

Put it on a controller or a route, or add it for every call at startup:

```ts
import { pipeline, registry } from '@leyyo/core';
import { CallerLanguage } from '@leyyo/caller-language';

pipeline.use(registry.get(CallerLanguage));
```

Services read `caller`, never the headers:

```ts
import { caller } from '@leyyo/caller';

caller.language; // 'tr'
caller.locale; // 'tr-TR'
```

## Settings

| Key                         | Default           | What                                                                                      |
| --------------------------- | ----------------- | ----------------------------------------------------------------------------------------- |
| `CALLER_LANGUAGE`           | on                | `off` turns it off                                                                        |
| `CALLER_LANGUAGE_HEADER`    | `Accept-Language` | the header read                                                                           |
| `CALLER_LANGUAGE_DEFAULT`   | `en`              | the language when nothing matches                                                         |
| `CALLER_LANGUAGE_AVAILABLE` | empty             | the languages the application speaks (`en;tr`); empty: the caller's first choice as it is |
| `CALLER_LANGUAGE_REPLACE`   | empty             | tags replaced before matching (`iw=he`)                                                   |

In code: `languageMatcher.settings.configure({ available: ['en', 'tr'] })`; code wins over the
environment. `languageMatcher.resolve('tr-TR,en;q=0.8')` gives the same answer outside a call.
