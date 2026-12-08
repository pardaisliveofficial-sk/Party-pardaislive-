import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  handler,
  uploadReelViaServerProxy,
  uploadGiftMediaAsAdmin,
  fetchGiftMediaByParam,
  uploadEntryEffectMediaAsAdmin,
  fetchEntryEffectMediaByParam,
  uploadFunnySoundAudioAsAdmin,
  fetchFunnySoundAudioByParam,
  uploadChatMediaViaServerProxy,
  fetchChatMediaById,
  verifyRealtimeAuthToken,
  isBackendInFallbackMode,
  agoraCredentials,
  warmupPersistenceOnStartup,
  flushPersistenceBeforeShutdown,
} from './backend/index.ts';
import { mountRouter } from './backend/httpRouter.ts';
import { attachRealtimeWebSocketServer, closeRealtimeWebSocketServer } from './backend/realtimeHub.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';
const isRailwayRuntime = Boolean(
  process.env.RAILWAY_PROJECT_ID ||
  process.env.RAILWAY_ENVIRONMENT ||
  process.env.RAILWAY_PUBLIC_DOMAIN ||
  process.env.RAILWAY_SERVICE_ID
);
const PREVIEW_UPSTREAM_API_BASE = String(
  process.env.PREVIEW_UPSTREAM_API_BASE || 'https://api.pardaisparty.soulverseapps.com'
).trim().replace(/\/$/, '');

async function shouldBridgeToRailwayPreview(req: Request): Promise<boolean> {
  if (isRailwayRuntime) return false;
  if (process.env.DISABLE_PREVIEW_RAILWAY_BRIDGE === 'true') return false;
  if (!PREVIEW_UPSTREAM_API_BASE) return false;
  if (req.headers['x-pardais-preview-proxy'] === '1') return false;
  const host = String(req.headers.host || '').toLowerCase();
  if (host.includes('pardaisparty.soulverseapps.com') || host.includes('railway.app')) return false;
  const reqPath = String(req.originalUrl || req.url || '').split('?')[0];
  if (reqPath === '/api/_healthcheck' || reqPath === '/api/public/runtime-config') return false;
  return isBackendInFallbackMode();
}

const AGORA_HEX_ID_RE = /^[0-9a-fA-F]{32}$/;

async function enrichBridgedAgoraPayload(payload: any, reqPath: string): Promise<boolean> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;

  const isAudienceRoute =
    reqPath.includes('/api/live/join') ||
    (reqPath.includes('/api/live/token') && payload.role === 'audience');
  const role: 'audience' | 'publisher' = isAudienceRoute ? 'audience' : 'publisher';

  const patchTarget = async (target: any): Promise<boolean> => {
    if (!target || typeof target !== 'object') return false;
    if (typeof target.channel !== 'string' || !target.channel.trim()) return false;
    if (!('appId' in target) && !('token' in target)) return false;

    const channel = String(target.channel || '').trim();
    const rawAppId = typeof target.appId === 'string' ? target.appId.trim() : '';
    const rawToken = typeof target.token === 'string' ? target.token.trim() : '';
    const numericUid = Number(target.uid);
    const uid = Number.isFinite(numericUid) && numericUid > 0 ? numericUid : 0;

    let mutated = false;
    if (target.channel !== channel) {
      target.channel = channel;
      mutated = true;
    }
    if (typeof target.appId === 'string' && target.appId !== rawAppId) {
      target.appId = rawAppId;
      mutated = true;
    }
    if (typeof target.token === 'string' && target.token !== rawToken) {
      target.token = rawToken;
      mutated = true;
    }

    try {
      const localRtc = await agoraCredentials(channel, uid, role);
      const localAppId = typeof localRtc?.appId === 'string' ? localRtc.appId.trim() : '';
      const localToken = typeof localRtc?.token === 'string' ? localRtc.token.trim() : '';

      if (AGORA_HEX_ID_RE.test(localAppId)) {
        const upstreamAppIdValid = AGORA_HEX_ID_RE.test(rawAppId);
        // If upstream App ID is missing/malformed, or shares the same App ID with a missing/broken token,
        // repair directly in-place with the clean locally signed token.
        if (!upstreamAppIdValid || (localAppId === rawAppId && !rawToken && localToken)) {
          target.appId = localAppId;
          target.token = localToken || null;
          if (!uid && localRtc.uid) target.uid = localRtc.uid;
          mutated = true;
        } else if (localAppId !== rawAppId || (localToken && localToken !== rawToken)) {
          // Preserve Railway's primary credentials for cross-client compatibility, while attaching
          // verified local preview Agora credentials as an automatic zero-latency fallback if Railway's
          // Agora gateway rejects the preview origin or project key.
          target.fallbackRtc = {
            appId: localAppId,
            channel,
            token: localToken || null,
            uid: uid || localRtc.uid || 0,
          };
          mutated = true;
        }
      }
    } catch {
      // Local AGORA_APP_ID / AGORA_APP_CERTIFICATE not set; keep sanitized Railway payload
    }

    return mutated;
  };

  let changed = await patchTarget(payload);
  if (payload.rtc && typeof payload.rtc === 'object') {
    const nestedChanged = await patchTarget(payload.rtc);
    changed = changed || nestedChanged;
  }
  return changed;
}

function parseAllowedOrigins(): Set<string> {
  const defaults = [
    'https://pardaisparty.soulverseapps.com',
    'https://localhost',
    'capacitor://localhost',
  ];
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

  // Baseline security & media permission headers
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Permissions-Policy', 'microphone=*, camera=*, autoplay=*');
    if (isProduction && (req.secure || req.headers['x-forwarded-proto'] === 'https')) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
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
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Device-Id,X-Requested-With,X-Reel-Key,X-Gift-Kind,X-Gift-Filename,X-Entry-Kind,X-Entry-Filename,X-Sound-Filename,X-Chat-Kind,X-Chat-Filename');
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
        const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (await shouldBridgeToRailwayPreview(req)) {
          const upstreamHeaders: Record<string, string> = {
            'x-pardais-preview-proxy': '1',
            'content-type': String(req.headers['content-type'] || 'video/mp4'),
          };
          for (const h of ['authorization', 'x-device-id', 'x-reel-key']) {
            const val = req.headers[h];
            if (typeof val === 'string' && val.trim()) upstreamHeaders[h] = val;
          }
          const upstream = await fetch(`${PREVIEW_UPSTREAM_API_BASE}${req.originalUrl}`, {
            method: 'POST',
            headers: upstreamHeaders,
            body: new Uint8Array(bodyBuf),
            signal: AbortSignal.timeout(60000),
          });
          const respBuf = Buffer.from(await upstream.arrayBuffer());
          const ct = upstream.headers.get('content-type');
          if (ct) res.setHeader('Content-Type', ct);
          res.setHeader('X-Pardais-Data-Source', 'railway-live');
          res.setHeader('Content-Length', String(respBuf.length));
          res.status(upstream.status).end(respBuf);
          return;
        }
        const authHeader = String(req.headers.authorization || '');
        const key = String(req.headers['x-reel-key'] || req.query?.key || '').trim();
        const contentType = String(req.headers['content-type'] || 'video/mp4');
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

  // Super Admin raw binary upload for Gift PNG thumbnails and SVGA / WebM animations
  app.post(
    '/api/super-admin/gifts/upload-media',
    express.raw({
      type: ['image/png', 'image/webp', 'image/jpeg', 'video/webm', 'application/octet-stream', '*/*'],
      limit: '22mb',
    }),
    async (req: Request, res: Response) => {
      try {
        const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (await shouldBridgeToRailwayPreview(req)) {
          const upstreamHeaders: Record<string, string> = {
            'x-pardais-preview-proxy': '1',
            'content-type': String(req.headers['content-type'] || 'application/octet-stream'),
          };
          for (const h of ['authorization', 'x-device-id', 'x-gift-kind', 'x-gift-filename']) {
            const val = req.headers[h];
            if (typeof val === 'string' && val.trim()) upstreamHeaders[h] = val;
          }
          const upstream = await fetch(`${PREVIEW_UPSTREAM_API_BASE}${req.originalUrl}`, {
            method: 'POST',
            headers: upstreamHeaders,
            body: new Uint8Array(bodyBuf),
            signal: AbortSignal.timeout(45000),
          });
          const respBuf = Buffer.from(await upstream.arrayBuffer());
          const ct = upstream.headers.get('content-type');
          if (ct) res.setHeader('Content-Type', ct);
          res.setHeader('X-Pardais-Data-Source', 'railway-live');
          res.setHeader('Content-Length', String(respBuf.length));
          res.status(upstream.status).end(respBuf);
          return;
        }
        const authHeader = String(req.headers.authorization || '');
        const kind = String(req.headers['x-gift-kind'] || req.query?.kind || 'animation').trim();
        const rawFileName = String(req.headers['x-gift-filename'] || req.query?.filename || '').trim();
        let fileName = rawFileName;
        try { fileName = decodeURIComponent(rawFileName); } catch { /* ignore */ }
        const contentType = String(req.headers['content-type'] || 'application/octet-stream');
        const result = await uploadGiftMediaAsAdmin({
          authorizationHeader: authHeader,
          kind,
          fileName,
          contentType,
          buffer: bodyBuf,
        });
        res.status(200).json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not upload gift media.';
        const status = /sign in/i.test(msg) ? 401 : /super admin/i.test(msg) ? 403 : /must be|empty|too large/i.test(msg) ? 400 : 500;
        res.status(status).json({ error: msg });
      }
    },
  );

  // Public streaming endpoint for Gift PNG thumbnails and SVGA / WebM animations (with Range support)
  app.get('/api/gifts/media/:mediaId', async (req: Request, res: Response) => {
    try {
      if (await shouldBridgeToRailwayPreview(req)) {
        const upstreamHeaders: Record<string, string> = { 'x-pardais-preview-proxy': '1' };
        if (typeof req.headers.range === 'string' && req.headers.range) {
          upstreamHeaders.range = req.headers.range;
        }
        const upstream = await fetch(`${PREVIEW_UPSTREAM_API_BASE}${req.originalUrl}`, {
          method: 'GET',
          headers: upstreamHeaders,
          signal: AbortSignal.timeout(15000),
        });
        if (upstream.ok || upstream.status === 206) {
          const buf = Buffer.from(await upstream.arrayBuffer());
          const ct = upstream.headers.get('content-type');
          const cr = upstream.headers.get('content-range');
          const cc = upstream.headers.get('cache-control');
          if (ct) res.setHeader('Content-Type', ct);
          if (cr) res.setHeader('Content-Range', cr);
          if (cc) res.setHeader('Cache-Control', cc);
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader('Content-Length', String(buf.length));
          res.status(upstream.status).end(buf);
          return;
        }
      }
      const media = await fetchGiftMediaByParam(String(req.params.mediaId || ''));
      if (!media) {
        res.status(404).json({ error: 'Gift media not found.' });
        return;
      }
      const total = media.buffer.length;
      res.setHeader('Content-Type', media.contentType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Access-Control-Allow-Origin', '*');

      const rangeHeader = String(req.headers.range || '');
      if (rangeHeader && rangeHeader.startsWith('bytes=')) {
        const [startStr, endStr] = rangeHeader.replace(/^bytes=/, '').split('-');
        const start = startStr ? Math.max(0, parseInt(startStr, 10)) : 0;
        const end = endStr ? Math.min(total - 1, parseInt(endStr, 10)) : total - 1;
        if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
          res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
          return;
        }
        const chunk = media.buffer.subarray(start, end + 1);
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(chunk.length));
        res.end(chunk);
        return;
      }

      res.status(200);
      res.setHeader('Content-Length', String(total));
      res.end(media.buffer);
    } catch (err) {
      console.error('[GiftMedia GET error]:', err);
      res.status(500).json({ error: 'Could not load gift media.' });
    }
  });

  // Super Admin raw binary upload for Entry Effect thumbnails (PNG/WebP/JPG) and animations (WebM / SVGA / PNG)
  app.post(
    '/api/super-admin/entry-effects/upload-media',
    express.raw({
      type: ['image/png', 'image/webp', 'image/jpeg', 'video/webm', 'application/octet-stream', '*/*'],
      limit: '22mb',
    }),
    async (req: Request, res: Response) => {
      try {
        const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (await shouldBridgeToRailwayPreview(req)) {
          const upstreamHeaders: Record<string, string> = {
            'x-pardais-preview-proxy': '1',
            'content-type': String(req.headers['content-type'] || 'application/octet-stream'),
          };
          for (const h of ['authorization', 'x-device-id', 'x-entry-kind', 'x-entry-filename']) {
            const val = req.headers[h];
            if (typeof val === 'string' && val.trim()) upstreamHeaders[h] = val;
          }
          const upstream = await fetch(`${PREVIEW_UPSTREAM_API_BASE}${req.originalUrl}`, {
            method: 'POST',
            headers: upstreamHeaders,
            body: new Uint8Array(bodyBuf),
            signal: AbortSignal.timeout(45000),
          });
          if (upstream.status !== 404) {
            const respBuf = Buffer.from(await upstream.arrayBuffer());
            const ct = upstream.headers.get('content-type');
            if (ct) res.setHeader('Content-Type', ct);
            res.setHeader('X-Pardais-Data-Source', 'railway-live');
            res.setHeader('Content-Length', String(respBuf.length));
            res.status(upstream.status).end(respBuf);
            return;
          }
        }
        const authHeader = String(req.headers.authorization || '');
        const kind = String(req.headers['x-entry-kind'] || req.query?.kind || 'animation').trim();
        const rawFileName = String(req.headers['x-entry-filename'] || req.query?.filename || '').trim();
        let fileName = rawFileName;
        try { fileName = decodeURIComponent(rawFileName); } catch { /* ignore */ }
        const contentType = String(req.headers['content-type'] || 'application/octet-stream');
        const result = await uploadEntryEffectMediaAsAdmin({
          authorizationHeader: authHeader,
          kind,
          fileName,
          contentType,
          buffer: bodyBuf,
        });
        res.status(200).json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not upload entry effect media.';
        const status = /sign in/i.test(msg) ? 401 : /super admin/i.test(msg) ? 403 : /must be|empty|too large/i.test(msg) ? 400 : 500;
        res.status(status).json({ error: msg });
      }
    },
  );

  // Public streaming endpoint for Entry Effect thumbnails and WebM / SVGA / PNG animations (with Range support)
  app.get('/api/entry-effects/media/:mediaId', async (req: Request, res: Response) => {
    try {
      if (await shouldBridgeToRailwayPreview(req)) {
        const upstreamHeaders: Record<string, string> = { 'x-pardais-preview-proxy': '1' };
        if (typeof req.headers.range === 'string' && req.headers.range) {
          upstreamHeaders.range = req.headers.range;
        }
        const upstream = await fetch(`${PREVIEW_UPSTREAM_API_BASE}${req.originalUrl}`, {
          method: 'GET',
          headers: upstreamHeaders,
          signal: AbortSignal.timeout(15000),
        });
        if (upstream.ok || upstream.status === 206) {
          const buf = Buffer.from(await upstream.arrayBuffer());
          const ct = upstream.headers.get('content-type');
          const cr = upstream.headers.get('content-range');
          const cc = upstream.headers.get('cache-control');
          if (ct) res.setHeader('Content-Type', ct);
          if (cr) res.setHeader('Content-Range', cr);
          if (cc) res.setHeader('Cache-Control', cc);
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader('Content-Length', String(buf.length));
          res.status(upstream.status).end(buf);
          return;
        }
      }
      const media = await fetchEntryEffectMediaByParam(String(req.params.mediaId || ''));
      if (!media) {
        res.status(404).json({ error: 'Entry effect media not found.' });
        return;
      }
      const total = media.buffer.length;
      res.setHeader('Content-Type', media.contentType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Access-Control-Allow-Origin', '*');

      const rangeHeader = String(req.headers.range || '');
      if (rangeHeader && rangeHeader.startsWith('bytes=')) {
        const [startStr, endStr] = rangeHeader.replace(/^bytes=/, '').split('-');
        const start = startStr ? Math.max(0, parseInt(startStr, 10)) : 0;
        const end = endStr ? Math.min(total - 1, parseInt(endStr, 10)) : total - 1;
        if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
          res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
          return;
        }
        const chunk = media.buffer.subarray(start, end + 1);
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(chunk.length));
        res.end(chunk);
        return;
      }

      res.status(200);
      res.setHeader('Content-Length', String(total));
      res.end(media.buffer);
    } catch (err) {
      console.error('[EntryEffectMedia GET error]:', err);
      res.status(500).json({ error: 'Could not load entry effect media.' });
    }
  });

  // Super Admin raw binary upload for Funny Sound Reactions (MP3 / WAV / OGG / WebM / M4A up to 8 MB)
  app.post(
    '/api/super-admin/funny-sounds/upload-audio',
    express.raw({
      type: ['audio/*', 'video/webm', 'application/octet-stream', '*/*'],
      limit: '8mb',
    }),
    async (req: Request, res: Response) => {
      try {
        const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (await shouldBridgeToRailwayPreview(req)) {
          const upstreamHeaders: Record<string, string> = {
            'x-pardais-preview-proxy': '1',
            'content-type': String(req.headers['content-type'] || 'audio/mpeg'),
          };
          for (const h of ['authorization', 'x-device-id', 'x-sound-filename']) {
            const val = req.headers[h];
            if (typeof val === 'string' && val.trim()) upstreamHeaders[h] = val;
          }
          const upstream = await fetch(`${PREVIEW_UPSTREAM_API_BASE}${req.originalUrl}`, {
            method: 'POST',
            headers: upstreamHeaders,
            body: new Uint8Array(bodyBuf),
            signal: AbortSignal.timeout(35000),
          });
          if (upstream.status !== 404) {
            const respBuf = Buffer.from(await upstream.arrayBuffer());
            const ct = upstream.headers.get('content-type');
            if (ct) res.setHeader('Content-Type', ct);
            res.setHeader('X-Pardais-Data-Source', 'railway-live');
            res.setHeader('Content-Length', String(respBuf.length));
            res.status(upstream.status).end(respBuf);
            return;
          }
        }
        const authHeader = String(req.headers.authorization || '');
        const rawFileName = String(req.headers['x-sound-filename'] || req.query?.filename || '').trim();
        let fileName = rawFileName;
        try { fileName = decodeURIComponent(rawFileName); } catch { /* ignore */ }
        const contentType = String(req.headers['content-type'] || 'audio/mpeg');
        const result = await uploadFunnySoundAudioAsAdmin({
          authorizationHeader: authHeader,
          fileName,
          contentType,
          buffer: bodyBuf,
        });
        res.status(200).json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not upload funny sound audio.';
        const status = /sign in/i.test(msg) ? 401 : /super admin/i.test(msg) ? 403 : /must be|empty|too large|smaller/i.test(msg) ? 400 : 500;
        res.status(status).json({ error: msg });
      }
    },
  );

  // Public streaming endpoint for Funny Sound Reaction audio files (with Range support)
  app.get('/api/funny-sounds/media/:mediaId', async (req: Request, res: Response) => {
    try {
      if (await shouldBridgeToRailwayPreview(req)) {
        const upstreamHeaders: Record<string, string> = { 'x-pardais-preview-proxy': '1' };
        if (typeof req.headers.range === 'string' && req.headers.range) {
          upstreamHeaders.range = req.headers.range;
        }
        const upstream = await fetch(`${PREVIEW_UPSTREAM_API_BASE}${req.originalUrl}`, {
          method: 'GET',
          headers: upstreamHeaders,
          signal: AbortSignal.timeout(15000),
        });
        if (upstream.ok || upstream.status === 206) {
          const buf = Buffer.from(await upstream.arrayBuffer());
          const ct = upstream.headers.get('content-type');
          const cr = upstream.headers.get('content-range');
          const cc = upstream.headers.get('cache-control');
          if (ct) res.setHeader('Content-Type', ct);
          if (cr) res.setHeader('Content-Range', cr);
          if (cc) res.setHeader('Cache-Control', cc);
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader('Content-Length', String(buf.length));
          res.status(upstream.status).end(buf);
          return;
        }
      }
      const media = await fetchFunnySoundAudioByParam(String(req.params.mediaId || ''));
      if (!media) {
        res.status(404).json({ error: 'Funny sound audio not found.' });
        return;
      }
      const total = media.buffer.length;
      res.setHeader('Content-Type', media.contentType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Access-Control-Allow-Origin', '*');

      const rangeHeader = String(req.headers.range || '');
      if (rangeHeader && rangeHeader.startsWith('bytes=')) {
        const [startStr, endStr] = rangeHeader.replace(/^bytes=/, '').split('-');
        const start = startStr ? Math.max(0, parseInt(startStr, 10)) : 0;
        const end = endStr ? Math.min(total - 1, parseInt(endStr, 10)) : total - 1;
        if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
          res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
          return;
        }
        const chunk = media.buffer.subarray(start, end + 1);
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(chunk.length));
        res.end(chunk);
        return;
      }

      res.status(200);
      res.setHeader('Content-Length', String(total));
      res.end(media.buffer);
    } catch (err) {
      console.error('[FunnySoundMedia GET error]:', err);
      res.status(500).json({ error: 'Could not load funny sound audio.' });
    }
  });

  // Raw binary upload for Chat media (photos, voice notes, and videos up to 50 MB)
  app.post(
    '/api/chat/upload-binary',
    express.raw({
      type: [
        'image/*',
        'audio/*',
        'video/*',
        'application/octet-stream',
        '*/*',
      ],
      limit: '52mb',
    }),
    async (req: Request, res: Response) => {
      try {
        const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (await shouldBridgeToRailwayPreview(req)) {
          const upstreamHeaders: Record<string, string> = {
            'x-pardais-preview-proxy': '1',
            'content-type': String(req.headers['content-type'] || 'application/octet-stream'),
          };
          for (const h of ['authorization', 'x-device-id', 'x-chat-kind', 'x-chat-filename']) {
            const val = req.headers[h];
            if (typeof val === 'string' && val.trim()) upstreamHeaders[h] = val;
          }
          const upstream = await fetch(`${PREVIEW_UPSTREAM_API_BASE}${req.originalUrl}`, {
            method: 'POST',
            headers: upstreamHeaders,
            body: new Uint8Array(bodyBuf),
            signal: AbortSignal.timeout(60000),
          });
          if (!(upstream.status === 404)) {
            const respBuf = Buffer.from(await upstream.arrayBuffer());
            const ct = upstream.headers.get('content-type');
            if (ct) res.setHeader('Content-Type', ct);
            res.setHeader('X-Pardais-Data-Source', 'railway-live');
            res.setHeader('Content-Length', String(respBuf.length));
            res.status(upstream.status).end(respBuf);
            return;
          }
        }
        const authHeader = String(req.headers.authorization || '');
        const kind = String(req.headers['x-chat-kind'] || req.query?.kind || 'video').trim();
        const rawFileName = String(req.headers['x-chat-filename'] || req.query?.filename || '').trim();
        let fileName = rawFileName;
        try { fileName = decodeURIComponent(rawFileName); } catch { /* ignore */ }
        const contentType = String(req.headers['content-type'] || 'application/octet-stream');
        const result = await uploadChatMediaViaServerProxy({
          authorizationHeader: authHeader,
          kind,
          fileName,
          contentType,
          buffer: bodyBuf,
        });
        res.status(200).json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not upload chat media.';
        const status = /sign in/i.test(msg) ? 401 : /choose|must be|invalid|unsupported/i.test(msg) ? 400 : 500;
        res.status(status).json({ error: msg });
      }
    },
  );

  // Streaming endpoint for Chat photos, voice notes & videos (full HTTP 206 Range support for iOS Safari & Android)
  app.get('/api/chat/media/:mediaId', async (req: Request, res: Response) => {
    try {
      if (await shouldBridgeToRailwayPreview(req)) {
        const upstreamHeaders: Record<string, string> = { 'x-pardais-preview-proxy': '1' };
        if (typeof req.headers.range === 'string' && req.headers.range) {
          upstreamHeaders.range = req.headers.range;
        }
        const upstream = await fetch(`${PREVIEW_UPSTREAM_API_BASE}${req.originalUrl}`, {
          method: 'GET',
          headers: upstreamHeaders,
          signal: AbortSignal.timeout(20000),
        });
        if (upstream.ok || upstream.status === 206) {
          const buf = Buffer.from(await upstream.arrayBuffer());
          const ct = upstream.headers.get('content-type');
          const cr = upstream.headers.get('content-range');
          const cc = upstream.headers.get('cache-control');
          if (ct) res.setHeader('Content-Type', ct);
          if (cr) res.setHeader('Content-Range', cr);
          if (cc) res.setHeader('Cache-Control', cc);
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
          res.setHeader('Content-Length', String(buf.length));
          res.status(upstream.status).end(buf);
          return;
        }
      }
      const media = await fetchChatMediaById(String(req.params.mediaId || ''));
      if (!media) {
        res.status(404).json({ error: 'Chat media not found.' });
        return;
      }
      const total = media.buffer.length;
      res.setHeader('Content-Type', media.contentType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Access-Control-Allow-Origin', '*');

      const rangeHeader = String(req.headers.range || '');
      if (rangeHeader && rangeHeader.startsWith('bytes=')) {
        const [startStr, endStr] = rangeHeader.replace(/^bytes=/, '').split('-');
        const start = startStr ? Math.max(0, parseInt(startStr, 10)) : 0;
        const end = endStr ? Math.min(total - 1, parseInt(endStr, 10)) : total - 1;
        if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
          res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
          return;
        }
        const chunk = media.buffer.subarray(start, end + 1);
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(chunk.length));
        res.end(chunk);
        return;
      }

      res.status(200);
      res.setHeader('Content-Length', String(total));
      res.end(media.buffer);
    } catch (err) {
      console.error('[ChatMedia GET error]:', err);
      res.status(500).json({ error: 'Could not load chat media.' });
    }
  });

  app.use(
    express.json({
      limit: '20mb',
      verify: (req: any, _res, buf) => {
        if (buf && buf.length > 0) {
          req.rawBody = Buffer.from(buf);
        }
      },
    }),
  );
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

  // In local AI Studio preview without gen-lang-client-0468444352 Admin credentials,
  // bridge /api requests to the live Railway backend so preview shows the exact live Railway data.
  // Automatically falls back to local routes when testing newly added endpoints not yet deployed on Railway.
  app.use('/api', async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!(await shouldBridgeToRailwayPreview(req))) {
        next();
        return;
      }

      const targetUrl = `${PREVIEW_UPSTREAM_API_BASE}${req.originalUrl}`;
      const forwardHeaders: Record<string, string> = {
        'x-pardais-preview-proxy': '1',
      };
      for (const headerName of ['authorization', 'cookie', 'x-device-id', 'x-requested-with', 'content-type', 'accept', 'range']) {
        const val = req.headers[headerName];
        if (typeof val === 'string' && val.trim()) {
          forwardHeaders[headerName] = val;
        }
      }

      const method = String(req.method || 'GET').toUpperCase();
      let requestBody: BodyInit | undefined;
      if (method !== 'GET' && method !== 'HEAD') {
        const rawBody = (req as any).rawBody;
        if (Buffer.isBuffer(rawBody) && rawBody.length > 0) {
          requestBody = new Uint8Array(rawBody);
        } else if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
          requestBody = JSON.stringify(req.body);
          if (!forwardHeaders['content-type']) {
            forwardHeaders['content-type'] = 'application/json';
          }
        }
      }

      let upstream: globalThis.Response | undefined;
      let lastBridgeErr: unknown;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          upstream = await fetch(targetUrl, {
            method,
            headers: forwardHeaders,
            body: requestBody,
            signal: AbortSignal.timeout(28000),
          });
          lastBridgeErr = undefined;
          break;
        } catch (err) {
          lastBridgeErr = err;
          if (attempt < 2) {
            await new Promise((resolve) => setTimeout(resolve, 450));
          }
        }
      }
      if (!upstream) {
        throw lastBridgeErr ?? new Error('Could not reach live Railway backend.');
      }

      const responseBuf = Buffer.from(await upstream.arrayBuffer());
      if (upstream.status === 404) {
        const previewText = responseBuf.toString('utf8', 0, Math.min(responseBuf.length, 300));
        if (previewText.includes('API route not found') || previewText.includes(`Cannot ${method}`)) {
          next();
          return;
        }
      }

      let outBuf = responseBuf;
      const contentType = upstream.headers.get('content-type');
      const reqPathOnly = String(req.originalUrl || req.url || '').split('?')[0];
      if (
        upstream.ok &&
        contentType &&
        contentType.toLowerCase().includes('application/json') &&
        (reqPathOnly.startsWith('/api/party/room/join') ||
          reqPathOnly.startsWith('/api/live/') ||
          reqPathOnly.startsWith('/api/chat/call/'))
      ) {
        try {
          const parsed = JSON.parse(responseBuf.toString('utf8'));
          if (await enrichBridgedAgoraPayload(parsed, reqPathOnly)) {
            outBuf = Buffer.from(JSON.stringify(parsed), 'utf8');
          }
        } catch {
          // Leave raw upstream response untouched if JSON parse fails
        }
      }

      const cacheControl = upstream.headers.get('cache-control');
      const contentRange = upstream.headers.get('content-range');
      const acceptRanges = upstream.headers.get('accept-ranges');
      const setCookie = upstream.headers.get('set-cookie');
      if (contentType) res.setHeader('Content-Type', contentType);
      if (cacheControl) res.setHeader('Cache-Control', cacheControl);
      if (contentRange) res.setHeader('Content-Range', contentRange);
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      if (setCookie) res.setHeader('Set-Cookie', setCookie);
      res.setHeader('X-Pardais-Data-Source', 'railway-live');
      res.setHeader('Content-Length', String(outBuf.length));
      res.status(upstream.status).end(outBuf);
    } catch (bridgeErr) {
      const msg = bridgeErr instanceof Error ? bridgeErr.message : String(bridgeErr);
      console.warn('[Preview Railway Bridge] Upstream request failed:', req.originalUrl, msg);
      res.status(502).json({
        error: 'Live Railway server is temporarily unreachable. Please tap Refresh.',
      });
    }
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

  // Hydrate durable cloud persistence and recover any existing R2 reels immediately on boot
  // (only on the authoritative Railway backend or standalone runtime, never from a bridged preview)
  const isAuthoritativeServer =
    isRailwayRuntime || process.env.DISABLE_PREVIEW_RAILWAY_BRIDGE === 'true' || !PREVIEW_UPSTREAM_API_BASE;
  if (isAuthoritativeServer) {
    void warmupPersistenceOnStartup();
  }

  // Attach real-time WebSocket hub for Active Chat, presence, typing, and instant Push Notifications
  attachRealtimeWebSocketServer(server, verifyRealtimeAuthToken);

  // Graceful shutdown for Railway zero-downtime deploys (flush all durable writes before exiting!)
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, flushing persistent data and shutting down Pardais Party server gracefully...`);
    closeRealtimeWebSocketServer();
    const forceTimer = setTimeout(() => {
      console.error('Forced server exit after shutdown timeout.');
      process.exit(1);
    }, 10000);
    forceTimer.unref();

    const flushTask = isAuthoritativeServer ? flushPersistenceBeforeShutdown() : Promise.resolve();
    void Promise.race([
      flushTask,
      new Promise((resolve) => setTimeout(resolve, 6000)),
    ]).finally(() => {
      server.close(() => {
        process.exit(0);
      });
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
