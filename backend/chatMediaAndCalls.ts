import { randomUUID } from 'node:crypto';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { dispatchNotification, emitToUser } from './realtimeHub.ts';

export type ChatMediaKind = 'image' | 'voice' | 'video';
export type ChatMessageType = 'text' | 'image' | 'voice' | 'video' | 'link' | 'call';

export interface R2StorageConfig {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicBase: string;
}

const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const VOICE_MIMES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/mpeg',
  'audio/mp3',
  'audio/aac',
  'audio/wav',
]);
const VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);

const MAX_BYTES: Record<ChatMediaKind, number> = {
  image: 6 * 1024 * 1024,
  voice: 10 * 1024 * 1024,
  video: 50 * 1024 * 1024,
};

const FIRESTORE_MAX_BYTES = 10 * 1024 * 1024;
const FIRESTORE_CHUNK_RAW_BYTES = 400 * 1024;

// Small hot LRU cache (up to 24 recent media buffers <= 8 MB each) for fast audio/video Range seeking
const mediaMemoryCache = new Map<string, { buffer: Buffer; contentType: string; cachedAt: number }>();

function cacheMediaBuffer(mediaId: string, buffer: Buffer, contentType: string) {
  if (buffer.length > 8 * 1024 * 1024) return;
  if (mediaMemoryCache.size >= 24) {
    const oldestKey = mediaMemoryCache.keys().next().value;
    if (oldestKey) mediaMemoryCache.delete(oldestKey);
  }
  mediaMemoryCache.set(mediaId, { buffer, contentType, cachedAt: Date.now() });
}

export function normalizeMimeType(raw: string): string {
  return String(raw || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

export function validateChatMediaInput(kind: ChatMediaKind, rawMime: string, byteLength: number): string {
  const mime = normalizeMimeType(rawMime);
  if (kind === 'image' && !IMAGE_MIMES.has(mime)) {
    throw new Error('Choose a JPG, PNG, WebP, or GIF photo.');
  }
  if (kind === 'voice' && !VOICE_MIMES.has(mime)) {
    throw new Error('Unsupported voice note audio format.');
  }
  if (kind === 'video' && !VIDEO_MIMES.has(mime)) {
    throw new Error('Choose an MP4, WebM, or MOV video.');
  }
  const maxAllowed = MAX_BYTES[kind];
  if (!Number.isFinite(byteLength) || byteLength < 1 || byteLength > maxAllowed) {
    const maxMb = Math.round(maxAllowed / (1024 * 1024));
    throw new Error(`${kind.toUpperCase()} file must be ${maxMb} MB or smaller.`);
  }
  return mime;
}

function extForMime(kind: ChatMediaKind, mime: string): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/gif') return 'gif';
  if (mime.startsWith('image/')) return 'jpg';
  if (mime === 'audio/ogg') return 'ogg';
  if (mime === 'audio/mp4' || mime === 'audio/m4a' || mime === 'audio/x-m4a') return 'm4a';
  if (mime === 'audio/mpeg' || mime === 'audio/mp3') return 'mp3';
  if (mime === 'audio/aac') return 'aac';
  if (mime === 'audio/wav') return 'wav';
  if (mime.startsWith('audio/')) return 'webm';
  if (mime === 'video/webm') return 'webm';
  if (mime === 'video/quicktime') return 'mov';
  return kind === 'video' ? 'mp4' : 'bin';
}

export async function storeChatMedia(
  db: any,
  opts: {
    uid: string;
    kind: ChatMediaKind;
    contentType: string;
    fileName?: string;
    buffer: Buffer;
    getR2: () => Promise<R2StorageConfig>;
  },
) {
  const { uid, kind, buffer, getR2 } = opts;
  const contentType = validateChatMediaInput(kind, opts.contentType, buffer.length);
  const mediaId = `cm_${Date.now().toString(36)}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const ext = extForMime(kind, contentType);
  const now = new Date();
  const safeName = String(opts.fileName || `chat_${kind}.${ext}`).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);

  let storageMode: 'r2' | 'firestore' = 'firestore';
  let r2Key = '';
  let publicUrl = `/api/chat/media/${mediaId}`;

  try {
    const r2Cfg = await getR2();
    const client = new S3Client({
      region: 'auto',
      endpoint: `https://${r2Cfg.accountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: r2Cfg.accessKeyId,
        secretAccessKey: r2Cfg.secretAccessKey,
      },
      forcePathStyle: true,
    });
    r2Key = `chat/${uid}/${kind}/${mediaId}.${ext}`;
    await client.send(
      new PutObjectCommand({
        Bucket: r2Cfg.bucket,
        Key: r2Key,
        Body: buffer,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );
    storageMode = 'r2';
    // Always serve through /api/chat/media/:mediaId for guaranteed CORS + Range support,
    // while recording the R2 public URL for diagnostics.
    await db.collection('ppChatMedia').doc(mediaId).set({
      mediaId,
      uid,
      kind,
      fileName: safeName,
      contentType,
      size: buffer.length,
      storage: 'r2',
      r2Key,
      r2PublicUrl: r2Cfg.publicBase ? `${r2Cfg.publicBase}/${r2Key}` : '',
      createdAt: now,
    });
    cacheMediaBuffer(mediaId, buffer, contentType);
    return {
      uploaded: true,
      mediaId,
      mediaUrl: publicUrl,
      contentType,
      size: buffer.length,
      kind,
      storage: storageMode,
    };
  } catch {
    // R2 unavailable or unconfigured; fall back to chunked Firestore storage
  }

  if (buffer.length > FIRESTORE_MAX_BYTES) {
    throw new Error('Video is larger than 10 MB and cloud object storage is unavailable right now.');
  }

  const totalChunks = Math.max(1, Math.ceil(buffer.length / FIRESTORE_CHUNK_RAW_BYTES));
  const docRef = db.collection('ppChatMedia').doc(mediaId);
  await docRef.set({
    mediaId,
    uid,
    kind,
    fileName: safeName,
    contentType,
    size: buffer.length,
    storage: 'firestore',
    chunkCount: totalChunks,
    createdAt: now,
  });

  for (let i = 0; i < totalChunks; i += 1) {
    const slice = buffer.subarray(i * FIRESTORE_CHUNK_RAW_BYTES, (i + 1) * FIRESTORE_CHUNK_RAW_BYTES);
    await docRef.collection('chunks').doc(String(i)).set({
      index: i,
      dataBase64: slice.toString('base64'),
    });
  }

  cacheMediaBuffer(mediaId, buffer, contentType);
  return {
    uploaded: true,
    mediaId,
    mediaUrl: publicUrl,
    contentType,
    size: buffer.length,
    kind,
    storage: 'firestore' as const,
  };
}

export async function readChatMedia(
  db: any,
  mediaId: string,
  getR2: () => Promise<R2StorageConfig>,
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const cleanId = String(mediaId || '').trim();
  if (!/^[a-zA-Z0-9_-]{6,80}$/.test(cleanId)) return null;

  const cached = mediaMemoryCache.get(cleanId);
  if (cached) {
    return { buffer: cached.buffer, contentType: cached.contentType };
  }

  const docRef = db.collection('ppChatMedia').doc(cleanId);
  const snap = await docRef.get();
  if (!snap.exists) return null;
  const meta = snap.data() || {};
  const contentType = String(meta.contentType || 'application/octet-stream');

  if (meta.storage === 'r2' && meta.r2Key) {
    try {
      const r2Cfg = await getR2();
      const client = new S3Client({
        region: 'auto',
        endpoint: `https://${r2Cfg.accountId}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: r2Cfg.accessKeyId,
          secretAccessKey: r2Cfg.secretAccessKey,
        },
        forcePathStyle: true,
      });
      const obj = await client.send(new GetObjectCommand({ Bucket: r2Cfg.bucket, Key: String(meta.r2Key) }));
      if (obj.Body) {
        const parts: Uint8Array[] = [];
        for await (const chunk of obj.Body as any) {
          parts.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        }
        const buffer = Buffer.concat(parts);
        cacheMediaBuffer(cleanId, buffer, String(obj.ContentType || contentType));
        return { buffer, contentType: String(obj.ContentType || contentType) };
      }
    } catch {
      return null;
    }
  }

  const chunkCount = Math.max(0, Number(meta.chunkCount || 0));
  if (chunkCount <= 0) return null;

  const chunkDocs = await Promise.all(
    Array.from({ length: chunkCount }, (_, i) => docRef.collection('chunks').doc(String(i)).get()),
  );
  const buffers: Buffer[] = [];
  for (const cDoc of chunkDocs) {
    if (!cDoc.exists) return null;
    const b64 = String(cDoc.data()?.dataBase64 || '');
    if (!b64) return null;
    buffers.push(Buffer.from(b64, 'base64'));
  }
  const full = Buffer.concat(buffers);
  cacheMediaBuffer(cleanId, full, contentType);
  return { buffer: full, contentType };
}

export function sanitizeHttpUrl(raw: unknown): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.length > 2048) return '';
  if (trimmed.startsWith('/api/chat/media/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  return '';
}

export function sanitizeRichChatPayload(body: Record<string, any>) {
  const rawType = String(body.messageType || 'text').trim().toLowerCase();
  const messageType: ChatMessageType =
    rawType === 'image' ||
    rawType === 'voice' ||
    rawType === 'video' ||
    rawType === 'link' ||
    rawType === 'call'
      ? rawType
      : 'text';

  const text = String(body.text || '').trim().slice(0, 2000);
  const mediaUrl = sanitizeHttpUrl(body.mediaUrl);
  const mediaThumbUrl = sanitizeHttpUrl(body.mediaThumbUrl);
  const mediaMime = String(body.mediaMime || '').trim().slice(0, 96);
  const mediaSize = Math.max(0, Math.min(60 * 1024 * 1024, Math.floor(Number(body.mediaSize || 0)) || 0));
  const mediaDurationSec = Math.max(0, Math.min(3600, Math.round(Number(body.mediaDurationSec || 0) * 10) / 10 || 0));

  let mediaWaveform: number[] = [];
  if (Array.isArray(body.mediaWaveform)) {
    mediaWaveform = body.mediaWaveform
      .slice(0, 48)
      .map((n: any) => Math.max(4, Math.min(100, Math.round(Number(n) || 12))));
  }

  let linkUrl = '';
  if (messageType === 'link' || body.linkUrl) {
    const candidate = String(body.linkUrl || '').trim();
    const normalized = /^https?:\/\//i.test(candidate) ? candidate : candidate ? `https://${candidate}` : '';
    try {
      const parsed = new URL(normalized);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        linkUrl = parsed.toString().slice(0, 2048);
      }
    } catch {
      linkUrl = '';
    }
  }
  const linkTitle = String(body.linkTitle || '').trim().slice(0, 180);

  const callId = String(body.callId || '').trim().slice(0, 100);
  const rawCallStatus = String(body.callStatus || '').trim();
  const callStatus =
    rawCallStatus === 'completed' || rawCallStatus === 'missed' || rawCallStatus === 'declined'
      ? rawCallStatus
      : '';
  const callDurationSec = Math.max(0, Math.min(86400, Math.floor(Number(body.callDurationSec || 0)) || 0));

  return {
    messageType,
    text,
    mediaUrl,
    mediaThumbUrl,
    mediaMime,
    mediaSize,
    mediaDurationSec,
    mediaWaveform,
    linkUrl,
    linkTitle,
    callId,
    callStatus,
    callDurationSec,
  };
}

export function formatVoiceSummaryDuration(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function buildChatPreviewText(msg: ReturnType<typeof sanitizeRichChatPayload>): string {
  if (msg.text) return msg.text;
  switch (msg.messageType) {
    case 'image':
      return '📷 Photo';
    case 'voice':
      return `🎤 Voice note (${formatVoiceSummaryDuration(msg.mediaDurationSec || 0)})`;
    case 'video':
      return `🎬 Video${msg.mediaDurationSec ? ` (${formatVoiceSummaryDuration(msg.mediaDurationSec)})` : ''}`;
    case 'link':
      return `🔗 ${msg.linkTitle || msg.linkUrl || 'Shared link'}`;
    case 'call':
      return msg.callStatus === 'completed'
        ? `📞 Voice call · ${formatVoiceSummaryDuration(msg.callDurationSec)}`
        : '📞 Missed voice call';
    default:
      return '';
  }
}

// Local preview fallback rich-message cache (used only if upstream Railway doesn't return rich fields yet)
const localRichCache = new Map<string, Array<{ clientMsgId: string; id: string; data: Record<string, any>; ts: number }>>();

export function saveRichMessageFallbackCache(chatPair: string, entry: { clientMsgId?: string; id?: string; data: Record<string, any> }) {
  const list = localRichCache.get(chatPair) || [];
  const next = [
    ...list.filter((item) => Date.now() - item.ts < 6 * 60 * 60 * 1000).slice(-120),
    {
      clientMsgId: String(entry.clientMsgId || ''),
      id: String(entry.id || ''),
      data: entry.data,
      ts: Date.now(),
    },
  ];
  localRichCache.set(chatPair, next);
}

export function getRichMessageFallbackCache(chatPair: string) {
  return (localRichCache.get(chatPair) || []).filter((item) => Date.now() - item.ts < 6 * 60 * 60 * 1000);
}

export interface ChatRoutesDeps {
  verifiedUser: (ctx: any) => Promise<any>;
  services: () => Promise<{ db: any; isFallback?: boolean }>;
  getR2: () => Promise<R2StorageConfig>;
  agoraCredentials: (channel: string, uid: number, role: string) => Promise<any>;
  makeUid: (uid: string) => number;
  json: (data: any, status?: number) => any;
  error: (message: string, status?: number) => any;
}

export function createChatMediaAndCallRoutes(deps: ChatRoutesDeps) {
  const { verifiedUser, services, getR2, agoraCredentials, makeUid, json, error } = deps;

  return {
    'POST /api/chat/upload-media': [async (ctx: any) => {
      try {
        const user = await verifiedUser(ctx);
        const body = (ctx.body || {}) as {
          kind?: string;
          contentType?: string;
          dataBase64?: string;
          fileName?: string;
        };
        const kind = String(body.kind || '') as ChatMediaKind;
        if (!['image', 'voice', 'video'].includes(kind)) {
          return error('Invalid chat media type.', 400);
        }
        const rawB64 = String(body.dataBase64 || '')
          .replace(/^data:[^;]+;base64,/i, '')
          .trim();
        if (!rawB64) {
          return error('Media data is required.', 400);
        }
        if (!/^[A-Za-z0-9+/=]+$/.test(rawB64)) {
          return error('Invalid base64 media payload.', 400);
        }
        const buffer = Buffer.from(rawB64, 'base64');
        const { db } = await services();
        const uploaded = await storeChatMedia(db, {
          uid: user.uid,
          kind,
          contentType: String(body.contentType || ''),
          fileName: body.fileName,
          buffer,
          getR2,
        });
        return json(uploaded);
      } catch (e) {
        return error(e instanceof Error ? e.message : 'Could not upload chat media.', 400);
      }
    }],

    'GET /api/chat/media/:mediaId': [async (ctx: any) => {
      try {
        const mediaId = String(ctx.params?.mediaId || '').trim();
        const { db } = await services();
        const media = await readChatMedia(db, mediaId, getR2);
        if (!media) return error('Chat media not found.', 404);
        return {
          statusCode: 200,
          headers: {
            'Content-Type': media.contentType,
            'Content-Length': String(media.buffer.length),
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'public, max-age=31536000, immutable',
            'Cross-Origin-Resource-Policy': 'cross-origin',
            'Access-Control-Allow-Origin': '*',
          },
          body: media.buffer,
          isJson: false,
        };
      } catch (e) {
        return error(e instanceof Error ? e.message : 'Could not load chat media.', 500);
      }
    }],

    'POST /api/chat/rich-cache': [async (ctx: any) => {
      try {
        const user = await verifiedUser(ctx);
        const body = (ctx.body || {}) as {
          targetUid?: string;
          clientMsgId?: string;
          id?: string;
          payload?: Record<string, any>;
        };
        const targetUid = String(body.targetUid || '').trim();
        if (!targetUid) return error('targetUid is required.', 400);
        const chatPair = [user.uid, targetUid].sort().join('_');
        const sanitized = sanitizeRichChatPayload(body.payload || {});
        saveRichMessageFallbackCache(chatPair, {
          clientMsgId: body.clientMsgId,
          id: body.id,
          data: {
            ...sanitized,
            fromUid: user.uid,
            toUid: targetUid,
          },
        });
        return json({ ok: true });
      } catch (e) {
        return error(e instanceof Error ? e.message : 'Could not cache rich chat metadata.', 400);
      }
    }],

    'POST /api/chat/rich-cache/list': [async (ctx: any) => {
      try {
        const user = await verifiedUser(ctx);
        const body = (ctx.body || {}) as { targetUid?: string };
        const targetUid = String(body.targetUid || '').trim();
        if (!targetUid) return json({ items: [] });
        const chatPair = [user.uid, targetUid].sort().join('_');
        return json({ items: getRichMessageFallbackCache(chatPair) });
      } catch (e) {
        return error(e instanceof Error ? e.message : 'Could not read rich cache.', 400);
      }
    }],

    'POST /api/chat/call/start': [async (ctx: any) => {
      try {
        const user = await verifiedUser(ctx);
        const body = (ctx.body || {}) as { targetUid?: string; callId?: string; callerProfile?: Record<string, any> };
        const targetUid = String(body.targetUid || '').trim();
        if (!targetUid || targetUid === user.uid) {
          return error('Select a valid member to call.', 400);
        }
        const svc = await services();
        const { db } = svc;
        const callId =
          String(body.callId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) ||
          `call_${Date.now().toString(36)}_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
        const channel = `ppcall_${callId}`.slice(0, 60);
        const chatId = [user.uid, targetUid].sort().join('_');

        if (!svc.isFallback) {
          const chatSnap = await db.collection('ppChats').doc(chatId).get();
          if (!chatSnap.exists || !(chatSnap.data()?.participants || []).includes(user.uid)) {
            return error('Accept the message request before calling this member.', 403);
          }
        }

        const senderSnap = await db.collection('ppUsers').doc(user.uid).get().catch(() => null);
        const senderData = senderSnap?.exists ? senderSnap.data() || {} : {};
        const clientCaller = body.callerProfile && typeof body.callerProfile === 'object' ? body.callerProfile : {};
        const callerName = String(senderData.displayName || clientCaller.displayName || user.name || 'Pardais Member');
        const callerPhoto = senderData.photoStorage === 'firestore'
          ? `/api/profile/media/${user.uid}/avatar${senderData.photoVersion ? `?v=${encodeURIComponent(String(senderData.photoVersion))}` : ''}`
          : String(senderData.photoURL || clientCaller.photoURL || user.picture || '');

        let rtc: any = null;
        try {
          rtc = await agoraCredentials(channel, makeUid(user.uid), 'publisher');
        } catch {
          // Local preview without Agora secrets will obtain token via /api/agora/token bridge
          rtc = { channel, uid: makeUid(user.uid), needsBridgeToken: true };
        }

        const now = new Date();
        const nowMs = now.getTime();
        await db.collection('ppVoiceCalls').doc(callId).set({
          callId,
          chatId,
          channel,
          callerUid: user.uid,
          calleeUid: targetUid,
          callerName,
          callerPhoto,
          status: 'ringing',
          createdAt: now,
          createdAtMs: nowMs,
          expiresAtMs: nowMs + 50_000,
        });

        const callerProfile = {
          uid: user.uid,
          displayName: callerName,
          photoURL: callerPhoto,
          level: Number(senderData.level ?? clientCaller.level ?? 0),
          vipLabel: String(senderData.vipLabel || clientCaller.vipLabel || ''),
        };

        emitToUser(targetUid, 'chat:call_incoming', {
          callId,
          fromUid: user.uid,
          toUid: targetUid,
          channel,
          callerProfile,
          ts: nowMs,
        });

        void dispatchNotification(db, {
          uid: targetUid,
          category: 'messages',
          type: 'Voice Call',
          title: `📞 ${callerName} is calling…`,
          body: 'Tap to answer incoming Pardais voice call.',
          actorUid: user.uid,
          actorName: callerName,
          actorPhoto: callerPhoto,
          actionType: 'chat',
          actionTarget: user.uid,
          relatedId: callId,
          tag: `call_${callId}`,
        });

        return json({
          callId,
          channel,
          rtc,
          callerProfile,
          status: 'ringing',
        });
      } catch (e) {
        return error(e instanceof Error ? e.message : 'Could not start voice call.', 500);
      }
    }],

    'POST /api/chat/call/respond': [async (ctx: any) => {
      try {
        const user = await verifiedUser(ctx);
        const body = (ctx.body || {}) as { callId?: string; action?: string; channel?: string; targetUid?: string };
        const callId = String(body.callId || '').trim();
        const action = String(body.action || '').trim();
        if (!callId || !['accept', 'decline', 'busy'].includes(action)) {
          return error('Invalid call response.', 400);
        }
        const { db } = await services();
        const ref = db.collection('ppVoiceCalls').doc(callId);
        const snap = await ref.get();
        const callData = snap.exists ? snap.data() || {} : null;
        const callerUid = String(callData?.callerUid || body.targetUid || '');
        const channel = String(callData?.channel || body.channel || `ppcall_${callId}`);
        const now = new Date();
        const nowMs = now.getTime();

        if (callData && callData.calleeUid && callData.calleeUid !== user.uid && callData.callerUid !== user.uid) {
          return error('Not authorized for this call.', 403);
        }

        if (action === 'accept') {
          let rtc: any = null;
          try {
            rtc = await agoraCredentials(channel, makeUid(user.uid), 'publisher');
          } catch {
            rtc = { channel, uid: makeUid(user.uid), needsBridgeToken: true };
          }
          if (snap.exists) {
            await ref.set({ status: 'connected', answeredAt: now, answeredAtMs: nowMs, updatedAt: now }, { merge: true });
          }
          if (callerUid) {
            emitToUser(callerUid, 'chat:call_accepted', {
              callId,
              fromUid: user.uid,
              channel,
              ts: nowMs,
            });
          }
          return json({ accepted: true, callId, channel, rtc });
        }

        const reason = action === 'busy' ? 'busy' : 'declined';
        if (snap.exists) {
          await ref.set({ status: reason, endedAt: now, endedAtMs: nowMs, updatedAt: now }, { merge: true });
        }
        if (callerUid) {
          emitToUser(callerUid, 'chat:call_ended', {
            callId,
            fromUid: user.uid,
            reason,
            durationSec: 0,
            ts: nowMs,
          });
        }
        return json({ declined: true, reason });
      } catch (e) {
        return error(e instanceof Error ? e.message : 'Could not respond to call.', 500);
      }
    }],

    'POST /api/chat/call/end': [async (ctx: any) => {
      try {
        const user = await verifiedUser(ctx);
        const body = (ctx.body || {}) as {
          callId?: string;
          targetUid?: string;
          reason?: string;
          durationSec?: number;
        };
        const callId = String(body.callId || '').trim();
        if (!callId) return error('callId is required.', 400);
        const svc = await services();
        const { db } = svc;
        const ref = db.collection('ppVoiceCalls').doc(callId);
        const snap = await ref.get();
        const callData = snap.exists ? snap.data() || {} : {};
        const peerUid =
          String(body.targetUid || '').trim() ||
          (callData.callerUid === user.uid ? String(callData.calleeUid || '') : String(callData.callerUid || ''));
        const durationSec = Math.max(0, Math.floor(Number(body.durationSec || 0)));
        const reason =
          body.reason === 'missed' || body.reason === 'cancelled' || body.reason === 'declined'
            ? body.reason
            : durationSec > 0
              ? 'ended'
              : 'missed';

        const now = new Date();
        const nowMs = now.getTime();
        if (snap.exists) {
          await ref.set(
            {
              status: reason,
              durationSec,
              endedByUid: user.uid,
              endedAt: now,
              endedAtMs: nowMs,
              updatedAt: now,
            },
            { merge: true },
          );
        }

        if (peerUid) {
          emitToUser(peerUid, 'chat:call_ended', {
            callId,
            fromUid: user.uid,
            reason,
            durationSec,
            ts: nowMs,
          });
        }

        // Persist a clean call summary bubble in Firestore chat thread (when chat doc exists & caller initiated log)
        const chatId = String(callData.chatId || (peerUid ? [user.uid, peerUid].sort().join('_') : ''));
        if (!svc.isFallback && chatId && peerUid && !callData.loggedToChat) {
          const chatRef = db.collection('ppChats').doc(chatId);
          const chatSnap = await chatRef.get();
          if (chatSnap.exists) {
            const callStatus = reason === 'ended' && durationSec > 0 ? 'completed' : reason === 'declined' ? 'declined' : 'missed';
            const text =
              callStatus === 'completed'
                ? `📞 Voice call · ${formatVoiceSummaryDuration(durationSec)}`
                : callStatus === 'declined'
                  ? '📞 Voice call declined'
                  : '📞 Missed voice call';
            const msgRef = await chatRef.collection('messages').add({
              fromUid: String(callData.callerUid || user.uid),
              messageType: 'call',
              text,
              callId,
              callStatus,
              callDurationSec: durationSec,
              createdAt: now,
              createdAtMs: nowMs,
            });
            await ref.set({ loggedToChat: true }, { merge: true }).catch(() => undefined);
            await chatRef.set(
              {
                updatedAt: now,
                lastMessageText: text,
                lastMessageAtMs: nowMs,
              },
              { merge: true },
            );
            const payload = {
              id: msgRef.id,
              chatId,
              fromUid: String(callData.callerUid || user.uid),
              toUid: peerUid,
              messageType: 'call',
              text,
              callId,
              callStatus,
              callDurationSec: durationSec,
              createdAt: now.toISOString(),
              createdAtMs: nowMs,
            };
            emitToUser(user.uid, 'chat:message', payload);
            emitToUser(peerUid, 'chat:message', payload);
          }
        }

        return json({ ok: true, callId, reason, durationSec });
      } catch (e) {
        return error(e instanceof Error ? e.message : 'Could not end voice call.', 500);
      }
    }],

    'POST /api/chat/call/poll': [async (ctx: any) => {
      try {
        const user = await verifiedUser(ctx);
        const { db } = await services();
        const nowMs = Date.now();
        const snap = await db
          .collection('ppVoiceCalls')
          .where('calleeUid', '==', user.uid)
          .where('status', '==', 'ringing')
          .limit(5)
          .get();
        const activeRing = snap.docs
          .map((d: any) => d.data() || {})
          .find((c: any) => Number(c.expiresAtMs || 0) > nowMs);
        if (!activeRing) return json({ incoming: null });
        return json({
          incoming: {
            callId: String(activeRing.callId || ''),
            fromUid: String(activeRing.callerUid || ''),
            channel: String(activeRing.channel || ''),
            callerProfile: {
              uid: String(activeRing.callerUid || ''),
              displayName: String(activeRing.callerName || 'Pardais Member'),
              photoURL: String(activeRing.callerPhoto || ''),
            },
            ts: Number(activeRing.createdAtMs || nowMs),
          },
        });
      } catch (e) {
        return error(e instanceof Error ? e.message : 'Could not check incoming calls.', 500);
      }
    }],
  };
}
