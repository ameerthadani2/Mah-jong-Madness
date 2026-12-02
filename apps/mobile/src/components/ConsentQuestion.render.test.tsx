/**
 * The one-time question about usage statistics and crash reports, as the player sees it: the two answers are drawn
 * alike, the same kind of button side by side with an equal share of the row, No first. When the question is asked and
 * what each answer does is in src/screens/Home.render.test.tsx.
 */
import { describe, expect, it } from '@jest/globals';
import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import type { TestInstance } from 'test-renderer';
import { ConsentQuestion } from './ConsentQuestion';
import { FakeProviders } from '../test/providers';

const flat = (n: TestInstance) => StyleSheet.flatten(n.props.style) ?? {};
/** How a button is drawn: the style of the button and of every box and line of text in it, without its words. */
const look = (button: TestInstance) => [button, ...button.queryAll((n) => n.type === 'View' || n.type === 'Text')].map(flat);

describe('the privacy question', () => {
  it('offers No and Yes as the same kind of button, side by side with an equal share of the row, No first', async () => {
    await render(
      <FakeProviders>
        <ConsentQuestion />
      </FakeProviders>,
    );
    const no = screen.getByRole('button', { name: 'No, do not send' });
    const yes = screen.getByRole('button', { name: 'Yes, send them' });
    // The only two buttons, No first.
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toBe(no);
    // Drawn alike: neither is dressed up as the main action or played down.
    expect(look(no)).toEqual(look(yes));
    // In one row, each taking an equal share of it.
    expect(no.parent).toBe(yes.parent);
    expect(flat(no.parent!)).toMatchObject({ flexDirection: 'row' });
    expect(flat(no)).toMatchObject({ flex: 1 });
    expect(flat(yes)).toMatchObject({ flex: 1 });
  });
});
