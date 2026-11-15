import { readFileSync } from 'node:fs';
import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import { resolveType } from '@leyyo/core';
import { CookieSameSiteItems } from '@leyyo/caller-cookie';

const en = JSON.parse(
  readFileSync(new URL('../src/assets/i18n/en.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, unknown>>;

describe('[3.1] en texts', () => {
  test('[3.1.1] CookieSameSite is registered and every value has a text', () => {
    assert.equal(resolveType('leyyo.caller.CookieSameSite').name, 'leyyo.caller.CookieSameSite');
    testMatch.same(
      Object.keys(en['leyyo.caller.CookieSameSite'] ?? {}).sort(),
      [...CookieSameSiteItems].sort(),
    );
  });
});
