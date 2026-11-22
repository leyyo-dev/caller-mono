import { readFileSync } from 'node:fs';
import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import { resolveType } from '@leyyo/core';
import { RateLimitAnonymousItems, RateLimitFieldItems } from '@leyyo/caller-limit';

const en = JSON.parse(
  readFileSync(new URL('../src/assets/i18n/en.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, unknown>>;

describe('en texts', () => {
  test('[caller-t171] RateLimitField is registered and every value has a text', () => {
    assert.equal(resolveType('leyyo.caller.RateLimitField').name, 'leyyo.caller.RateLimitField');
    testMatch.same(
      Object.keys(en['leyyo.caller.RateLimitField'] ?? {}).sort(),
      [...RateLimitFieldItems].sort(),
    );
  });

  test('[caller-t172] RateLimitAnonymous is registered and every value has a text', () => {
    assert.equal(
      resolveType('leyyo.caller.RateLimitAnonymous').name,
      'leyyo.caller.RateLimitAnonymous',
    );
    testMatch.same(
      Object.keys(en['leyyo.caller.RateLimitAnonymous'] ?? {}).sort(),
      [...RateLimitAnonymousItems].sort(),
    );
  });
});
