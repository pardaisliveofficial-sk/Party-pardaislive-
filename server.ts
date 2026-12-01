import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handler, uploadReelViaServerProxy } from './backend/index.ts';
import { mountRouter } from './backend/httpRouter.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function parseAllowedOrigins(): Set<string> {
  const defaults = ['https://pardaisparty.soulverseapps.com'];
  const configured = String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter((origin) => origin && origin !== '*');
  return new Set([...defaults, ...configured]);
}

async function startServer() {
  const app = express();
  const allowedOrigins = parseAllowedOrigins();

  // Trust Railway / reverse-proxy headers (X-Forwarded-For, X-Forwarded-Proto)
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Baseline security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Strict CORS allowlist for cross-origin frontends (never wildcard on authenticated routes)
  app.use((req, res, next) => {
    const requestOrigin = req.headers.origin?.replace(/\/$/, '');
    if (requestOrigin && allowedOrigins.has(requestOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', requestOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Device-Id,X-Reel-Key');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    } else if (req.method === 'OPTIONS' && req.path.startsWith('/api/')) {
      res.status(403).json({ error: 'Origin not allowed.' });
      return;
    }
    next();
  });

  // Server-side R2 proxy for Reel video uploads (bypasses browser-to-R2 CORS completely!)
  app.post(
    '/api/reels/upload-proxy',
    express.raw({
      type: ['video/mp4', 'video/webm', 'video/quicktime', 'application/octet-stream'],
      limit: '105mb',
    }),
    async (req: Request, res: Response) => {
      try {
        const authHeader = String(req.headers.authorization || '');
        const key = String(req.headers['x-reel-key'] || req.query?.key || '').trim();
        const contentType = String(req.headers['content-type'] || 'video/mp4');
        const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const result = await uploadReelViaServerProxy({
          authorizationHeader: authHeader,
          key,
          contentType,
          buffer: bodyBuf,
        });
        res.status(200).json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not upload reel video.';
        const status = /sign in/i.test(msg) ? 401 : /invalid|choose|must be/i.test(msg) ? 400 : 500;
        res.status(status).json({ error: msg });
      }
    },
  );

  app.use(express.json({ limit: '20mb' }));
  app.use(express.urlencoded({ extended: true, limit: '20mb' }));

  // Railway & uptime healthcheck endpoint
  app.get('/health', (_req, res) => {
    res.status(200).json({
      ok: true,
      status: 'ok',
      service: 'pardais-party',
      uptime: Math.round(process.uptime()),
    });
  });

  // Mount backend API routes
  mountRouter(app, handler);

  // Return JSON 404 for unknown API endpoints instead of HTML fallback
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  if (isProduction) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        maxAge: '7d',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    // Keep Vite CSS/module helpers intact while disabling HMR WebSocket connections
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const safeCode = result.code
          .replace(
            /transport\.connect\s*\(\s*createHMRHandler\s*\(\s*handleMessage\s*\)\s*\)\s*;?/g,
            '/* HMR WebSocket disabled */'
          )
          .replace(
            /throw\s+new\s+SendBeforeConnectError\s*\([^)]*\)/g,
            'return'
          );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.status(200).send(safeCode);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  }

  // Safe Express error handler (handles malformed JSON without leaking stack traces)
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload is too large.' });
      return;
    }
    console.error('[Server Error]:', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Pardais Party server listening on http://0.0.0.0:${PORT} (${isProduction ? 'production' : 'development'})`);
  });

  // Graceful shutdown for Railway zero-downtime deploys
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down Pardais Party server gracefully...`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => {
      console.error('Forced server exit after shutdown timeout.');
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
