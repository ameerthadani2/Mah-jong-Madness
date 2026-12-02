import { describe, expect, it } from '@jest/globals';
import { COSMETICS } from './catalog';
import { FELT_PATTERNS } from './cosmetics';
import { TABLE_THEMES } from '../themes';

/**
 * The table looks the Shop sells against the table themes the app draws (src/themes.ts). The themes module loads
 * React Native through the app's translations, so it is imported here, under jest, rather than in catalog.test.ts.
 */
describe('the table looks for sale', () => {
  it('each unlock a premium table theme that exists', () => {
    const looks = COSMETICS.filter((c) => c.category === 'table');
    expect(looks.length).toBeGreaterThan(0);
    for (const look of looks) {
      const theme = TABLE_THEMES.find((t) => t.id === look.unlocks);
      expect({ look: look.id, theme: theme?.id, premium: theme?.premium }).toEqual({ look: look.id, theme: look.unlocks, premium: true });
    }
  });

  it('draw every felt pattern on some theme', () => {
    const drawn = new Set(TABLE_THEMES.map((t) => t.pattern).filter(Boolean));
    for (const pattern of FELT_PATTERNS) expect(drawn.has(pattern) ? pattern : `no theme draws ${pattern}`).toBe(pattern);
  });
});
