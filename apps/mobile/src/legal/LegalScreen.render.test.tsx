/**
 * The bundled Terms of Service and Privacy Policy as a player reads them: under the draft banner, with the build's
 * support address or help page where the text names it, and the placeholder in a build that names neither.
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { act, render, screen } from '@testing-library/react-native';
import type { TestInstance } from 'test-renderer';
import { LegalScreen } from './LegalScreen';
import { FakeProviders } from '../test/providers';
import { setLocalePreference } from '../i18n';
import type { LegalDoc } from './links';
import type { SupportContact } from './support';

// The build's support contact (./support.ts reads it once from the build): none, as in a test build, unless a test
// names one.
let mockSupport: SupportContact | null = null;
jest.mock('./support', () => {
  const actual = jest.requireActual<object>('./support');
  return Object.defineProperty({ ...actual }, 'SUPPORT', { get: () => mockSupport, enumerable: true });
});
afterEach(() => {
  mockSupport = null;
});

async function renderLegal(doc: LegalDoc) {
  await render(
    <FakeProviders>
      <LegalScreen doc={doc} onBack={() => undefined} />
    </FakeProviders>,
  );
}

/** True when `a` comes before `b` reading down the page. */
function above(a: TestInstance, b: TestInstance): boolean {
  const page = screen.root!.queryAll(() => true);
  return page.includes(a) && page.includes(b) && page.indexOf(a) < page.indexOf(b);
}

describe('the bundled legal text', () => {
  it('says first that it is a draft, not yet in force', async () => {
    await renderLegal('terms');
    const banner = screen.getByText('DRAFT — pending counsel review. This text is not yet in force.');
    expect(above(banner, screen.getByText('1. Who we are'))).toBe(true);
  });

  it('prints the build’s support address where the terms name it', async () => {
    mockSupport = { kind: 'email', address: 'help@example.com' };
    await renderLegal('terms');
    expect(screen.getByText('These terms are governed by the laws of [jurisdiction]. Questions: help@example.com.')).toBeOnTheScreen();
    expect(screen.queryByText(/\[support email\]/)).toBeNull();
  });

  it('prints the build’s help page where the privacy policy names the address, when that is what the build has', async () => {
    mockSupport = { kind: 'url', url: 'https://example.com/help' };
    await renderLegal('privacy');
    expect(screen.getByText(/Questions or requests: https:\/\/example\.com\/help\.$/)).toBeOnTheScreen();
    expect(screen.queryByText(/\[support email\]/)).toBeNull();
  });

  it('keeps the placeholder in a build with no support contact', async () => {
    await renderLegal('terms');
    expect(screen.getByText('These terms are governed by the laws of [jurisdiction]. Questions: [support email].')).toBeOnTheScreen();
  });

  it('does the same in Chinese', async () => {
    mockSupport = { kind: 'email', address: 'help@example.com' };
    setLocalePreference('zh-TW');
    try {
      await renderLegal('terms');
      expect(screen.getByText('草稿：尚待律師審閱，目前尚未生效。')).toBeOnTheScreen();
      expect(screen.getByText('本條款以 [管轄地] 法律為準據法。如有問題：help@example.com。')).toBeOnTheScreen();
    } finally {
      await act(async () => setLocalePreference('auto'));
    }
  });
});
