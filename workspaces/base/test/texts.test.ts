import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OriginKindItems } from '@leyyo/caller';

const en = JSON.parse(
  readFileSync(new URL('../src/assets/i18n/en.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, unknown>>;

describe('[3.1] en texts', () => {
  it('[3.1.1] every OriginKind value has a text', () => {
    const texts = en['leyyo.caller.OriginKind'] ?? {};
    for (const value of OriginKindItems) {
      expect(typeof texts[value] === 'string' && texts[value] !== '', value).toBe(true);
    }
  });
});
