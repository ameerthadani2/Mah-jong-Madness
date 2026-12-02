/**
 * The locale files themselves: a string's %{placeholders} must be ones en supplies (otherwise i18n-js prints a
 * "missing value" marker at run time), and no file names a key twice in one group. `npm run i18n:check` compares the
 * key sets; the linter checks the keys the source names against these files (eslint.config.mjs).
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { en, zhTW } from './index';

const LOCALES: Record<string, unknown> = { en, 'zh-TW': zhTW };
const NAMESPACES = Object.keys(en);

function lookup(tree: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), tree);
}

function leaves(tree: unknown, prefix = ''): Array<[string, string]> {
  if (typeof tree === 'string') return [[prefix, tree]];
  if (!tree || typeof tree !== 'object') return [];
  return Object.entries(tree).flatMap(([k, v]) => leaves(v, prefix ? `${prefix}.${k}` : k));
}

const placeholders = (s: string) => [...s.matchAll(/%\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('locale files', () => {
  it('zh-TW strings use no placeholder that en does not supply', () => {
    // A zh-TW string may leave a parameter out (e.g. shop.productSub drops the Chinese title it already shows),
    // but a placeholder en never fills would render as a missing-value marker.
    const mismatched = leaves(en)
      .filter(([k, s]) => {
        const other = lookup(zhTW, k);
        if (typeof other !== 'string') return false;
        const allowed = new Set(placeholders(s));
        return placeholders(other).some((p) => !allowed.has(p));
      })
      .map(([k]) => k);
    expect(mismatched).toEqual([]);
  });

  it('no locale file names a key twice in one group (the second would silently replace the first)', () => {
    const repeated: string[] = [];
    for (const locale of Object.keys(LOCALES)) {
      for (const ns of NAMESPACES) {
        // Walk the file's own text: JSON.parse keeps only the last of two equal keys, so the parsed tree cannot show it.
        const text = readFileSync(join(__dirname, locale, `${ns}.json`), 'utf8');
        const stack: Array<Set<string>> = [];
        // Each string is taken whole (so a brace inside a value is not a group), and is a key when a colon follows.
        for (const m of text.matchAll(/"((?:[^"\\]|\\.)*)"(\s*:)?|[{}]/g)) {
          if (m[0] === '{') stack.push(new Set());
          else if (m[0] === '}') stack.pop();
          else if (m[2]) {
            const keys = stack[stack.length - 1];
            if (keys.has(m[1])) repeated.push(`${locale}/${ns}.json: "${m[1]}"`);
            keys.add(m[1]);
          }
        }
      }
    }
    expect(repeated).toEqual([]);
  });
});
