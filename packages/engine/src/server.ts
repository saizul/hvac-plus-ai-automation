import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { Engine } from './engine.js';
import { AccessDenied, type Principal } from './security.js';
import { verifyWebhook } from './webhook.js';

export { sign, verifyWebhook } from './webhook.js';

export interface ServerOptions {
  engine: Engine;
  webhookSecret: string;
  /** Resolve a bearer token to a principal. Replace with your identity provider. */
  authenticate: (token: string | undefined) => Principal | undefined;
  maxBodyBytes?: number;
}

const read = (req: IncomingMessage, max: number) =>
  new Promise<string>((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > max) {
        reject(new Error('payload too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

/**
 * Minimal HTTP API the n8n workflows call (see docs/api/openapi.yaml).
 * POST /v1/webhooks/voice      signed intake from the voice platform (WF-02)
 * POST /v1/jobs/run            run due outbox/retry jobs (WF-12)
 * POST /v1/handoffs/:id/ack    operator acknowledgement (WF-08)
 * GET  /v1/stats               tenant counters (WF-14/16)
 * GET  /healthz                liveness (WF-15)
 */
export function createApi(o: ServerOptions): Server {
  const max = o.maxBodyBytes ?? 64 * 1024;
  return createServer(async (req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    try {
      const url = new URL(req.url ?? '/', 'http://local');
      if (req.method === 'GET' && url.pathname === '/healthz') return send(200, { ok: true });
      if (req.method === 'POST' && url.pathname === '/v1/webhooks/voice') {
        const body = await read(req, max);
        const ts = Number(req.headers['x-hvacplus-timestamp']);
        const v = verifyWebhook(o.webhookSecret, body, req.headers['x-hvacplus-signature'] as string | undefined, ts || undefined, o.engine.now());
        if (!v.ok) return send(401, { error: v.reason });
        let json: unknown;
        try {
          json = JSON.parse(body);
        } catch {
          return send(400, { error: 'invalid_json' });
        }
        const r = o.engine.ingest(json);
        if (r.status === 'invalid') return send(422, r);
        if (r.status === 'unknown_tenant') return send(404, r);
        return send(r.status === 'duplicate' ? 200 : 202, r);
      }
      const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '') || undefined;
      const p = o.authenticate(token);
      const tenant = url.searchParams.get('tenant') ?? p?.tenantId ?? '';
      if (req.method === 'POST' && url.pathname === '/v1/jobs/run') {
        if (!p || p.role === 'viewer') throw new AccessDenied('jobs:run');
        return send(200, { ran: await o.engine.runDueJobs() });
      }
      const ack = url.pathname.match(/^\/v1\/handoffs\/([\w-]+)\/ack$/);
      if (req.method === 'POST' && ack) return send(200, o.engine.ackHandoff(p, tenant, ack[1]!));
      if (req.method === 'GET' && url.pathname === '/v1/stats') {
        o.engine.listCalls(p, tenant); // authorization check
        return send(200, o.engine.stats(tenant));
      }
      return send(404, { error: 'not_found' });
    } catch (e) {
      if (e instanceof AccessDenied) return send(403, { error: e.message });
      return send(500, { error: 'internal_error' });
    }
  });
}
