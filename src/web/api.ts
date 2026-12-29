import type { ConnectedPhone, ConnectPhone, CreateSession, InstallRequest, LinksResponse, SessionsResponse, SessionSummary, TargetsResponse } from '../shared/protocol.ts';

const TOKEN_KEY = 'browserharbor.token';

/** Takes the token out of the address bar at once, so it is not left in view or in shared links. */
function readToken(): string {
  const fromLink = new URLSearchParams(location.hash.slice(1)).get('token');
  if (fromLink) {
    localStorage.setItem(TOKEN_KEY, fromLink);
    history.replaceState(null, '', location.pathname);
  }
  return localStorage.getItem(TOKEN_KEY) ?? '';
}

let token = readToken();

export function setToken(value: string): void {
  token = value.trim();
  localStorage.setItem(TOKEN_KEY, token);
}

export class ApiError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

async function call(path: string, options: RequestInit = {}): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, { ...options, headers: { authorization: `Bearer ${token}`, ...options.headers } });
  } catch {
    throw new ApiError('offline', '');
  }
  if (response.ok) return response;
  const body = (await response.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
  throw new ApiError(body?.error?.code ?? 'internal', body?.error?.message ?? response.statusText);
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

export const api = {
  targets: async () => (await call('/api/targets')).json() as Promise<TargetsResponse>,
  sessions: async () => (await call('/api/sessions')).json() as Promise<SessionsResponse>,
  create: async (request: CreateSession) => (await call('/api/sessions', json('POST', request))).json() as Promise<SessionSummary>,
  end: async (id: string) => void (await call(`/api/sessions/${id}`, { method: 'DELETE' })),
  install: async (request: InstallRequest) => void (await call('/api/installs', json('POST', request))),
  connectPhone: async (phone: ConnectPhone) => (await call('/api/phones', json('POST', phone))).json() as Promise<ConnectedPhone>,
  links: async () => (await call('/api/links')).json() as Promise<LinksResponse>,
  link: async (code: string) => void (await call('/api/links', json('POST', { code }))),
  unlink: async (id: string) => void (await call(`/api/links/${id}`, { method: 'DELETE' })),
  installApp: async (id: string, file: File) => void (await call(`/api/sessions/${id}/apps?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: { 'content-type': 'application/octet-stream' } })),
  screenshot: async (id: string) => save(await call(`/api/sessions/${id}/screenshot`, { method: 'POST' })),
  saveFile: async (id: string) => save(await call(`/api/files/${id}`)),
};

async function save(response: Response): Promise<void> {
  const name = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get('content-disposition') ?? '')?.[1];
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await response.blob());
  link.download = name ? decodeURIComponent(name) : 'file';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

export function openLive(id: string): WebSocket {
  const socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/sessions/${id}/live`, ['browserharbor', `token.${token}`]);
  socket.binaryType = 'arraybuffer';
  return socket;
}
