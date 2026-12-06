/**
 * Settings → Display on the web. The tile-size and colour-blind-marks previews are pictures of what their settings change,
 * and a ring's tick or cross is part of its tile's picture: all are hidden from screen readers. react-native-web reads
 * only `aria-hidden` for that (not the native accessibilityElementsHidden and importantForAccessibility), so each carries
 * it as well: without it, the web's accessibility tree read out six tile names under the marks switch. Each element's
 * props are put through react-native-web's own createDOMProps, which makes a View's DOM attributes.
 */
// The web before anything else.
import '../test/onWeb';
import { afterEach, describe, expect, it } from '@jest/globals';
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { DisplaySettings } from './DisplaySettings';
import { DisplayScaleProvider, displayScale } from '../display/DisplayScale';

// react-native-web's own: the DOM attributes it gives a View with these props (the module, or its default export).
type CreateDOMProps = (type: string, props: object) => Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const rnw = require('react-native-web/dist/cjs/modules/createDOMProps') as CreateDOMProps | { default: CreateDOMProps };
const createDOMProps = typeof rnw === 'function' ? rnw : rnw.default;

afterEach(() => displayScale.set({ tileScale: 1, textScale: 1, colourMarks: false }));

const HIDDEN = { includeHiddenElements: true };
const domHidden = (el: { props: object }) => createDOMProps('div', el.props)['aria-hidden'];

describe('Settings → Display on the web', () => {
  it('hides both previews and every ring’s mark from screen readers, in the attribute the web reads', async () => {
    await render(
      <DisplayScaleProvider>
        <DisplaySettings />
      </DisplayScaleProvider>,
    );
    await fireEvent.press(screen.getByRole('switch', { name: 'Colour-blind marks' }));
    const previews = [screen.getByTestId('tiles-preview', HIDDEN), screen.getByTestId('marks-preview', HIDDEN)];
    const rings = [...screen.getAllByTestId('tick-mark', HIDDEN), ...screen.getAllByTestId('cross-mark', HIDDEN)];
    expect(rings).toHaveLength(2);
    for (const el of [...previews, ...rings]) {
      expect(el.props['aria-hidden']).toBe(true);
      expect(domHidden(el)).toBe(true);
    }
    // The native props alone give the web nothing: what the previews had before.
    expect(domHidden({ props: { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' } })).toBeUndefined();
    // Not a tile in either preview is left for a screen reader.
    for (const p of previews) expect(within(p).queryAllByRole('image')).toHaveLength(0);
    expect(within(screen.getByTestId('marks-preview', HIDDEN)).getAllByRole('image', HIDDEN).map((n) => n.props.accessibilityLabel)).toEqual(['Plum', 'Spring', 'Red Dragon', 'Green Dragon', '5 Character', '6 Character']);
  });
});
