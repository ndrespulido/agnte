import { describe, expect, it } from 'vitest';
import { labelFor, splitLinks } from '@/app/_client/linkify';

const links = (text: string) =>
  splitLinks(text).flatMap((piece) => (piece.kind === 'link' ? [piece.href] : []));

describe('splitLinks', () => {
  it('leaves text without an address alone', () => {
    expect(splitLinks('just words, 10:30 and note: something')).toEqual([
      { kind: 'text', text: 'just words, 10:30 and note: something' },
    ]);
  });

  it('finds an address in the middle of a sentence and keeps the text around it', () => {
    expect(splitLinks('see https://example.com/a?b=1 later')).toEqual([
      { kind: 'text', text: 'see ' },
      { kind: 'link', href: 'https://example.com/a?b=1', label: 'example.com/a' },
      { kind: 'text', text: ' later' },
    ]);
  });

  it('finds the whole of a long booking address', () => {
    const url =
      'https://flights.booking.com/booking/order-details/524c1cc8a76db2e6a5f88e0ec3b2baa0559426747b641a9f48f5806635bacf804cb1b19e2650cbca1d6c9bce800e4793a30db40387f0b4895d52?locale=fr&utm_source=flights_confirmation_email';
    expect(links(`booking ${url}`)).toEqual([url]);
    const label = (splitLinks(url)[0] as { label: string }).label;
    expect(label.length).toBeLessThanOrEqual(44);
    expect(label.startsWith('flights.booking.com/booking/order-details')).toBe(true);
    expect(label.endsWith('…')).toBe(true);
  });

  it('does not take the sentence’s own punctuation into the address', () => {
    expect(links('go to https://example.com/x.')).toEqual(['https://example.com/x']);
    expect(links('(see https://example.com/x)')).toEqual(['https://example.com/x']);
    expect(links('really? https://example.com/x!')).toEqual(['https://example.com/x']);
  });

  it('keeps a bracket that belongs to the address', () => {
    expect(links('https://en.wikipedia.org/wiki/Foo_(bar)')).toEqual([
      'https://en.wikipedia.org/wiki/Foo_(bar)',
    ]);
  });

  it('takes a bare www address as https', () => {
    expect(links('www.example.com/page')).toEqual(['https://www.example.com/page']);
  });

  it('finds several', () => {
    expect(links('https://a.test/1 and http://b.test/2')).toEqual([
      'https://a.test/1',
      'http://b.test/2',
    ]);
  });

  /**
   * What must never become a link: anything that is not plain http(s). These
   * would otherwise be the way a stored verse runs script in a reader's page.
   */
  it.each([
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'mailto:someone@example.com',
    'ftp://example.com/file',
    'file:///etc/passwd',
    'httpx://example.com',
  ])('does not link %s', (text) => {
    expect(links(text)).toEqual([]);
  });

  it('does not link a scheme smuggled behind an http one', () => {
    expect(links('http://example.com/javascript:alert(1)')).toEqual([
      'http://example.com/javascript:alert(1)',
    ]);
    // …which is an http address whose path happens to contain the word.
  });

  it('does not link "www." with nothing after it', () => {
    expect(links('www. is how it starts')).toEqual([]);
    expect(links('https://localhost/x')).toEqual([]);
  });
});

describe('labelFor', () => {
  it('shows the host and path without www', () => {
    expect(labelFor(new URL('https://www.example.com/a/b'))).toBe('example.com/a/b');
    expect(labelFor(new URL('https://example.com/'))).toBe('example.com');
  });
});
