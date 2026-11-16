# Todo

- [5][mid] **Renew the CSRF token on its own** after a login: `@leyyo/caller-csrf` follows the
  session changes of `@leyyo/caller-session` (`regenerate()`, `destroy()`) and calls
  `csrfGuard.renew(ctx)` itself, so applications no longer call it after every login (added as an
  explicit call on 2026-11-16).
