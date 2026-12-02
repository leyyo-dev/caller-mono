import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { ipAddress } from '@leyyo/caller';

describe('ipAddress', () => {
  test('[caller-t316] an IPv6 address that carries an IPv4 address is that IPv4 address; :: and ::1 stay', () => {
    for (const form of [
      '192.0.2.1',
      '::ffff:192.0.2.1',
      '::FFFF:c000:201',
      '::192.0.2.1',
      '::c000:201',
      '::ffff:0:192.0.2.1',
      '::ffff:0:c000:201',
      '0:0:0:0:0:ffff:192.0.2.1',
    ]) {
      assert.equal(ipAddress.normalize(form), '192.0.2.1', form);
    }
    for (const kept of ['::', '::1', '2001:db8::1', '::2:0:0:1', 'fe80::1%eth0', '64:ff9b::1']) {
      assert.equal(ipAddress.normalize(kept), kept, kept);
    }
    assert.equal(ipAddress.normalize('not-an-ip'), undefined);
    assert.equal(ipAddress.normalize(''), undefined);
    // List entries: an address, and a range of 96 bits or more, take the same form.
    assert.equal(ipAddress.normalizeEntry(' ::192.0.2.1 '), '192.0.2.1');
    assert.equal(ipAddress.normalizeEntry('::10.0.0.0/104'), '10.0.0.0/8');
    assert.equal(ipAddress.normalizeEntry('::ffff:0:10.1.0.0/112'), '10.1.0.0/16');
    for (const kept of ['10.0.0.0/8', '2001:db8::/32', '::/64', '::1/128', 'loopback', 'x/1']) {
      assert.equal(ipAddress.normalizeEntry(kept), kept, kept);
    }
    assert.deepEqual(ipAddress.toGroups('2001:db8::7:1'), [0x2001, 0xdb8, 0, 0, 0, 0, 7, 1]);
    assert.equal(ipAddress.toGroups('192.0.2.1'), undefined);
  });
});
