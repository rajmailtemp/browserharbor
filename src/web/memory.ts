const KEY = 'browserharbor.addresses';
const MAX = 8;

/** What is being tested. It stays while you go from one device to the next. */
export const current: { url: string; app: File | null } = { url: '', app: null };

/** Addresses opened before, newest first. They stay in this browser. */
export function addresses(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((item) => typeof item === 'string').slice(0, MAX) : [];
  } catch { return []; }
}

export function rememberAddress(url: string): void {
  localStorage.setItem(KEY, JSON.stringify([url, ...addresses().filter((item) => item !== url)].slice(0, MAX)));
}
