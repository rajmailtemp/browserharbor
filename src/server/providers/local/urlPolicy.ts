/**
 * Which addresses a session may open. A remote browser runs on this computer, so
 * `file:` and similar addresses would let a tester read its disk.
 */
export function normalizeUrl(input: string): string | null {
  const text = input.trim();
  if (text === '' || text === 'about:blank') return 'about:blank';
  // "localhost:3000" parses as the scheme "localhost:", so look for a real scheme first.
  const hasScheme = /^[a-z][a-z0-9+.-]*:(\/\/|(?!\d))/i.test(text);
  const local = /^(localhost|127(\.\d+){3}|\[::1\])([:/?#]|$)/i.test(text);
  const candidate = hasScheme ? text : `${local ? 'http' : 'https'}://${text}`;
  if (!URL.canParse(candidate)) return null;
  const url = new URL(candidate);
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
}

/** Checks where a page really ended up, which covers redirects, links, scripts and popups. */
export function isAllowedLocation(url: string): boolean {
  if (url === '' || url === ':' || url === 'about:blank') return true;
  // Built-in "page could not be loaded" screens.
  if (url.startsWith('chrome-error://') || url.startsWith('about:neterror')) return true;
  return /^https?:\/\//i.test(url);
}
