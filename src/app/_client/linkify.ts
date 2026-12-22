/**
 * Pick the links out of free text.
 *
 * Deliberately modest: `http://`, `https://` and bare `www.` addresses, nothing
 * else. No `mailto:`, no `javascript:`, no scheme-less guessing at what might
 * be a domain — text a person typed into a verse is theirs, and the only
 * thing worth making clickable is what is unmistakably a web address. Anything
 * else stays text, and an address that does not survive `new URL` stays text
 * too, so what ends up in an `href` is always a parsed http(s) URL.
 */

export type Piece =
  { kind: 'text'; text: string } | { kind: 'link'; href: string; label: string };

const CANDIDATE = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;

/**
 * A sentence's own punctuation is not part of the address: "see
 * https://x.test/a." ends before the dot. A closing bracket goes only when
 * there is no opening one to match it, so a Wikipedia-style `…/Foo_(bar)`
 * keeps its parenthesis and "(see https://x.test)" loses it.
 */
function trimTrailing(candidate: string): string {
  let end = candidate.length;
  while (end > 0) {
    const last = candidate[end - 1] as string;
    if ('.,;:!?\'"'.includes(last)) end -= 1;
    else if (')]}'.includes(last)) {
      const open = { ')': '(', ']': '[', '}': '{' }[last] as string;
      const kept = candidate.slice(0, end);
      const opens = kept.split(open).length - 1;
      const closes = kept.split(last).length - 1;
      if (closes > opens) end -= 1;
      else break;
    } else break;
  }
  return candidate.slice(0, end);
}

/** What to show for an address: the host and the start of the path. */
export function labelFor(url: URL, maxLength = 44): string {
  const host = url.host.replace(/^www\./, '');
  const rest = url.pathname === '/' ? '' : url.pathname;
  const shown = `${host}${rest}`;
  if (shown.length <= maxLength) return shown;
  return `${shown.slice(0, maxLength - 1)}…`;
}

export function splitLinks(text: string): Piece[] {
  const pieces: Piece[] = [];
  let cursor = 0;

  for (const match of text.matchAll(CANDIDATE)) {
    const start = match.index ?? 0;
    const raw = trimTrailing(match[0]);
    let url: URL;
    try {
      url = new URL(/^www\./i.test(raw) ? `https://${raw}` : raw);
    } catch {
      continue;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
    // "www." with nothing after it parses; it is not an address.
    if (!url.hostname.includes('.')) continue;

    if (start > cursor) pieces.push({ kind: 'text', text: text.slice(cursor, start) });
    pieces.push({ kind: 'link', href: url.href, label: labelFor(url) });
    cursor = start + raw.length;
  }

  if (cursor < text.length) pieces.push({ kind: 'text', text: text.slice(cursor) });
  return pieces.length === 0 ? [{ kind: 'text', text }] : pieces;
}
