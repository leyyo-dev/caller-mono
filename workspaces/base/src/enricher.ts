import { defineEnricher, logger, type HandlerContext, type MiddlewareDef } from '@leyyo/core';
import { HTTP_REQUEST } from '@leyyo/server';

const log = logger.named('leyyo.caller.CallerEnricher');

/**
 * Defines a caller middleware: an enricher of HTTP calls that writes what `enrich` finds into
 * `caller`. It never ends a call: outside an HTTP call it does nothing, and an error of `enrich`
 * is logged as a warning and the call goes on without the fields.
 */
export function defineCallerEnricher(
  fqn: string,
  enrich: (ctx: HandlerContext) => void | Promise<void>,
): MiddlewareDef<undefined, 'enricher'> {
  return defineEnricher({
    fqn,
    contexts: ['http'],
    callback: async (ctx: HandlerContext) => {
      if (ctx.find(HTTP_REQUEST) === undefined) {
        return;
      }
      try {
        await enrich(ctx);
      } catch (e) {
        log.warn('caller middleware failed', e, { middleware: fqn });
      }
    },
  });
}
