import { normalizeUrl } from '../local/urlPolicy.ts';

/** These would read the phone's files, run code, or start hidden parts of other apps. */
const BLOCKED = new Set(['file:', 'content:', 'javascript:', 'data:', 'intent:', 'android-app:', 'vbscript:', 'about:', 'blob:']);

/** Phones open web addresses and also links into apps, such as `myapp://cart`. */
export function normalizeLink(input: string): string | null {
  const text = input.trim();
  if (!/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text)) return text ? normalizeUrl(text) : null;
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
  return BLOCKED.has(url.protocol) ? null : text;
}
