import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import { answerControls } from '@leyyo/caller';
import { ServerControl } from '../../../test/support.ts';

describe('answer controls', () => {
  test('[caller-t452] a wrapped control has the members given; every other one is the control itself, also through a second wrap', () => {
    const control = new ServerControl();
    const seen: string[] = [];
    const once = answerControls.wrap(control, {
      setHeader: (name, value) => {
        seen.push(name);
        control.setHeader(name, value);
      },
    });
    const twice = answerControls.wrap(once, {
      setStatus: (value) => {
        once.setStatus(value + 1);
      },
    });
    twice.setHeader('A', '1');
    twice.setStatus(200);
    twice.after = 'tr';
    assert.ok(twice instanceof ServerControl);
    testMatch.same(seen, ['A']);
    testMatch.like(control, { headers: { A: '1' }, status: 201, after: 'tr' });
    const plain = { setStatus: (): string => 'own', name: 'plain' };
    assert.equal(answerControls.wrap(plain, { setStatus: () => 'given' }).setStatus(), 'given');
    assert.equal(answerControls.wrap(plain, {}).name, 'plain');
  });
});
