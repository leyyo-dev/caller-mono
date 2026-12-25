import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, Dto, Field, Fqn, Output, Pii, testResets } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { dataProtection, keyRing } from '@leyyo/protect';
import { answerCodecs, type CapturedAnswer, type StoredAnswer } from '@leyyo/caller';

@Fqn('test.codec.PersonDto')
class PersonDto {
  @Field('string')
  id!: string;
  @Field('string | undefined')
  @Pii()
  email?: string;
  @Field('test.codec.PersonDto | undefined')
  manager?: PersonDto;
}

@Fqn('test.codec.CarDto')
class CarDto {
  @Field('string')
  plate!: string;
}

@Fqn('test.codec.PageDto')
@Dto({ params: ['T'] })
class PageDto<T> {
  @Field('T[]')
  items!: T[];
}

@Fqn('test.codec.TeamDto')
class TeamDto {
  @Field('string')
  name!: string;
  @Field('test.codec.PersonDto[]')
  members!: PersonDto[];
  @Field('Record<string, test.codec.PersonDto>')
  byRole!: Record<string, PersonDto>;
  @Field('Map<string, test.codec.PersonDto>')
  byId!: Map<string, PersonDto>;
  @Field('test.codec.CarDto | test.codec.PersonDto')
  owner!: CarDto | PersonDto;
  @Field('test.codec.PageDto<test.codec.PersonDto>')
  page!: PageDto<PersonDto>;
  @Field("Pick<test.codec.PersonDto, 'id' | 'email'>")
  lead!: Pick<PersonDto, 'id' | 'email'>;
  @Field('[string, test.codec.PersonDto]')
  pair!: [string, PersonDto];
}

@Fqn('test.codec.HolderDto')
class HolderDto {
  @Field('string')
  title!: string;
  @Field('integer')
  owner!: number;
  @Field('integer | undefined')
  @Pii()
  nationalId?: number;
}

@Fqn('test.codec.OptionalDto')
class OptionalDto {
  @Field('string')
  title!: string;
  @Field('integer | undefined')
  owner?: number;
}

/** The routes: only their declared answer types count. */
class Routes {
  @Output(OptionalDto)
  optional(): void {
    // Never called.
  }

  @Output('ReplaceFields<Required<test.codec.OptionalDto>, integer, test.codec.PersonDto>')
  required(): void {
    // Never called.
  }

  @Output('ReplaceFields<Partial<test.codec.HolderDto>, integer, test.codec.PersonDto>')
  partial(): void {
    // Never called.
  }

  @Output(
    'ReplaceFields<MergePatch<test.codec.HolderDto>, integer | undefined, test.codec.PersonDto>',
  )
  patch(): void {
    // Never called.
  }

  @Output('Partial<test.codec.PageDto<test.codec.PersonDto>>')
  unmappable(): void {
    // Never called.
  }

  @Output('Readonly<test.codec.PersonDto>')
  wrapped(): void {
    // Never called.
  }

  @Output('Readonly<test.codec.PersonDto> | test.codec.CarDto')
  maybeWrapped(): void {
    // Never called.
  }

  @Output('Readonly<test.codec.CarDto>')
  wrappedCar(): void {
    // Never called.
  }

  @Output(HolderDto)
  holder(): void {
    // Never called.
  }

  @Output('ReplaceFields<test.codec.HolderDto, integer | undefined, test.codec.PersonDto>')
  retyped(): void {
    // Never called.
  }

  @Output(
    "Partial<Omit<ReplaceFields<test.codec.HolderDto, integer, test.codec.PersonDto[]>, 'title'>>",
  )
  nested(): void {
    // Never called.
  }

  @Output(TeamDto)
  team(): void {
    // Never called.
  }

  @Output(PersonDto)
  person(): void {
    // Never called.
  }

  @Output('test.codec.PersonDto[]')
  people(): void {
    // Never called.
  }

  @Output(CarDto)
  car(): void {
    // Never called.
  }

  @Output('unknown')
  open(): void {
    // Never called.
  }
}

const codec = answerCodecs.of('leyyo.caller.test');
const NOTHING: CapturedAnswer = { status: undefined, headers: {}, contentType: undefined };

/** The stored form of an answer of a route. */
const store = (member: keyof Routes, result: unknown): StoredAnswer & { kind: 'result' } =>
  codec.ofResult(result, NOTHING, [], { host: Routes, member }) as StoredAnswer & {
    kind: 'result';
  };

/** The paths of the sealed fields, sorted. */
const sealedOf = (answer: StoredAnswer & { kind: 'result' }): string[] =>
  answer.body.kind === 'json' ? answer.body.sealed.map((p) => p.join('.')).sort() : [];

beforeEach(async () => {
  config.load({
    sources: [testTool.source({ PROTECT_MASTER_KEYS: randomBytes(32).toString('base64') })],
  });
  dataProtection.attachMemory();
  await keyRing.refresh();
});

afterEach(async () => {
  dataProtection.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

describe('the personal fields of a plain answer', () => {
  test('[caller-t467] are found below a field that ReplaceFields gave another type, also inside other utility types', () => {
    testMatch.same(sealedOf(store('holder', { title: 'x', owner: 1, nationalId: 2 })), [
      'nationalId',
    ]);
    const owner = { id: 'p1', email: 'ada@example.com' };
    const retyped = store('retyped', { title: 'x', owner, nationalId: owner });
    testMatch.same(sealedOf(retyped), ['nationalId', 'owner.email']);
    const nested = store('nested', { owner: [owner] });
    testMatch.same(sealedOf(nested), ['owner.0.email']);
    assert.ok(!JSON.stringify([retyped, nested]).includes('ada@example.com'));
  });

  test('[caller-t469] are those of the class core makes for the whole expression, also when a utility type inside ReplaceFields changes what is optional', () => {
    const owner = { id: 'p1', email: 'ada@example.com' };
    testMatch.same(sealedOf(store('required', { title: 'x', owner })), ['owner.email']);
    // `Partial` makes the field `integer | undefined`, which is not inside `integer`.
    testMatch.same(sealedOf(store('partial', { title: 'x', owner: 5 })), []);
    testMatch.same(sealedOf(store('patch', { title: 'x', owner: 5 })), []);
    assert.throws(
      () => store('unmappable', { items: [owner] }),
      testMatch.error({ code: 'leyyo.caller.answer.unmapped' }),
    );
  });

  test('[caller-t470] an unknown wrapper around a personal type is refused, not stored in clear', () => {
    const person = { id: 'p1', email: 'ada@example.com' };
    for (const member of ['wrapped', 'maybeWrapped'] as const) {
      assert.throws(
        () => store(member, person),
        testMatch.error({ code: 'leyyo.caller.answer.unmapped' }),
      );
    }
    testMatch.same(sealedOf(store('wrappedCar', { plate: 'x' })), []);
  });

  test('[caller-t433] are sealed by the declared type at any depth: lists, tuples, maps, records, unions, generics and utility types', () => {
    const person = (n: number): Record<string, unknown> => ({
      id: `p${String(n)}`,
      email: `${String(n)}@secret.example`,
    });
    const team = {
      name: 'core',
      members: [person(1), { ...person(2), manager: person(3) }],
      byRole: { lead: person(4) },
      byId: new Map([['p5', person(5)]]),
      owner: person(6),
      page: { items: [person(7)] },
      lead: person(8),
      pair: ['x', person(9)],
    };
    const stored = store('team', team);
    assert.equal(JSON.stringify(stored).includes('secret.example'), false);
    assert.deepEqual(sealedOf(stored), [
      'byId.p5.email',
      'byRole.lead.email',
      'lead.email',
      'members.0.email',
      'members.1.email',
      'members.1.manager.email',
      'owner.email',
      'page.items.0.email',
      'pair.1.email',
    ]);
    // Read back from its JSON, as a store gives it.
    const read = JSON.parse(JSON.stringify(stored)) as typeof stored;
    assert.deepEqual(codec.resultOf(read), { ...team, byId: { p5: person(5) } });
  });

  test('[caller-t434] an undeclared key next to personal data is sealed too; a type without personal data keeps its answer in clear', () => {
    const row = { id: 'p1', email: null, e_mail: 'ada@secret.example' };
    const stored = store('person', row);
    assert.deepEqual(sealedOf(stored), ['e_mail']);
    assert.deepEqual(codec.resultOf(stored), row);
    assert.deepEqual(sealedOf(store('car', { plate: 'x', color: 'red' })), []);
    assert.deepEqual(sealedOf(store('open', { email: 'x' })), []);
  });

  test('[caller-t435] the class of the value counts besides the declared type', () => {
    const person = Object.assign(new PersonDto(), { id: 'p1', email: 'ada@secret.example' });
    assert.deepEqual(sealedOf(store('open', { person })), ['person.email']);
    assert.deepEqual(
      sealedOf(store('people', [person, { id: 'p2', email: 'eve@secret.example' }])),
      ['0.email', '1.email'],
    );
  });

  test('[caller-t436] a value that does not have the form of a declared type with personal data is refused', () => {
    for (const [member, result] of [
      ['person', [{ email: 'ada@secret.example' }]],
      ['person', 'ada@secret.example'],
      ['people', { email: 'ada@secret.example' }],
      ['team', { members: { email: 'ada@secret.example' } }],
    ] as const) {
      assert.throws(
        () => store(member, result),
        testMatch.error({ code: 'leyyo.caller.answer.unmapped' }),
      );
    }
  });
});
