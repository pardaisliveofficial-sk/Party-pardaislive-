import { randomUUID } from 'node:crypto';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';

export interface GiftCatalogItem {
  id: string;
  name: string;
  coins: number;
  category: string;
  imageUrl: string;
  animationUrl: string;
  animationType: 'webm' | 'svga';
  opacity: number;
  volume: number;
  durationSec: number;
  displayOrder: number;
  active: boolean;
}

export const DEFAULT_GIFT_CATALOG: Array<Omit<GiftCatalogItem, 'active' | 'durationSec'>> = [
  { id: 'gift-rose', name: 'Rose', coins: 100, category: 'Romance', imageUrl: '/resources/gifts/new_rose.png', animationUrl: '/resources/gifts/new_rose.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 1 },
  { id: 'gift-butterfly', name: 'Butterfly', coins: 500, category: 'Romance', imageUrl: '/resources/gifts/butterfly.png', animationUrl: '/resources/gifts/butterfly.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 2 },
  { id: 'gift-fireworks', name: 'Fireworks', coins: 600, category: 'Fun', imageUrl: '/resources/gifts/new_fireworks.png', animationUrl: '/resources/gifts/new_fireworks.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 3 },
  { id: 'gift-love-you', name: 'Love You', coins: 800, category: 'Romance', imageUrl: '/resources/gifts/new_love_you.png', animationUrl: '/resources/gifts/new_love_you.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 4 },
  { id: 'gift-love-hand', name: 'Love Hand', coins: 1000, category: 'Romance', imageUrl: '/resources/gifts/love_hand.png', animationUrl: '/resources/gifts/love_hand.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 5 },
  { id: 'gift-train', name: 'Train', coins: 1500, category: 'Fun', imageUrl: '/resources/gifts/train.png', animationUrl: '/resources/gifts/train.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 6 },
  { id: 'gift-pardais-shield', name: 'Pardais Shield', coins: 2000, category: 'Royal', imageUrl: '/resources/gifts/pardais_shield.png', animationUrl: '/resources/gifts/pardais_shield.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 7 },
  { id: 'gift-love-city', name: 'Love City', coins: 2500, category: 'Romance', imageUrl: '/resources/gifts/love_city.png', animationUrl: '/resources/gifts/love_city.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 8 },
  { id: 'gift-birthday', name: 'Birthday', coins: 3000, category: 'Fun', imageUrl: '/resources/gifts/new_birthday.png', animationUrl: '/resources/gifts/new_birthday.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 9 },
  { id: 'gift-moonlight', name: 'Moonlight', coins: 4000, category: 'Romance', imageUrl: '/resources/gifts/moonlight.png', animationUrl: '/resources/gifts/moonlight.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 10 },
  { id: 'gift-unicorn', name: 'Unicorn', coins: 4500, category: 'Luxury', imageUrl: '/resources/gifts/unicorn.png', animationUrl: '/resources/gifts/unicorn.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 11 },
  { id: 'gift-horse', name: 'Horse', coins: 5000, category: 'Luxury', imageUrl: '/resources/gifts/horse.png', animationUrl: '/resources/gifts/horse.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 12 },
  { id: 'gift-black-panther', name: 'Black Panther', coins: 7000, category: 'Luxury', imageUrl: '/resources/gifts/black_panther.png', animationUrl: '/resources/gifts/black_panther.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 13 },
  { id: 'gift-eagle', name: 'Eagle', coins: 8000, category: 'Royal', imageUrl: '/resources/gifts/legacy_06.png', animationUrl: '/resources/gifts/legacy_06.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 14 },
  { id: 'gift-falcon', name: 'Falcon', coins: 9000, category: 'Royal', imageUrl: '/resources/gifts/falcon.png', animationUrl: '/resources/gifts/falcon.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 15 },
  { id: 'gift-raider', name: 'Raider', coins: 12000, category: 'Luxury', imageUrl: '/resources/gifts/legacy_07.png', animationUrl: '/resources/gifts/legacy_07.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 16 },
  { id: 'gift-sports-car', name: 'Sports Car', coins: 15000, category: 'Luxury', imageUrl: '/resources/gifts/legacy_09.png', animationUrl: '/resources/gifts/legacy_09.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 17 },
  { id: 'gift-couple', name: 'Couple', coins: 15000, category: 'Romance', imageUrl: '/resources/gifts/legacy_01.png', animationUrl: '/resources/gifts/legacy_01.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 18 },
  { id: 'gift-rolls-royce', name: 'Rolls Royce', coins: 20000, category: 'VIP', imageUrl: '/resources/gifts/legacy_10.png', animationUrl: '/resources/gifts/legacy_10.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 19 },
  { id: 'gift-phoenix', name: 'Phoenix', coins: 22000, category: 'VIP', imageUrl: '/resources/gifts/legacy_05.png', animationUrl: '/resources/gifts/legacy_05.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 20 },
  { id: 'gift-wolf', name: 'Wolf', coins: 25000, category: 'VIP', imageUrl: '/resources/gifts/legacy_03.png', animationUrl: '/resources/gifts/legacy_03.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 21 },
  { id: 'gift-tiger', name: 'Tiger', coins: 28000, category: 'VIP', imageUrl: '/resources/gifts/legacy_02.png', animationUrl: '/resources/gifts/legacy_02.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 22 },
  { id: 'gift-dragon', name: 'Dragon', coins: 30000, category: 'Royal', imageUrl: '/resources/gifts/legacy_08.png', animationUrl: '/resources/gifts/legacy_08.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 23 },
  { id: 'gift-lion', name: 'Lion', coins: 30000, category: 'Royal', imageUrl: '/resources/gifts/legacy_04.png', animationUrl: '/resources/gifts/legacy_04.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 24 },
  { id: 'gift-snow-tiger', name: 'Snow Tiger', coins: 40000, category: 'Royal', imageUrl: '/resources/gifts/new_snow_tiger.png', animationUrl: '/resources/gifts/new_snow_tiger.webm', animationType: 'webm', opacity: 0.9, volume: 1, displayOrder: 25 },
];

export function clampOpacity(val: unknown, fallback = 0.9): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(1, Math.max(0.1, n)) * 100) / 100;
}

export function clampVolume(val: unknown, fallback = 1): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(1, Math.max(0, n)) * 100) / 100;
}

export function detectAnimationType(url?: string, explicit?: string, fileName?: string): 'webm' | 'svga' {
  const exp = String(explicit || '').trim().toLowerCase();
  if (exp === 'svga') return 'svga';
  if (exp === 'webm') return 'webm';
  const combined = `${String(fileName || '')} ${String(url || '')}`.toLowerCase();
  if (combined.includes('.svga') || combined.includes('svga')) return 'svga';
  return 'webm';
}

export function normalizeGiftDoc(id: string, raw: Record<string, any> | undefined): GiftCatalogItem {
  const g = raw || {};
  const imageUrl = String(g.imageUrl || g.pngUrl || g.thumbnailUrl || '').trim();
  const animationUrl = String(g.animationUrl || g.webmUrl || '').trim();
  const animationType = detectAnimationType(animationUrl, g.animationType);
  return {
    id,
    name: String(g.name || 'Gift').trim(),
    coins: Math.max(1, Math.floor(Number(g.coins ?? g.coinValue ?? 100))),
    category: String(g.category || 'Luxury').trim() || 'Luxury',
    imageUrl,
    animationUrl,
    animationType,
    opacity: clampOpacity(g.opacity, 0.9),
    volume: clampVolume(g.volume, 1),
    durationSec: Math.max(0, Math.round(Number(g.durationSec || 0) * 10) / 10),
    displayOrder: Math.max(1, Math.floor(Number(g.displayOrder || 999))),
    active: g.active !== false,
  };
}

export async function ensureDefaultGiftsSeeded(db: any): Promise<void> {
  const metaRef = db.collection('ppAppConfig').doc('giftCatalogMeta');
  const metaSnap = await metaRef.get();
  if (metaSnap.exists && metaSnap.data()?.seeded === true) {
    return;
  }
  const collection = db.collection('ppGiftCatalog');
  // Production safety: if ppGiftCatalog already has gifts, preserve the admin's exact catalog
  // without re-inserting previously deleted or modified default gifts.
  const anyExisting = await collection.limit(1).get();
  const now = new Date();
  if (!anyExisting.empty) {
    await metaRef.set({ seeded: true, seededAt: now, version: 2, preservedExistingCatalog: true }, { merge: true });
    return;
  }
  const refs = DEFAULT_GIFT_CATALOG.map((gift) => collection.doc(gift.id));
  const existing = await db.getAll(...refs);
  const batch = db.batch();
  let hasMissing = false;
  existing.forEach((snapshot: any, index: number) => {
    if (!snapshot.exists) {
      hasMissing = true;
      batch.set(refs[index], {
        ...DEFAULT_GIFT_CATALOG[index],
        durationSec: 0,
        active: true,
        createdAt: now,
        updatedAt: now,
      });
    }
  });
  batch.set(metaRef, { seeded: true, seededAt: now, version: 2 }, { merge: true });
  if (hasMissing || !metaSnap.exists) {
    await batch.commit();
  }
}

export interface R2Creds {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicBase?: string;
}

const FIRESTORE_RAW_CHUNK_BYTES = 540 * 1024; // ~720KB base64, safely under Firestore 1MB doc limit
const MAX_THUMBNAIL_BYTES = 4 * 1024 * 1024;
const MAX_ANIMATION_BYTES = 18 * 1024 * 1024;

export async function storeGiftMedia(
  db: any,
  opts: {
    kind: 'thumbnail' | 'animation';
    contentType: string;
    fileName: string;
    buffer: Buffer;
    uploadedByUid: string;
    getR2?: () => Promise<R2Creds>;
  },
): Promise<{
  mediaId: string;
  url: string;
  kind: 'thumbnail' | 'animation';
  contentType: string;
  animationType?: 'webm' | 'svga';
  byteLength: number;
  storage: 'firestore' | 'firestore-chunked' | 'r2-proxy';
}> {
  const { kind, buffer, uploadedByUid, getR2 } = opts;
  const cleanName = String(opts.fileName || '').trim().slice(0, 140);
  if (!buffer || buffer.length === 0) {
    throw new Error('Uploaded file is empty.');
  }

  let resolvedContentType = String(opts.contentType || '').split(';')[0].trim().toLowerCase();
  let animationType: 'webm' | 'svga' | undefined;

  if (kind === 'thumbnail') {
    if (buffer.length > MAX_THUMBNAIL_BYTES) {
      throw new Error('Thumbnail PNG must be 4 MB or smaller.');
    }
    if (!['image/png', 'image/webp', 'image/jpeg'].includes(resolvedContentType)) {
      if (cleanName.toLowerCase().endsWith('.png')) resolvedContentType = 'image/png';
      else if (cleanName.toLowerCase().endsWith('.webp')) resolvedContentType = 'image/webp';
      else throw new Error('Thumbnail must be a PNG or WebP image.');
    }
  } else {
    if (buffer.length > MAX_ANIMATION_BYTES) {
      throw new Error('Animation file must be 18 MB or smaller.');
    }
    const lowerName = cleanName.toLowerCase();
    if (lowerName.endsWith('.svga') || resolvedContentType.includes('svga')) {
      animationType = 'svga';
      resolvedContentType = 'application/octet-stream';
    } else if (lowerName.endsWith('.webm') || resolvedContentType === 'video/webm') {
      animationType = 'webm';
      resolvedContentType = 'video/webm';
    } else if (resolvedContentType === 'application/octet-stream') {
      // Check WebM magic header (EBML: 0x1A 0x45 0xDF 0xA3) vs zlib/SVGA (0x78)
      const isWebmMagic =
        buffer.length >= 4 &&
        buffer[0] === 0x1a &&
        buffer[1] === 0x45 &&
        buffer[2] === 0xdf &&
        buffer[3] === 0xa3;
      animationType = isWebmMagic ? 'webm' : 'svga';
      resolvedContentType = isWebmMagic ? 'video/webm' : 'application/octet-stream';
    } else {
      throw new Error('Animation must be a .svga or .webm file.');
    }
  }

  const ext =
    kind === 'thumbnail'
      ? resolvedContentType === 'image/webp'
        ? 'webp'
        : resolvedContentType === 'image/jpeg'
          ? 'jpg'
          : 'png'
      : animationType === 'svga'
        ? 'svga'
        : 'webm';

  const mediaId = `gm_${kind === 'thumbnail' ? 'img' : 'anim'}_${Date.now().toString(36)}_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const url = `/api/gifts/media/${mediaId}.${ext}`;
  const now = new Date();
  const docRef = db.collection('ppGiftMedia').doc(mediaId);

  // 1. Small files fit directly in a single Firestore doc (fastest & 100% persistent)
  if (buffer.length <= FIRESTORE_RAW_CHUNK_BYTES) {
    await docRef.set({
      mediaId,
      kind,
      ext,
      fileName: cleanName || `${mediaId}.${ext}`,
      contentType: resolvedContentType,
      animationType: animationType || null,
      byteLength: buffer.length,
      storage: 'firestore',
      dataBase64: buffer.toString('base64'),
      uploadedByUid,
      createdAt: now,
    });
    return {
      mediaId,
      url,
      kind,
      contentType: resolvedContentType,
      animationType,
      byteLength: buffer.length,
      storage: 'firestore',
    };
  }

  // 2. Try Cloudflare R2 if configured
  if (getR2) {
    try {
      const storage = await getR2();
      if (storage?.accountId && storage?.accessKeyId && storage?.secretAccessKey && storage?.bucket) {
        const r2Key = `gifts/${mediaId}.${ext}`;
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
          kind,
          ext,
          fileName: cleanName || `${mediaId}.${ext}`,
          contentType: resolvedContentType,
          animationType: animationType || null,
          byteLength: buffer.length,
          storage: 'r2-proxy',
          r2Key,
          uploadedByUid,
          createdAt: now,
        });
        return {
          mediaId,
          url,
          kind,
          contentType: resolvedContentType,
          animationType,
          byteLength: buffer.length,
          storage: 'r2-proxy',
        };
      }
    } catch (r2Err) {
      console.warn('[GiftMedia] R2 upload unavailable, falling back to Firestore chunked storage:', r2Err instanceof Error ? r2Err.message : r2Err);
    }
  }

  // 3. Persistent Firestore chunked storage fallback (works everywhere with zero external config)
  const chunkCount = Math.ceil(buffer.length / FIRESTORE_RAW_CHUNK_BYTES);
  if (chunkCount > 36) {
    throw new Error('Animation file is too large for database storage (max 18 MB).');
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
    kind,
    ext,
    fileName: cleanName || `${mediaId}.${ext}`,
    contentType: resolvedContentType,
    animationType: animationType || null,
    byteLength: buffer.length,
    storage: 'firestore-chunked',
    chunkCount,
    uploadedByUid,
    createdAt: now,
  });

  return {
    mediaId,
    url,
    kind,
    contentType: resolvedContentType,
    animationType,
    byteLength: buffer.length,
    storage: 'firestore-chunked',
  };
}

export async function readGiftMedia(
  db: any,
  rawParam: string,
  getR2?: () => Promise<R2Creds>,
): Promise<{ buffer: Buffer; contentType: string; fileName: string; byteLength: number } | null> {
  const mediaId = String(rawParam || '').trim().replace(/\.(png|webp|jpg|jpeg|webm|svga)$/i, '');
  if (!/^[a-zA-Z0-9_-]{6,100}$/.test(mediaId)) {
    return null;
  }
  const docRef = db.collection('ppGiftMedia').doc(mediaId);
  const snap = await docRef.get();
  if (!snap.exists) return null;
  const meta = snap.data() || {};
  const contentType = String(meta.contentType || 'application/octet-stream');
  const fileName = String(meta.fileName || `${mediaId}.${meta.ext || 'bin'}`);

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
