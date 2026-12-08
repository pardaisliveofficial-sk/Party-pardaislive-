import type { Express, Request, Response } from 'express';

export interface RouteContext {
  body: any;
  rawBody?: Buffer;
  params: Record<string, string>;
  query: Record<string, any>;
  headers: Record<string, string | string[] | undefined>;
  event: {
    headers: Record<string, string | string[] | undefined>;
    path: string;
    method: string;
  };
}

export interface RouteResponse {
  statusCode: number;
  headers?: Record<string, string>;
  body: any;
  isJson?: boolean;
}

export type RouteHandler = (ctx: RouteContext) => Promise<RouteResponse> | RouteResponse;
export type RouteMap = Record<string, RouteHandler[]>;

export interface AppRouter {
  routes: RouteMap;
}

export function json(body: any, statusCode = 200, extraHeaders?: Record<string, string>): RouteResponse {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', ...(extraHeaders || {}) },
    body,
    isJson: true,
  };
}

export function error(message: string, statusCode = 500): RouteResponse {
  const effectiveStatus = statusCode === 500 && message === 'Sign in is required.' ? 401 : statusCode;
  return {
    statusCode: effectiveStatus,
    headers: { 'Content-Type': 'application/json' },
    body: { error: message, message },
    isJson: true,
  };
}

export const secrets = {
  async readSecret(name: string): Promise<string> {
    const value = process.env[name];
    if (!value || !value.trim()) {
      throw new Error(`Missing required server environment variable: ${name}`);
    }
    return value;
  },
  async listSecretNames(): Promise<string[]> {
    return Object.keys(process.env).filter((key) => {
      const value = process.env[key];
      return typeof value === 'string' && value.trim().length > 0;
    });
  },
};

export const ws = {
  async send(_connectionIds: string[], _payload: unknown): Promise<void> {
    // Clients synchronize live room updates over HTTP polling on Railway/Node.
  },
};

export function router(routes: RouteMap): AppRouter {
  return { routes };
}

interface RateLimitPolicy {
  maxRequests: number;
  windowMs: number;
  bucket: string;
}

const rateLimitStore = new Map<string, number[]>();
let rateLimitPruneCounter = 0;

export function resolveRateLimitPolicy(method: string, routePath: string): RateLimitPolicy | null {
  const m = method.toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return null;

  if (routePath.startsWith('/api/auth/email/') || routePath.startsWith('/api/auth/session')) {
    return { bucket: 'auth', maxRequests: 20, windowMs: 60_000 };
  }
  if (
    routePath === '/api/wallet/withdraw' ||
    routePath === '/api/wallet/convert' ||
    routePath === '/api/payments/safepay/create' ||
    routePath === '/api/store/buy'
  ) {
    return { bucket: 'finance', maxRequests: 25, windowMs: 60_000 };
  }
  if (routePath === '/api/party/room/gift' || routePath === '/api/live/gift') {
    return { bucket: 'gifts', maxRequests: 45, windowMs: 60_000 };
  }
  if (
    routePath.includes('/upload-url') ||
    routePath === '/api/stories/create' ||
    routePath === '/api/reels/publish'
  ) {
    return { bucket: 'uploads', maxRequests: 25, windowMs: 60_000 };
  }
  if (routePath.endsWith('/report')) {
    return { bucket: 'reports', maxRequests: 15, windowMs: 60_000 };
  }
  // Exclude high-frequency heartbeats & double-tap (which has its own specialized 5s limiter)
  if (
    routePath.includes('/heartbeat') ||
    routePath.includes('/ping') ||
    routePath.includes('/typing') ||
    routePath.includes('/double-tap') ||
    routePath.includes('/presence')
  ) {
    return null;
  }
  return { bucket: 'write', maxRequests: 180, windowMs: 60_000 };
}

export function checkSlidingWindowRateLimit(
  clientKey: string,
  policy: RateLimitPolicy,
  nowMs: number = Date.now(),
): { allowed: boolean; retryAfterSec: number; remaining: number } {
  const key = `${policy.bucket}:${clientKey}`;
  const cutoff = nowMs - policy.windowMs;
  const recent = (rateLimitStore.get(key) || []).filter((ts) => ts > cutoff);

  if (recent.length >= policy.maxRequests) {
    const oldest = recent[0] || nowMs;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + policy.windowMs - nowMs) / 1000));
    rateLimitStore.set(key, recent);
    return { allowed: false, retryAfterSec, remaining: 0 };
  }

  recent.push(nowMs);
  rateLimitStore.set(key, recent);

  rateLimitPruneCounter += 1;
  if (rateLimitPruneCounter % 250 === 0 || rateLimitStore.size > 8000) {
    for (const [k, timestamps] of rateLimitStore.entries()) {
      const kept = timestamps.filter((ts) => ts > cutoff);
      if (kept.length === 0) rateLimitStore.delete(k);
      else rateLimitStore.set(k, kept);
    }
  }

  return {
    allowed: true,
    retryAfterSec: 0,
    remaining: Math.max(0, policy.maxRequests - recent.length),
  };
}

function resolveClientRateLimitKey(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const firstIp = (Array.isArray(forwarded) ? forwarded[0] : forwarded || '')
    .split(',')[0]
    .trim();
  const ip = firstIp || req.ip || req.socket?.remoteAddress || 'unknown';
  const deviceId = String(req.headers['x-device-id'] || '').trim().slice(0, 48);
  return deviceId ? `${ip}:${deviceId}` : ip;
}

export function mountRouter(app: Express, appRouter: AppRouter): void {
  const isProduction = process.env.NODE_ENV === 'production';

  for (const [routeKey, handlers] of Object.entries(appRouter.routes)) {
    const spaceIdx = routeKey.indexOf(' ');
    if (spaceIdx === -1) continue;
    const method = routeKey.slice(0, spaceIdx).trim().toLowerCase();
    const routePath = routeKey.slice(spaceIdx + 1).trim();

    const registrar = (app as any)[method];
    if (typeof registrar !== 'function') continue;

    registrar.call(app, routePath, async (req: Request, res: Response) => {
      const ratePolicy = resolveRateLimitPolicy(method, routePath);
      if (ratePolicy) {
        const rateCheck = checkSlidingWindowRateLimit(resolveClientRateLimitKey(req), ratePolicy);
        if (!rateCheck.allowed) {
          res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
          res.status(429).json({
            error: `Too many requests. Please wait ${rateCheck.retryAfterSec} seconds and try again.`,
            message: `Too many requests. Please wait ${rateCheck.retryAfterSec} seconds and try again.`,
          });
          return;
        }
      }

      const ctx: RouteContext = {
        body: req.body ?? {},
        rawBody: Buffer.isBuffer((req as any).rawBody) ? (req as any).rawBody : undefined,
        params: req.params as Record<string, string>,
        query: req.query as Record<string, any>,
        headers: req.headers,
        event: {
          headers: req.headers,
          path: req.path,
          method: req.method,
        },
      };

      try {
        let result: RouteResponse | undefined;
        for (const fn of handlers) {
          result = await fn(ctx);
        }

        if (!result) {
          res.status(204).end();
          return;
        }

        if (result.headers) {
          for (const [headerName, headerValue] of Object.entries(result.headers)) {
            res.setHeader(headerName, headerValue);
          }
        }

        const statusCode = result.statusCode || 200;
        if (result.isJson) {
          res.status(statusCode).json(result.body);
        } else {
          res.status(statusCode).send(result.body ?? '');
        }
      } catch (err) {
        console.error(`[API Error] ${req.method} ${req.path}:`, err);
        const rawMessage = err instanceof Error ? err.message : 'Internal server error.';
        const isSafeOperationalMessage =
          rawMessage.startsWith('Missing required server environment variable:') ||
          rawMessage === 'Sign in is required.';
        const safeMessage =
          isProduction && !isSafeOperationalMessage ? 'Internal server error.' : rawMessage;
        const statusCode = rawMessage === 'Sign in is required.' ? 401 : 500;
        res.status(statusCode).json({ error: safeMessage, message: safeMessage });
      }
    });
  }
}
