import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveType } from '@leyyo/core';
import { RateLimitAnonymousItems, RateLimitFieldItems } from '@leyyo/caller-limit';

const en = JSON.parse(
  readFileSync(new URL('../src/assets/i18n/en.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, unknown>>;

describe('[3.1] en texts', () => {
  it('[3.1.1] RateLimitField is registered and every value has a text', () => {
    expect(resolveType('leyyo.caller.RateLimitField').name).toBe('leyyo.caller.RateLimitField');
    expect(Object.keys(en['leyyo.caller.RateLimitField'] ?? {}).sort()).toEqual(
      [...RateLimitFieldItems].sort(),
    );
  });

  it('[3.1.2] RateLimitAnonymous is registered and every value has a text', () => {
    expect(resolveType('leyyo.caller.RateLimitAnonymous').name).toBe(
      'leyyo.caller.RateLimitAnonymous',
    );
    expect(Object.keys(en['leyyo.caller.RateLimitAnonymous'] ?? {}).sort()).toEqual(
      [...RateLimitAnonymousItems].sort(),
    );
  });
});
