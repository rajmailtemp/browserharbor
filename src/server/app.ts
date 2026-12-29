import { createReadStream, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { z, type ZodType } from 'zod';
import { ConnectPhone, CreateLink, CreateSession, InstallRequest, type ConnectedPhone, type LinksResponse, type SessionsResponse, type TargetsResponse } from '../shared/protocol.ts';
import { isLocalHost, isOwnOrigin, type Auth } from './auth.ts';
import { LiveConnections } from './live.ts';
import { UserError, type SessionProvider } from './providers/provider.ts';
import { RemoteProvider } from './providers/remote/index.ts';
import type { SessionManager } from './sessions.ts';
import type { Actor } from './store.ts';

declare module 'fastify' {
  interface FastifyRequest { actor: Actor }
}

export interface AppOptions { auth: Auth; sessions: SessionManager; providers: SessionProvider[]; maxSessions: number; webDir: string | null }

type ById = { Params: { id: string } };

const PAGE_POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export function createApp({ auth, sessions, providers, maxSessions, webDir }: AppOptions): FastifyInstance {
  // Request logging stays off: addresses and typed text must never reach a log.
  const app = fastify({ logger: false, forceCloseConnections: true });
  const live = new LiveConnections(auth, sessions);
  app.server.on('upgrade', live.upgrade);
  app.addHook('preClose', async () => live.close());

  app.decorateRequest('actor', null as unknown as Actor);
  app.addHook('onRequest', async (request, reply) => {
    reply.headers({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': PAGE_POLICY, 'cross-origin-resource-policy': 'same-origin' });
    if (!isLocalHost(request.raw)) throw new UserError(403, 'wrongHost', 'Open BrowserHarbor through 127.0.0.1 or localhost.');
    if (!request.url.startsWith('/api/')) return;
    reply.header('cache-control', 'no-store');
    if (!isOwnOrigin(request.raw)) throw new UserError(403, 'wrongOrigin', 'Requests from other websites are not allowed.');
    const actor = auth.actorForRequest(request.raw);
    if (!actor) throw new UserError(401, 'unauthorized', 'The access token is missing or wrong.');
    request.actor = actor;
  });

  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    if (error instanceof UserError) return reply.code(error.status).send({ error: { code: error.code, message: error.message } });
    if (error.statusCode && error.statusCode < 500) return reply.code(error.statusCode).send({ error: { code: 'badRequest', message: error.message } });
    console.error(error);
    return reply.code(500).send({ error: { code: 'internal', message: error.message.split('\n')[0] } });
  });
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: { code: 'notFound', message: 'Not found.' } }));
  app.addContentTypeParser('application/octet-stream', (_request, payload, done) => done(null, payload));

  app.get('/api/targets', async (): Promise<TargetsResponse> => ({
    targets: (await Promise.all(providers.map((provider) => provider.targets()))).flat(),
    installable: providers.flatMap((provider) => provider.installable?.() ?? []),
    installs: providers.flatMap((provider) => provider.installs?.() ?? []),
    waiting: (await Promise.all(providers.map((provider) => provider.waiting?.() ?? []))).flat(),
  }));

  app.post('/api/installs', async (request, reply) => {
    const wanted = body(request, InstallRequest);
    const provider = providers.find((item) => item.installable?.().some((option) => option.engine === wanted.engine));
    if (!provider) throw new UserError(400, 'notSupported', 'This is not available for download, or it is already here.');
    return reply.code(202).send(provider.install!(wanted));
  });

  app.post('/api/phones', async (request): Promise<ConnectedPhone> => {
    const phone = body(request, ConnectPhone);
    const provider = providers.find((item) => item.connectPhone);
    if (!provider) throw new UserError(400, 'notSupported', 'Phones cannot be connected here.');
    return provider.connectPhone!(phone);
  });

  const remote = providers.find((provider) => provider instanceof RemoteProvider);
  if (remote) {
    app.get('/api/links', async (): Promise<LinksResponse> => ({ linkKey: remote.linkKey, links: remote.links() }));
    app.post('/api/links', async (request, reply) => reply.code(201).send(await remote.link(body(request, CreateLink).code)));
    app.delete<ById>('/api/links/:id', async (request, reply) => {
      remote.unlink(request.params.id);
      return reply.code(204).send();
    });
  }

  app.get('/api/sessions', async (request): Promise<SessionsResponse> => ({ sessions: sessions.list(request.actor), maxSessions }));
  app.post('/api/sessions', async (request, reply) => reply.code(201).send(await sessions.create(request.actor, body(request, CreateSession))));
  app.get<ById>('/api/sessions/:id', async (request) => sessions.get(request.actor, request.params.id));
  app.delete<ById>('/api/sessions/:id', async (request, reply) => {
    await sessions.end(request.actor, request.params.id);
    return reply.code(204).send();
  });

  app.post<ById>('/api/sessions/:id/screenshot', async (request, reply) => {
    const { file, data } = await sessions.screenshot(request.actor, request.params.id);
    return reply.header('content-disposition', attachment(file.name)).type('image/png').send(data);
  });

  app.post<ById & { Querystring: { name?: string } }>('/api/sessions/:id/apps', async (request, reply) => {
    await sessions.installApp(request.actor, request.params.id, (request.query.name ?? 'app').slice(0, 200), request.body as Readable);
    return reply.code(204).send();
  });

  app.get<ById>('/api/files/:id', async (request, reply) => {
    const file = sessions.file(request.actor, request.params.id);
    // Always a download, never shown as a page: the contents come from an untrusted website.
    return reply.header('content-disposition', attachment(file.name)).header('content-length', file.size).type('application/octet-stream').send(createReadStream(file.path));
  });

  if (webDir) serveDashboard(app, webDir);
  return app;
}

const FILE_TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

/** Each dashboard file gets its own fixed address, so a request can never name another file. */
function serveDashboard(app: FastifyInstance, webDir: string): void {
  for (const entry of readdirSync(webDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    const content = readFileSync(file);
    const type = FILE_TYPES[path.extname(file)] ?? 'application/octet-stream';
    const route = `/${path.relative(webDir, file).split(path.sep).join('/')}`;
    // Built files have a new name whenever they change; the page itself must always be fresh.
    const caching = route.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    app.get(route === '/index.html' ? '/' : route, (_request, reply) => reply.type(type).header('cache-control', caching).send(content));
  }
}

function body<T>(request: FastifyRequest, schema: ZodType<T>): T {
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) throw new UserError(400, 'badRequest', z.prettifyError(parsed.error));
  return parsed.data;
}

function attachment(name: string): string {
  return `attachment; filename="${name.replace(/[^\w. -]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;
}
