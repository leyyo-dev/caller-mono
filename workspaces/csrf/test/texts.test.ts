import { readFileSync } from 'node:fs';
import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { BaseError, DeveloperError } from '@leyyo/core';
import * as csrf from '@leyyo/caller-csrf';

const en = JSON.parse(
  readFileSync(new URL('../src/assets/i18n/en.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, unknown>>;

describe('[3.1] en texts', () => {
  test('[3.1.1] every exported error class has a text', () => {
    const texts = en['leyyo.caller.error'] ?? {};
    const exported: unknown[] = Object.values(csrf);
    const errors = exported.filter(
      (v): v is typeof BaseError =>
        typeof v === 'function' &&
        v.prototype instanceof BaseError &&
        !(v.prototype instanceof DeveloperError),
    );
    assert.ok(errors.length > 0);
    for (const error of errors) {
      assert.equal(
        typeof texts[error.name] === 'string' && texts[error.name] !== '',
        true,
        error.name,
      );
    }
  });
});
