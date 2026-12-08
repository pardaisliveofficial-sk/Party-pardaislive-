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
