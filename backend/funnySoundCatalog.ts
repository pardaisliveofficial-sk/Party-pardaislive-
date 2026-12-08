import { randomUUID } from 'node:crypto';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import type { R2Creds } from './giftCatalog.ts';

export type FunnySoundCategory = 'Comedy' | 'Applause' | 'Drama' | 'Vibe';

export interface FunnySoundItem {
  id: string;
  name: string;
  emoji: string;
  category: FunnySoundCategory;
  audioUrl: string;
  synthPreset: string;
  volume: number;
  displayOrder: number;
  active: boolean;
}

export const DEFAULT_FUNNY_SOUNDS: FunnySoundItem[] = [
  { id: 'sound-laugh', name: 'Hahaha Laugh', emoji: '😂', category: 'Comedy', audioUrl: '', synthPreset: 'laugh', volume: 0.9, displayOrder: 1, active: true },
  { id: 'sound-clap', name: 'Applause', emoji: '👏', category: 'Applause', audioUrl: '', synthPreset: 'clap', volume: 0.9, displayOrder: 2, active: true },
  { id: 'sound-badumtss', name: 'Ba-Dum-Tss', emoji: '🥁', category: 'Comedy', audioUrl: '', synthPreset: 'badumtss', volume: 0.9, displayOrder: 3, active: true },
  { id: 'sound-airhorn', name: 'Party Horn', emoji: '🎺', category: 'Vibe', audioUrl: '', synthPreset: 'airhorn', volume: 0.85, displayOrder: 4, active: true },
  { id: 'sound-sad', name: 'Sad Wah-Wah', emoji: '🎻', category: 'Drama', audioUrl: '', synthPreset: 'sad_trombone', volume: 0.85, displayOrder: 5, active: true },
  { id: 'sound-omg', name: 'OMG Shock', emoji: '😱', category: 'Drama', audioUrl: '', synthPreset: 'shock', volume: 0.85, displayOrder: 6, active: true },
  { id: 'sound-kiss', name: 'Mwah Kiss', emoji: '💋', category: 'Vibe', audioUrl: '', synthPreset: 'kiss', volume: 0.9, displayOrder: 7, active: true },
  { id: 'sound-cheer', name: 'Woohoo!', emoji: '🎉', category: 'Applause', audioUrl: '', synthPreset: 'cheer', volume: 0.9, displayOrder: 8, active: true },
];

export function clampSoundVolume(val: unknown, fallback = 0.9): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(1, Math.max(0.05, n)) * 100) / 100;
}

export function normalizeFunnySoundDoc(
  id: string,
  raw: Record<string, any> | undefined,
): FunnySoundItem {
  const d = raw || {};
  const rawCat = String(d.category || 'Comedy').trim();
  const category: FunnySoundCategory =
    rawCat === 'Comedy' || rawCat === 'Applause' || rawCat === 'Drama' || rawCat === 'Vibe'
      ? rawCat
      : 'Comedy';
  const rawUrl = String(d.audioUrl || '').trim().slice(0, 500);
  const safeAudioUrl = !rawUrl || rawUrl.startsWith('/') || rawUrl.startsWith('https://') ? rawUrl : '';

  return {
    id,
    name: String(d.name || 'Funny Sound').trim().slice(0, 48),
    emoji: String(d.emoji || '😂').trim().slice(0, 8) || '😂',
    category,
    audioUrl: safeAudioUrl,
    synthPreset: String(d.synthPreset || 'laugh').trim().replace(/[^a-z0-9_]/gi, '').slice(0, 32) || 'laugh',
    volume: clampSoundVolume(d.volume, 0.9),
    displayOrder: Math.max(1, Math.floor(Number(d.displayOrder || 20))),
    active: d.active !== false,
  };
}

export async function ensureDefaultFunnySoundsSeeded(db: any): Promise<void> {
  const metaRef = db.collection('ppAppConfig').doc('funnySoundsCatalogMeta');
  const metaSnap = await metaRef.get();
  if (metaSnap.exists && metaSnap.data()?.seeded === true) {
    return;
  }
  const collection = db.collection('ppFunnySounds');
  const anyExisting = await collection.limit(1).get();
  const now = new Date();
  if (!anyExisting.empty) {
    await metaRef.set({ seeded: true, seededAt: now, version: 1, preservedExistingCatalog: true }, { merge: true });
    return;
  }
  const batch = db.batch();
  for (const item of DEFAULT_FUNNY_SOUNDS) {
    batch.set(collection.doc(item.id), {
      ...item,
      createdAt: now,
      updatedAt: now,
    });
  }
  batch.set(metaRef, { seeded: true, seededAt: now, version: 1 }, { merge: true });
  await batch.commit();
}

const FIRESTORE_RAW_CHUNK_BYTES = 540 * 1024;
const MAX_AUDIO_BYTES = 6 * 1024 * 1024;

export async function storeFunnySoundAudio(
  db: any,
  opts: {
    contentType: string;
    fileName: string;
    buffer: Buffer;
    uploadedByUid: string;
    getR2?: () => Promise<R2Creds>;
  },
): Promise<{
  mediaId: string;
  url: string;
  contentType: string;
  byteLength: number;
  storage: 'firestore' | 'firestore-chunked' | 'r2-proxy';
}> {
  const { buffer, uploadedByUid, getR2 } = opts;
  const cleanName = String(opts.fileName || '').trim().slice(0, 140);
  if (!buffer || buffer.length === 0) {
    throw new Error('Uploaded audio file is empty.');
  }
  if (buffer.length > MAX_AUDIO_BYTES) {
    throw new Error('Funny sound audio must be 6 MB or smaller.');
  }

  let resolvedContentType = String(opts.contentType || '').split(';')[0].trim().toLowerCase();
  const lower = cleanName.toLowerCase();
  let ext = 'mp3';

  if (lower.endsWith('.mp3') || resolvedContentType === 'audio/mpeg' || resolvedContentType === 'audio/mp3') {
    resolvedContentType = 'audio/mpeg';
    ext = 'mp3';
  } else if (lower.endsWith('.wav') || resolvedContentType === 'audio/wav' || resolvedContentType === 'audio/x-wav') {
    resolvedContentType = 'audio/wav';
    ext = 'wav';
  } else if (lower.endsWith('.ogg') || resolvedContentType === 'audio/ogg') {
    resolvedContentType = 'audio/ogg';
    ext = 'ogg';
  } else if (lower.endsWith('.webm') || resolvedContentType === 'audio/webm' || resolvedContentType === 'video/webm') {
    resolvedContentType = 'audio/webm';
    ext = 'webm';
  } else if (lower.endsWith('.m4a') || resolvedContentType === 'audio/mp4' || resolvedContentType === 'audio/x-m4a' || resolvedContentType === 'audio/aac') {
    resolvedContentType = 'audio/mp4';
    ext = 'm4a';
  } else {
    throw new Error('Funny sound audio must be an MP3, WAV, OGG, WebM, or M4A file.');
  }

  const mediaId = `fs_${Date.now().toString(36)}_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const url = `/api/funny-sounds/media/${mediaId}.${ext}`;
  const now = new Date();
  const docRef = db.collection('ppFunnySoundMedia').doc(mediaId);

  if (buffer.length <= FIRESTORE_RAW_CHUNK_BYTES) {
    await docRef.set({
      mediaId,
      ext,
      fileName: cleanName || `${mediaId}.${ext}`,
      contentType: resolvedContentType,
      byteLength: buffer.length,
      storage: 'firestore',
      dataBase64: buffer.toString('base64'),
      uploadedByUid,
      createdAt: now,
    });
    return { mediaId, url, contentType: resolvedContentType, byteLength: buffer.length, storage: 'firestore' };
  }

  if (getR2) {
    try {
      const storage = await getR2();
      if (storage?.accountId && storage?.accessKeyId && storage?.secretAccessKey && storage?.bucket) {
        const r2Key = `funny-sounds/${mediaId}.${ext}`;
        const client = new S3Client({
          region: 'auto',
          endpoint: `https://${storage.accountId}.r2.cloudflarestorage.com`,
          credentials: {
            accessKeyId: storage.accessKeyId,
            secretAccessKey: storage.secretAccessKey,
          },
          forcePathStyle: true,
        });
        await client.send(
          new PutObjectCommand({
            Bucket: storage.bucket,
            Key: r2Key,
            Body: buffer,
            ContentType: resolvedContentType,
            CacheControl: 'public, max-age=31536000, immutable',
          }),
        );
        await docRef.set({
          mediaId,
          ext,
          fileName: cleanName || `${mediaId}.${ext}`,
          contentType: resolvedContentType,
          byteLength: buffer.length,
          storage: 'r2-proxy',
          r2Key,
          uploadedByUid,
          createdAt: now,
        });
        return { mediaId, url, contentType: resolvedContentType, byteLength: buffer.length, storage: 'r2-proxy' };
      }
    } catch (r2Err) {
      console.warn('[FunnySoundMedia] R2 unavailable, using Firestore chunked storage:', r2Err instanceof Error ? r2Err.message : r2Err);
    }
  }

  const chunkCount = Math.ceil(buffer.length / FIRESTORE_RAW_CHUNK_BYTES);
  if (chunkCount > 14) {
    throw new Error('Funny sound audio is too large for database storage (max 6 MB).');
  }
  for (let i = 0; i < chunkCount; i++) {
    const slice = buffer.subarray(i * FIRESTORE_RAW_CHUNK_BYTES, (i + 1) * FIRESTORE_RAW_CHUNK_BYTES);
    await docRef.collection('chunks').doc(String(i).padStart(4, '0')).set({
      index: i,
      dataBase64: slice.toString('base64'),
    });
  }
  await docRef.set({
    mediaId,
    ext,
    fileName: cleanName || `${mediaId}.${ext}`,
    contentType: resolvedContentType,
    byteLength: buffer.length,
    storage: 'firestore-chunked',
    chunkCount,
    uploadedByUid,
    createdAt: now,
  });
  return { mediaId, url, contentType: resolvedContentType, byteLength: buffer.length, storage: 'firestore-chunked' };
}

export async function readFunnySoundAudio(
  db: any,
  rawParam: string,
  getR2?: () => Promise<R2Creds>,
): Promise<{ buffer: Buffer; contentType: string; fileName: string; byteLength: number } | null> {
  const mediaId = String(rawParam || '').trim().replace(/\.(mp3|wav|ogg|webm|m4a)$/i, '');
  if (!/^[a-zA-Z0-9_-]{6,100}$/.test(mediaId)) {
    return null;
  }
  const docRef = db.collection('ppFunnySoundMedia').doc(mediaId);
  const snap = await docRef.get();
  if (!snap.exists) return null;
  const meta = snap.data() || {};
  const contentType = String(meta.contentType || 'audio/mpeg');
  const fileName = String(meta.fileName || `${mediaId}.${meta.ext || 'mp3'}`);

  if (meta.storage === 'firestore' && typeof meta.dataBase64 === 'string') {
    const buffer = Buffer.from(meta.dataBase64, 'base64');
    return { buffer, contentType, fileName, byteLength: buffer.length };
  }

  if (meta.storage === 'firestore-chunked') {
    const chunksSnap = await docRef.collection('chunks').orderBy('index', 'asc').get();
    if (chunksSnap.empty) return null;
    const parts: Buffer[] = [];
    chunksSnap.docs.forEach((d: any) => {
      const b64 = String(d.data()?.dataBase64 || '');
      if (b64) parts.push(Buffer.from(b64, 'base64'));
    });
    const buffer = Buffer.concat(parts);
    return { buffer, contentType, fileName, byteLength: buffer.length };
  }

  if (meta.storage === 'r2-proxy' && meta.r2Key && getR2) {
    const storage = await getR2();
    const client = new S3Client({
      region: 'auto',
      endpoint: `https://${storage.accountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: storage.accessKeyId,
        secretAccessKey: storage.secretAccessKey,
      },
      forcePathStyle: true,
    });
    const obj = await client.send(new GetObjectCommand({ Bucket: storage.bucket, Key: String(meta.r2Key) }));
    if (!obj.Body) return null;
    const chunks: Uint8Array[] = [];
    for await (const chunk of obj.Body as any) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    }
    const buffer = Buffer.concat(chunks);
    return { buffer, contentType, fileName, byteLength: buffer.length };
  }

  return null;
}
