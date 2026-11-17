# Todo

- [5][mid] **Renew the CSRF token on its own** after a login: `@leyyo/caller-csrf` follows the
  session changes of `@leyyo/caller-session` (`regenerate()`, `destroy()`) and calls
  `csrfGuard.renew(ctx)` itself, so applications no longer call it after every login (added as an
  explicit call on 2026-11-16).

## From the notes (user, 2026-11-17)

- [6][mid] **Time limits and catches of the session and limit packages**: the sweep
  (`session/src/sessions.ts` near 311) has no time limit, so one hang keeps `_isSweeping` true for
  good; `limiter.consume(who)` (`limit/src/rate-limiter.ts` near 117) waits on Redis without a
  timeout; `sessions.save` after the handler (`session/src/interceptor.ts` near 18) has no catch and
  turns a finished call into a 5xx (audit 3, 1.8, 1.9, 2.4).
- [7][low] Put the **session store** behind a cache-aside layer with a negative cache
  (`session/src/store.ts` near 99; g:cas.1.1, the user, 2026-11-17).

## Docs out of date (user, 2026-11-17)

Found while writing `docs/use-cases.md`; the code is right, the docs follow it.

- [8][mid] `workspaces/geo/README.md` still writes `@Field('text')` / `@Field('integer')`.
- [9][mid] Say in the README of `@leyyo/caller-geo` that its `IsCountry` (`leyyo.caller.IsCountry`)
  is not the one of `@leyyo/rule-format` (`leyyo.rule.IsCountry`), and when to use which.
