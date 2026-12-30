import { describe, onTestFinished, test } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  auditSignal,
  type AuditSignalEvent,
  MultipleError,
  ServiceUnavailableError,
} from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { userSignOut } from '@leyyo/caller';

describe('userSignOut', () => {
  test('[caller-t489] runs every handler, connections last, answers the counts and reports the ones that failed', async () => {
    assert.equal(
      await testTool.rejectionCodeOf(userSignOut.everywhere('defne')),
      'leyyo.caller.sign-out.nothing-to-end',
    );
    const ran: string[] = [];
    let isDown = false;
    onTestFinished(
      userSignOut.onSignOut(
        'sockets',
        (userId) => {
          ran.push(`sockets ${userId}`);
          return Promise.resolve(3);
        },
        { isLast: true },
      ),
    );
    onTestFinished(
      userSignOut.onSignOut('sessions', () => {
        ran.push('sessions');
        return isDown ? Promise.reject(new ServiceUnavailableError()) : Promise.resolve(2);
      }),
    );
    onTestFinished(userSignOut.onSignOut('devices', () => Promise.resolve(undefined)));
    assert.deepEqual(userSignOut.names, ['sessions', 'devices', 'sockets']);
    assert.deepEqual(await userSignOut.everywhere('defne'), { sessions: 2, sockets: 3 });
    assert.deepEqual(ran, ['sessions', 'sockets defne']);
    isDown = true;
    const error = await testTool.rejectionOf(userSignOut.everywhere('defne'));
    assert.ok(error instanceof MultipleError && error.items.length === 1);
    // The connections were cut all the same.
    assert.equal(ran.length, 4);
    assert.equal(
      await testTool.rejectionCodeOf(userSignOut.everywhere(' ')),
      'leyyo.caller.sign-out.no-user',
    );
  });

  test('[caller-t509] an audit trail is told every sign-out everywhere, with the error of one that failed', async () => {
    const told: AuditSignalEvent[] = [];
    onTestFinished(auditSignal.listen({ name: 'test', report: (e) => told.push(e) }));
    let isDown = false;
    onTestFinished(
      userSignOut.onSignOut('sessions', () =>
        isDown ? Promise.reject(new ServiceUnavailableError()) : Promise.resolve(1),
      ),
    );
    await userSignOut.everywhere('defne');
    isDown = true;
    const error = await testTool.rejectionOf(userSignOut.everywhere('defne'));
    const event = {
      action: 'user.sign-out-everywhere',
      kind: 'sign-out',
      records: [{ entity: 'user', id: 'defne' }],
    };
    assert.deepEqual(told, [event, { ...event, error }]);
  });
});
