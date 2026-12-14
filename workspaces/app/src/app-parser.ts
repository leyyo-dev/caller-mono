import { CallerSettings } from '@leyyo/caller';
import semver from 'semver';
import { CallerAppConfig } from './config/app.config.ts';

/** The calling app and how it stands against the settings. */
export interface AppInfo {
  readonly name: string;
  /** Its version, cleaned by semver (`v2.4` → `2.4.0`); `undefined` when it is not a version. */
  readonly version: string | undefined;
  readonly isKnown: boolean;
  /** Older than the minimum version of the app. */
  readonly isOutdated: boolean;
  /** The minimum version of the app, when it has one. */
  readonly minimum: string | undefined;
}

/** Reads the `App` header of the calling app. */
export interface AppParser {
  /** Settings in code, over `CALLER_APP_*`. */
  readonly settings: CallerSettings<CallerAppConfig>;
  /**
   * What an `App` value (`<name>/<version>`) says, with the settings in effect; `undefined`
   * without a name or when the middleware is off.
   * @see Semantic Versioning 2.0
   */
  parse(value: string): AppInfo | undefined;
}

class AppParserImpl implements AppParser {
  readonly settings = new CallerSettings(CallerAppConfig);

  parse(value: string): AppInfo | undefined {
    const settings = this.settings.current;
    const slash = value.lastIndexOf('/');
    const name = (slash < 0 ? value : value.slice(0, slash)).trim();
    if (settings === undefined || name === '') {
      return undefined;
    }
    const version =
      slash < 0 ? undefined : (semver.coerce(value.slice(slash + 1))?.version ?? undefined);
    const minimum = semver.valid(settings.minimum[name] ?? null) ?? undefined;
    return {
      name,
      version,
      isKnown: settings.known.includes(name),
      isOutdated: minimum !== undefined && (version === undefined || semver.lt(version, minimum)),
      minimum,
    };
  }
}

/** The calling app, also outside a call: `appParser.parse('sales-mobile/2.4.1')`. */
export const appParser: AppParser = new AppParserImpl();
