import { defineAslRules, type AslRuleSet } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';

/** What `@CallerCsrf()` writes into the running call. */
export interface CsrfFields {
  /**
   * The CSRF token of the call: the one of its signed cookie, or a new one. Marked `render`, so a
   * page writes it into its form with the `context` helper of `@leyyo/template`
   * (`{{#context}}leyyo.caller.Csrf.token{{/context}}`) and the two packages never depend on each
   * other (the user, 2026-11-13).
   */
  token: string;
}

/** The CSRF token of the running call, read anywhere below the handler: `csrfContext.token`. */
export const csrfContext: AslRuleSet<CsrfFields> = defineAslRules<CsrfFields>(FQN.of('Csrf'), {
  token: { type: 'leyyo.core.PlainText', render: true },
});
