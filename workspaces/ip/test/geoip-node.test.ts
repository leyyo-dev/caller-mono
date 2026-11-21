import { describe, test, vi } from 'vitest';
import { testMatch } from '@leyyo/core/testing';
import { ipResolver } from '@leyyo/caller-ip';

// geoip-lite as Node.js gives a CommonJS package to an ES module: its functions only under
// `default`. Vitest adds them as named exports too, which hid that `locate` failed under Node.js.
vi.mock('geoip-lite', () => ({
  default: {
    lookup: (ip: string) =>
      ip === '8.8.8.8' ? { country: 'US', timezone: 'America/Chicago' } : null,
  },
}));

describe('[3.1] geoip-lite loaded as Node.js loads it', () => {
  test('[3.1.1] locate finds the functions under default', async () => {
    testMatch.same(await ipResolver.locate('8.8.8.8'), {
      country: 'US',
      timeZone: 'America/Chicago',
    });
    testMatch.same(await ipResolver.locate('203.0.113.9'), undefined);
  });
});
