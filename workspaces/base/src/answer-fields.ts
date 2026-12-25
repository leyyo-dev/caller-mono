import {
  classOfNode,
  DeveloperError,
  fieldsOf,
  formatType,
  isDto,
  List,
  Output,
  registry,
  resolveType,
  substituteType,
  toNode,
  typeRecords,
  type AnyClass,
  type FieldSpec,
  type HandlerContext,
  type IoOptions,
  type RefNode,
  type TypeNode,
  type WalkContext,
} from '@leyyo/core';

/** The handler whose answer is stored: its declared answer type says which fields are personal. */
export type AnswerRoute = Pick<HandlerContext, 'host' | 'member'>;

/** Where a value sits in the body: field names and list indexes from the top. */
export type AnswerPath = readonly (string | number)[];

/** A field of a DTO, with the type arguments of the use put into its type. */
interface Slot {
  readonly isPrivate: boolean;
  readonly node: TypeNode;
}

interface DtoForm {
  readonly kind: 'dto';
  readonly slots: ReadonlyMap<string, Slot>;
}

/** The forms a declared type may have on the wire; a union or an intersection has several. */
type Form =
  /** Takes any value and declares nothing (`unknown`, a name that has no definition). */
  | { readonly kind: 'open' }
  | { readonly kind: 'scalar' }
  | { readonly kind: 'list'; readonly item: TypeNode }
  | { readonly kind: 'tuple'; readonly items: readonly TypeNode[] }
  | { readonly kind: 'record'; readonly value: TypeNode }
  /** An expression whose fields cannot be told; it holds personal data when an argument does. */
  | { readonly kind: 'unmapped'; readonly args: readonly TypeNode[] }
  | DtoForm;

/** The pipes that make a field personal or secret data in the `log` mode. */
const PRIVATE_PIPES: ReadonlySet<string> = new Set(['leyyo.core.Pii', 'leyyo.core.Secret']);

const LISTS: ReadonlySet<string> = new Set(['Array', 'List', 'Set']);
const RECORDS: ReadonlySet<string> = new Set(['Map', 'Record']);
const OPENS: ReadonlySet<string> = new Set(['unknown', 'any', 'object']);
/** The utility types core makes a mapped DTO class for. */
const UTILITIES: ReadonlySet<string> = new Set([
  'Partial',
  'MergePatch',
  'Required',
  'Pick',
  'Omit',
  'ReplaceFields',
]);

/** A generic type that grows on every use of itself is taken as personal below this depth. */
const MAX_TYPE_DEPTH = 64;

/** Finds the personal data of an answer, by its declared type and the classes of its values. */
export interface AnswerFields {
  /**
   * The paths of the personal values in `plain`, the serialized form of `result`: the fields
   * marked `@Pii` or `@Secret` in the declared answer type of `route` or in the class of a value,
   * at any depth, and every undeclared key of a DTO that holds personal data.
   * @throws {DeveloperError} `leyyo.caller.answer.unmapped` when a part of the declared type holds
   * personal data and the value there has another form.
   */
  privatePaths(
    result: unknown,
    plain: unknown,
    route: AnswerRoute | undefined,
  ): readonly AnswerPath[];
}

/** Whether a value is a plain object or a class instance (also a list). */
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

class AnswerFieldsImpl implements AnswerFields {
  /** The declared answer type of each handler, by its member. */
  private readonly _declared = new WeakMap<AnyClass, Map<string, readonly TypeNode[]>>();
  private readonly _forms = new WeakMap<TypeNode, readonly Form[]>();
  private readonly _dtos = new WeakMap<AnyClass, DtoForm>();
  private readonly _private = new WeakMap<TypeNode | Form, boolean>();

  privatePaths(
    result: unknown,
    plain: unknown,
    route: AnswerRoute | undefined,
  ): readonly AnswerPath[] {
    const out: AnswerPath[] = [];
    this._collect(result, plain, route === undefined ? [] : this._declaredOf(route), [], out);
    return out;
  }

  /** Walks `plain` with the types declared for it; `source` only gives the classes of values. */
  private _collect(
    source: unknown,
    plain: unknown,
    nodes: readonly TypeNode[],
    path: AnswerPath,
    out: AnswerPath[],
  ): void {
    if (plain === null || plain === undefined) {
      return;
    }
    const declared = nodes.flatMap((n) => this._formsOf(n));
    const forms = declared.filter((f) => this._fits(f, plain));
    if (
      (forms.length === 0 && nodes.some((n) => this._isPersonal(n))) ||
      // Another form of a union may fit, but the value may be of this one.
      declared.some((f) => f.kind === 'unmapped' && this._isPersonal(f))
    ) {
      throw this._unmapped(path, nodes);
    }
    if (!isObject(plain) || plain instanceof Uint8Array) {
      return;
    }
    if (Array.isArray(plain)) {
      const items =
        Array.isArray(source) || source instanceof List || source instanceof Set
          ? [...(source as Iterable<unknown>)]
          : [];
      plain.forEach((item, index) => {
        const inner = forms.flatMap((f) =>
          f.kind === 'list' ? [f.item] : f.kind === 'tuple' ? (f.items[index] ?? []) : [],
        );
        this._collect(items[index], item, inner, [...path, index], out);
      });
      return;
    }
    const own = this._classFormOf(source);
    const known = own === undefined ? forms : [...forms, own];
    const isPersonal = known.some((f) => f.kind === 'dto' && this._isPersonal(f));
    const entries =
      source instanceof Map
        ? new Map([...(source as Map<unknown, unknown>)].map(([k, v]) => [String(k), v]))
        : undefined;
    for (const [name, item] of Object.entries(plain)) {
      const slots = known.flatMap((f) => (f.kind === 'dto' ? (f.slots.get(name) ?? []) : []));
      const values = known.flatMap((f) => (f.kind === 'record' ? [f.value] : []));
      // An undeclared key (a column of a row) never reaches the client, and nothing says what it
      // holds: next to personal data it is sealed too.
      const isUndeclared =
        isPersonal &&
        slots.length === 0 &&
        values.length === 0 &&
        !known.some((f) => f.kind === 'open' || f.kind === 'unmapped');
      if (isUndeclared || slots.some((s) => s.isPrivate)) {
        if (item !== null) {
          out.push([...path, name]);
        }
        continue;
      }
      const child =
        entries === undefined ? (isObject(source) ? source[name] : undefined) : entries.get(name);
      this._collect(child, item, [...slots.map((s) => s.node), ...values], [...path, name], out);
    }
  }

  /** The declared answer type of a handler: its `@Output`, else its recorded signature. */
  private _declaredOf(route: AnswerRoute): readonly TypeNode[] {
    let byMember = this._declared.get(route.host);
    if (byMember === undefined) {
      byMember = new Map();
      this._declared.set(route.host, byMember);
    }
    let nodes = byMember.get(route.member);
    if (nodes === undefined) {
      const [written] = registry.decoratorsOf(route.host, { def: Output, member: route.member });
      const type =
        (written?.options as IoOptions | undefined)?.type ??
        typeRecords.signatureOf(route.host, route.member)?.output;
      nodes = type === undefined ? [] : [toNode(type)];
      byMember.set(route.member, nodes);
    }
    return nodes;
  }

  private _formsOf(node: TypeNode): readonly Form[] {
    let forms = this._forms.get(node);
    if (forms === undefined) {
      forms = this._readForms(node);
      this._forms.set(node, forms);
    }
    return forms;
  }

  private _readForms(node: TypeNode): readonly Form[] {
    switch (node.kind) {
      case 'literal':
        return [{ kind: 'scalar' }];
      case 'array':
        return [{ kind: 'list', item: node.item }];
      case 'tuple':
        return [{ kind: 'tuple', items: node.items }];
      case 'union':
      case 'intersection':
        return node.items.flatMap((i) => this._formsOf(i));
      case 'ref':
        break;
    }
    const [first, second] = node.args;
    if (LISTS.has(node.name) && first !== undefined) {
      return [{ kind: 'list', item: first }];
    }
    if (RECORDS.has(node.name) && second !== undefined) {
      return [{ kind: 'record', value: second }];
    }
    if (node.name === 'NonNullable' && first !== undefined) {
      return this._formsOf(first);
    }
    if (UTILITIES.has(node.name) && first !== undefined) {
      const cls = this._mappedClassOf(node);
      return [
        cls === undefined
          ? { kind: 'unmapped', args: node.args }
          : this._keepPrivate(this._dtoOf(cls), this._formsOf(first)),
      ];
    }
    if (OPENS.has(node.name)) {
      return [{ kind: 'open' }];
    }
    let def: ReturnType<typeof resolveType>;
    try {
      def = resolveType(node.name);
    } catch {
      // The start refuses such a name; only a `@RawOutput()` route gets here, whose record may
      // name a type without a definition: no field of it is marked, but its arguments may be
      // personal (`Readonly<PersonDto>`).
      return [node.args.length === 0 ? { kind: 'open' } : { kind: 'unmapped', args: node.args }];
    }
    if (def.plainClass !== undefined) {
      return [this._dtoOf(def.plainClass)];
    }
    const generic = def.genericClass;
    if (generic === undefined) {
      return [{ kind: 'scalar' }];
    }
    const bindings = new Map(generic.bound);
    generic.params.forEach((param, index) => {
      const arg = node.args[index];
      if (arg !== undefined) {
        bindings.set(param, arg);
      }
    });
    return [this._dtoFormOf(fieldsOf(generic.cls), bindings)];
  }

  /**
   * The class `@leyyo/core` makes for a utility type, whose fields are those of the answer: the
   * definition of the type visits the value as that class. `undefined` when core refuses it.
   */
  private _mappedClassOf(node: RefNode): AnyClass | undefined {
    let made: TypeNode | undefined;
    const walk: Pick<WalkContext, 'visit'> = {
      visit: (value, target) => {
        made = target;
        return value;
      },
    };
    try {
      resolveType(node.name).apply(undefined, node.args, walk as WalkContext);
    } catch {
      return undefined;
    }
    return made?.kind === 'ref' ? classOfNode(made) : undefined;
  }

  /**
   * A mapped DTO whose fields stay personal when they are so in its base: the class older
   * versions of core make for `ReplaceFields` forgets the `@Pii` of a field it gives another type.
   */
  private _keepPrivate(form: DtoForm, bases: readonly Form[]): DtoForm {
    const isPrivate = (name: string): boolean =>
      bases.some((b) => b.kind === 'dto' && b.slots.get(name)?.isPrivate === true);
    return {
      kind: 'dto',
      slots: new Map(
        [...form.slots].map(([name, slot]) => [
          name,
          { ...slot, isPrivate: slot.isPrivate || isPrivate(name) },
        ]),
      ),
    };
  }

  /** The form of the class of a value; `undefined` for a plain object and a class that is no DTO. */
  private _classFormOf(source: unknown): Form | undefined {
    const cls = isObject(source) ? (source.constructor as AnyClass | undefined) : undefined;
    return typeof cls === 'function' && cls !== Object && isDto(cls) ? this._dtoOf(cls) : undefined;
  }

  private _dtoOf(cls: AnyClass): DtoForm {
    let form = this._dtos.get(cls);
    if (form === undefined) {
      form = this._dtoFormOf(fieldsOf(cls), new Map());
      this._dtos.set(cls, form);
    }
    return form;
  }

  private _dtoFormOf(
    fields: readonly FieldSpec[],
    bindings: ReadonlyMap<string, TypeNode>,
  ): DtoForm {
    const slots = fields.map((f): [string, Slot] => [
      f.name,
      {
        isPrivate: f.pipes.get('log')?.some((pipe) => PRIVATE_PIPES.has(pipe.spec.fqn)) === true,
        node: bindings.size === 0 ? f.node : substituteType(f.node, bindings),
      },
    ]);
    return { kind: 'dto', slots: new Map(slots) };
  }

  /** Whether a serialized value has the form of a type. */
  private _fits(form: Form, plain: unknown): boolean {
    switch (form.kind) {
      case 'open':
      case 'unmapped':
        return true;
      case 'scalar':
        return !isObject(plain) || plain instanceof Uint8Array;
      case 'list':
      case 'tuple':
        return Array.isArray(plain);
      case 'record':
      case 'dto':
        return isObject(plain) && !Array.isArray(plain) && !(plain instanceof Uint8Array);
    }
  }

  /** Whether a type holds a personal field, at any depth; found once per type. */
  private _isPersonal(type: TypeNode | Form): boolean {
    let is = this._private.get(type);
    if (is === undefined) {
      is = this._holds(type, new Set(), 0);
      this._private.set(type, is);
    }
    return is;
  }

  /** `seen` holds the types walked so far, by their expression: a type may hold itself. */
  private _holds(type: TypeNode | Form, seen: Set<string>, depth: number): boolean {
    if (depth > MAX_TYPE_DEPTH) {
      return true;
    }
    switch (type.kind) {
      case 'open':
      case 'scalar':
      case 'literal':
        return false;
      case 'dto':
        return [...type.slots.values()].some(
          (s) => s.isPrivate || this._holds(s.node, seen, depth + 1),
        );
      case 'unmapped':
        return type.args.some((a) => this._holds(a, seen, depth + 1));
      case 'record':
        return this._holds(type.value, seen, depth + 1);
      case 'list':
        return this._holds(type.item, seen, depth + 1);
      case 'array':
      case 'tuple':
      case 'union':
      case 'intersection':
      case 'ref':
        break;
    }
    const items = type.kind === 'array' ? [type.item] : type.kind === 'ref' ? [] : type.items;
    if (type.kind !== 'ref') {
      return items.some((i) => this._holds(i, seen, depth + 1));
    }
    const key = formatType(type);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return [...this._formsOf(type), ...type.args].some((f) => this._holds(f, seen, depth + 1));
  }

  private _unmapped(path: AnswerPath, nodes: readonly TypeNode[]): DeveloperError {
    const at = ['$', ...path].join('.');
    return new DeveloperError(
      'leyyo.caller.answer.unmapped',
      `A stored answer does not have the form of its declared type at ${at}`,
      {
        path: at,
        type: nodes.map((n) => formatType(n)).join(' | '),
        hint: 'The declared answer type has fields marked @Pii or @Secret there, and the value has another form or the type is an expression whose fields cannot be told (Readonly<...>), so the personal data in it cannot be found and sealed; the answer is not stored.',
        fix: 'Return a value of the declared answer type (@Output, or the return type of the handler), or correct the type: name the DTO class, or a utility type of a DTO class.',
      },
    );
  }
}

/** The personal data of answers, for the answer codec. */
export const answerFields: AnswerFields = new AnswerFieldsImpl();
