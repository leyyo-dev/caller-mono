import { CALL_REQUEST, type HandlerContext } from '@leyyo/core';
import { CallerQueryConfig } from './config/query.config.ts';
import { CallerSettings } from './settings.ts';

/**
 * Reads the headers of the running call for the caller middleware, from `CALL_REQUEST` of
 * `@leyyo/core`: the request of an HTTP call, the upgrade request of a WebSocket connection.
 */
export interface CallerHeaders {
  /** Settings of the query fallback; `configure({ prefix })`, `configure({ isEnabled: false })`. */
  readonly query: CallerSettings<CallerQueryConfig>;
  /**
   * The value of header `name` (any case) of the running call's request, or of its query
   * stand-in (`--<name>`), trimmed; `undefined` when neither is there or the call has no request.
   */
  read(ctx: HandlerContext, name: string): string | undefined;
}

class CallerHeadersImpl implements CallerHeaders {
  readonly query = new CallerSettings(CallerQueryConfig);

  read(ctx: HandlerContext, name: string): string | undefined {
    const request = ctx.find(CALL_REQUEST);
    if (request === undefined) {
      return undefined;
    }
    const key = name.toLowerCase();
    const header = this._text(request.headers[key]);
    if (header !== undefined) {
      return header;
    }
    const prefix = this.query.current?.prefix;
    if (prefix === undefined || prefix === '') {
      return undefined;
    }
    for (const [queryKey, value] of Object.entries(request.query)) {
      if (queryKey.toLowerCase() === prefix + key) {
        return this._text(typeof value === 'string' ? value : value[0]);
      }
    }
    return undefined;
  }

  private _text(value: string | undefined): string | undefined {
    const text = value?.trim();
    return text === undefined || text === '' ? undefined : text;
  }
}

/** The header reader of the caller middleware. */
export const callerHeaders: CallerHeaders = new CallerHeadersImpl();
