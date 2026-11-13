import {
  CALL_REQUEST,
  defineEnricher,
  logger,
  type HandlerContext,
  type MiddlewareDef,
} from '@leyyo/core';

const log = logger.named('leyyo.caller.CallerEnricher');

/**
 * Defines a caller middleware: an enricher of HTTP and WebSocket calls that writes what `enrich`
 * finds in the caller's request (`CALL_REQUEST` of `@leyyo/core`; for a WebSocket message, the
 * upgrade request of its connection) into `caller`. It never ends a call: without a caller's
 * request it does nothing, and an error of `enrich` is logged as a warning and the call goes on
 * without the fields.
 */
export function defineCallerEnricher(
  fqn: string,
  enrich: (ctx: HandlerContext) => void | Promise<void>,
): MiddlewareDef<undefined, 'enricher'> {
  return defineEnricher({
    fqn,
    contexts: ['http', 'ws'],
    callback: async (ctx: HandlerContext) => {
      if (ctx.find(CALL_REQUEST) === undefined) {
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
