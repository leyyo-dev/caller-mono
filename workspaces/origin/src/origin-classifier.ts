import { CallerSettings, type OriginKind } from '@leyyo/caller';
import { CallerOriginConfig } from './config/origin.config.ts';

/** The host a call comes from and its kind. */
export interface OriginInfo {
  /** Host name in lower case, without the port: `app.leyyo.net`. */
  readonly host: string;
  readonly kind: OriginKind;
}

/** Finds the host a call comes from in `Origin` or `Referer` and sorts it by the host lists. */
export interface OriginClassifier {
  /** Settings in code, over `CALLER_ORIGIN_*`. */
  readonly settings: CallerSettings<CallerOriginConfig>;
  /**
   * The host of the `Origin` value, or of the `Referer` value without it; `undefined` when
   * neither is a URL (`Origin: null`) or the middleware is off.
   */
  classify(origin: string | undefined, referer: string | undefined): OriginInfo | undefined;
}

class OriginClassifierImpl implements OriginClassifier {
  readonly settings = new CallerSettings(CallerOriginConfig);

  classify(origin: string | undefined, referer: string | undefined): OriginInfo | undefined {
    const settings = this.settings.current;
    const host = this._host(origin) ?? this._host(referer);
    if (settings === undefined || host === undefined) {
      return undefined;
    }
    const kind: OriginKind = this._in(settings.forbidden, host)
      ? 'forbidden'
      : this._in(settings.known, host)
        ? 'known'
        : this._in(settings.dev, host)
          ? 'dev'
          : 'other';
    return { host, kind };
  }

  private _host(value: string | undefined): string | undefined {
    if (value === undefined || !URL.canParse(value)) {
      return undefined;
    }
    const host = new URL(value).hostname.toLowerCase();
    return host === '' ? undefined : host;
  }

  private _in(list: readonly string[], host: string): boolean {
    return list.some((entry) => {
      const pattern = entry.trim().toLowerCase();
      if (pattern.startsWith('*.')) {
        const domain = pattern.slice(2);
        return host === domain || host.endsWith(`.${domain}`);
      }
      return host === pattern;
    });
  }
}

/** The host of the caller, also outside a call: `originClassifier.classify(origin, referer)`. */
export const originClassifier: OriginClassifier = new OriginClassifierImpl();
