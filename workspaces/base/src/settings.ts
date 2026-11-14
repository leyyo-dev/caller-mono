import { config, configOptionsOf, DeveloperError, testResets, type ConfigClass } from '@leyyo/core';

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

  /**
   * Settings in code, over the environment; later calls add to earlier ones. They are checked
   * like the environment, with the `validate` of the section's `@Config`.
   * @throws {DeveloperError} the error the section's `validate` throws, or
   * `leyyo.caller.invalid-settings` when it refuses the values.
   */
  configure(options: CallerOptions<T>): void {
    const next = { ...this._options, ...options };
    const values = this._resolve(next);
    const validate = configOptionsOf(this._section)?.validate;
    if (values !== undefined && validate !== undefined) {
      let isValid: boolean;
      try {
        isValid = validate(values);
      } catch (e) {
        if (e instanceof DeveloperError) {
          throw e;
        }
        throw DeveloperError.from(e, `The settings of ${this._section.name} are invalid`, {
          $code: 'leyyo.caller.invalid-settings',
          hint: 'Settings given in code are checked with the validate of the section, like the environment at the load; it threw (the cause says why).',
          fix: `Give ${this._section.name} values its validate accepts (see the JSDoc of its fields).`,
        });
      }
      if (!isValid) {
        throw new DeveloperError(
          'leyyo.caller.invalid-settings',
          `The settings of ${this._section.name} are invalid`,
          {
            hint: 'Settings given in code are checked with the validate of the section, like the environment at the load; it refused them.',
            fix: `Give ${this._section.name} values its validate accepts (see the JSDoc of its fields).`,
          },
        );
      }
    }
    this._options = next;
  }

  /** The settings in effect, or `undefined` when the middleware is off. */
  get current(): Readonly<T> | undefined {
    return this._resolve(this._options);
  }

  /** Drops the settings given in code. Only for tests. */
  $testReset(): void {
    this._options = {};
  }

  /** The settings in effect with `options` given in code. */
  private _resolve(options: CallerOptions<T>): Readonly<T> | undefined {
    const { isEnabled, ...given } = options;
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
}
