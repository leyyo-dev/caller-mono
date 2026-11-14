import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveType } from '@leyyo/core';
import { CookieSameSiteItems } from '@leyyo/caller-cookie';

const en = JSON.parse(
  readFileSync(new URL('../src/assets/i18n/en.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, unknown>>;

describe('[3.1] en texts', () => {
  it('[3.1.1] CookieSameSite is registered and every value has a text', () => {
    expect(resolveType('leyyo.caller.CookieSameSite').name).toBe('leyyo.caller.CookieSameSite');
    expect(Object.keys(en['leyyo.caller.CookieSameSite'] ?? {}).sort()).toEqual(
      [...CookieSameSiteItems].sort(),
    );
  });
});
