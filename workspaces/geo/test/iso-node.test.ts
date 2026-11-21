import { describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { geo } from '@leyyo/caller-geo';

// i18n-iso-countries as Node.js gives a CommonJS package to an ES module: its functions only under
// `default`. Vitest adds them as named exports too, which hid that `findCountry('TUR')` failed
// under Node.js.
vi.mock('i18n-iso-countries', async () => {
  const actual = await vi.importActual<{ default: unknown }>('i18n-iso-countries');
  return { default: actual.default };
});

describe('[4.1] i18n-iso-countries loaded as Node.js loads it', () => {
  test('[4.1.1] alpha-3 and numeric codes and names find the functions under default', () => {
    assert.equal(geo.findCountry('tur')?.code, 'TR');
    assert.equal(geo.findCountry('792')?.code, 'TR');
    assert.equal(geo.countryName('DE', 'tr'), 'Almanya');
  });
});
