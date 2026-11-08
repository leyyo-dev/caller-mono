import { config, testResets, type ConfigClass } from '@leyyo/core';

/** Settings given in code for a section `T`; `isEnabled: false` turns the middleware off. */
export type CallerOptions<T> = Partial<T> & { readonly isEnabled?: boolean };

/**
 * The settings of one caller middleware: its config section (`switchable`, so
 * `<PREFIX>=off` turns it off) with the settings given in code on top. Code wins over the
 * environment; before the config is loaded the section's defaults are used.
 */
export class CallerSettings<T extends object> {
  private readonly _section: ConfigClass<T>;
  private _options: CallerOptions<T> = {};

  /** Creates the settings of a config section. */
  constructor(section: ConfigClass<T>) {
    this._section = section;
    // Back to the start in a test: testResets.$testRun() of @leyyo/core.
    testResets.register(`leyyo.caller.settings.${section.name}`, () => {
      this.$testReset();
    });
  }

  /** Settings in code, over the environment; later calls add to earlier ones. */
  configure(options: CallerOptions<T>): void {
    this._options = { ...this._options, ...options };
  }

  /** The settings in effect, or `undefined` when the middleware is off. */
  get current(): Readonly<T> | undefined {
    const { isEnabled, ...given } = this._options;
    if (isEnabled === false) {
      return undefined;
    }
    let base: T;
    if (config.isLoaded && config.isEnabled(this._section)) {
      base = config.get(this._section);
    } else if (!config.isLoaded || isEnabled === true) {
      // A section switched off reads nothing from the environment: code turned it on with its
      // defaults.
      base = new this._section();
    } else {
      return undefined;
    }
    return { ...base, ...(given as Partial<T>) };
  }

  /** Drops the settings given in code. Only for tests. */
  $testReset(): void {
    this._options = {};
  }
}
