import { Config, Field, type HandlerContext } from '@leyyo/core';
import { HTTP_REQUEST } from '@leyyo/server';
import { CallerSettings } from './settings.ts';

/**
 * Header values sent in the query, for clients that cannot send headers (WebSocket upgrades,
 * links): `?--accept-language=tr` stands for `Accept-Language: tr`. `CALLER_QUERY=off` turns it
 * off; a header always wins over the query.
 */
@Config('leyyo.caller.CallerQueryConfig', { prefix: 'CALLER_QUERY', switchable: true })
export class CallerQueryConfig {
  /** What a query key starts with to stand for a header. */
  @Field('text') prefix = '--';
}

/** Reads the headers of the running call for the caller middleware. */
export interface CallerHeaders {
  /** Settings of the query fallback; `configure({ prefix })`, `configure({ isEnabled: false })`. */
  readonly query: CallerSettings<CallerQueryConfig>;
  /**
   * The value of header `name` (any case) of the running HTTP call, or of its query stand-in
   * (`--<name>`), trimmed; `undefined` when neither is there or the call is not HTTP.
   */
  read(ctx: HandlerContext, name: string): string | undefined;
}

class CallerHeadersImpl implements CallerHeaders {
  readonly query = new CallerSettings(CallerQueryConfig);

  read(ctx: HandlerContext, name: string): string | undefined {
    const request = ctx.find(HTTP_REQUEST);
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
