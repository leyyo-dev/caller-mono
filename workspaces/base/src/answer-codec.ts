import {
  BaseError,
  DeveloperError,
  errorHeaders,
  fieldsOf,
  isDto,
  List,
  reviveError,
  serialize,
  type AnyClass,
  type FieldSpec,
  type PublicError,
} from '@leyyo/core';

/**
 * The headers an answer never keeps, whatever a setting names: a stored answer goes to whoever
 * asks for it again (a repeated idempotency key, a cached route), and a cookie or a credential of
 * the first call must never be handed out twice (caller-356).
 */
export const NEVER_KEPT_HEADERS: readonly string[] = ['set-cookie', 'authorization'];

/** What `@leyyo/protect` gives a purpose: the part of its `Protector` this codec uses. */
interface Protector {
  protect(plain: string): string;
  unprotect(sealed: string): string;
}

/** The part of the `dataProtection` of `@leyyo/protect` this codec reads. */
interface DataProtection {
  readonly isReady: boolean;
  forPurpose(purpose: string): Protector;
}

/**
 * The key under which `@leyyo/protect` keeps its `dataProtection` on `globalThis`
 * (`DATA_PROTECTION_KEY`); read there, so the package is an optional peer that is never imported.
 */
const DATA_PROTECTION = Symbol.for('@leyyo/protect/protection');

/** The pipes that make a field personal or secret data in the `log` mode. */
const PRIVATE_PIPES: ReadonlySet<string> = new Set(['leyyo.core.Pii', 'leyyo.core.Secret']);

/** Where a value sits in the body: field names and list indexes from the top. */
type Path = readonly (string | number)[];

/** What the handler set on the answer while it ran (HTTP only). */
export interface CapturedAnswer {
  /** The status it set; `undefined` keeps the route's default on a replay. */
  readonly status: number | undefined;
  /** The headers it set, by the name it gave. */
  readonly headers: Readonly<Record<string, string>>;
  /** The media type it set (`setContentType`). */
  readonly contentType: string | undefined;
}

/** The body of a stored result. */
type StoredBody =
  | { readonly kind: 'none' }
  | { readonly kind: 'json'; readonly value: unknown; readonly sealed: readonly Path[] }
  | { readonly kind: 'bytes'; readonly base64: string };

/** A stored answer: the handler's result, or the 4xx error it threw. */
export type StoredAnswer =
  | {
      readonly kind: 'result';
      readonly status?: number;
      readonly headers: Readonly<Record<string, string>>;
      readonly contentType?: string;
      readonly body: StoredBody;
    }
  | {
      readonly kind: 'error';
      readonly status: number;
      readonly error: PublicError;
      readonly headers: Readonly<Record<string, string>>;
    };

/**
 * Turns the answer of a call into JSON a store keeps and back, for `@Idempotent` of
 * `@leyyo/caller-idempotency` and the response cache of `@leyyo/caller-cache`. The fields of the
 * result marked `@Pii` or `@Secret` are encrypted with `@leyyo/protect` (each field one payload of
 * the codec's purpose), so the store never holds personal data in clear and a replay gives the
 * whole answer again.
 */
export interface AnswerCodec {
  /**
   * The stored form of a handler's result and what it set on the answer; only the `kept` headers
   * are kept (any case).
   * @throws {DeveloperError} `leyyo.caller.answer.no-protection` when the result has personal
   * data and `@leyyo/protect` is not set up.
   */
  ofResult(result: unknown, captured: CapturedAnswer, kept: readonly string[]): StoredAnswer;
  /** The stored form of an error a handler threw, with the headers it asked for. */
  ofError(thrown: unknown, status: number): StoredAnswer;
  /**
   * The result to return again, its personal data decrypted.
   * @throws {DeveloperError} `leyyo.caller.answer.no-protection` when sealed fields are stored
   * and `@leyyo/protect` is not set up.
   */
  resultOf(answer: StoredAnswer & { readonly kind: 'result' }): unknown;
  /** The error to throw again: the class it had (by its name), its params and its headers. */
  errorOf(answer: StoredAnswer & { readonly kind: 'error' }): BaseError;
  /** The status an error answers with: `$status` when it is 400 to 599, else 500. */
  statusOf(thrown: unknown): number;
}

/** Whether a value is a plain object or a class instance (not a list, bytes or a date). */
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

class AnswerCodecImpl implements AnswerCodec {
  constructor(private readonly _purpose: string) {}

  ofResult(result: unknown, captured: CapturedAnswer, kept: readonly string[]): StoredAnswer {
    const keptNames = new Set(
      kept.map((n) => n.toLowerCase()).filter((n) => !NEVER_KEPT_HEADERS.includes(n)),
    );
    const headers = Object.fromEntries(
      Object.entries(captured.headers).filter(([name]) => keptNames.has(name.toLowerCase())),
    );
    return {
      kind: 'result',
      ...(captured.status === undefined ? {} : { status: captured.status }),
      headers,
      ...(captured.contentType === undefined ? {} : { contentType: captured.contentType }),
      body: this._bodyOf(result),
    };
  }

  ofError(thrown: unknown, status: number): StoredAnswer {
    const error = BaseError.cast(thrown);
    return {
      kind: 'error',
      status,
      // The public JSON: params masked as they leave the service, no stack, no sensitive values.
      error: error.toPublicJSON(),
      headers: { ...errorHeaders.of(thrown) },
    };
  }

  resultOf(answer: StoredAnswer & { readonly kind: 'result' }): unknown {
    const body = answer.body;
    switch (body.kind) {
      case 'none':
        return undefined;
      case 'bytes':
        return new Uint8Array(Buffer.from(body.base64, 'base64'));
      case 'json': {
        if (body.sealed.length === 0) {
          return body.value;
        }
        const protector = this._protector();
        const value = structuredClone(body.value);
        for (const path of body.sealed) {
          this._replace(value, path, (sealed) =>
            typeof sealed === 'string'
              ? (JSON.parse(protector.unprotect(sealed)) as unknown)
              : sealed,
          );
        }
        return value;
      }
    }
  }

  errorOf(answer: StoredAnswer & { readonly kind: 'error' }): BaseError {
    const error = reviveError(answer.error, answer.status);
    return Object.keys(answer.headers).length === 0
      ? error
      : errorHeaders.set(error, answer.headers);
  }

  statusOf(thrown: unknown): number {
    const declared = BaseError.cast(thrown).params['$status'];
    return typeof declared === 'number' &&
      Number.isInteger(declared) &&
      declared >= 400 &&
      declared <= 599
      ? declared
      : 500;
  }

  /** The stored body of a result: none, bytes, or JSON with its personal data sealed. */
  private _bodyOf(result: unknown): StoredBody {
    if (result === undefined) {
      return { kind: 'none' };
    }
    if (result instanceof Uint8Array) {
      return { kind: 'bytes', base64: Buffer.from(result).toString('base64') };
    }
    const value = serialize(result);
    const paths: Path[] = [];
    this._collect(result, value, [], paths);
    if (paths.length > 0) {
      const protector = this._protector();
      for (const path of paths) {
        this._replace(value, path, (plain) => protector.protect(JSON.stringify(plain ?? null)));
      }
    }
    return { kind: 'json', value, sealed: paths };
  }

  /**
   * The paths of the personal fields of `source` (the handler's result, with its DTO classes) in
   * `plain` (its serialized form): the fields of a DTO marked `@Pii` or `@Secret`, at any depth.
   */
  private _collect(source: unknown, plain: unknown, path: Path, out: Path[]): void {
    if (!isObject(source) || !isObject(plain)) {
      return;
    }
    if (Array.isArray(source) || source instanceof List || source instanceof Set) {
      if (Array.isArray(plain)) {
        [...(source as Iterable<unknown>)].forEach((item, index) => {
          this._collect(item, plain[index], [...path, index], out);
        });
      }
      return;
    }
    if (source instanceof Map) {
      for (const [key, item] of source as Map<unknown, unknown>) {
        this._collect(item, plain[String(key)], [...path, String(key)], out);
      }
      return;
    }
    const cls = source.constructor as AnyClass | undefined;
    const fields: readonly FieldSpec[] =
      cls !== undefined && cls !== Object && isDto(cls) ? fieldsOf(cls) : [];
    const isPrivate = new Map(fields.map((f) => [f.name, this._isPrivate(f)]));
    for (const [name, item] of Object.entries(plain)) {
      if (isPrivate.get(name) === true) {
        if (item !== null) {
          out.push([...path, name]);
        }
      } else {
        this._collect(source[name], item, [...path, name], out);
      }
    }
  }

  /** Whether a field is personal or secret data (`@Pii`, `@Secret`). */
  private _isPrivate(field: FieldSpec): boolean {
    return field.pipes.get('log')?.some((pipe) => PRIVATE_PIPES.has(pipe.spec.fqn)) === true;
  }

  /** Replaces the value at `path` inside `root` (a path of length 0 is never collected). */
  private _replace(root: unknown, path: Path, change: (value: unknown) => unknown): void {
    let parent: unknown = root;
    for (const step of path.slice(0, -1)) {
      parent = isObject(parent) ? (parent as Record<string | number, unknown>)[step] : undefined;
    }
    const last = path.at(-1);
    if (isObject(parent) && last !== undefined) {
      const holder = parent as Record<string | number, unknown>;
      holder[last] = change(holder[last]);
    }
  }

  /**
   * The protector of stored answers.
   * @throws {DeveloperError} `leyyo.caller.answer.no-protection` without a loaded key ring.
   */
  private _protector(): Protector {
    const found = (globalThis as Record<symbol, unknown>)[DATA_PROTECTION] as
      DataProtection | undefined;
    if (found?.isReady !== true) {
      throw new DeveloperError(
        'leyyo.caller.answer.no-protection',
        `A stored answer (${this._purpose}) holds personal data, but @leyyo/protect is not set up`,
        {
          purpose: this._purpose,
          hint: 'The fields of a stored answer marked @Pii or @Secret are encrypted with @leyyo/protect, so the store never holds them in clear; without a loaded key ring the answer cannot be stored or read.',
          fix: "Install @leyyo/protect and set it up (ProtectEntity.create().configure({ store: 'main' }).attach() of @leyyo/protect-entity, PROTECT_MASTER_KEYS), or leave the personal fields out of the answer of the idempotent or cached route.",
        },
      );
    }
    return found.forPurpose(this._purpose);
  }
}

/** The codecs of stored answers, one per purpose. */
export interface AnswerCodecs {
  /**
   * The codec of the stored answers of one purpose (`leyyo.caller.idempotency`,
   * `leyyo.caller.cache`): the personal fields are sealed for that purpose, so the answers of one
   * store are never read with the keys of another. Made once per purpose.
   */
  of(purpose: string): AnswerCodec;
}

class AnswerCodecsImpl implements AnswerCodecs {
  private readonly _codecs = new Map<string, AnswerCodec>();

  of(purpose: string): AnswerCodec {
    let codec = this._codecs.get(purpose);
    if (codec === undefined) {
      codec = new AnswerCodecImpl(purpose);
      this._codecs.set(purpose, codec);
    }
    return codec;
  }
}

/** The codecs of stored answers: `answerCodecs.of('leyyo.caller.idempotency')`. */
export const answerCodecs: AnswerCodecs = new AnswerCodecsImpl();
