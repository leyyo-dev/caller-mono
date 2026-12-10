import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { CurrencyCodeItems, ExchangeCurrencyItems } from '@leyyo/caller-types';
import * as geo from '@leyyo/caller-geo';

describe('caller types', () => {
  test('[caller-t366] the package imports only its own files, and @leyyo/caller-geo gives the same lists', () => {
    const dir = new URL('../src/', import.meta.url);
    for (const file of readdirSync(dir)) {
      const source = readFileSync(new URL(file, dir), 'utf8');
      for (const [, from] of source.matchAll(/from '([^']+)'/g)) {
        assert.ok(from?.startsWith('./'), `${file} imports ${String(from)}`);
      }
    }
    assert.equal(geo.CurrencyCodeItems, CurrencyCodeItems);
    assert.equal(geo.ExchangeCurrencyItems, ExchangeCurrencyItems);
    assert.ok(ExchangeCurrencyItems.every((i) => CurrencyCodeItems.includes(i)));
  });
});
