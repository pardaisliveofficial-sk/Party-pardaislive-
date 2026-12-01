import { router, json, error, secrets, ws } from './httpRouter.ts';
import { getLocalFallbackServices } from './localFallback.ts';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { createHmac, randomUUID, createHash } from 'node:crypto';
import agoraToken from 'agora-token';
const { RtcTokenBuilder, RtcRole } = agoraToken;
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { createSuperAdminRoutes, enforceUserAccess, isSuperAdminEmail } from './superAdminRoutes.ts';


const DATABASE_ID = (
  process.env.FIREBASE_DATABASE_ID ||
  'ai-studio-sehrlive-472fb6a7-1901-43d4-8fd3-710376199072'
).trim();
let adminApp: any;
let adminProjectId = '';
let fallbackWarned = false;
const ensuredUids = new Set<string>();
const partyCommentRateMap = new Map<string, { lastAt: number; lastText: string }>();
const partyHeartRateMap = new Map<string, number>();

async function getHostModeratorUidSet(db: any, hostUid: string): Promise<Set<string>> {
  if (!hostUid) return new Set();
  try {
    const snap = await db.collection('hostModerators').doc(hostUid).collection('members').get();
    return new Set(snap.docs.map((d: any) => String(d.id)));
  } catch {
    return new Set();
  }
}

async function getActiveHostBlock(
  db: any,
  hostUid: string,
  targetUid: string,
): Promise<{ type: string; reason: string; expiresAt: string | null; expiresAtMs: number | null } | null> {
  if (!hostUid || !targetUid || hostUid === targetUid) return null;
  try {
    const ref = db.collection('hostBlocks').doc(hostUid).collection('users').doc(targetUid);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const data = snap.data() || {};
    const expiresAtMs = Number(data.expiresAtMs || data.expiresAt?.toDate?.()?.getTime?.() || 0);
    if (expiresAtMs > 0 && expiresAtMs <= Date.now()) {
      await ref.delete().catch(() => undefined);
      return null;
    }
    return {
      type: String(data.type || 'permanent_block'),
      reason: String(data.reason || ''),
      expiresAt: expiresAtMs > 0 ? new Date(expiresAtMs).toISOString() : null,
      expiresAtMs: expiresAtMs > 0 ? expiresAtMs : null,
    };
  } catch {
    return null;
  }
}

function formatHostBlockMessage(block: { type: string; expiresAtMs: number | null }): string {
  if (block.type === 'permanent_block' || !block.expiresAtMs) {
    return 'You have been permanently blocked from joining this host’s broadcasts.';
  }
  const remainingMs = Math.max(60000, block.expiresAtMs - Date.now());
  const totalMinutes = Math.ceil(remainingMs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days >= 1) {
    return `You are temporarily restricted from joining this host’s broadcasts for ${days}d ${hours}h.`;
  }
  if (hours >= 1) {
    return `You are temporarily restricted from joining this host’s broadcasts for ${hours}h ${mins}m.`;
  }
  return `You are temporarily restricted from joining this host’s broadcasts for ${mins}m.`;
}

async function logPartyModerationAction(
  db: any,
  roomId: string,
  hostUid: string,
  entry: { action: string; actorUid: string; actorRole: string; targetUid: string; detail: string },
): Promise<void> {
  try {
    const payload = { ...entry, hostUid, roomId, createdAt: new Date() };
    if (roomId) {
      await db.collection('ppPartyRooms').doc(roomId).collection('moderationLogs').add(payload);
    }
  } catch {
    // Do not break user flow if audit log write transiently fails
  }
}

function loadAppletProjectId(): string {
  try {
    const raw = readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw);
    const id = String(parsed?.projectId || '').trim();
    return id && id !== 'remixed-project-id' ? id : '';
  } catch {
    return '';
  }
}

const APPLET_PROJECT_ID = loadAppletProjectId();
const EXTRA_AUTH_PROJECT_IDS = new Set(
  String(process.env.FIREBASE_AUTH_PROJECT_IDS || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
);
if (APPLET_PROJECT_ID) {
  EXTRA_AUTH_PROJECT_IDS.add(APPLET_PROJECT_ID);
}

function parseServiceAccountJson(raw: string): Record<string, any> {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed);
  }
  const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim();
  return JSON.parse(decoded);
}

function getVerifierAuth(projectId: string) {
  const appName = `token-verifier-${projectId}`;
  const existing = getApps().find((a) => a.name === appName);
  const app = existing || initializeApp({ projectId }, appName);
  return getAuth(app);
}

function peekJwtAud(token: string): string {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return '';
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    return String(payload?.aud || '').trim();
  } catch {
    return '';
  }
}

async function services() {
  const rawCreds = process.env.FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON?.trim();
  if (!rawCreds) {
    if (!fallbackWarned) {
      fallbackWarned = true;
      console.warn('[Pardais Party] FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON not configured — using local in-memory fallback store.');
    }
    return getLocalFallbackServices();
  }
  if (!adminApp) {
    const serviceAccount = parseServiceAccountJson(rawCreds);
    adminProjectId = String(serviceAccount.project_id || '');
    const defaultApp = getApps().find((a) => a.name === '[DEFAULT]');
    adminApp = defaultApp || initializeApp({ credential: cert(serviceAccount) });
  }
  const db =
    !DATABASE_ID || DATABASE_ID === '(default)'
      ? getFirestore(adminApp)
      : getFirestore(adminApp, DATABASE_ID);
  return { auth: getAuth(adminApp), db, isFallback: false as const, projectId: adminProjectId };
}
async function notifyRoomSeatDesign(roomId: string, seatDesign: string) {
  try {
    const { db } = await services();
    const subscribers = await db.collection('ppPartyRooms').doc(roomId).collection('seatDesignSubscriptions').get();
    const connectionIds = subscribers.docs.map(doc => String(doc.data().connectionId || '')).filter(Boolean);
    if (connectionIds.length) await ws.send(connectionIds, { type: 'entity.update', entity_type: 'party_room_seat_design', entity_id: roomId, data: { seatDesign } });
  } catch (e) { console.warn('Party seat theme notification failed:', e); }
}
async function verifiedUser(ctx) {
  const body = (ctx.body || {}) as { firebaseToken?: string };
  const header = ctx.event?.headers?.authorization || ctx.event?.headers?.Authorization || '';
  const token = body.firebaseToken || String(header).replace(/^Bearer\s+/i, '');
  if (!token) throw new Error('Sign in is required.');
  const svc = await services();
  let decoded: any;
  if (svc.isFallback) {
    decoded = await svc.auth.verifyIdToken(token);
  } else {
    const tokenAud = peekJwtAud(token);
    if (tokenAud && EXTRA_AUTH_PROJECT_IDS.has(tokenAud) && tokenAud !== svc.projectId) {
      decoded = await getVerifierAuth(tokenAud).verifyIdToken(token);
    } else {
      decoded = await svc.auth.verifyIdToken(token);
    }
    if (decoded?.uid && !ensuredUids.has(decoded.uid)) {
      const userRef = svc.db.collection('ppUsers').doc(decoded.uid);
      const userSnap = await userRef.get();
      if (!userSnap.exists) {
        await userRef.set({
          uid: decoded.uid,
          email: decoded.email || '',
          displayName: decoded.name || (decoded.email ? String(decoded.email).split('@')[0] : 'Pardais Member'),
          photoURL: decoded.picture || '',
          username: 'pardais' + String(decoded.uid).slice(-6).toLowerCase(),
          accountStatus: 'active',
          coinBalance: 0,
          earningDiamonds: 0,
          level: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
        }, { merge: true });
      }
      ensuredUids.add(decoded.uid);
    }
  }
  return decoded;
}
function makeUid(uid) { return createHash('sha256').update(uid).digest().readUInt32BE(0) || 1; }
function safeChannel(value) {
  const channel = String(value || '').trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 60);
  return channel.length >= 3 ? channel : 'pardais-' + randomUUID().slice(0, 12);
}
async function readFirstSecret(names: string[]): Promise<string> {
  for (const name of names) {
    try {
      const value = await secrets.readSecret(name);
      if (typeof value === 'string' && value.trim()) return value.trim();
    } catch {
      // Try the next supported Railway/environment variable alias.
    }
  }
  return '';
}
async function r2() {
  // Support both canonical CLOUDFLARE_R2_* names and the shorter R2_* names
  // already configured in Railway. Existing Railway values do not need renaming.
  const [accountId, accessKeyId, secretAccessKey, bucket, publicBase] = await Promise.all([
    readFirstSecret(['CLOUDFLARE_R2_ACCOUNT_ID', 'R2_ACCOUNT_ID']),
    readFirstSecret(['CLOUDFLARE_R2_ACCESS_KEY_ID', 'R2_ACCESS_KEY_ID']),
    readFirstSecret(['CLOUDFLARE_R2_SECRET_ACCESS_KEY', 'R2_SECRET_ACCESS_KEY']),
    readFirstSecret(['CLOUDFLARE_R2_BUCKET_NAME', 'R2_BUCKET_NAME']),
    readFirstSecret(['CLOUDFLARE_R2_PUBLIC_BASE_URL', 'R2_PUBLIC_URL']),
  ]);
  const missing = [
    !accountId && 'CLOUDFLARE_R2_ACCOUNT_ID (or R2_ACCOUNT_ID)',
    !accessKeyId && 'CLOUDFLARE_R2_ACCESS_KEY_ID (or R2_ACCESS_KEY_ID)',
    !secretAccessKey && 'CLOUDFLARE_R2_SECRET_ACCESS_KEY (or R2_SECRET_ACCESS_KEY)',
    !bucket && 'CLOUDFLARE_R2_BUCKET_NAME (or R2_BUCKET_NAME)',
    !publicBase && 'CLOUDFLARE_R2_PUBLIC_BASE_URL (or R2_PUBLIC_URL)',
  ].filter(Boolean);
  if (missing.length) throw new Error('Missing required R2 server environment variable(s): ' + missing.join(', '));
  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket,
    publicBase: publicBase.replace(/\/$/, ''),
  };
}
function hmac(key, value, encoding) {
  const digest = createHmac('sha256', key).update(value, 'utf8');
  return encoding === 'hex' ? digest.digest('hex') : digest.digest();
}
async function signedR2GetUrl(key: string) {
  const storage = await r2();
  const now = new Date();
  if (!Number.isFinite(now.getTime())) throw new Error('Server clock is invalid.');
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const host = storage.accountId + '.r2.cloudflarestorage.com';
  const canonicalUri = '/' + encodeURIComponent(storage.bucket) + '/' +
    key.split('/').map(segment => encodeURIComponent(segment)).join('/');
  const scope = dateStamp + '/auto/s3/aws4_request';
  const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, c =>
    '%' + c.charCodeAt(0).toString(16).toUpperCase()
  );
  const query = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', storage.accessKeyId + '/' + scope],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', '3600'],
    ['X-Amz-SignedHeaders', 'host'],
  ].sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => encode(k) + '=' + encode(v)).join('&');
  const nl = String.fromCharCode(10);
  const canonicalRequest = ['GET', canonicalUri, query, 'host:' + host + nl, 'host', 'UNSIGNED-PAYLOAD'].join(nl);
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonicalRequest).digest('hex')].join(nl);
  const dateKey = hmac('AWS4' + storage.secretAccessKey, dateStamp);
  const regionKey = hmac(dateKey, 'auto');
  const serviceKey = hmac(regionKey, 's3');
  const signingKey = hmac(serviceKey, 'aws4_request');
  const signature = hmac(signingKey, stringToSign, 'hex');
  return 'https://' + host + canonicalUri + '?' + query + '&X-Amz-Signature=' + signature;
}

function createR2PostPolicy({ accountId, accessKeyId, secretAccessKey, bucket, key, contentType }) {
  const now = new Date();
  if (!Number.isFinite(now.getTime())) throw new Error('Server clock is invalid; cannot sign upload request.');
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const credential = accessKeyId + '/' + dateStamp + '/auto/s3/aws4_request';
  const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
  const fields: Record<string, string> = {
    key,
    'Content-Type': contentType,
    'x-amz-algorithm': 'AWS4-HMAC-SHA256',
    'x-amz-credential': credential,
    'x-amz-date': amzDate,
  };
  const policy = {
    expiration: expiresAt,
    conditions: [
      { bucket },
      { key },
      { 'Content-Type': contentType },
      { 'x-amz-algorithm': fields['x-amz-algorithm'] },
      { 'x-amz-credential': credential },
      { 'x-amz-date': amzDate },
      ['content-length-range', 1, 100 * 1024 * 1024],
    ],
  };
  const policyBase64 = Buffer.from(JSON.stringify(policy)).toString('base64');
  const dateKey = hmac('AWS4' + secretAccessKey, dateStamp);
  const regionKey = hmac(dateKey, 'auto');
  const serviceKey = hmac(regionKey, 's3');
  const signingKey = hmac(serviceKey, 'aws4_request');
  fields.policy = policyBase64;
  fields['x-amz-signature'] = hmac(signingKey, policyBase64, 'hex');
  return {
    uploadUrl: 'https://' + accountId + '.r2.cloudflarestorage.com/' + encodeURIComponent(bucket),
    fields,
  };
}
async function agoraCredentials(channel, uid, role) {
  const [appId, certificate] = await Promise.all([
    secrets.readSecret('AGORA_APP_ID'),
    secrets.readSecret('AGORA_APP_CERTIFICATE'),
  ]);
  const ttl = 3600;
  return {
    appId, channel, uid, expiresIn: ttl,
    token: RtcTokenBuilder.buildTokenWithUid(
      appId, certificate, channel, uid,
      role === 'audience' ? RtcRole.SUBSCRIBER : RtcRole.PUBLISHER,
      ttl, ttl
    ),
  };
}
export const handler = router({
  'GET /api/_healthcheck': [async () => json({ message: 'Success' })],
  'GET /api/integrations/status': [async () => {
    const names = await secrets.listSecretNames();
    const groups = [
      ['FIREBASE_ADMIN_SERVICE_ACCOUNT_JSON'],
      ['CLOUDFLARE_R2_ACCOUNT_ID', 'R2_ACCOUNT_ID'],
      ['CLOUDFLARE_R2_ACCESS_KEY_ID', 'R2_ACCESS_KEY_ID'],
      ['CLOUDFLARE_R2_SECRET_ACCESS_KEY', 'R2_SECRET_ACCESS_KEY'],
      ['CLOUDFLARE_R2_BUCKET_NAME', 'R2_BUCKET_NAME'],
      ['CLOUDFLARE_R2_PUBLIC_BASE_URL', 'R2_PUBLIC_URL'],
      ['AGORA_APP_ID'],
      ['AGORA_APP_CERTIFICATE'],
    ];
    const missing = groups.filter(group => !group.some(name => names.includes(name))).map(group => group.join(' or '));
    return json({ configured: missing.length === 0, missing });
  }],
  'POST /api/profile/upload': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { kind?:string; contentType?:string; dataBase64?:string };
      const kind = String(body.kind || '');
      const contentType = String(body.contentType || '');
      const dataBase64 = String(body.dataBase64 || '');
      if (!['avatar','cover'].includes(kind)) return error('Invalid profile image type.',400);
      if (!['image/jpeg','image/png','image/webp'].includes(contentType)) return error('Use a JPG, PNG or WebP image.',400);
      if (!dataBase64 || dataBase64.length > 7_500_000) return error('Image is too large. Choose a smaller image.',413);
      const bytes = Buffer.from(dataBase64, 'base64');
      if (!bytes.length || bytes.length > 5 * 1024 * 1024) return error('Image must be 5 MB or smaller.',413);
      const storage = await r2();
      const ext = contentType === 'image/jpeg' ? 'jpg' : contentType === 'image/png' ? 'png' : 'webp';
      const key = 'profiles/' + user.uid + '/' + kind + '/' + randomUUID() + '.' + ext;
      const client = new S3Client({
        region: 'auto',
        endpoint: 'https://' + storage.accountId + '.r2.cloudflarestorage.com',
        credentials: {
          accessKeyId: storage.accessKeyId,
          secretAccessKey: storage.secretAccessKey,
        },
        forcePathStyle: true,
      });
      await client.send(new PutObjectCommand({
        Bucket: storage.bucket,
        Key: key,
        Body: bytes,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000, immutable',
      }));
      if (!storage.publicBase) return error('R2 upload succeeded, but the public R2 domain is not configured.',503);
      return json({ uploaded:true, key, publicUrl:storage.publicBase + '/' + key });
    } catch (e) {
      console.error('Profile image upload failed:', e);
      return error(e instanceof Error ? e.message : 'Could not upload profile image.',500);
    }
  }],
  'POST /api/profile/upload-url': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { contentType?:string; size?:number; kind?:string };
      const contentType=String(body.contentType||'');
      const size=Number(body.size||0);
      const kind=String(body.kind||'');
      if(!['avatar','cover'].includes(kind))return error('Choose a profile photo or cover image.',400);
      if(!['image/jpeg','image/png','image/webp'].includes(contentType))return error('Use a JPG, PNG or WebP image.',400);
      if(!Number.isFinite(size)||size<1||size>8*1024*1024)return error('Profile images must be 8 MB or smaller.',400);
      const storage=await r2();
      if(!storage.publicBase)return error('R2 public domain is not configured. Set CLOUDFLARE_R2_PUBLIC_BASE_URL.',503);
      const ext=contentType==='image/jpeg'?'jpg':contentType==='image/png'?'png':'webp';
      const key='profiles/'+user.uid+'/'+kind+'/'+randomUUID()+'.'+ext;
      const now=new Date();
      const amzDate=now.toISOString().replace(/[-:]/g,'').replace(/\\.\\d{3}/,'');
      const dateStamp=amzDate.slice(0,8);
      const host=storage.accountId+'.r2.cloudflarestorage.com';
      const canonicalUri='/'+encodeURIComponent(storage.bucket)+'/'+key.split('/').map(segment=>encodeURIComponent(segment)).join('/');
      const scope=dateStamp+'/auto/s3/aws4_request';
      const encode=(value:string)=>encodeURIComponent(value).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
      const query=[['X-Amz-Algorithm','AWS4-HMAC-SHA256'],['X-Amz-Credential',storage.accessKeyId+'/'+scope],['X-Amz-Date',amzDate],['X-Amz-Expires','900'],['X-Amz-SignedHeaders','host']].sort((a,b)=>a[0].localeCompare(b[0])).map(([k,v])=>encode(k)+'='+encode(v)).join('&');
      const nl=String.fromCharCode(10);
      const canonicalRequest=['PUT',canonicalUri,query,'host:'+host+nl,'host','UNSIGNED-PAYLOAD'].join(nl);
      const stringToSign=['AWS4-HMAC-SHA256',amzDate,scope,createHash('sha256').update(canonicalRequest).digest('hex')].join(nl);
      const dateKey=hmac('AWS4'+storage.secretAccessKey,dateStamp);
      const regionKey=hmac(dateKey,'auto');
      const serviceKey=hmac(regionKey,'s3');
      const signingKey=hmac(serviceKey,'aws4_request');
      const signature=hmac(signingKey,stringToSign,'hex');
      return json({uploadUrl:'https://'+host+canonicalUri+'?'+query+'&X-Amz-Signature='+signature,key,publicUrl:storage.publicBase+'/'+key,expiresIn:900});
    } catch(e){return error(e instanceof Error?e.message:'Could not prepare profile image upload.',500);}
  }],
  'POST /api/reels/upload-url': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { contentType?: string; size?: number };
      const contentType = String(body.contentType || '');
      const size = Number(body.size || 0);
      if (!['video/mp4','video/webm','video/quicktime'].includes(contentType)) return error('Choose an MP4, WebM or MOV video.', 400);
      if (!Number.isFinite(size) || size < 1 || size > 100 * 1024 * 1024) return error('Video must be 100 MB or smaller.', 400);
      const storage = await r2();
      const ext = contentType === 'video/webm' ? 'webm' : contentType === 'video/quicktime' ? 'mov' : 'mp4';
      const key = 'reels/' + user.uid + '/' + randomUUID() + '.' + ext;
      const now = new Date();
      if (!Number.isFinite(now.getTime())) throw new Error('Server clock is invalid.');
      const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
      const dateStamp = amzDate.slice(0, 8);
      const host = storage.accountId + '.r2.cloudflarestorage.com';
      const canonicalUri = '/' + encodeURIComponent(storage.bucket) + '/' + key.split('/').map(segment => encodeURIComponent(segment)).join('/');
      const scope = dateStamp + '/auto/s3/aws4_request';
      const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
      const query = [['X-Amz-Algorithm','AWS4-HMAC-SHA256'],['X-Amz-Credential',storage.accessKeyId + '/' + scope],['X-Amz-Date',amzDate],['X-Amz-Expires','900'],['X-Amz-SignedHeaders','host']].sort((a,b) => a[0].localeCompare(b[0])).map(([k,v]) => encode(k) + '=' + encode(v)).join('&');
      const nl = String.fromCharCode(10);
      const canonicalRequest = ['PUT', canonicalUri, query, 'host:' + host + nl, 'host', 'UNSIGNED-PAYLOAD'].join(nl);
      const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonicalRequest).digest('hex')].join(nl);
      const dateKey = hmac('AWS4' + storage.secretAccessKey, dateStamp);
      const regionKey = hmac(dateKey, 'auto');
      const serviceKey = hmac(regionKey, 's3');
      const signingKey = hmac(serviceKey, 'aws4_request');
      const signature = hmac(signingKey, stringToSign, 'hex');
      const uploadUrl = 'https://' + host + canonicalUri + '?' + query + '&X-Amz-Signature=' + signature;
      return json({ uploadUrl, method: 'PUT', key, publicUrl: storage.publicBase + '/' + key, expiresIn: 900 });
    } catch (e) {
      console.error('Reel upload URL error:', e);
      return error(e instanceof Error ? e.message : 'Could not prepare reel upload.', 500);
    }
  }],
  'POST /api/reels/verify-upload': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { key?: string };
      if (!body.key || !body.key.startsWith('reels/' + user.uid + '/')) return error('Invalid reel upload.', 400);
      const storage = await r2();
      const now = new Date();
      if (!Number.isFinite(now.getTime())) throw new Error('Server clock is invalid.');
      const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
      const dateStamp = amzDate.slice(0, 8);
      const host = storage.accountId + '.r2.cloudflarestorage.com';
      const canonicalUri = '/' + encodeURIComponent(storage.bucket) + '/' +
        body.key.split('/').map(segment => encodeURIComponent(segment)).join('/');
      const payloadHash = createHash('sha256').update('').digest('hex');
      const canonicalHeaders =
        'host:' + host + '\n' +
        'x-amz-content-sha256:' + payloadHash + '\n' +
        'x-amz-date:' + amzDate + '\n';
      const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
      const canonicalRequest = [
        'HEAD', canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash,
      ].join('\n');
      const scope = dateStamp + '/auto/s3/aws4_request';
      const stringToSign = [
        'AWS4-HMAC-SHA256', amzDate, scope,
        createHash('sha256').update(canonicalRequest).digest('hex'),
      ].join('\n');
      const dateKey = hmac('AWS4' + storage.secretAccessKey, dateStamp);
      const regionKey = hmac(dateKey, 'auto');
      const serviceKey = hmac(regionKey, 's3');
      const signingKey = hmac(serviceKey, 'aws4_request');
      const signature = hmac(signingKey, stringToSign, 'hex');
      const authorization = 'AWS4-HMAC-SHA256 Credential=' +
        storage.accessKeyId + '/' + scope +
        ', SignedHeaders=' + signedHeaders + ', Signature=' + signature;
      const response = await fetch('https://' + host + canonicalUri, {
        method: 'HEAD',
        headers: {
          Authorization: authorization,
          'x-amz-content-sha256': payloadHash,
          'x-amz-date': amzDate,
        },
      });
      if (response.status === 404) return json({ uploaded: false });
      if (!response.ok) {
        const details = await response.text().catch(() => '');
        console.error('R2 direct HEAD verification failed:', response.status, details.slice(0, 500));
        return error('Cloudflare R2 rejected the verification request (' + response.status + '). Check the R2 API token and signature.', 502);
      }
      return json({
        uploaded: true,
        size: Number(response.headers.get('content-length') || 0),
        contentType: response.headers.get('content-type') || '',
      });
    } catch (e) {
      console.error('Reel upload verification error:', e);
      return error(e instanceof Error ? e.message : 'Could not verify reel upload.', 500);
    }
  }],
  'POST /api/reels/publish': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { key?: string; caption?: string; hashtags?: string[]; privacy?: string; sound?: string; publicUrl?: string; soundSourceReelId?: string };
      if (!body.key || !body.key.startsWith('reels/' + user.uid + '/')) return error('Invalid reel upload.', 400);
      const { db } = await services();
      let soundSourceKey = '';
      if (body.soundSourceReelId) { const source = await db.collection('ppReels').doc(body.soundSourceReelId).get(); if (!source.exists || source.data()?.status !== 'published' || source.data()?.privacy !== 'Public') return error('Selected sound is no longer available.', 404); soundSourceKey = String(source.data()?.objectKey || ''); if (!soundSourceKey.startsWith('reels/')) return error('Selected sound is invalid.', 400); }
      const ref = await db.collection('ppReels').add({
        ownerUid: user.uid, ownerName: user.name || user.email || 'Pardais Member',
        objectKey: body.key, videoUrl: body.publicUrl || '',
        caption: String(body.caption || '').slice(0, 220),
        hashtags: Array.isArray(body.hashtags) ? body.hashtags.slice(0, 12) : [],
        privacy: body.privacy === 'Private' ? 'Private' : 'Public',
        sound: String(body.sound || '').slice(0, 100), soundSourceKey,
        status: 'published', createdAt: new Date(), likesCount: 0, commentsCount: 0,
      });
      return json({ published: true, reelId: ref.id });
    } catch (e) {
      console.error('Reel publish error:', e);
      return error(e instanceof Error ? e.message : 'Could not publish reel.', 500);
    }
  }],
  'GET /api/reels/feed': [async () => {
    try {
      const { db } = await services();
      const snap = await db.collection('ppReels').orderBy('createdAt', 'desc').limit(100).get();
      const publicDocs = snap.docs.filter(d => {
        const data = d.data();
        return data.status === 'published' && data.privacy === 'Public' && String(data.objectKey || '').startsWith('reels/');
      });
      const owners = Array.from(new Set(publicDocs.map(d => String(d.data().ownerUid || '')).filter(Boolean)));
      const profiles = await Promise.all(owners.map(uid => db.collection('ppUsers').doc(uid).get()));
      const profileByUid = new Map(profiles.map(p => [p.id, p.data() || {}]));
      const reels = await Promise.all(publicDocs.map(async d => {
        const data = d.data();
        const profile = (profileByUid.get(String(data.ownerUid || '')) || {}) as Record<string, string>;
        return {
          id: d.id,
          ownerUid: data.ownerUid || '',
          ownerName: profile.displayName || data.ownerName || 'Pardais Party member',
          ownerUsername: profile.username || '',
          ownerPhoto: profile.photoURL || '',
          ownerVip: profile.vipLabel || profile.vipLevel || data.ownerVip || '',
          videoUrl: await signedR2GetUrl(String(data.objectKey)),
          caption: data.caption || '',
          hashtags: Array.isArray(data.hashtags) ? data.hashtags : [],
          sound: data.sound || '',
          soundUrl: data.soundSourceKey ? await signedR2GetUrl(String(data.soundSourceKey)) : '',
          likesCount: Number(data.likesCount || 0),
          commentsCount: Number(data.commentsCount || 0),
          createdAt: data.createdAt?.toDate?.()?.toISOString?.() || null,
        };
      }));
      return json({ reels });
    } catch (e) {
      console.error('Reel feed error:', e);
      return error(e instanceof Error ? e.message : 'Could not load reels.', 500);
    }
  }],
  'POST /api/reels/following-feed': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const follows = await db.collection('ppReelFollows').where('followerUid', '==', user.uid).limit(300).get();
      const followedUids = follows.docs.map(d => String(d.data().followingUid || '')).filter(Boolean);
      if (!followedUids.length) return json({ reels: [], followedUids: [] });
      const snap = await db.collection('ppReels').orderBy('createdAt', 'desc').limit(200).get();
      const followedSet = new Set(followedUids);
      const docs = snap.docs.filter(d => {
        const data = d.data();
        return followedSet.has(String(data.ownerUid || '')) && data.status === 'published' &&
          data.privacy === 'Public' && String(data.objectKey || '').startsWith('reels/');
      });
      const profiles = await Promise.all(followedUids.map(uid => db.collection('ppUsers').doc(uid).get()));
      const profileByUid = new Map(profiles.map(p => [p.id, p.data() || {}]));
      const reels = await Promise.all(docs.map(async d => {
        const data = d.data();
        const profile = (profileByUid.get(String(data.ownerUid || '')) || {}) as Record<string, string>;
        return {
          id: d.id,
          ownerUid: data.ownerUid || '',
          ownerName: profile.displayName || data.ownerName || 'Pardais Party member',
          ownerUsername: profile.username || '',
          ownerPhoto: profile.photoURL || '',
          ownerVip: profile.vipLabel || profile.vipLevel || data.ownerVip || '',
          videoUrl: await signedR2GetUrl(String(data.objectKey)),
          caption: data.caption || '',
          hashtags: Array.isArray(data.hashtags) ? data.hashtags : [],
          sound: data.sound || '',
          soundUrl: data.soundSourceKey ? await signedR2GetUrl(String(data.soundSourceKey)) : '',
          likesCount: Number(data.likesCount || 0),
          commentsCount: Number(data.commentsCount || 0),
          createdAt: data.createdAt?.toDate?.()?.toISOString?.() || null,
        };
      }));
      return json({ reels, followedUids });
    } catch (e) {
      console.error('Following reel feed error:', e);
      return error(e instanceof Error ? e.message : 'Could not load followed creators.', 500);
    }
  }],
  'GET /api/reels/play/:id': [async (ctx) => {
    try {
      const { db } = await services();
      const snap = await db.collection('ppReels').doc(ctx.params.id).get();
      if (!snap.exists) return error('Reel not found.', 404);
      const reel = snap.data() || {};
      if (reel.status !== 'published' || reel.privacy !== 'Public') return error('This reel is not public.', 403);
      const key = String(reel.objectKey || '');
      if (!key.startsWith('reels/') || key.includes('..')) return error('Reel media path is invalid.', 404);
      const url = await signedR2GetUrl(key);
      return {
        statusCode: 302,
        headers: { Location: url, 'Cache-Control': 'private, no-store' },
        body: '',
      };
    } catch (e) {
      console.error('Reel playback redirect error:', e);
      return error(e instanceof Error ? e.message : 'Could not open reel video.', 500);
    }
  }],
  'POST /api/reels/profile': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const snap = await db.collection('ppReels').where('ownerUid', '==', user.uid).limit(100).get();
      const ownReels = snap.docs
        .map(d => ({ id: d.id, data: d.data() }))
        .filter(item => item.data.status === 'published' && String(item.data.objectKey || '').startsWith('reels/'))
        .sort((a, b) => {
          const aTime = a.data.createdAt?.toDate?.()?.getTime?.() || 0;
          const bTime = b.data.createdAt?.toDate?.()?.getTime?.() || 0;
          return bTime - aTime;
        });
      const reels = await Promise.all(ownReels.map(async item => ({
        id: item.id,
        ...item.data,
        videoUrl: await signedR2GetUrl(String(item.data.objectKey)),
        createdAt: item.data.createdAt?.toDate?.()?.toISOString?.() || null,
      })));
      return json({ reels });
    } catch (e) {
      console.error('Reel profile list error:', e);
      return error(e instanceof Error ? e.message : 'Could not load your profile videos.', 500);
    }
  }],
  'POST /api/reels/like': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { reelId?: string };
      if (!body.reelId) return error('Reel ID is required.', 400);
      const { db } = await services();
      const reelRef = db.collection('ppReels').doc(body.reelId);
      const likeRef = reelRef.collection('likes').doc(user.uid);
      const result = await db.runTransaction(async tx => {
        const [reelSnap, likeSnap] = await Promise.all([tx.get(reelRef), tx.get(likeRef)]);
        if (!reelSnap.exists || reelSnap.data()?.status !== 'published') throw new Error('Reel not found.');
        if (likeSnap.exists) {
          tx.delete(likeRef);
          tx.update(reelRef, { likesCount: Math.max(0, Number(reelSnap.data()?.likesCount || 0) - 1) });
          return { liked: false, likesCount: Math.max(0, Number(reelSnap.data()?.likesCount || 0) - 1) };
        }
        tx.set(likeRef, { uid: user.uid, createdAt: new Date() });
        tx.update(reelRef, { likesCount: Number(reelSnap.data()?.likesCount || 0) + 1 });
        return { liked: true, likesCount: Number(reelSnap.data()?.likesCount || 0) + 1 };
      });
      return json(result);
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not update like.', 400);
    }
  }],
  'GET /api/reels/comments/:id': [async (ctx) => {
    try {
      const { db } = await services();
      const snap = await db.collection('ppReels').doc(ctx.params.id).collection('comments').orderBy('createdAt', 'asc').limit(100).get();
      return json({ comments: snap.docs.map(d => ({ id: d.id, ...d.data(), createdAt: d.data().createdAt?.toDate?.()?.toISOString?.() || null })) });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not load comments.', 500);
    }
  }],
  'POST /api/reels/comment': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { reelId?: string; text?: string; replyTo?: string; mentions?: string[] };
      const text = String(body.text || '').trim().slice(0, 1000);
      if (!body.reelId || !text) return error('A reel and comment are required.', 400);
      const { db } = await services();
      const reelRef = db.collection('ppReels').doc(body.reelId);
      const reelSnap = await reelRef.get();
      if (!reelSnap.exists || reelSnap.data()?.status !== 'published') return error('Reel not found.', 404);
      const commentRef = await reelRef.collection('comments').add({
        uid: user.uid,
        name: user.name || user.email || 'Pardais Party member',
        text,
        replyTo: String(body.replyTo || '').slice(0, 128),
        mentions: Array.isArray(body.mentions) ? body.mentions.slice(0, 10) : [],
        createdAt: new Date(),
      });
      await reelRef.update({ commentsCount: Number(reelSnap.data()?.commentsCount || 0) + 1 });
      return json({ created: true, id: commentRef.id });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not post comment.', 500);
    }
  }],
  'POST /api/reels/follow': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { ownerUid?: string };
      if (!body.ownerUid || body.ownerUid === user.uid) return error('A valid creator is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppReelFollows').doc(user.uid + '_' + body.ownerUid);
      const snap = await ref.get();
      if (snap.exists) {
        await ref.delete();
        return json({ following: false });
      }
      await ref.set({ followerUid: user.uid, followingUid: body.ownerUid, createdAt: new Date() });
      return json({ following: true });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not update follow.', 500);
    }
  }],
  'POST /api/reels/save': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { reelId?: string };
      if (!body.reelId) return error('Reel ID is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppReelSaves').doc(user.uid).collection('items').doc(body.reelId);
      const snap = await ref.get();
      if (snap.exists) {
        await ref.delete();
        return json({ saved: false });
      }
      await ref.set({ reelId: body.reelId, savedAt: new Date() });
      return json({ saved: true });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not save reel.', 500);
    }
  }],
  'POST /api/agora/token': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { channel?: string; role?: string };
      return json(await agoraCredentials(safeChannel(body.channel), makeUid(user.uid), body.role || 'publisher'));
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not create Agora token.', 500); }
  }],
  'POST /api/live/start': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { title?: string };
      const title = String(body.title || '').trim().slice(0, 100);
      if (!title) return error('Live title is required.', 400);
      const channel = safeChannel('pp-' + user.uid.slice(0, 10) + '-' + randomUUID().slice(0, 8));
      const uid = makeUid(user.uid);
      const [rtc, { db }] = await Promise.all([agoraCredentials(channel, uid, 'publisher'), services()]);
      await enforceUserAccess(db, user, ctx, 'live');
      const profileSnap = await db.collection('ppUsers').doc(user.uid).get();
      const profile = profileSnap.data() || {};
      const host = { uid: user.uid, displayName: profile.displayName || user.name || 'Pardais Member', username: profile.username || '', publicId: profile.publicId || profile.uniqueId || profile.username || '', photoURL: profile.photoURL || '', level: Number(profile.level || profile.userLevel || 1), vipLevel: profile.vipLevel || '', vipLabel: profile.vipLabel || '', cameraOn: true };
      const liveRef = await db.collection('ppLiveStreams').add({ ownerUid: user.uid, hostName: host.displayName, host, title, channel, agoraUid: uid, status: 'live', viewers: 0, startedAt: new Date() });
      return json({ ...rtc, liveId: liveRef.id, host });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not start live.', 500); }
  }],
  'POST /api/live/join': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string };
      if (!body.liveId) return error('Live session ID is required.', 400);
      const { db } = await services();
      const snap = await db.collection('ppLiveStreams').doc(body.liveId).get();
      if (!snap.exists || snap.data()?.status !== 'live') return error('This live broadcast has ended.', 404);
      const live = snap.data()!;
      const rtc = await agoraCredentials(String(live.channel), makeUid(user.uid), 'audience');
      const profileSnap = await db.collection('ppUsers').doc(String(live.ownerUid)).get();
      const profile = profileSnap.data() || {};
      const host = { ...(live.host || {}), uid: live.ownerUid, displayName: profile.displayName || live.hostName || 'Pardais Member', username: profile.username || '', publicId: profile.publicId || profile.uniqueId || profile.username || '', photoURL: profile.photoURL || '', level: Number(profile.level || profile.userLevel || 1), vipLevel: profile.vipLevel || '', vipLabel: profile.vipLabel || '', cameraOn: live.cameraOn !== false };
      const viewerProfile = (await db.collection('ppUsers').doc(user.uid).get()).data() || {};
      const joinEvent = { uid: user.uid, name: viewerProfile.displayName || user.name || 'Member', level: Number(viewerProfile.level || viewerProfile.userLevel || 1), photoURL: viewerProfile.photoURL || '', createdAt: new Date() };
      await snap.ref.collection('joinEvents').add(joinEvent);
      const followSnap = await db.collection('ppReelFollows').doc(user.uid + '_' + String(live.ownerUid)).get();
      await snap.ref.update({ viewers: (Number(live.viewers || 0) + 1) });
      return json({ ...rtc, liveId: body.liveId, host, viewers: Number(live.viewers || 0) + 1, following: followSnap.exists });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not join live.', 500); }
  }],
  'POST /api/live/end': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string };
      if (!body.liveId) return error('Live session ID is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppLiveStreams').doc(body.liveId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.ownerUid !== user.uid) return error('Live stream not found.', 404);
      await ref.update({ status: 'ended', endedAt: new Date(), cameraOn: false });
      return json({ ended: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not end live.', 500); }
  }],
  'POST /api/live/camera': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string; cameraOn?: boolean };
      if (!body.liveId || typeof body.cameraOn !== 'boolean') return error('Live and camera state are required.', 400);
      const { db } = await services();
      const ref = db.collection('ppLiveStreams').doc(body.liveId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.ownerUid !== user.uid || snap.data()?.status !== 'live') return error('Active host session not found.', 404);
      await ref.update({ cameraOn: body.cameraOn, updatedAt: new Date() });
      return json({ cameraOn: body.cameraOn });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update camera state.', 500); }
  }],
  'GET /api/live/status/:id': [async (ctx) => {
    try {
      const { db } = await services();
      const snap = await db.collection('ppLiveStreams').doc(ctx.params.id).get();
      if (!snap.exists) return error('Live not found.', 404);
      const live = snap.data()!;
      const events = await snap.ref.collection('joinEvents').orderBy('createdAt', 'desc').limit(1).get();
      const latestEntry = events.empty ? null : { id: events.docs[0].id, ...events.docs[0].data() };
      return json({ status: live.status, cameraOn: live.cameraOn !== false, viewers: Number(live.viewers || 0), heartCount: Number(live.heartCount || 0), startedAt: live.startedAt?.toDate?.()?.toISOString?.() || null, latestEntry });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load live status.', 500); }
  }],
  'POST /api/live/heart': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string };
      if (!body.liveId) return error('Live session ID is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppLiveStreams').doc(body.liveId);
      const heartCount = await db.runTransaction(async tx => {
        const snap = await tx.get(ref);
        if (!snap.exists || snap.data()?.status !== 'live') throw new Error('This live has ended.');
        const next = Number(snap.data()?.heartCount || 0) + 1;
        tx.update(ref, { heartCount: next, lastHeartAt: new Date(), lastHeartBy: user.uid });
        return next;
      });
      return json({ sent: true, heartCount });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not send heart.', 400); }
  }],
  'POST /api/live/comment': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string; text?: string; replyTo?: { id?: string; name?: string; text?: string } | null };
      const text = String(body.text || '').trim().slice(0, 500);
      if (!body.liveId || !text) return error('Live and comment are required.', 400);
      const { db } = await services();
      const liveRef = db.collection('ppLiveStreams').doc(body.liveId);
      const live = await liveRef.get();
      if (!live.exists || live.data()?.status !== 'live') return error('This live has ended.', 404);
      const profile = (await db.collection('ppUsers').doc(user.uid).get()).data() || {};
      const ref = await liveRef.collection('comments').add({ uid: user.uid, name: profile.displayName || user.name || 'Member', level: Number(profile.level || profile.userLevel || 1), text, replyTo: body.replyTo || null, createdAt: new Date(), updatedAt: new Date() });
      return json({ created: true, id: ref.id });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not send comment.', 500); }
  }],
  'POST /api/live/comment/update': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string; commentId?: string; text?: string };
      const text = String(body.text || '').trim().slice(0, 500);
      if (!body.liveId || !body.commentId || !text) return error('Comment and text are required.', 400);
      const { db } = await services();
      const ref = db.collection('ppLiveStreams').doc(body.liveId).collection('comments').doc(body.commentId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.uid !== user.uid) return error('You can only edit your own comment.', 403);
      await ref.update({ text, updatedAt: new Date() });
      return json({ updated: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update comment.', 500); }
  }],
  'POST /api/live/comment/delete': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string; commentId?: string };
      if (!body.liveId || !body.commentId) return error('Comment is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppLiveStreams').doc(body.liveId).collection('comments').doc(body.commentId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.uid !== user.uid) return error('You can only delete your own comment.', 403);
      await ref.delete();
      return json({ deleted: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not delete comment.', 500); }
  }],
  'GET /api/live/comments/:id': [async (ctx) => {
    try {
      const { db } = await services();
      const liveRef = db.collection('ppLiveStreams').doc(ctx.params.id);
      const snap = await liveRef.get();
      if (!snap.exists) return error('Live not found.', 404);
      const comments = await liveRef.collection('comments').orderBy('createdAt', 'asc').limit(100).get();
      return json({ comments: comments.docs.map(d => ({ id: d.id, ...d.data() })) });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load live comments.', 500); }
  }],
  'POST /api/live/follow': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { ownerUid?: string };
      if (!body.ownerUid || body.ownerUid === user.uid) return error('A valid host is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppReelFollows').doc(user.uid + '_' + body.ownerUid);
      const snap = await ref.get();
      if (snap.exists) { await ref.delete(); return json({ following: false }); }
      await ref.set({ followerUid: user.uid, followingUid: body.ownerUid, createdAt: new Date() });
      return json({ following: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not follow host.', 500); }
  }],
  'POST /api/live/gift': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { liveId?: string; giftName?: string; giftId?: string };
      const giftName = String(body.giftName || '').trim().slice(0, 40);
      if (!body.liveId || (!giftName && !body.giftId)) return error('Choose a gift.', 400);
      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'wallet');
      const liveRef = db.collection('ppLiveStreams').doc(body.liveId);
      const senderRef = db.collection('ppUsers').doc(user.uid);
      const defaultPrices: Record<string, number> = {
        Rose: 100,
        Heart: 250,
        Butterfly: 500,
        Diamond: 1000,
        Crown: 5000,
      };
      let unitCoins = defaultPrices[giftName] || 100;
      let resolvedName = giftName || 'Gift';
      if (body.giftId) {
        const gSnap = await db.collection('ppGiftCatalog').doc(String(body.giftId)).get();
        if (gSnap.exists) {
          unitCoins = Math.max(1, Math.floor(Number(gSnap.data()?.coins || unitCoins)));
          resolvedName = String(gSnap.data()?.name || resolvedName);
        }
      }
      const result = await db.runTransaction(async (tx) => {
        const [liveSnap, senderSnap] = await Promise.all([tx.get(liveRef), tx.get(senderRef)]);
        if (!liveSnap.exists || liveSnap.data()?.status !== 'live') throw new Error('This live has ended.');
        if (!senderSnap.exists) throw new Error('Account profile not found.');
        const liveData = liveSnap.data()!;
        const hostUid = String(liveData.ownerUid || '');
        const sender = senderSnap.data() || {};
        const balance = Math.max(0, Number(sender.coinBalance ?? sender.coinsBalance ?? sender.walletCoins ?? 0));
        if (balance < unitCoins) throw new Error('Not enough Coins. Please top up your Gifting Wallet.');
        const hostDiamonds = Math.floor(unitCoins * 0.6);
        const appCoins = unitCoins - hostDiamonds;
        const hostRef = hostUid ? db.collection('ppUsers').doc(hostUid) : null;
        const hostSnap = hostRef ? await tx.get(hostRef) : null;
        tx.update(senderRef, {
          coinBalance: balance - unitCoins,
          totalCoinsGifted: Number(sender.totalCoinsGifted || 0) + unitCoins,
          updatedAt: new Date(),
        });
        if (hostRef && hostSnap?.exists) {
          const hp = hostSnap.data() || {};
          tx.update(hostRef, {
            earningDiamonds: Math.max(0, Number(hp.earningDiamonds ?? hp.diamondsBalance ?? 0)) + hostDiamonds,
            updatedAt: new Date(),
          });
        }
        const giftEventRef = liveRef.collection('gifts').doc();
        tx.set(giftEventRef, {
          senderUid: user.uid,
          senderName: sender.displayName || user.name || 'Member',
          giftName: resolvedName,
          coins: unitCoins,
          hostDiamonds,
          appCoins,
          createdAt: new Date(),
        });
        tx.set(db.collection('ppWalletTransactions').doc(), {
          uid: user.uid,
          type: 'gift_sent',
          coinDelta: -unitCoins,
          diamondDelta: 0,
          giftName: resolvedName,
          recipientUid: hostUid,
          createdAt: new Date(),
        });
        if (hostUid) {
          tx.set(db.collection('ppWalletTransactions').doc(), {
            uid: hostUid,
            type: 'gift_received',
            coinDelta: 0,
            diamondDelta: hostDiamonds,
            giftName: resolvedName,
            senderUid: user.uid,
            createdAt: new Date(),
          });
          tx.set(db.collection('ppAppGiftLedger').doc(), {
            liveId: body.liveId,
            senderUid: user.uid,
            recipientUid: hostUid,
            giftName: resolvedName,
            coins: unitCoins,
            hostDiamonds,
            appCoins,
            createdAt: new Date(),
          });
        }
        return { id: giftEventRef.id, coinBalance: balance - unitCoins, hostDiamonds, appCoins };
      });
      return json({ sent: true, ...result });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not send gift.', 400); }
  }],
  'GET /api/live/active': [async () => {
    try {
      const { db } = await services();
      const snap = await db.collection('ppLiveStreams').where('status', '==', 'live').orderBy('startedAt', 'desc').limit(50).get();
      const rawLives = snap.docs.map(d => ({ id: d.id, ...(d.data() as Record<string, any>), startedAt: d.data().startedAt?.toDate?.()?.toISOString?.() || null }));
      const ownerUids = [...new Set(rawLives.map((l: any) => String(l.ownerUid || '')).filter(Boolean))];
      const userMap = new Map<string, any>();
      if (ownerUids.length) {
        const userSnaps = await db.getAll(...ownerUids.map(uid => db.collection('ppUsers').doc(uid)));
        userSnaps.forEach(s => { if (s.exists) userMap.set(s.id, s.data() || {}); });
      }
      const lives = rawLives.map((l: any) => {
        const u = userMap.get(String(l.ownerUid || '')) || {};
        return {
          ...l,
          hostName: u.displayName || l.hostName || 'Pardais Member',
          hostPhoto: l.hostPhoto || u.photoURL || '',
          coverUrl: l.coverUrl || u.coverURL || '',
          hostLevel: Number(u.level || u.userLevel || l.hostLevel || 1),
          hostVip: u.vipLabel || '',
        };
      });
      return json({ lives });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load live streams.', 500); }
  }],
  'GET /api/party/rooms': [async () => {
    try {
      const { db } = await services();
      const snap = await db.collection('ppPartyRooms').where('status', '==', 'active').orderBy('createdAt', 'desc').limit(50).get();
      const rawRooms = snap.docs.map(d => ({ id: d.id, ...(d.data() as Record<string, any>) }));
      const uidSet = new Set<string>();
      rawRooms.forEach((r: any) => {
        if (r.ownerUid) uidSet.add(String(r.ownerUid));
        if (Array.isArray(r.members)) {
          r.members.slice(0, 12).forEach((m: any) => {
            if (m?.uid) uidSet.add(String(m.uid));
          });
        }
      });
      const userMap = new Map<string, any>();
      const uidList = [...uidSet].slice(0, 100);
      if (uidList.length) {
        const userSnaps = await db.getAll(...uidList.map(uid => db.collection('ppUsers').doc(uid)));
        userSnaps.forEach(s => { if (s.exists) userMap.set(s.id, s.data() || {}); });
      }
      const rooms = rawRooms.map((r: any) => {
        const hostProfile = userMap.get(String(r.ownerUid || '')) || {};
        const rawMembers = Array.isArray(r.members) ? r.members : [];
        const enrichedMembers = rawMembers.map((m: any) => {
          const mp = userMap.get(String(m?.uid || '')) || {};
          return {
            uid: String(m?.uid || ''),
            name: String(mp.displayName || m?.name || 'Member'),
            photoURL: String(mp.photoURL || m?.photoURL || ''),
            level: Number(mp.level || mp.userLevel || m?.level || 1),
            seat: m?.seat ?? null,
            isHost: Boolean(m?.isHost || String(m?.uid || '') === String(r.ownerUid || '')),
          };
        });
        return {
          ...r,
          hostName: String(hostProfile.displayName || r.hostName || 'Pardais Host'),
          hostPhoto: String(hostProfile.photoURL || r.hostPhoto || ''),
          hostLevel: Number(hostProfile.level || hostProfile.userLevel || r.hostLevel || 1),
          hostVip: String(hostProfile.vipLabel || r.hostVip || ''),
          hostVerified: Boolean(hostProfile.verifiedTag || hostProfile.kycStatus === 'approved'),
          coverUrl: String(r.coverUrl || hostProfile.coverURL || ''),
          region: String(r.region || 'Pakistan'),
          hostGiftCoins: Number(r.hostGiftCoins || 0),
          members: enrichedMembers,
          createdAt: r.createdAt?.toDate?.()?.toISOString?.() || r.createdAt || null,
        };
      });
      return json({ rooms });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load party rooms.', 500); }
  }],
  'GET /api/party/leaderboard': [async (ctx) => {
    try {
      const { db } = await services();
      const rawCategory = String(ctx.query?.category || 'Top Hosts').toLowerCase();
      const category = rawCategory.includes('gift') ? 'gifters' : 'hosts';
      const period = String(ctx.query?.period || 'Overall');
      const now = Date.now();
      const periodMs: Record<string, number> = {
        Daily: 24 * 60 * 60 * 1000,
        Weekly: 7 * 24 * 60 * 60 * 1000,
        Monthly: 30 * 24 * 60 * 60 * 1000,
      };
      const cutoff = periodMs[period] ? new Date(now - periodMs[period]) : null;

      const scoreByUid = new Map<string, number>();
      try {
        let ledgerQuery: any = db.collection('ppAppGiftLedger');
        if (cutoff) ledgerQuery = ledgerQuery.where('createdAt', '>=', cutoff);
        const ledgerSnap = await ledgerQuery.orderBy('createdAt', 'desc').limit(400).get();
        ledgerSnap.docs.forEach((doc: any) => {
          const d = doc.data() || {};
          const uid = String(category === 'gifters' ? d.senderUid || '' : d.recipientUid || '');
          if (!uid) return;
          const amount = category === 'gifters' ? Number(d.coins || 0) : Number(d.hostDiamonds || Math.floor(Number(d.coins || 0) * 0.6) || 0);
          scoreByUid.set(uid, (scoreByUid.get(uid) || 0) + Math.max(0, amount));
        });
      } catch {
        // Fallback when composite index or ledger is empty
      }

      // Include active rooms' hostGiftCoins and registered users so leaderboard is always populated with real members
      const [roomsSnap, usersSnap] = await Promise.all([
        db.collection('ppPartyRooms').where('status', '==', 'active').limit(50).get(),
        db.collection('ppUsers').limit(60).get(),
      ]);

      if (category === 'hosts') {
        roomsSnap.docs.forEach(doc => {
          const r = doc.data() || {};
          const uid = String(r.ownerUid || '');
          if (!uid) return;
          const roomCoins = Number(r.hostGiftCoins || 0);
          if (roomCoins > (scoreByUid.get(uid) || 0)) {
            scoreByUid.set(uid, roomCoins);
          }
        });
      }

      const userMap = new Map<string, any>();
      usersSnap.docs.forEach(doc => {
        const u = doc.data() || {};
        userMap.set(doc.id, u);
        if (!scoreByUid.has(doc.id)) {
          const fallbackScore = category === 'hosts'
            ? Number(u.earningDiamonds ?? u.diamondsBalance ?? 0)
            : Number(u.totalCoinsGifted ?? u.giftedCoins ?? 0);
          if (fallbackScore > 0 || scoreByUid.size < 25) {
            scoreByUid.set(doc.id, fallbackScore);
          }
        }
      });

      const missingUids = [...scoreByUid.keys()].filter(uid => !userMap.has(uid)).slice(0, 60);
      if (missingUids.length) {
        const extraSnaps = await db.getAll(...missingUids.map(uid => db.collection('ppUsers').doc(uid)));
        extraSnaps.forEach(s => { if (s.exists) userMap.set(s.id, s.data() || {}); });
      }

      const activeHostRoomByUid = new Map<string, any>();
      roomsSnap.docs.forEach(doc => {
        const r = doc.data() || {};
        if (r.ownerUid) activeHostRoomByUid.set(String(r.ownerUid), { roomId: doc.id, title: r.title || 'Party Room', seats: Number(r.seats || 8) });
      });

      const leaders = [...scoreByUid.entries()]
        .map(([uid, score]) => {
          const u = userMap.get(uid) || {};
          const name = String(u.displayName || u.name || 'Pardais Member');
          const initials = name.trim().split(/\s+/).slice(0, 2).map((p: string) => p[0] || '').join('').toUpperCase() || 'P';
          const liveRoom = activeHostRoomByUid.get(uid) || null;
          return {
            uid,
            id: String(u.publicId || uid.slice(0, 8).toUpperCase()),
            name,
            username: String(u.username || ''),
            photoURL: String(u.photoURL || ''),
            avatar: initials,
            level: Number(u.level || u.userLevel || 1),
            vipLabel: String(u.vipLabel || 'Member'),
            verifiedTag: Boolean(u.verifiedTag || u.kycStatus === 'approved'),
            score: Math.max(0, Math.round(score)),
            unit: category === 'gifters' ? 'Coins' : 'Diamonds',
            liveRoom,
          };
        })
        .sort((a, b) => b.score - a.score || b.level - a.level || a.name.localeCompare(b.name))
        .slice(0, 50)
        .map((item, idx) => ({ ...item, rank: idx + 1 }));

      return json({ category: category === 'gifters' ? 'Top Gifters' : 'Top Hosts', period, leaders });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load leaderboard.', 500); }
  }],
  'POST /api/party/room/create': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { title?: string; description?: string; privacy?: string; seats?: number; coverUrl?: string; region?: string };
      const title = String(body.title || '').trim().slice(0, 80);
      const description = String(body.description || '').trim().slice(0, 500);
      if (title.length < 3) return error('Room name must contain at least 3 characters.', 400);
      const seats = [4,8,12,16].includes(Number(body.seats)) ? Number(body.seats) : 8;
      const region = body.region === 'Global' ? 'Global' : 'Pakistan';
      const rawCover = typeof body.coverUrl === 'string' ? body.coverUrl.trim() : '';
      const validCover = (rawCover.startsWith('data:image/') || rawCover.startsWith('https://') || rawCover.startsWith('/')) && rawCover.length <= 480000 ? rawCover : '';
      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'party');
      const hostProfile = (await db.collection('ppUsers').doc(user.uid).get()).data() || {};
      const hostName = String(hostProfile.displayName || user.name || user.email?.split('@')[0] || 'Member');
      const hostUsername = String(hostProfile.username || '');
      const hostPublicId = String(hostProfile.publicId || hostProfile.uniqueId || user.uid.slice(0, 8).toUpperCase());
      const hostPhoto = String(hostProfile.photoURL || user.picture || '');
      const hostLevel = Number(hostProfile.level || hostProfile.userLevel || 1);
      const hostVip = String(hostProfile.vipLabel || hostProfile.vipLevel || '');
      const hostAgency = String(hostProfile.agencyName || hostProfile.agencyBadge || '');
      const coverUrl = validCover || String(hostProfile.coverURL || '');
      const channel = safeChannel('party-' + user.uid.slice(0, 10) + '-' + randomUUID().slice(0, 8));
      const hostAgoraUid = makeUid(user.uid);
      const ref = await db.collection('ppPartyRooms').add({
        ownerUid: user.uid,
        hostName,
        hostUsername,
        hostPublicId,
        hostPhoto,
        hostLevel,
        hostVip,
        hostAgency,
        hostMicOn: true,
        coverUrl,
        region,
        title,
        description,
        privacy: body.privacy === 'Private' ? 'Private' : 'Public',
        seats,
        seatDesign: 'sun',
        roomTheme: 'midnight',
        roomBackground: 'moonlight',
        seatStyle: 'crystal',
        channel,
        status: 'active',
        hostGiftCoins: 0,
        heartCount: 0,
        kickedUids: [],
        latestNotice: null,
        music: null,
        members: [{
          uid: user.uid,
          agoraUid: hostAgoraUid,
          name: hostName,
          username: hostUsername,
          publicId: hostPublicId,
          photoURL: hostPhoto,
          level: hostLevel,
          vipLabel: hostVip,
          agencyBadge: hostAgency,
          seat: null,
          isHost: true,
          isModerator: false,
          micOn: true,
          joinedAt: new Date(),
        }],
        seatMembers: [],
        commentsCount: 0,
        createdAt: new Date(),
      });
      return json({ roomId: ref.id, title, description, seats, coverUrl, region });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not create party room.', 500); }
  }],
  'POST /api/party/room/join': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string };
      if (!body.roomId) return error('Choose a party room first.', 400);
      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'party');
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.status !== 'active') return error('This party room is no longer active.', 404);
      const room = snap.data()!;
      const ownerUid = String(room.ownerUid);
      const isHost = ownerUid === user.uid;

      // Server-side enforcement: Kick from current broadcast & Host Timed/Permanent Blocks
      if (!isHost) {
        const kickedUids = Array.isArray(room.kickedUids) ? room.kickedUids.map(String) : [];
        if (kickedUids.includes(user.uid)) {
          return error('You were removed from this broadcast and cannot rejoin until the host starts a new room.', 403);
        }
        const activeBlock = await getActiveHostBlock(db, ownerUid, user.uid);
        if (activeBlock) {
          return error(formatHostBlockMessage(activeBlock), 403);
        }
      }

      const uid = makeUid(user.uid);
      const members = Array.isArray(room.members) ? room.members : [];
      const [profileSnap, hostProfileSnap, modUids] = await Promise.all([
        db.collection('ppUsers').doc(user.uid).get(),
        db.collection('ppUsers').doc(ownerUid).get(),
        getHostModeratorUidSet(db, ownerUid),
      ]);
      const profile = profileSnap.data() || {};
      const hostProfile = hostProfileSnap.data() || {};
      const myName = String(profile.displayName || user.name || user.email?.split('@')[0] || 'Member');
      const myUsername = String(profile.username || '');
      const myPublicId = String(profile.publicId || profile.uniqueId || user.uid.slice(0, 8).toUpperCase());
      const myPhoto = String(profile.photoURL || user.picture || '');
      const myLevel = Number(profile.level || profile.userLevel || 1);
      const myVip = String(profile.vipLabel || profile.vipLevel || '');
      const myAgency = String(profile.agencyName || profile.agencyBadge || '');
      const isModerator = !isHost && modUids.has(user.uid);
      const existingMember = members.find((m: any) => m.uid === user.uid);
      const normalized = members.filter((m: any) => m.uid !== user.uid);
      if (!isHost && !existingMember) {
        const event = {
          uid: user.uid,
          name: myName,
          username: myUsername,
          publicId: myPublicId,
          level: myLevel,
          vipLabel: myVip,
          agencyBadge: myAgency,
          isModerator,
          photoURL: myPhoto,
          joinedAt: new Date(),
        };
        await ref.collection('joinEvents').add(event);
      }
      const nextMembers = [
        ...normalized.map((m: any) => ({ ...m, isModerator: !m.isHost && modUids.has(String(m.uid)) })),
        {
          uid: user.uid,
          agoraUid: uid,
          name: myName,
          username: myUsername,
          publicId: myPublicId,
          photoURL: myPhoto,
          level: myLevel,
          vipLabel: myVip,
          agencyBadge: myAgency,
          seat: existingMember?.seat ?? null,
          isHost,
          isModerator,
          micOn: isHost ? (room.hostMicOn !== false) : (existingMember?.micOn ?? false),
          giftCoins: Number(existingMember?.giftCoins || 0),
          joinedAt: new Date(),
        },
      ];
      const hostData = {
        uid: ownerUid,
        agoraUid: makeUid(ownerUid),
        name: String(hostProfile.displayName || (isHost ? myName : '') || room.hostName || 'Host'),
        username: String(hostProfile.username || room.hostUsername || ''),
        publicId: String(hostProfile.publicId || hostProfile.uniqueId || room.hostPublicId || ownerUid.slice(0, 8).toUpperCase()),
        level: Number(hostProfile.level || hostProfile.userLevel || room.hostLevel || 1),
        vipLabel: String(hostProfile.vipLabel || hostProfile.vipLevel || room.hostVip || ''),
        agencyBadge: String(hostProfile.agencyName || hostProfile.agencyBadge || room.hostAgency || ''),
        photoURL: String(hostProfile.photoURL || (isHost ? myPhoto : '') || room.hostPhoto || ''),
        giftCoins: Number(room.hostGiftCoins || 0),
        micOn: room.hostMicOn !== false,
      };
      const updatePayload: Record<string, any> = { members: nextMembers };
      if (isHost) {
        updatePayload.hostName = hostData.name;
        updatePayload.hostUsername = hostData.username;
        updatePayload.hostPublicId = hostData.publicId;
        updatePayload.hostPhoto = hostData.photoURL;
        updatePayload.hostLevel = hostData.level;
        updatePayload.hostVip = hostData.vipLabel;
        updatePayload.hostAgency = hostData.agencyBadge;
      }
      await ref.update(updatePayload);
      const rtc = await agoraCredentials(room.channel, uid, 'publisher');
      return json({
        ...rtc,
        profile: {
          uid: user.uid,
          agoraUid: uid,
          name: myName,
          username: myUsername,
          publicId: myPublicId,
          level: myLevel,
          vipLabel: myVip,
          agencyBadge: myAgency,
          isModerator,
          photoURL: myPhoto,
        },
        host: hostData,
        coverUrl: String(room.coverUrl || ''),
        roomTitle: String(room.title || ''),
        viewerCount: nextMembers.length,
        heartCount: Number(room.heartCount || 0),
        music: room.music || null,
        mySeat: existingMember?.seat ?? null,
        members: nextMembers.filter((m: any) => !m.isHost),
        moderatorUids: [...modUids],
        latestNotice: room.latestNotice || null,
        seatDesign: room.seatDesign || 'sun',
        roomTheme: room.roomTheme || 'midnight',
        roomBackground: room.roomBackground || 'moonlight',
        seatStyle: room.seatStyle || 'crystal',
        seats: Number(room.seats || 8),
        room: {
          id: ref.id,
          title: room.title,
          description: room.description,
          coverUrl: String(room.coverUrl || ''),
          hostName: hostData.name,
          seats: room.seats,
          members: nextMembers.length,
          seatDesign: room.seatDesign || 'sun',
          roomTheme: room.roomTheme || 'midnight',
          roomBackground: room.roomBackground || 'moonlight',
          seatStyle: room.seatStyle || 'crystal',
        },
        isHost,
        isModerator,
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not join party room.', 500); }
  }],
  'GET /api/party/room/state/:id': [async (ctx) => {
    try {
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(ctx.params.id);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.status !== 'active') return error('Party room is no longer active.', 404);
      const room = snap.data()!;
      const ownerUid = String(room.ownerUid);
      const callerUid = String(ctx.query?.uid || '').trim();
      const [events, gifts, hostSnap, modUids, callerBlock] = await Promise.all([
        ref.collection('joinEvents').orderBy('joinedAt', 'desc').limit(1).get(),
        ref.collection('gifts').orderBy('createdAt', 'desc').limit(5).get(),
        db.collection('ppUsers').doc(ownerUid).get(),
        getHostModeratorUidSet(db, ownerUid),
        callerUid && callerUid !== ownerUid ? getActiveHostBlock(db, ownerUid, callerUid) : Promise.resolve(null),
      ]);
      const latestEntry = events.empty
        ? null
        : {
            id: events.docs[0].id,
            ...events.docs[0].data(),
            isModerator: modUids.has(String(events.docs[0].data()?.uid || '')),
          };
      const latestGifts = gifts.docs.map(d => ({ id:d.id, ...d.data(), createdAt:d.data().createdAt?.toDate?.()?.toISOString?.() || null }));
      const hostProfile = hostSnap.data() || {};
      const members = Array.isArray(room.members) ? room.members : [];
      const hostMember = members.find((m: any) => m.isHost || m.uid === ownerUid);
      const kickedUids = Array.isArray(room.kickedUids) ? room.kickedUids.map(String) : [];
      const enrichedMembers = members
        .filter((m: any) => !m.isHost && m.uid !== ownerUid)
        .map((m: any) => ({
          ...m,
          isModerator: modUids.has(String(m.uid)),
        }));
      return json({
        members: enrichedMembers,
        viewerCount: Math.max(1, members.length),
        heartCount: Number(room.heartCount || 0),
        roomTitle: String(room.title || ''),
        coverUrl: String(room.coverUrl || ''),
        music: room.music || null,
        latestEntry,
        latestGifts,
        latestNotice: room.latestNotice || null,
        moderatorUids: [...modUids],
        kickedUids,
        callerBlocked: callerBlock
          ? { type: callerBlock.type, message: formatHostBlockMessage(callerBlock), expiresAt: callerBlock.expiresAt }
          : null,
        seatDesign: room.seatDesign || 'sun',
        roomTheme: room.roomTheme || 'midnight',
        roomBackground: room.roomBackground || 'moonlight',
        seatStyle: room.seatStyle || 'crystal',
        seats: Number(room.seats || 8),
        host: {
          uid: ownerUid,
          agoraUid: hostMember?.agoraUid || makeUid(ownerUid),
          name: String(hostProfile.displayName || hostMember?.name || room.hostName || 'Host'),
          username: String(hostProfile.username || hostMember?.username || room.hostUsername || ''),
          publicId: String(hostProfile.publicId || hostProfile.uniqueId || hostMember?.publicId || room.hostPublicId || ownerUid.slice(0, 8).toUpperCase()),
          level: Number(hostProfile.level || hostProfile.userLevel || hostMember?.level || room.hostLevel || 1),
          vipLabel: String(hostProfile.vipLabel || hostProfile.vipLevel || hostMember?.vipLabel || room.hostVip || ''),
          agencyBadge: String(hostProfile.agencyName || hostProfile.agencyBadge || hostMember?.agencyBadge || room.hostAgency || ''),
          photoURL: String(hostProfile.photoURL || hostMember?.photoURL || room.hostPhoto || ''),
          verifiedTag: Boolean(hostProfile.verifiedTag || hostProfile.kycStatus === 'approved'),
          giftCoins: Number(room.hostGiftCoins || 0),
          micOn: room.hostMicOn !== false,
        },
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load party state.', 500); }
  }],
  'POST /api/party/room/subscribe': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; connection_id?: string };
      if (!body.roomId || !body.connection_id) return error('Room and live connection are required.', 400);
      const { db } = await services();
      const roomRef = db.collection('ppPartyRooms').doc(body.roomId);
      const room = await roomRef.get();
      if (!room.exists || room.data()?.status !== 'active') return error('Party room is not active.', 404);
      await roomRef.collection('seatDesignSubscriptions').doc(String(body.connection_id)).set({ uid: user.uid, connectionId: String(body.connection_id), createdAt: new Date() });
      return json({ subscribed: true, seatDesign: room.data()?.seatDesign || 'sun' });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not subscribe to live seat updates.', 500); }
  }],
  'POST /api/party/room/unsubscribe': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; connection_id?: string };
      if (!body.roomId || !body.connection_id) return json({ unsubscribed: true });
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId).collection('seatDesignSubscriptions').doc(String(body.connection_id));
      const snap = await ref.get();
      if (snap.exists && snap.data()?.uid === user.uid) await ref.delete();
      return json({ unsubscribed: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not unsubscribe from live seat updates.', 500); }
  }],
  'POST /api/party/room/seat-design': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; seatDesign?: string };
      const allowed = ['sun', 'moon', 'aurora', 'lotus', 'ruby', 'crown', 'cyber', 'crystal', 'plus', 'diya', 'throne'];
      const seatDesign = String(body.seatDesign || '');
      if (!body.roomId || !allowed.includes(seatDesign)) return error('Choose a valid party seat design.', 400);
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.status !== 'active') return error('Party room is not active.', 404);
      if (snap.data()?.ownerUid !== user.uid) return error('Only the host can change the party seat design.', 403);
      await ref.update({ seatDesign, seatDesignUpdatedAt: new Date() });
      await notifyRoomSeatDesign(body.roomId, seatDesign);
      return json({ updated: true, seatDesign });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update party seat design.', 500); }
  }],
  'POST /api/party/room/appearance': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; roomTheme?: string; roomBackground?: string; seatDesign?: string; seatStyle?: string; seats?: number };
      if (!body.roomId) return error('Room ID is required.', 400);
      const allowedThemes = ['midnight', 'royal', 'ruby', 'emerald', 'obsidian', 'sunset', 'cyber', 'sakura'];
      const allowedBgs = [
        'moonlight', 'seaview', 'skyline', 'starry-sky', 'lantern-garden', 'sakura-moon', 'room-cover', 'royal-palace',
        'city', 'stars', 'aurora', 'fireflies', 'neon-grid', 'sakura-petals', 'ocean-wave', 'royal-curtain',
      ];
      const allowedDesigns = ['sun', 'moon', 'aurora', 'lotus', 'ruby', 'crown', 'cyber', 'crystal'];
      const allowedStyles = ['crystal', 'glass', 'gold', 'neon', 'velvet'];
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.status !== 'active') return error('Party room is not active.', 404);
      if (snap.data()?.ownerUid !== user.uid) return error('Only the host can customize this party room.', 403);
      const updates: Record<string, any> = { appearanceUpdatedAt: new Date() };
      if (body.roomTheme && allowedThemes.includes(body.roomTheme)) updates.roomTheme = body.roomTheme;
      if (body.roomBackground && allowedBgs.includes(body.roomBackground)) updates.roomBackground = body.roomBackground;
      if (body.seatDesign && allowedDesigns.includes(body.seatDesign)) updates.seatDesign = body.seatDesign;
      if (body.seatStyle && allowedStyles.includes(body.seatStyle)) updates.seatStyle = body.seatStyle;
      if (body.seats && [4, 8, 12, 16].includes(Number(body.seats))) updates.seats = Number(body.seats);
      await ref.update(updates);
      if (updates.seatDesign) await notifyRoomSeatDesign(body.roomId, updates.seatDesign);
      return json({ updated: true, ...updates });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update room appearance.', 500); }
  }],
  'POST /api/party/room/mic': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; micOn?: boolean; targetUid?: string; kickSeat?: boolean };
      if (!body.roomId) return error('Party room is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.status !== 'active') return error('Party room is not active.', 404);
      const room = snap.data()!;
      const isHost = room.ownerUid === user.uid;
      const targetUid = body.targetUid && isHost ? String(body.targetUid) : user.uid;
      const members = Array.isArray(room.members) ? room.members : [];
      const nextMic = Boolean(body.micOn);
      const updates: Record<string, any> = {};
      if (targetUid === room.ownerUid) {
        updates.hostMicOn = nextMic;
      }
      updates.members = members.map((m: any) => {
        if (m.uid !== targetUid) return m;
        if (body.kickSeat && isHost && targetUid !== room.ownerUid) {
          return { ...m, seat: null, micOn: false };
        }
        return { ...m, micOn: nextMic };
      });
      if (body.kickSeat && isHost && targetUid !== room.ownerUid) {
        const target = members.find((m: any) => m.uid === targetUid);
        updates.latestNotice = {
          id: randomUUID(),
          type: 'remove_seat',
          targetUid,
          text: `${target?.name || 'Guest'} was removed from the stage seat.`,
          createdAt: Date.now(),
        };
      }
      await ref.update(updates);
      return json({ updated: true, targetUid, micOn: nextMic, members: updates.members.filter((m: any) => !m.isHost && m.uid !== room.ownerUid) });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update microphone state.', 500); }
  }],
  'GET /api/party/music/search': [async (ctx) => {
    try {
      const rawQ = String(ctx.query?.q || '').trim();
      const queryTerm = rawQ || 'Atif Aslam';
      const url = `https://itunes.apple.com/search?term=${encodeURIComponent(queryTerm)}&media=music&entity=song&limit=20`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
        if (!res.ok) return error('Music catalog is temporarily unavailable.', 502);
        const payload = await res.json() as { results?: any[] };
        const items = Array.isArray(payload.results) ? payload.results : [];
        const tracks = items
          .filter(item => typeof item?.previewUrl === 'string' && item.previewUrl.startsWith('https://'))
          .map(item => ({
            id: String(item.trackId || randomUUID()),
            title: String(item.trackName || 'Untitled Track'),
            artist: String(item.artistName || 'Unknown Artist'),
            album: String(item.collectionName || ''),
            artwork: String(item.artworkUrl100 || item.artworkUrl60 || '').replace('100x100bb', '240x240bb'),
            previewUrl: String(item.previewUrl),
            durationMs: Number(item.trackTimeMillis || 30000),
          }));
        return json({ query: queryTerm, tracks });
      } finally {
        clearTimeout(timer);
      }
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not search songs right now.', 500); }
  }],
  'POST /api/party/room/music': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        roomId?: string;
        action?: 'play' | 'pause' | 'stop';
        track?: { id?: string; title?: string; artist?: string; artwork?: string; previewUrl?: string };
      };
      if (!body.roomId) return error('Party room is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.status !== 'active') return error('Party room is not active.', 404);
      const room = snap.data()!;
      if (room.ownerUid !== user.uid) return error('Only the room host can control party stage music.', 403);
      if (body.action === 'stop' || !body.track?.previewUrl) {
        await ref.update({ music: null });
        return json({ music: null });
      }
      const url = String(body.track.previewUrl || '').trim();
      if (!url.startsWith('https://')) return error('Invalid track audio URL.', 400);
      const musicState = {
        id: String(body.track.id || randomUUID()),
        title: String(body.track.title || 'Party Track').slice(0, 120),
        artist: String(body.track.artist || 'Artist').slice(0, 100),
        artwork: String(body.track.artwork || '').slice(0, 400),
        previewUrl: url.slice(0, 500),
        playing: body.action !== 'pause',
        updatedAt: Date.now(),
        startedBy: user.uid,
      };
      await ref.update({ music: musicState });
      return json({ music: musicState });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update room music.', 500); }
  }],
  'POST /api/party/room/seat': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; seat?: number };
      const seat = Number(body.seat);
      if (!body.roomId || !Number.isInteger(seat) || seat < 1) return error('Choose a valid seat.', 400);
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.status !== 'active') return error('Party room is not active.', 404);
      const room = snap.data()!;
      const ownerUid = String(room.ownerUid);
      if (ownerUid !== user.uid) {
        const kickedUids = Array.isArray(room.kickedUids) ? room.kickedUids.map(String) : [];
        if (kickedUids.includes(user.uid)) return error('You were removed from this broadcast.', 403);
        const block = await getActiveHostBlock(db, ownerUid, user.uid);
        if (block) return error(formatHostBlockMessage(block), 403);
      }
      if (seat > Number(room.seats || 8)) return error('This seat is outside the room layout.', 400);
      const members = Array.isArray(room.members) ? room.members : [];
      if (members.some((m: any) => m.seat === seat && m.uid !== user.uid)) return error('This seat is already occupied.', 409);
      const [profileSnap, modUids] = await Promise.all([
        db.collection('ppUsers').doc(user.uid).get(),
        getHostModeratorUidSet(db, ownerUid),
      ]);
      const profile = profileSnap.data() || {};
      const myName = String(profile.displayName || user.name || user.email?.split('@')[0] || 'Member');
      const myUsername = String(profile.username || '');
      const myPublicId = String(profile.publicId || profile.uniqueId || user.uid.slice(0, 8).toUpperCase());
      const myPhoto = String(profile.photoURL || user.picture || '');
      const myLevel = Number(profile.level || profile.userLevel || 1);
      const myVip = String(profile.vipLabel || profile.vipLevel || '');
      const myAgency = String(profile.agencyName || profile.agencyBadge || '');
      const isModerator = modUids.has(user.uid);
      const next = members.map((m: any) =>
        m.uid === user.uid
          ? { ...m, name: myName, username: myUsername, publicId: myPublicId, photoURL: myPhoto, level: myLevel, vipLabel: myVip, agencyBadge: myAgency, isModerator, seat, micOn: true }
          : m
      );
      if (!next.some((m: any) => m.uid === user.uid)) {
        next.push({
          uid: user.uid,
          agoraUid: makeUid(user.uid),
          name: myName,
          username: myUsername,
          publicId: myPublicId,
          photoURL: myPhoto,
          level: myLevel,
          vipLabel: myVip,
          agencyBadge: myAgency,
          isModerator,
          seat,
          micOn: true,
          giftCoins: 0,
          joinedAt: new Date(),
        });
      }
      await ref.update({ members: next });
      return json({ seated: true, members: next.filter((m: any) => !m.isHost && m.uid !== ownerUid) });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not take seat.', 500); }
  }],
  'POST /api/party/room/leave-seat': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string };
      if (!body.roomId) return error('Party room is required.', 400);
      const { db } = await services(); const ref = db.collection('ppPartyRooms').doc(body.roomId); const snap = await ref.get();
      if (!snap.exists) return error('Party room not found.', 404);
      const members = (snap.data()?.members || []).map((m: any) => m.uid === user.uid ? { ...m, seat: null, micOn: false } : m);
      await ref.update({ members }); return json({ leftSeat: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not leave seat.', 500); }
  }],
  'POST /api/party/room/comment': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; text?: string; replyTo?: any };
      const text = String(body.text || '').trim().slice(0, 500);
      if (!body.roomId || !text) return error('Write a comment first.', 400);

      // Server-side rate limiting & duplicate spam prevention
      const nowMs = Date.now();
      const rateKey = `${body.roomId}:${user.uid}`;
      const prevRate = partyCommentRateMap.get(rateKey);
      if (prevRate && nowMs - prevRate.lastAt < 1100) {
        return error('Please slow down before sending another comment.', 429);
      }
      if (prevRate && prevRate.lastText === text.toLowerCase() && nowMs - prevRate.lastAt < 5000) {
        return error('Please avoid sending duplicate comments.', 429);
      }

      const { db } = await services();
      const roomRef = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await roomRef.get();
      if (!snap.exists || snap.data()?.status !== 'active') return error('Party is no longer active.', 404);
      const room = snap.data()!;
      const ownerUid = String(room.ownerUid);
      const isHost = ownerUid === user.uid;

      if (!isHost) {
        const kickedUids = Array.isArray(room.kickedUids) ? room.kickedUids.map(String) : [];
        if (kickedUids.includes(user.uid)) return error('You were removed from this broadcast.', 403);
        const block = await getActiveHostBlock(db, ownerUid, user.uid);
        if (block) return error(formatHostBlockMessage(block), 403);
      }

      const [profileSnap, modUids] = await Promise.all([
        db.collection('ppUsers').doc(user.uid).get(),
        getHostModeratorUidSet(db, ownerUid),
      ]);
      const profile = profileSnap.data() || {};
      const mentions = [...new Set((text.match(/@([A-Za-z0-9_.-]{2,32})/g) || []).map((m) => m.slice(1).toLowerCase()))].slice(0, 8);
      const replySafe = body.replyTo && typeof body.replyTo === 'object'
        ? {
            id: String(body.replyTo.id || '').slice(0, 80),
            uid: String(body.replyTo.uid || '').slice(0, 80),
            name: String(body.replyTo.name || '').slice(0, 60),
            text: String(body.replyTo.text || '').slice(0, 120),
          }
        : null;

      const commentPayload = {
        uid: user.uid,
        name: String(profile.displayName || user.name || 'Member'),
        username: String(profile.username || ''),
        publicId: String(profile.publicId || profile.uniqueId || user.uid.slice(0, 8).toUpperCase()),
        photoURL: String(profile.photoURL || user.picture || ''),
        level: Number(profile.level || profile.userLevel || 1),
        vipLabel: String(profile.vipLabel || profile.vipLevel || ''),
        agencyBadge: String(profile.agencyName || profile.agencyBadge || ''),
        isHost,
        isModerator: !isHost && modUids.has(user.uid),
        text,
        mentions,
        replyTo: replySafe,
        edited: false,
        createdAt: new Date(),
      };
      const ref = await roomRef.collection('comments').add(commentPayload);
      partyCommentRateMap.set(rateKey, { lastAt: nowMs, lastText: text.toLowerCase() });
      return json({ created: true, id: ref.id, comment: { id: ref.id, ...commentPayload, createdAt: commentPayload.createdAt.toISOString() } });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not post comment.', 500); }
  }],
  'GET /api/party/room/comments/:id': [async (ctx) => {
    try {
      const { db } = await services();
      const limitNum = Math.min(150, Math.max(15, Number(ctx.query?.limit || 80)));
      const roomRef = db.collection('ppPartyRooms').doc(ctx.params.id);
      const [roomSnap, snap] = await Promise.all([
        roomRef.get(),
        roomRef.collection('comments').orderBy('createdAt', 'desc').limit(limitNum).get(),
      ]);
      const ownerUid = String(roomSnap.data()?.ownerUid || '');
      const modUids = ownerUid ? await getHostModeratorUidSet(db, ownerUid) : new Set<string>();
      const comments = snap.docs
        .map((d) => {
          const data = d.data();
          const uid = String(data.uid || '');
          return {
            id: d.id,
            ...data,
            isHost: ownerUid ? uid === ownerUid : Boolean(data.isHost),
            isModerator: ownerUid ? uid !== ownerUid && modUids.has(uid) : Boolean(data.isModerator),
            createdAt: data.createdAt?.toDate?.()?.toISOString?.() || (typeof data.createdAt === 'string' ? data.createdAt : null),
          };
        })
        .reverse();
      return json({ comments });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load comments.', 500); }
  }],
  'POST /api/party/room/comment/update': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; commentId?: string; text?: string };
      const text = String(body.text || '').trim().slice(0, 500);
      if (!body.roomId || !body.commentId || !text) return error('Comment text is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId).collection('comments').doc(body.commentId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.uid !== user.uid) return error('You can only edit your own comment.', 403);
      await ref.update({ text, edited: true, updatedAt: new Date() });
      return json({ updated: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update comment.', 500); }
  }],
  'POST /api/party/room/comment/delete': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; commentId?: string };
      if (!body.roomId || !body.commentId) return error('Comment is required.', 400);
      const { db } = await services();
      const roomRef = db.collection('ppPartyRooms').doc(body.roomId);
      const commentRef = roomRef.collection('comments').doc(body.commentId);
      const [roomSnap, commentSnap] = await Promise.all([roomRef.get(), commentRef.get()]);
      if (!commentSnap.exists) return error('Comment not found.', 404);
      const comment = commentSnap.data()!;
      const ownerUid = String(roomSnap.data()?.ownerUid || '');
      const isAuthor = comment.uid === user.uid;
      const isHost = ownerUid === user.uid;
      const modUids = ownerUid ? await getHostModeratorUidSet(db, ownerUid) : new Set<string>();
      const isModerator = !isHost && modUids.has(user.uid);
      if (!isAuthor && !isHost && !isModerator) {
        return error('Only the author, host, or a room moderator can delete this comment.', 403);
      }
      await commentRef.delete();
      if (!isAuthor) {
        await logPartyModerationAction(db, body.roomId, ownerUid, {
          action: 'delete_comment',
          actorUid: user.uid,
          actorRole: isHost ? 'host' : 'moderator',
          targetUid: String(comment.uid || ''),
          detail: `Deleted comment by ${comment.name || 'Member'}`,
        });
      }
      return json({ deleted: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not delete comment.', 500); }
  }],
  'POST /api/party/room/comments/clear': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string };
      if (!body.roomId) return error('Party room is required.', 400);
      const { db } = await services();
      const roomRef = db.collection('ppPartyRooms').doc(body.roomId);
      const roomSnap = await roomRef.get();
      if (!roomSnap.exists || roomSnap.data()?.ownerUid !== user.uid) {
        return error('Only the host can clear room comment history.', 403);
      }
      const snap = await roomRef.collection('comments').limit(200).get();
      const batch = db.batch();
      snap.docs.forEach((docSnap: any) => batch.delete(docSnap.ref));
      await batch.commit();
      await roomRef.update({
        latestNotice: {
          id: randomUUID(),
          type: 'clear_chat',
          text: 'The host cleared the room comment history.',
          createdAt: Date.now(),
        },
      });
      await logPartyModerationAction(db, body.roomId, user.uid, {
        action: 'clear_comments',
        actorUid: user.uid,
        actorRole: 'host',
        targetUid: '',
        detail: `Cleared ${snap.docs.length} room comments`,
      });
      return json({ cleared: true, count: snap.docs.length });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not clear comments.', 500); }
  }],
  'POST /api/party/room/heart': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; count?: number };
      if (!body.roomId) return error('Party room is required.', 400);
      const count = Math.min(25, Math.max(1, Math.floor(Number(body.count || 1))));
      const nowMs = Date.now();
      const heartKey = `${body.roomId}:${user.uid}`;
      const lastHeartAt = partyHeartRateMap.get(heartKey) || 0;
      if (nowMs - lastHeartAt < 250) {
        return json({ sent: true, throttled: true });
      }
      partyHeartRateMap.set(heartKey, nowMs);
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const heartCount = await db.runTransaction(async (tx: any) => {
        const snap = await tx.get(ref);
        if (!snap.exists || snap.data()?.status !== 'active') throw new Error('Party is not active.');
        const nextCount = Number(snap.data()?.heartCount || 0) + count;
        tx.update(ref, { heartCount: nextCount });
        return nextCount;
      });
      return json({ sent: true, heartCount });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not send heart.', 500); }
  }],
  'POST /api/party/wallet': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const allowedTestEmails = new Set(['pardaisliveofficial@gmail.com', 'alphamateapp@gmail.com']);
      const accountEmail = String(user.email || '').trim().toLowerCase();
      let testCreditGranted = false;
      if (allowedTestEmails.has(accountEmail)) {
        const profileRef = db.collection('ppUsers').doc(user.uid);
        const grantRef = db.collection('ppTestCreditGrants').doc(user.uid);
        await db.runTransaction(async tx => {
          const [profileSnap, grantSnap] = await Promise.all([tx.get(profileRef), tx.get(grantRef)]);
          if (!profileSnap.exists) throw new Error('Pardais Party profile was not found for this signed-in account.');
          if (grantSnap.exists) return;
          const current = profileSnap.data() || {};
          const balance = Math.max(0, Number(current.coinBalance ?? current.coinsBalance ?? current.walletCoins ?? 0));
          const amount = 2000000;
          tx.set(profileRef, { coinBalance: balance + amount, updatedAt: new Date() }, { merge: true });
          tx.create(grantRef, { uid: user.uid, email: accountEmail, amount, type: 'owner_test_credit', createdAt: new Date() });
          tx.create(db.collection('ppWalletTransactions').doc(), {
            uid: user.uid, type: 'test_credit', coinDelta: amount,
            note: 'One-time Pardais Party owner testing Coins', createdAt: new Date()
          });
          testCreditGranted = true;
        });
      }
      const profile = (await db.collection('ppUsers').doc(user.uid).get()).data() || {};
      const coinBalance = Math.max(0, Number(profile.coinBalance ?? profile.coinsBalance ?? profile.walletCoins ?? 0));
      const earningDiamonds = Math.max(0, Number(profile.earningDiamonds ?? profile.diamondsBalance ?? profile.walletDiamonds ?? 0));
      const kycStatus = String(profile.kycStatus || (profile.verifiedTag ? 'approved' : 'none'));
      const verifiedTag = Boolean(profile.verifiedTag || kycStatus === 'approved');
      const [transactionsSnap, withdrawsSnap] = await Promise.all([
        db.collection('ppWalletTransactions').where('uid', '==', user.uid).limit(60).get(),
        db.collection('ppWithdrawRequests').where('uid', '==', user.uid).limit(30).get(),
      ]);
      const transactions = transactionsSnap.docs
        .map(d => ({
          id: d.id,
          ...d.data(),
          createdAt: d.data().createdAt?.toDate?.()?.toISOString?.() || null,
        }))
        .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''))
        .slice(0, 30);
      const withdrawRequests = withdrawsSnap.docs
        .map(d => ({
          id: d.id,
          ...d.data(),
          createdAt: d.data().createdAt?.toDate?.()?.toISOString?.() || null,
        }))
        .sort((a: any, b: any) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''))
        .slice(0, 20);
      return json({
        coinBalance,
        earningDiamonds,
        kycStatus,
        verifiedTag,
        minWithdrawDiamonds: 10000,
        diamondsPerPkr: 10,
        coinsPerPkr: 10,
        hostSharePercent: 60,
        appSharePercent: 40,
        testCreditGranted,
        transactions,
        withdrawRequests,
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load wallet.', 500); }
  }],
  'POST /api/party/gifts/catalog': [async (ctx) => {
    try {
      await verifiedUser(ctx);
      const { db } = await services();
      const definitions = [
        { id:'gift-rose', name:'Rose', coins:100, imageUrl:'/resources/gifts/new_rose.png', animationUrl:'/resources/gifts/new_rose.webm', displayOrder:1 },
        { id:'gift-butterfly', name:'Butterfly', coins:500, imageUrl:'/resources/gifts/butterfly.png', animationUrl:'/resources/gifts/butterfly.webm', displayOrder:2 },
        { id:'gift-fireworks', name:'Fireworks', coins:600, imageUrl:'/resources/gifts/new_fireworks.png', animationUrl:'/resources/gifts/new_fireworks.webm', displayOrder:3 },
        { id:'gift-love-you', name:'Love You', coins:800, imageUrl:'/resources/gifts/new_love_you.png', animationUrl:'/resources/gifts/new_love_you.webm', displayOrder:4 },
        { id:'gift-love-hand', name:'Love Hand', coins:1000, imageUrl:'/resources/gifts/love_hand.png', animationUrl:'/resources/gifts/love_hand.webm', displayOrder:5 },
        { id:'gift-train', name:'Train', coins:1500, imageUrl:'/resources/gifts/train.png', animationUrl:'/resources/gifts/train.webm', displayOrder:6 },
        { id:'gift-pardais-shield', name:'Pardais Shield', coins:2000, imageUrl:'/resources/gifts/pardais_shield.png', animationUrl:'/resources/gifts/pardais_shield.webm', displayOrder:7 },
        { id:'gift-love-city', name:'Love City', coins:2500, imageUrl:'/resources/gifts/love_city.png', animationUrl:'/resources/gifts/love_city.webm', displayOrder:8 },
        { id:'gift-birthday', name:'Birthday', coins:3000, imageUrl:'/resources/gifts/new_birthday.png', animationUrl:'/resources/gifts/new_birthday.webm', displayOrder:9 },
        { id:'gift-moonlight', name:'Moonlight', coins:4000, imageUrl:'/resources/gifts/moonlight.png', animationUrl:'/resources/gifts/moonlight.webm', displayOrder:10 },
        { id:'gift-unicorn', name:'Unicorn', coins:4500, imageUrl:'/resources/gifts/unicorn.png', animationUrl:'/resources/gifts/unicorn.webm', displayOrder:11 },
        { id:'gift-horse', name:'Horse', coins:5000, imageUrl:'/resources/gifts/horse.png', animationUrl:'/resources/gifts/horse.webm', displayOrder:12 },
        { id:'gift-black-panther', name:'Black Panther', coins:7000, imageUrl:'/resources/gifts/black_panther.png', animationUrl:'/resources/gifts/black_panther.webm', displayOrder:13 },
        { id:'gift-eagle', name:'Eagle', coins:8000, imageUrl:'/resources/gifts/legacy_06.png', animationUrl:'/resources/gifts/legacy_06.webm', displayOrder:14 },
        { id:'gift-falcon', name:'Falcon', coins:9000, imageUrl:'/resources/gifts/falcon.png', animationUrl:'/resources/gifts/falcon.webm', displayOrder:15 },
        { id:'gift-raider', name:'Raider', coins:12000, imageUrl:'/resources/gifts/legacy_07.png', animationUrl:'/resources/gifts/legacy_07.webm', displayOrder:16 },
        { id:'gift-sports-car', name:'Sports Car', coins:15000, imageUrl:'/resources/gifts/legacy_09.png', animationUrl:'/resources/gifts/legacy_09.webm', displayOrder:17 },
        { id:'gift-couple', name:'Couple', coins:15000, imageUrl:'/resources/gifts/legacy_01.png', animationUrl:'/resources/gifts/legacy_01.webm', displayOrder:18 },
        { id:'gift-rolls-royce', name:'Rolls Royce', coins:20000, imageUrl:'/resources/gifts/legacy_10.png', animationUrl:'/resources/gifts/legacy_10.webm', displayOrder:19 },
        { id:'gift-phoenix', name:'Phoenix', coins:22000, imageUrl:'/resources/gifts/legacy_05.png', animationUrl:'/resources/gifts/legacy_05.webm', displayOrder:20 },
        { id:'gift-wolf', name:'Wolf', coins:25000, imageUrl:'/resources/gifts/legacy_03.png', animationUrl:'/resources/gifts/legacy_03.webm', displayOrder:21 },
        { id:'gift-tiger', name:'Tiger', coins:28000, imageUrl:'/resources/gifts/legacy_02.png', animationUrl:'/resources/gifts/legacy_02.webm', displayOrder:22 },
        { id:'gift-dragon', name:'Dragon', coins:30000, imageUrl:'/resources/gifts/legacy_08.png', animationUrl:'/resources/gifts/legacy_08.webm', displayOrder:23 },
        { id:'gift-lion', name:'Lion', coins:30000, imageUrl:'/resources/gifts/legacy_04.png', animationUrl:'/resources/gifts/legacy_04.webm', displayOrder:24 },
        { id:'gift-snow-tiger', name:'Snow Tiger', coins:40000, imageUrl:'/resources/gifts/new_snow_tiger.png', animationUrl:'/resources/gifts/new_snow_tiger.webm', displayOrder:25 },
      ];
      const collection = db.collection('ppGiftCatalog');
      const refs = definitions.map(gift => collection.doc(gift.id));
      const existing = await db.getAll(...refs);
      const batch = db.batch();
      let hasMissing = false;
      existing.forEach((snapshot, index) => {
        if (!snapshot.exists) {
          hasMissing = true;
          batch.set(refs[index], {
            ...definitions[index],
            active: true,
            createdAt: new Date(),
          });
        }
      });
      if (hasMissing) await batch.commit();
      const snap = await collection.where('active', '==', true).limit(100).get();
      const gifts = snap.docs
        .map(d => ({ id:d.id, name:d.data().name || 'Gift', coins:Number(d.data().coins || d.data().coinValue || 0), imageUrl:d.data().imageUrl || d.data().pngUrl || '', animationUrl:d.data().animationUrl || d.data().webmUrl || '', displayOrder:Number(d.data().displayOrder || 999) }))
        .filter(g => g.coins > 0)
        .sort((a,b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
      return json({ gifts });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load gift catalogue.', 500); }
  }],
  'POST /api/party/room/gift': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?:string; giftId?:string; recipientUids?:string[]; quantity?:number };
      const recipientUids = Array.isArray(body.recipientUids) ? [...new Set(body.recipientUids.map(String))] : [];
      const quantity = Math.floor(Number(body.quantity || 1));
      if (!body.roomId || !body.giftId || !recipientUids.length || recipientUids.length > 17) return error('Choose a gift and at least one recipient.', 400);
      if (![1, 2, 10, 20].includes(quantity)) return error('Choose a valid gift combo: 1, 2, 10 or 20.', 400);
      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'wallet');
      const roomRef = db.collection('ppPartyRooms').doc(body.roomId);
      const senderRef = db.collection('ppUsers').doc(user.uid);
      const giftRef = db.collection('ppGiftCatalog').doc(body.giftId);
      const result = await db.runTransaction(async tx => {
        const [roomSnap, senderSnap, giftSnap] = await Promise.all([tx.get(roomRef), tx.get(senderRef), tx.get(giftRef)]);
        if (!roomSnap.exists || roomSnap.data()?.status !== 'active') throw new Error('Party is not active.');
        if (!senderSnap.exists) throw new Error('Your account profile is missing.');
        if (!giftSnap.exists || giftSnap.data()?.active !== true) throw new Error('This gift is not available.');
        const room = roomSnap.data()!;
        const gift = giftSnap.data()!;
        const members = Array.isArray(room.members) ? room.members : [];
        const validUids = new Set([String(room.ownerUid), ...members.map((m:any) => String(m.uid))]);
        if (recipientUids.some(uid => !validUids.has(uid))) throw new Error('One or more recipients are no longer in this room.');
        const sender = senderSnap.data()!;
        const balance = Math.max(0, Number(sender.coinBalance ?? sender.coinsBalance ?? sender.walletCoins ?? 0));
        const unitCoins = Math.max(0, Math.floor(Number(gift.coins ?? gift.coinValue ?? 0)));
        if (!unitCoins) throw new Error('Gift coin price is invalid.');
        const totalCoins = unitCoins * recipientUids.length * quantity;
        if (balance < totalCoins) throw new Error('Not enough Coins. Please load your wallet.');
        const recipientRefs = recipientUids.map(uid => db.collection('ppUsers').doc(uid));
        const recipientSnaps = await Promise.all(recipientRefs.map(ref => tx.get(ref)));
        const senderName = String(sender.displayName || user.name || 'Member');
        const giftName = String(gift.name || 'Gift');
        const senderUpdates:any = {
          coinBalance: balance - totalCoins,
          totalCoinsGifted: Number(sender.totalCoinsGifted || 0) + totalCoins,
          updatedAt: new Date(),
        };
        const roomUpdates:any = {};
        let hostGiftCoins = Number(room.hostGiftCoins || 0);
        let nextMembers = [...members];
        const giftEvents:any[] = [];
        recipientUids.forEach((uid, index) => {
          const member = members.find((m:any) => String(m.uid) === uid);
          const recipientName = uid === String(room.ownerUid) ? String(room.hostName || 'Host') : String(member?.name || 'Member');
          const recipientProfile = recipientSnaps[index].data() || {};
          const diamondsPerGift = Math.floor(unitCoins * 0.6);
          const totalDiamonds = diamondsPerGift * quantity;
          if (recipientSnaps[index].exists) tx.update(recipientRefs[index], { earningDiamonds: Math.max(0, Number(recipientProfile.earningDiamonds ?? recipientProfile.diamondsBalance ?? 0)) + totalDiamonds });
          if (uid === String(room.ownerUid)) hostGiftCoins += unitCoins * quantity;
          else nextMembers = nextMembers.map((m:any) => String(m.uid) === uid ? { ...m, giftCoins:Number(m.giftCoins || 0) + unitCoins * quantity } : m);
          for (let comboIndex = 0; comboIndex < quantity; comboIndex++) {
            const eventRef = roomRef.collection('gifts').doc();
            const event = { senderUid:user.uid, senderName, recipientUid:uid, recipientName, giftId:body.giftId, giftName, coins:unitCoins, comboIndex:comboIndex + 1, comboQuantity:quantity, hostDiamonds:diamondsPerGift, appCoins:unitCoins-diamondsPerGift, imageUrl:gift.imageUrl || gift.pngUrl || '', animationUrl:gift.animationUrl || gift.webmUrl || '', createdAt:new Date() };
            tx.set(eventRef,event);
            tx.set(db.collection('ppWalletTransactions').doc(), { uid:user.uid, type:'gift_sent', coinDelta:-unitCoins, giftId:body.giftId, giftName, recipientUid:uid, createdAt:new Date() });
            tx.set(db.collection('ppWalletTransactions').doc(), { uid, type:'gift_received', coinDelta:0, diamondDelta:diamondsPerGift, giftId:body.giftId, giftName, senderUid:user.uid, createdAt:new Date() });
            tx.set(db.collection('ppAppGiftLedger').doc(), { roomId:body.roomId, senderUid:user.uid, recipientUid:uid, giftId:body.giftId, coins:unitCoins, hostDiamonds:diamondsPerGift, appCoins:unitCoins-diamondsPerGift, createdAt:new Date() });
            giftEvents.push({ id:eventRef.id, ...event });
          }
        });
        if (hostGiftCoins !== Number(room.hostGiftCoins || 0)) roomUpdates.hostGiftCoins = hostGiftCoins;
        if (nextMembers.length) roomUpdates.members = nextMembers;
        tx.update(senderRef, senderUpdates);
        if (Object.keys(roomUpdates).length) tx.update(roomRef, roomUpdates);
        return { coinBalance:balance-totalCoins, gifts:giftEvents };
      });
      return json({ sent:true, coinBalance:result.coinBalance, gifts:result.gifts, gift:result.gifts[0] });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not send gift.', 400); }
  }],
  'GET /api/party/room/profile/:uid': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const targetUid = String(ctx.params.uid || '').trim();
      if (!targetUid) return error('Member ID is required.', 400);
      const roomId = String(ctx.query?.roomId || '').trim();
      const { db } = await services();
      const [userSnap, followSnap, followersSnap, roomSnap] = await Promise.all([
        db.collection('ppUsers').doc(targetUid).get(),
        db.collection('ppReelFollows').doc(user.uid + '_' + targetUid).get(),
        db.collection('ppReelFollows').where('followingUid', '==', targetUid).limit(500).get(),
        roomId ? db.collection('ppPartyRooms').doc(roomId).get() : Promise.resolve(null as any),
      ]);
      const p = userSnap.data() || {};
      const ownerUid = roomSnap?.exists ? String(roomSnap.data()?.ownerUid || '') : '';
      let isModerator = false;
      let activeBlock: any = null;
      if (ownerUid) {
        const modUids = await getHostModeratorUidSet(db, ownerUid);
        isModerator = targetUid !== ownerUid && modUids.has(targetUid);
        if (user.uid === ownerUid && targetUid !== ownerUid) {
          activeBlock = await getActiveHostBlock(db, ownerUid, targetUid);
        }
      }
      return json({
        profile: {
          uid: targetUid,
          name: String(p.displayName || p.username || 'Member'),
          username: String(p.username || ''),
          photoURL: String(p.photoURL || ''),
          bio: String(p.bio || ''),
          level: Number(p.level || p.userLevel || 1),
          publicId: String(p.publicId || p.uniqueId || targetUid.slice(0, 8).toUpperCase()),
          badgeName: String(p.badgeName || p.levelBadge || 'Member'),
          vipLabel: String(p.vipLabel || p.vipLevel || ''),
          vipLevel: String(p.vipLevel || p.vipLabel || ''),
          agencyBadge: String(p.agencyName || p.agencyBadge || ''),
          verifiedTag: Boolean(p.verifiedTag || p.kycStatus === 'approved'),
          kycStatus: String(p.kycStatus || (p.verifiedTag ? 'approved' : 'none')),
          followersCount: followersSnap.size,
          isHost: Boolean(ownerUid && targetUid === ownerUid),
          isModerator,
          isBlocked: Boolean(activeBlock),
          blockType: activeBlock?.type || null,
          blockExpiresAt: activeBlock?.expiresAt || null,
        },
        following: followSnap.exists,
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load member profile.', 500); }
  }],
  'POST /api/party/room/follow': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { ownerUid?: string };
      if (!body.ownerUid || body.ownerUid === user.uid) return error('A valid member is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppReelFollows').doc(user.uid + '_' + body.ownerUid);
      const snap = await ref.get();
      if (snap.exists) { await ref.delete(); return json({ following: false }); }
      await ref.set({ followerUid: user.uid, followingUid: body.ownerUid, createdAt: new Date() });
      return json({ following: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not follow member.', 500); }
  }],
  'POST /api/party/room/kick': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; targetUid?: string };
      if (!body.roomId || !body.targetUid || body.targetUid === user.uid) return error('A valid member is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await ref.get();
      if (!snap.exists || snap.data()?.status !== 'active') return error('Party room is not active.', 404);
      const room = snap.data()!;
      const ownerUid = String(room.ownerUid);
      const isHost = ownerUid === user.uid;
      const modUids = await getHostModeratorUidSet(db, ownerUid);
      const isMod = !isHost && modUids.has(user.uid);
      if (!isHost && !isMod) return error('Only the host or a permanent moderator can remove members.', 403);
      if (body.targetUid === ownerUid) return error('Cannot remove the room host.', 403);
      if (isMod && modUids.has(body.targetUid)) return error('Moderators cannot remove other moderators.', 403);
      const members = (room.members || []).filter((m: any) => m.uid !== body.targetUid);
      const kickedUids = [...new Set([...(Array.isArray(room.kickedUids) ? room.kickedUids : []), body.targetUid])];
      await ref.update({ members, kickedUids });
      return json({ removed: true, members: members.filter((m: any) => !m.isHost) });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not remove member.', 500); }
  }],
  'POST /api/party/room/moderate': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        roomId?: string;
        targetUid?: string;
        action?: 'remove_seat' | 'kick_broadcast' | 'ban_24h' | 'ban_15d' | 'permanent_block';
        reason?: string;
      };
      const roomId = String(body.roomId || '').trim();
      const targetUid = String(body.targetUid || '').trim();
      const action = String(body.action || '').trim();
      const reason = String(body.reason || '').trim().slice(0, 240);
      const allowedActions = ['remove_seat', 'kick_broadcast', 'ban_24h', 'ban_15d', 'permanent_block'];
      if (!roomId || !targetUid || !allowedActions.includes(action)) {
        return error('Valid room, target member, and moderation action are required.', 400);
      }
      if (targetUid === user.uid) return error('You cannot apply moderation actions to yourself.', 400);

      const { db } = await services();
      const roomRef = db.collection('ppPartyRooms').doc(roomId);
      const roomSnap = await roomRef.get();
      if (!roomSnap.exists || roomSnap.data()?.status !== 'active') return error('Party room is not active.', 404);
      const room = roomSnap.data()!;
      const ownerUid = String(room.ownerUid);
      if (targetUid === ownerUid) return error('The room host cannot be moderated.', 403);

      const isHost = ownerUid === user.uid;
      const modUids = await getHostModeratorUidSet(db, ownerUid);
      const isMod = !isHost && modUids.has(user.uid);
      if (!isHost && !isMod) return error('You do not have moderation permission in this room.', 403);
      if (isMod) {
        if (action !== 'kick_broadcast') {
          return error('Moderators can only kick disruptive viewers from the current broadcast.', 403);
        }
        if (modUids.has(targetUid)) {
          return error('Moderators cannot kick other moderators.', 403);
        }
      }

      const members = Array.isArray(room.members) ? room.members : [];
      const targetMember = members.find((m: any) => m.uid === targetUid);
      const targetSnap = await db.collection('ppUsers').doc(targetUid).get();
      const targetProfile = targetSnap.data() || {};
      const targetName = String(targetProfile.displayName || targetMember?.name || 'Member');
      const targetUsername = String(targetProfile.username || targetMember?.username || '');
      const targetPhoto = String(targetProfile.photoURL || targetMember?.photoURL || '');
      const targetPublicId = String(targetProfile.publicId || targetProfile.uniqueId || targetUid.slice(0, 8).toUpperCase());
      const targetLevel = Number(targetProfile.level || targetProfile.userLevel || targetMember?.level || 1);
      const targetVip = String(targetProfile.vipLabel || targetProfile.vipLevel || targetMember?.vipLabel || '');

      const nowMs = Date.now();
      let nextMembers = members;
      const kickedSet = new Set<string>(Array.isArray(room.kickedUids) ? room.kickedUids.map(String) : []);
      let noticeText = '';

      if (action === 'remove_seat') {
        nextMembers = members.map((m: any) => (m.uid === targetUid ? { ...m, seat: null, micOn: false } : m));
        noticeText = `${targetName} was removed from the stage seat.`;
      } else {
        nextMembers = members.filter((m: any) => m.uid !== targetUid);
        kickedSet.add(targetUid);
        if (action === 'kick_broadcast') {
          noticeText = `${targetName} was removed from this broadcast.`;
        } else {
          const durationMs =
            action === 'ban_24h' ? 24 * 60 * 60 * 1000 : action === 'ban_15d' ? 15 * 24 * 60 * 60 * 1000 : null;
          const expiresAtMs = durationMs ? nowMs + durationMs : null;
          const blockDoc = {
            hostUid: ownerUid,
            targetUid,
            type: action,
            reason: reason || (action === 'permanent_block' ? 'Blocked by host' : 'Temporarily restricted by host'),
            targetName,
            targetUsername,
            targetPhoto,
            targetPublicId,
            targetLevel,
            targetVip,
            blockedAt: new Date(nowMs),
            blockedAtMs: nowMs,
            expiresAt: expiresAtMs ? new Date(expiresAtMs) : null,
            expiresAtMs,
          };
          await db.collection('hostBlocks').doc(ownerUid).collection('users').doc(targetUid).set(blockDoc);
          if (action === 'permanent_block' && modUids.has(targetUid)) {
            await db.collection('hostModerators').doc(ownerUid).collection('members').doc(targetUid).delete();
          }
          noticeText =
            action === 'ban_24h'
              ? `${targetName} was restricted for 24 hours.`
              : action === 'ban_15d'
              ? `${targetName} was restricted for 15 days.`
              : `${targetName} was permanently blocked from this host's rooms.`;
        }
      }

      const notice = { id: randomUUID(), type: action, targetUid, text: noticeText, createdAt: nowMs };
      await roomRef.update({
        members: nextMembers,
        kickedUids: [...kickedSet],
        latestNotice: notice,
      });

      await logPartyModerationAction(db, roomId, ownerUid, {
        action,
        actorUid: user.uid,
        actorRole: isHost ? 'host' : 'moderator',
        targetUid,
        detail: reason || noticeText,
      });

      return json({
        applied: true,
        action,
        notice: noticeText,
        members: nextMembers.filter((m: any) => !m.isHost && m.uid !== ownerUid),
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not complete moderation action.', 500); }
  }],
  'POST /api/party/room/report': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string; targetUid?: string; reason?: string };
      const targetUid = String(body.targetUid || '').trim();
      const reason = String(body.reason || 'Inappropriate behavior').trim().slice(0, 300);
      if (!targetUid || targetUid === user.uid) return error('Choose a member to report.', 400);
      const { db } = await services();
      const roomId = String(body.roomId || '').trim();
      const reportRecord = {
        roomId: roomId || null,
        reporterUid: user.uid,
        targetUid,
        reason,
        status: 'open',
        createdAt: new Date(),
      };
      await db.collection('ppReports').add(reportRecord);
      if (roomId) {
        const roomSnap = await db.collection('ppPartyRooms').doc(roomId).get();
        const ownerUid = String(roomSnap.data()?.ownerUid || '');
        if (ownerUid) {
          await logPartyModerationAction(db, roomId, ownerUid, {
            action: 'report_user',
            actorUid: user.uid,
            actorRole: ownerUid === user.uid ? 'host' : 'viewer',
            targetUid,
            detail: reason,
          });
        }
      }
      return json({ reported: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not submit report.', 500); }
  }],
  'POST /api/party/room/dm': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { targetUid?: string; text?: string };
      const targetUid = String(body.targetUid || '').trim();
      const text = String(body.text || '').trim().slice(0, 1000);
      if (!targetUid || targetUid === user.uid || !text) return error('Choose a recipient and write a message.', 400);
      const { db } = await services();
      const targetSnap = await db.collection('ppUsers').doc(targetUid).get();
      if (!targetSnap.exists) return error('Member profile not found.', 404);
      const chatId = [user.uid, targetUid].sort().join('_');
      const chatRef = db.collection('ppChats').doc(chatId);
      const chatSnap = await chatRef.get();
      if (chatSnap.exists) {
        await chatRef.collection('messages').add({ fromUid: user.uid, text, createdAt: new Date() });
        await chatRef.update({ updatedAt: new Date() });
        return json({ sent: true, mode: 'chat' });
      }
      const reqRef = db.collection('ppMessageRequests').doc(user.uid + '_' + targetUid);
      const reqSnap = await reqRef.get();
      if (!reqSnap.exists) {
        await reqRef.set({
          fromUid: user.uid,
          toUid: targetUid,
          status: 'pending',
          firstMessage: text,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      } else {
        await reqRef.update({ firstMessage: text, updatedAt: new Date() });
      }
      await reqRef.collection('messages').add({ fromUid: user.uid, text, createdAt: new Date() });
      return json({ sent: true, mode: 'request' });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not send private message.', 500); }
  }],
  'POST /api/host/moderators': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const snap = await db.collection('hostModerators').doc(user.uid).collection('members').get();
      const rawMods = snap.docs.map((d: any) => ({ uid: d.id, ...d.data() }));
      const profiles = await Promise.all(rawMods.map((m: any) => db.collection('ppUsers').doc(m.uid).get()));
      const moderators = rawMods
        .map((m: any, idx: number) => {
          const p = profiles[idx]?.data() || {};
          return {
            uid: m.uid,
            name: String(p.displayName || m.name || 'Member'),
            username: String(p.username || m.username || ''),
            publicId: String(p.publicId || p.uniqueId || m.publicId || m.uid.slice(0, 8).toUpperCase()),
            photoURL: String(p.photoURL || m.photoURL || ''),
            level: Number(p.level || p.userLevel || m.level || 1),
            vipLabel: String(p.vipLabel || p.vipLevel || m.vipLabel || ''),
            agencyBadge: String(p.agencyName || p.agencyBadge || m.agencyBadge || ''),
            appointedAt: m.appointedAt?.toDate?.()?.toISOString?.() || (m.appointedAtMs ? new Date(m.appointedAtMs).toISOString() : null),
            appointedAtMs: Number(m.appointedAtMs || m.appointedAt?.toDate?.()?.getTime?.() || 0),
          };
        })
        .sort((a: any, b: any) => b.appointedAtMs - a.appointedAtMs);
      return json({ moderators, count: moderators.length, maxLimit: 10 });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load host moderators.', 500); }
  }],
  'POST /api/host/moderators/add': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { targetUid?: string; roomId?: string };
      const targetUid = String(body.targetUid || '').trim();
      if (!targetUid || targetUid === user.uid) return error('Choose a valid user to appoint as moderator.', 400);
      const { db } = await services();
      const colRef = db.collection('hostModerators').doc(user.uid).collection('members');
      const [existingAll, targetSnap] = await Promise.all([colRef.get(), db.collection('ppUsers').doc(targetUid).get()]);
      if (!targetSnap.exists) return error('Selected user account was not found.', 404);
      const alreadyMod = existingAll.docs.some((d: any) => d.id === targetUid);
      if (!alreadyMod && existingAll.size >= 10) {
        return error('You have reached the maximum limit of 10 permanent moderators. Remove one before adding another.', 400);
      }
      const p = targetSnap.data() || {};
      const nowMs = Date.now();
      const record = {
        uid: targetUid,
        hostUid: user.uid,
        name: String(p.displayName || p.username || 'Member'),
        username: String(p.username || ''),
        publicId: String(p.publicId || p.uniqueId || targetUid.slice(0, 8).toUpperCase()),
        photoURL: String(p.photoURL || ''),
        level: Number(p.level || p.userLevel || 1),
        vipLabel: String(p.vipLabel || p.vipLevel || ''),
        agencyBadge: String(p.agencyName || p.agencyBadge || ''),
        appointedAt: new Date(nowMs),
        appointedAtMs: nowMs,
      };
      await colRef.doc(targetUid).set(record, { merge: true });
      if (body.roomId) {
        const roomRef = db.collection('ppPartyRooms').doc(body.roomId);
        const roomSnap = await roomRef.get();
        if (roomSnap.exists && roomSnap.data()?.ownerUid === user.uid) {
          await roomRef.update({
            latestNotice: {
              id: randomUUID(),
              type: 'moderator_added',
              targetUid,
              text: `${record.name} was appointed as a Permanent Moderator.`,
              createdAt: nowMs,
            },
          });
          await logPartyModerationAction(db, body.roomId, user.uid, {
            action: 'add_moderator',
            actorUid: user.uid,
            actorRole: 'host',
            targetUid,
            detail: `Appointed ${record.name} as permanent moderator`,
          });
        }
      }
      return json({ added: true, moderator: { ...record, appointedAt: new Date(nowMs).toISOString() }, count: alreadyMod ? existingAll.size : existingAll.size + 1, maxLimit: 10 });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not appoint moderator.', 500); }
  }],
  'POST /api/host/moderators/remove': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { targetUid?: string; roomId?: string };
      const targetUid = String(body.targetUid || '').trim();
      if (!targetUid) return error('Moderator ID is required.', 400);
      const { db } = await services();
      const docRef = db.collection('hostModerators').doc(user.uid).collection('members').doc(targetUid);
      const snap = await docRef.get();
      const targetName = String(snap.data()?.name || 'Moderator');
      await docRef.delete();
      if (body.roomId) {
        const roomRef = db.collection('ppPartyRooms').doc(body.roomId);
        const roomSnap = await roomRef.get();
        if (roomSnap.exists && roomSnap.data()?.ownerUid === user.uid) {
          await roomRef.update({
            latestNotice: {
              id: randomUUID(),
              type: 'moderator_removed',
              targetUid,
              text: `${targetName}'s moderator permissions were removed.`,
              createdAt: Date.now(),
            },
          });
          await logPartyModerationAction(db, body.roomId, user.uid, {
            action: 'remove_moderator',
            actorUid: user.uid,
            actorRole: 'host',
            targetUid,
            detail: `Removed ${targetName} from permanent moderators`,
          });
        }
      }
      const remaining = await db.collection('hostModerators').doc(user.uid).collection('members').get();
      return json({ removed: true, count: remaining.size, maxLimit: 10 });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not remove moderator.', 500); }
  }],
  'POST /api/host/blocks': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const colRef = db.collection('hostBlocks').doc(user.uid).collection('users');
      const snap = await colRef.get();
      const nowMs = Date.now();
      const activeDocs: any[] = [];
      for (const d of snap.docs) {
        const data = d.data();
        const expiresAtMs = Number(data.expiresAtMs || data.expiresAt?.toDate?.()?.getTime?.() || 0);
        if (expiresAtMs > 0 && expiresAtMs <= nowMs) {
          await d.ref.delete().catch(() => undefined);
          continue;
        }
        activeDocs.push({ uid: d.id, ...data, expiresAtMs: expiresAtMs || null });
      }
      const profiles = await Promise.all(activeDocs.map((b) => db.collection('ppUsers').doc(b.uid).get()));
      const blocks = activeDocs
        .map((b, idx) => {
          const p = profiles[idx]?.data() || {};
          return {
            uid: b.uid,
            name: String(p.displayName || b.targetName || 'Member'),
            username: String(p.username || b.targetUsername || ''),
            publicId: String(p.publicId || p.uniqueId || b.targetPublicId || b.uid.slice(0, 8).toUpperCase()),
            photoURL: String(p.photoURL || b.targetPhoto || ''),
            level: Number(p.level || p.userLevel || b.targetLevel || 1),
            vipLabel: String(p.vipLabel || p.vipLevel || b.targetVip || ''),
            type: String(b.type || 'permanent_block'),
            reason: String(b.reason || ''),
            blockedAt: b.blockedAt?.toDate?.()?.toISOString?.() || (b.blockedAtMs ? new Date(b.blockedAtMs).toISOString() : null),
            expiresAt: b.expiresAtMs ? new Date(b.expiresAtMs).toISOString() : null,
            expiresAtMs: b.expiresAtMs,
          };
        })
        .sort((a, b) => (b.blockedAt || '').localeCompare(a.blockedAt || ''));
      return json({ blocks });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load blocked users.', 500); }
  }],
  'POST /api/host/blocks/unblock': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { targetUid?: string };
      const targetUid = String(body.targetUid || '').trim();
      if (!targetUid) return error('User ID is required.', 400);
      const { db } = await services();
      await db.collection('hostBlocks').doc(user.uid).collection('users').doc(targetUid).delete();
      return json({ unblocked: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not unblock user.', 500); }
  }],

  'POST /api/stories/upload-url': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { contentType?: string; size?: number };
      const contentType = String(body.contentType || '');
      const size = Number(body.size || 0);
      if (!['image/jpeg','image/png','image/webp','video/mp4','video/webm','audio/mpeg','audio/mp4','audio/aac','audio/wav','audio/ogg'].includes(contentType)) return error('Choose a supported photo, video or audio file.', 400);
      if (!Number.isFinite(size) || size < 1 || size > 35 * 1024 * 1024) return error('Story media must be 35 MB or smaller.', 400);
      const storage = await r2();
      const ext = contentType.split('/')[1].replace('jpeg','jpg').replace('mpeg','mp3');
      const key = 'stories/' + user.uid + '/' + randomUUID() + '.' + ext;
      const now = new Date();
      const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\\.\\d{3}/, '');
      const dateStamp = amzDate.slice(0, 8);
      const host = storage.accountId + '.r2.cloudflarestorage.com';
      const canonicalUri = '/' + encodeURIComponent(storage.bucket) + '/' + key.split('/').map(segment => encodeURIComponent(segment)).join('/');
      const scope = dateStamp + '/auto/s3/aws4_request';
      const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
      const query = [['X-Amz-Algorithm','AWS4-HMAC-SHA256'],['X-Amz-Credential',storage.accessKeyId + '/' + scope],['X-Amz-Date',amzDate],['X-Amz-Expires','900'],['X-Amz-SignedHeaders','host']].sort((a,b) => a[0].localeCompare(b[0])).map(([k,v]) => encode(k) + '=' + encode(v)).join('&');
      const nl = String.fromCharCode(10);
      const canonicalRequest = ['PUT', canonicalUri, query, 'host:' + host + nl, 'host', 'UNSIGNED-PAYLOAD'].join(nl);
      const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonicalRequest).digest('hex')].join(nl);
      const dateKey = hmac('AWS4' + storage.secretAccessKey, dateStamp);
      const regionKey = hmac(dateKey, 'auto');
      const serviceKey = hmac(regionKey, 's3');
      const signingKey = hmac(serviceKey, 'aws4_request');
      const signature = hmac(signingKey, stringToSign, 'hex');
      return json({ uploadUrl:'https://' + host + canonicalUri + '?' + query + '&X-Amz-Signature=' + signature, key, expiresIn:900 });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not prepare story upload.', 500); }
  }],
  'POST /api/stories/create': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { key?:string; text?:string; type?:string };
      const text = String(body.text || '').trim().slice(0, 500);
      const key = String(body.key || '');
      if (!text && !key) return error('Add a message or media to your story.', 400);
      if (key && !key.startsWith('stories/' + user.uid + '/')) return error('Invalid story media.', 400);
      const { db } = await services();
      const profile = (await db.collection('ppUsers').doc(user.uid).get()).data() || {};
      const now = new Date();
      const ref = await db.collection('ppStories').add({ ownerUid:user.uid, ownerName:profile.displayName || user.name || 'Member', ownerUsername:profile.username || '', ownerPhoto:profile.photoURL || '', text, type:String(body.type || (key ? 'media' : 'text')), objectKey:key, createdAt:now, expiresAt:new Date(now.getTime()+86400000) });
      return json({ created:true, storyId:ref.id, expiresAt:new Date(now.getTime()+86400000).toISOString() });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not publish story.', 500); }
  }],
  'POST /api/stories/feed': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const follows = await db.collection('ppReelFollows').where('followerUid','==',user.uid).limit(300).get();
      const followedUids = follows.docs.map(d=>String(d.data().followingUid||'')).filter(Boolean);
      const allowed = new Set([user.uid,...followedUids]);
      const snap = await db.collection('ppStories').orderBy('createdAt','desc').limit(500).get();
      const docs = snap.docs.filter(d=>allowed.has(String(d.data().ownerUid||'')) && d.data().expiresAt?.toDate?.()?.getTime?.() > Date.now());
      const livesSnap = await db.collection('ppLiveStreams').where('status','==','live').limit(100).get();
      const lives = livesSnap.docs.filter(d=>allowed.has(String(d.data().ownerUid||''))).map(d=>({id:d.id,ownerUid:d.data().ownerUid,hostName:d.data().hostName||'',title:d.data().title||'Live now'}));
      const stories = await Promise.all(docs.map(async d=>{const x=d.data();const profile=(await db.collection('ppUsers').doc(String(x.ownerUid)).get()).data()||{};return {id:d.id,ownerUid:x.ownerUid,ownerName:profile.displayName||x.ownerName||'Member',ownerUsername:profile.username||x.ownerUsername||'',ownerPhoto:profile.photoURL||x.ownerPhoto||'',text:x.text||'',type:x.type||'text',mediaUrl:x.objectKey?await signedR2GetUrl(String(x.objectKey)):'',createdAt:x.createdAt?.toDate?.()?.toISOString?.()||null,expiresAt:x.expiresAt?.toDate?.()?.toISOString?.()||null};}));
      return json({stories,lives,followedUids});
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load stories.', 500); }
  }],
  'POST /api/reels/user-profile': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { uid?:string };
      if (!body.uid) return error('Creator ID is required.', 400);
      const { db } = await services();
      const snap = await db.collection('ppUsers').doc(body.uid).get();
      if (!snap.exists) return error('Creator profile not found.', 404);
      const p=snap.data()||{};
      const follow=await db.collection('ppReelFollows').doc(user.uid+'_'+body.uid).get();
      const reels=await db.collection('ppReels').where('ownerUid','==',body.uid).limit(100).get();
      const publicReels=reels.docs.filter(d=>d.data().status==='published'&&d.data().privacy==='Public');
      return json({profile:{uid:body.uid,name:p.displayName||p.username||'Member',username:p.username||'',photoURL:p.photoURL||'',bio:p.bio||'',level:Number(p.level||p.userLevel||1),vipLabel:p.vipLabel||p.vipLevel||'',publicId:p.publicId||p.uniqueId||''},following:follow.exists,reelsCount:publicReels.length});
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load creator profile.', 500); }
  }],
  'POST /api/people/search': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { query?: string };
      const query = String(body.query || '').trim().toLowerCase();
      if (query.length < 2) return json({ users: [] });
      const { db } = await services();
      const snap = await db.collection('ppUsers').limit(1000).get();
      const users = snap.docs.filter(d => d.id !== user.uid)
        .map(d => ({ uid:d.id, ...d.data() }))
        .filter((p: any) => String(p.accountStatus || 'active').toLowerCase() === 'active')
        .filter((p: any) => [p.displayName,p.username,p.publicId,p.uniqueId].some(v => String(v || '').toLowerCase().includes(query)))
        .slice(0,40)
        .map((p: any) => ({ uid:p.uid, displayName:p.displayName || p.username || 'Pardais Member', username:p.username || '', photoURL:p.photoURL || '', publicId:p.publicId || p.uniqueId || '', level:Number(p.level || p.userLevel || 1), vipLabel:p.vipLabel || p.vipLevel || '', verifiedTag:Boolean(p.verifiedTag || p.kycStatus === 'approved') }));
      return json({ users });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not search members.', 500); }
  }],
  'POST /api/chat/inbox': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx); const { db } = await services();
      const [chatSnap,incomingSnap,outgoingSnap]=await Promise.all([
        db.collection('ppChats').where('participants','array-contains',user.uid).limit(100).get(),
        db.collection('ppMessageRequests').where('toUid','==',user.uid).where('status','==','pending').limit(100).get(),
        db.collection('ppMessageRequests').where('fromUid','==',user.uid).where('status','==','pending').limit(100).get()
      ]);
      const ids=new Set<string>();
      chatSnap.docs.forEach(d=>(d.data().participants||[]).filter((id:string)=>id!==user.uid).forEach((id:string)=>ids.add(id)));
      [...incomingSnap.docs,...outgoingSnap.docs].forEach(d=>{const x=d.data();ids.add(x.fromUid===user.uid?x.toUid:x.fromUid);});
      const profiles=await Promise.all([...ids].map(uid=>db.collection('ppUsers').doc(uid).get()));
      const map=new Map(profiles.map(p=>[p.id,p.data()||{}]));
      const person=(uid:string)=>{const p:any=map.get(uid)||{};return {uid,displayName:p.displayName||p.username||'Pardais Member',username:p.username||'',photoURL:p.photoURL||'',publicId:p.publicId||p.uniqueId||'',level:Number(p.level||p.userLevel||1),vipLabel:p.vipLabel||p.vipLevel||'',verifiedTag:Boolean(p.verifiedTag||p.kycStatus==='approved')};};
      const chats=await Promise.all(chatSnap.docs.map(async d=>{const x=d.data();const other=(x.participants||[]).find((id:string)=>id!==user.uid);const last=await d.ref.collection('messages').orderBy('createdAt','desc').limit(1).get();const m=last.empty?null:last.docs[0].data();return {...person(other),lastMessage:m?.text||''};}));
      const requests=[...incomingSnap.docs.map(d=>({x:d.data(),id:d.id,direction:'incoming'})),...outgoingSnap.docs.map(d=>({x:d.data(),id:d.id,direction:'outgoing'}))].map(v=>({...person(v.direction==='incoming'?v.x.fromUid:v.x.toUid),requestId:v.id,direction:v.direction,lastMessage:v.x.firstMessage||''}));
      return json({chats,requests});
    } catch(e){return error(e instanceof Error?e.message:'Could not load inbox.',500);}
  }],
  'POST /api/chat/request': [async (ctx) => {
    try {
      const user=await verifiedUser(ctx);const body=(ctx.body||{}) as {targetUid?:string;text?:string};
      const targetUid=String(body.targetUid||'');const text=String(body.text||'').trim().slice(0,2000);
      if(!targetUid||targetUid===user.uid||!text)return error('A valid member and message are required.',400);
      const {db}=await services();const target=await db.collection('ppUsers').doc(targetUid).get();
      if(!target.exists||String(target.data()?.accountStatus||'active')!=='active')return error('Member not found.',404);
      const chatId=[user.uid,targetUid].sort().join('_');const chat=await db.collection('ppChats').doc(chatId).get();
      if(chat.exists){const ref=db.collection('ppChats').doc(chatId);await ref.collection('messages').add({fromUid:user.uid,text,createdAt:new Date()});await ref.update({updatedAt:new Date()});return json({sent:true,chat:true});}
      const reverse=await db.collection('ppMessageRequests').doc(targetUid+'_'+user.uid).get();
      if(reverse.exists&&reverse.data()?.status==='pending')return error('This member has already sent you a request. Open Requests and accept it.',409);
      const ref=db.collection('ppMessageRequests').doc(user.uid+'_'+targetUid);const existing=await ref.get();
      if(existing.exists&&existing.data()?.status==='pending')return json({sent:true,pending:true});
      await ref.set({fromUid:user.uid,toUid:targetUid,status:'pending',firstMessage:text,createdAt:new Date(),updatedAt:new Date()});
      await ref.collection('messages').add({fromUid:user.uid,text,createdAt:new Date()});return json({sent:true,pending:true});
    } catch(e){return error(e instanceof Error?e.message:'Could not send message request.',500);}
  }],
  'POST /api/chat/respond': [async (ctx) => {
    try {
      const user=await verifiedUser(ctx);const body=(ctx.body||{}) as {requestId?:string;action?:string};
      if(!body.requestId||!['accept','decline'].includes(String(body.action)))return error('Invalid request action.',400);
      const {db}=await services();const ref=db.collection('ppMessageRequests').doc(body.requestId);const snap=await ref.get();
      if(!snap.exists||snap.data()?.toUid!==user.uid||snap.data()?.status!=='pending')return error('Message request not found.',404);
      const request=snap.data()!;if(body.action==='decline'){await ref.update({status:'declined',updatedAt:new Date()});return json({declined:true});}
      const chatId=[request.fromUid,request.toUid].sort().join('_');const chatRef=db.collection('ppChats').doc(chatId);
      await chatRef.set({participants:[request.fromUid,request.toUid],createdAt:new Date(),updatedAt:new Date()},{merge:true});
      const first=await ref.collection('messages').orderBy('createdAt','asc').limit(50).get();
      for(const m of first.docs)await chatRef.collection('messages').add(m.data());
      await ref.update({status:'accepted',chatId,updatedAt:new Date()});return json({accepted:true,chatId});
    } catch(e){return error(e instanceof Error?e.message:'Could not update message request.',500);}
  }],
  'POST /api/chat/messages': [async (ctx) => {
    try {
      const user=await verifiedUser(ctx);const body=(ctx.body||{}) as {targetUid?:string};
      if(!body.targetUid||body.targetUid===user.uid)return error('Member is required.',400);
      const {db}=await services();const chatId=[user.uid,body.targetUid].sort().join('_');const ref=db.collection('ppChats').doc(chatId);const chat=await ref.get();
      if(!chat.exists||(chat.data()?.participants||[]).indexOf(user.uid)<0)return json({messages:[]});
      const snap=await ref.collection('messages').orderBy('createdAt','asc').limit(200).get();
      return json({messages:snap.docs.map(d=>({id:d.id,...d.data(),createdAt:d.data().createdAt?.toDate?.()?.toISOString?.()||''}))});
    } catch(e){return error(e instanceof Error?e.message:'Could not load messages.',500);}
  }],
  'POST /api/chat/send': [async (ctx) => {
    try {
      const user=await verifiedUser(ctx);const body=(ctx.body||{}) as {targetUid?:string;text?:string};const text=String(body.text||'').trim().slice(0,2000);
      if(!body.targetUid||body.targetUid===user.uid||!text)return error('A valid member and message are required.',400);
      const {db}=await services();const ref=db.collection('ppChats').doc([user.uid,body.targetUid].sort().join('_'));const snap=await ref.get();
      if(!snap.exists||(snap.data()?.participants||[]).indexOf(user.uid)<0)return error('Accept the message request before chatting.',403);
      await ref.collection('messages').add({fromUid:user.uid,text,createdAt:new Date()});await ref.update({updatedAt:new Date()});return json({sent:true});
    } catch(e){return error(e instanceof Error?e.message:'Could not send message.',500);}
  }],
  'POST /api/account/request-deletion': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const ref = db.collection('ppUsers').doc(user.uid);
      const snap = await ref.get();
      if (!snap.exists) return error('Account profile not found.', 404);
      const now = new Date();
      const deleteAfter = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      await ref.set({ accountStatus:'deletion_pending', deletionRequestedAt:now, deletionRecoverableUntil:deleteAfter, deletionScheduledAt:deleteAfter, updatedAt:now }, { merge:true });
      await db.collection('ppAccountDeletionRequests').doc(user.uid).set({ uid:user.uid, status:'pending', requestedAt:now, recoverableUntil:deleteAfter, scheduledDeletionAt:deleteAfter, recoveryMethods:['google_reauthentication','email_otp_pending'] }, { merge:true });
      return json({ requested:true, status:'deletion_pending', recoverableUntil:deleteAfter.toISOString() });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not request account deletion.', 500); }
  }],
  'POST /api/account/recover-deletion': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const ref = db.collection('ppUsers').doc(user.uid);
      const snap = await ref.get();
      if (!snap.exists) return error('Account profile not found.', 404);
      const profile = snap.data() || {};
      const until = profile.deletionRecoverableUntil?.toDate?.() || (profile.deletionRecoverableUntil ? new Date(profile.deletionRecoverableUntil) : null);
      if (profile.accountStatus !== 'deletion_pending' || !until || until.getTime() < Date.now()) return error('This account is not within its recovery period.', 409);
      await ref.set({ accountStatus:'active', deletionRequestedAt:null, deletionRecoverableUntil:null, deletionScheduledAt:null, updatedAt:new Date() }, { merge:true });
      await db.collection('ppAccountDeletionRequests').doc(user.uid).set({ status:'recovered', recoveredAt:new Date() }, { merge:true });
      return json({ recovered:true, status:'active' });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not recover account.', 500); }
  }],
  'POST /api/party/room/leave': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { roomId?: string };
      if (!body.roomId) return error('Party room ID is required.', 400);
      const { db } = await services();
      const ref = db.collection('ppPartyRooms').doc(body.roomId);
      const snap = await ref.get();
      if (!snap.exists) return json({ left: true });
      if (snap.data()?.ownerUid === user.uid) await ref.update({ status: 'ended', endedAt: new Date() });
      else await ref.update({ members: (snap.data()?.members || []).filter((m: any) => m.uid !== user.uid) });
      return json({ left: true });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not leave party room.', 500); }
  }],
  'POST /api/checkin/status': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const schedule = [50, 100, 150, 300, 500, 800, 1500];
      const cooldownMs = 24 * 60 * 60 * 1000;
      const docSnap = await db.collection('ppDailyCheckins').doc(user.uid).get();
      const data = docSnap.exists ? docSnap.data() || {} : {};
      const lastClaimAtMs = data.lastClaimAt?.toDate?.()?.getTime?.() || (data.lastClaimAt ? Date.parse(String(data.lastClaimAt)) : 0);
      const now = Date.now();
      const elapsed = lastClaimAtMs > 0 ? now - lastClaimAtMs : cooldownMs + 1;
      const canClaim = elapsed >= cooldownMs;
      const remainingMs = canClaim ? 0 : Math.max(0, cooldownMs - elapsed);
      const rawStreak = Math.max(0, Math.min(7, Number(data.streakDay || 0)));
      const streakDay = canClaim && rawStreak >= 7 ? 0 : rawStreak;
      const nextDay = (streakDay % 7) + 1;
      const nextReward = schedule[nextDay - 1] || schedule[0];
      return json({
        streakDay,
        nextDay,
        nextReward,
        canClaim,
        remainingMs,
        nextClaimAt: canClaim ? null : new Date(lastClaimAtMs + cooldownMs).toISOString(),
        totalClaimedCoins: Math.max(0, Number(data.totalClaimedCoins || 0)),
        schedule,
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load daily check-in status.', 500); }
  }],
  'POST /api/checkin/claim': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const schedule = [50, 100, 150, 300, 500, 800, 1500];
      const cooldownMs = 24 * 60 * 60 * 1000;
      const checkinRef = db.collection('ppDailyCheckins').doc(user.uid);
      const userRef = db.collection('ppUsers').doc(user.uid);
      const result = await db.runTransaction(async (tx) => {
        const [checkinSnap, userSnap] = await Promise.all([tx.get(checkinRef), tx.get(userRef)]);
        const data = checkinSnap.exists ? checkinSnap.data() || {} : {};
        const lastClaimAtMs = data.lastClaimAt?.toDate?.()?.getTime?.() || 0;
        const now = Date.now();
        if (lastClaimAtMs > 0 && now - lastClaimAtMs < cooldownMs) {
          const leftHrs = Math.ceil((cooldownMs - (now - lastClaimAtMs)) / 3600000);
          throw new Error(`Daily check-in already claimed. Next reward unlocks in ~${leftHrs}h.`);
        }
        const prevStreak = Math.max(0, Number(data.streakDay || 0));
        const nextDay = (prevStreak % 7) + 1;
        const rewardCoins = schedule[nextDay - 1] || 50;
        const profile = userSnap.exists ? userSnap.data() || {} : {};
        const currentCoins = Math.max(0, Number(profile.coinBalance ?? profile.coinsBalance ?? profile.walletCoins ?? 0));
        const nextBalance = currentCoins + rewardCoins;
        const totalClaimedCoins = Math.max(0, Number(data.totalClaimedCoins || 0)) + rewardCoins;
        const nowDate = new Date(now);
        tx.set(userRef, { coinBalance: nextBalance, updatedAt: nowDate }, { merge: true });
        tx.set(checkinRef, {
          uid: user.uid,
          streakDay: nextDay,
          lastClaimAt: nowDate,
          lastRewardCoins: rewardCoins,
          totalClaimedCoins,
          updatedAt: nowDate,
        }, { merge: true });
        tx.set(db.collection('ppWalletTransactions').doc(), {
          uid: user.uid,
          type: 'daily_checkin',
          coinDelta: rewardCoins,
          diamondDelta: 0,
          day: nextDay,
          note: `Day ${nextDay} Daily Check-in Reward (+${rewardCoins} Coins)`,
          createdAt: nowDate,
        });
        return {
          claimed: true,
          day: nextDay,
          rewardCoins,
          coinBalance: nextBalance,
          nextClaimAt: new Date(now + cooldownMs).toISOString(),
          totalClaimedCoins,
        };
      });
      return json(result);
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not claim daily check-in.', 400); }
  }],
  'POST /api/wallet/convert': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { diamonds?: number };
      const diamonds = Math.floor(Number(body.diamonds || 0));
      if (!Number.isFinite(diamonds) || diamonds < 100) {
        return error('Enter at least 100 Diamonds to convert to Gifting Coins.', 400);
      }
      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'wallet');
      const userRef = db.collection('ppUsers').doc(user.uid);
      const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(userRef);
        if (!snap.exists) throw new Error('Account profile not found.');
        const p = snap.data() || {};
        const currentDiamonds = Math.max(0, Number(p.earningDiamonds ?? p.diamondsBalance ?? p.walletDiamonds ?? 0));
        const currentCoins = Math.max(0, Number(p.coinBalance ?? p.coinsBalance ?? p.walletCoins ?? 0));
        if (currentDiamonds < diamonds) {
          throw new Error('Not enough Earning Diamonds to convert.');
        }
        const coinsAdded = diamonds;
        const nextDiamonds = currentDiamonds - diamonds;
        const nextCoins = currentCoins + coinsAdded;
        const now = new Date();
        tx.set(userRef, {
          earningDiamonds: nextDiamonds,
          coinBalance: nextCoins,
          updatedAt: now,
        }, { merge: true });
        tx.set(db.collection('ppWalletTransactions').doc(), {
          uid: user.uid,
          type: 'diamond_to_coin',
          coinDelta: coinsAdded,
          diamondDelta: -diamonds,
          note: `Converted ${diamonds.toLocaleString()} Diamonds to ${coinsAdded.toLocaleString()} Gifting Coins`,
          createdAt: now,
        });
        return { converted: true, diamondsConverted: diamonds, coinsAdded, coinBalance: nextCoins, earningDiamonds: nextDiamonds };
      });
      return json(result);
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not convert Diamonds.', 400); }
  }],
  'POST /api/wallet/withdraw': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        diamonds?: number;
        method?: string;
        accountTitle?: string;
        accountNumber?: string;
        bankName?: string;
      };
      const diamonds = Math.floor(Number(body.diamonds || 0));
      const method = String(body.method || '').trim();
      const accountTitle = String(body.accountTitle || '').trim().slice(0, 100);
      const accountNumber = String(body.accountNumber || '').trim().slice(0, 48);
      const bankName = String(body.bankName || '').trim().slice(0, 80);
      const allowedMethods = new Set(['Easypaisa', 'JazzCash', 'Bank Transfer', 'Bank Account']);
      if (!Number.isFinite(diamonds) || diamonds < 10000) {
        return error('Minimum withdrawal is 10,000 Diamonds (Rs. 1,000).', 400);
      }
      if (!allowedMethods.has(method)) {
        return error('Choose Easypaisa, JazzCash, or Bank Transfer.', 400);
      }
      if (!accountTitle || !accountNumber) {
        return error('Enter your account holder name and payout number / IBAN.', 400);
      }
      if ((method === 'Bank Transfer' || method === 'Bank Account') && !bankName) {
        return error('Enter your Bank Name for bank transfer withdrawal.', 400);
      }
      const pkrAmount = Math.floor(diamonds / 10);
      const { db } = await services();
      await enforceUserAccess(db, user, ctx, 'wallet');
      const userRef = db.collection('ppUsers').doc(user.uid);
      const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(userRef);
        if (!snap.exists) throw new Error('Account profile not found.');
        const p = snap.data() || {};
        const currentDiamonds = Math.max(0, Number(p.earningDiamonds ?? p.diamondsBalance ?? p.walletDiamonds ?? 0));
        if (currentDiamonds < diamonds) {
          throw new Error('Insufficient Earning Diamonds for this withdrawal.');
        }
        const nextDiamonds = currentDiamonds - diamonds;
        const now = new Date();
        const reqRef = db.collection('ppWithdrawRequests').doc();
        tx.set(userRef, { earningDiamonds: nextDiamonds, updatedAt: now }, { merge: true });
        tx.set(reqRef, {
          uid: user.uid,
          displayName: String(p.displayName || user.name || 'Member'),
          email: String(user.email || p.email || ''),
          diamonds,
          pkrAmount,
          method: method === 'Bank Account' ? 'Bank Transfer' : method,
          accountTitle,
          accountNumber,
          bankName,
          kycStatus: String(p.kycStatus || (p.verifiedTag ? 'approved' : 'none')),
          status: 'pending',
          createdAt: now,
          updatedAt: now,
        });
        tx.set(db.collection('ppWalletTransactions').doc(), {
          uid: user.uid,
          type: 'withdraw_request',
          coinDelta: 0,
          diamondDelta: -diamonds,
          pkrAmount,
          method,
          note: `Withdrawal request: Rs. ${pkrAmount.toLocaleString()} via ${method}`,
          createdAt: now,
        });
        return {
          submitted: true,
          requestId: reqRef.id,
          diamonds,
          pkrAmount,
          earningDiamonds: nextDiamonds,
          status: 'pending',
        };
      });
      return json(result);
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not submit withdrawal request.', 400); }
  }],
  'POST /api/kyc/status': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const [userSnap, kycSnap] = await Promise.all([
        db.collection('ppUsers').doc(user.uid).get(),
        db.collection('ppKycSubmissions').doc(user.uid).get(),
      ]);
      const p = userSnap.data() || {};
      const sub = kycSnap.exists ? kycSnap.data() || {} : null;
      const status = String(sub?.status || p.kycStatus || (p.verifiedTag ? 'approved' : 'none'));
      const verifiedTag = Boolean(p.verifiedTag || status === 'approved');
      const isAdmin = isSuperAdminEmail(user.email);
      return json({
        status,
        verifiedTag,
        isAdmin,
        submission: sub ? {
          uid: user.uid,
          fullName: String(sub.fullName || ''),
          payoutMobile: String(sub.payoutMobile || ''),
          cnicNumber: String(sub.cnicNumber || ''),
          payoutMethod: String(sub.payoutMethod || 'Easypaisa'),
          bankName: String(sub.bankName || ''),
          idFrontUrl: String(sub.idFrontUrl || ''),
          idBackUrl: String(sub.idBackUrl || ''),
          status,
          rejectionReason: String(sub.rejectionReason || ''),
          submittedAt: sub.submittedAt?.toDate?.()?.toISOString?.() || null,
          reviewEtaAt: sub.reviewEtaAt?.toDate?.()?.toISOString?.() || null,
          reviewedAt: sub.reviewedAt?.toDate?.()?.toISOString?.() || null,
        } : null,
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load KYC status.', 500); }
  }],
  'POST /api/kyc/submit': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as {
        fullName?: string;
        payoutMobile?: string;
        cnicNumber?: string;
        payoutMethod?: string;
        bankName?: string;
        idFrontData?: string;
        idBackData?: string;
      };
      const fullName = String(body.fullName || '').trim().slice(0, 120);
      const payoutMobile = String(body.payoutMobile || '').trim().slice(0, 48);
      const cnicNumber = String(body.cnicNumber || '').trim().slice(0, 40);
      const payoutMethod = String(body.payoutMethod || 'Easypaisa').trim().slice(0, 40);
      const bankName = String(body.bankName || '').trim().slice(0, 80);
      const idFrontData = String(body.idFrontData || '').trim();
      const idBackData = String(body.idBackData || '').trim();
      if (!fullName || !payoutMobile || !cnicNumber) {
        return error('Full name, payout mobile number, and CNIC/ID number are required.', 400);
      }
      const isSafeImg = (val: string) =>
        !val || val.startsWith('data:image/jpeg;base64,') || val.startsWith('data:image/png;base64,') || val.startsWith('data:image/webp;base64,') || val.startsWith('https://');
      if (!isSafeImg(idFrontData) || !isSafeImg(idBackData)) {
        return error('Unsupported ID image format.', 400);
      }
      if (idFrontData.length > 420000 || idBackData.length > 420000) {
        return error('ID card image is too large. Please choose a smaller photo.', 400);
      }
      if (!idFrontData) {
        return error('Please attach your CNIC / National ID front photo.', 400);
      }
      const { db } = await services();
      const now = new Date();
      const reviewEtaAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      const userSnap = await db.collection('ppUsers').doc(user.uid).get();
      const p = userSnap.data() || {};
      await db.collection('ppKycSubmissions').doc(user.uid).set({
        uid: user.uid,
        email: String(user.email || p.email || ''),
        displayName: String(p.displayName || user.name || 'Member'),
        fullName,
        payoutMobile,
        cnicNumber,
        payoutMethod,
        bankName,
        idFrontUrl: idFrontData,
        idBackUrl: idBackData,
        status: 'pending',
        rejectionReason: '',
        submittedAt: now,
        reviewEtaAt,
        updatedAt: now,
      }, { merge: true });
      await db.collection('ppUsers').doc(user.uid).set({
        kycStatus: 'pending',
        updatedAt: now,
      }, { merge: true });
      return json({
        submitted: true,
        status: 'pending',
        reviewEtaAt: reviewEtaAt.toISOString(),
      });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not submit KYC verification.', 500); }
  }],
  'POST /api/admin/kyc/list': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      if (!isSuperAdminEmail(user.email)) {
        return error('Super Admin privileges required.', 403);
      }
      const { db } = await services();
      const snap = await db.collection('ppKycSubmissions').limit(100).get();
      const submissions = snap.docs
        .map(d => {
          const x = d.data() || {};
          return {
            uid: d.id,
            email: String(x.email || ''),
            displayName: String(x.displayName || ''),
            fullName: String(x.fullName || ''),
            payoutMobile: String(x.payoutMobile || ''),
            cnicNumber: String(x.cnicNumber || ''),
            payoutMethod: String(x.payoutMethod || ''),
            bankName: String(x.bankName || ''),
            idFrontUrl: String(x.idFrontUrl || ''),
            idBackUrl: String(x.idBackUrl || ''),
            status: String(x.status || 'pending'),
            rejectionReason: String(x.rejectionReason || ''),
            submittedAt: x.submittedAt?.toDate?.()?.toISOString?.() || null,
            reviewEtaAt: x.reviewEtaAt?.toDate?.()?.toISOString?.() || null,
            reviewedAt: x.reviewedAt?.toDate?.()?.toISOString?.() || null,
          };
        })
        .sort((a, b) => Date.parse(b.submittedAt || '') - Date.parse(a.submittedAt || ''));
      return json({ submissions });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not load KYC queue.', 500); }
  }],
  'POST /api/admin/kyc/review': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      if (!isSuperAdminEmail(user.email)) {
        return error('Super Admin privileges required.', 403);
      }
      const body = (ctx.body || {}) as { targetUid?: string; decision?: string; rejectionReason?: string };
      const targetUid = String(body.targetUid || '').trim();
      const decision = String(body.decision || '').trim().toLowerCase();
      if (!targetUid || !['approve', 'reject'].includes(decision)) {
        return error('Valid target user and decision (approve/reject) are required.', 400);
      }
      const { db } = await services();
      const now = new Date();
      const approved = decision === 'approve';
      const nextStatus = approved ? 'approved' : 'rejected';
      const reason = approved ? '' : String(body.rejectionReason || 'Verification details could not be approved.').trim().slice(0, 300);
      await db.collection('ppKycSubmissions').doc(targetUid).set({
        status: nextStatus,
        rejectionReason: reason,
        reviewedBy: user.uid,
        reviewedByEmail: String(user.email || ''),
        reviewedAt: now,
        updatedAt: now,
      }, { merge: true });
      await db.collection('ppUsers').doc(targetUid).set({
        kycStatus: nextStatus,
        verifiedTag: approved,
        verifiedAt: approved ? now : null,
        updatedAt: now,
      }, { merge: true });
      return json({ updated: true, targetUid, status: nextStatus, verifiedTag: approved });
    } catch (e) { return error(e instanceof Error ? e.message : 'Could not update KYC review.', 500); }
  }],
  'POST /api/referral/status': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const { db } = await services();
      const REWARD_DIAMONDS = 500;

      const buildCodeCandidate = (uid: string, salt = 0): string => {
        const hash = createHash('sha256')
          .update(`pardais-ref:${uid}:${salt}`)
          .digest('hex')
          .toUpperCase();
        const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let out = 'PP';
        for (let i = 0; i < 6; i += 1) {
          const byte = parseInt(hash.slice(i * 2, i * 2 + 2), 16);
          out += alphabet[byte % alphabet.length];
        }
        return out;
      };

      const refProfileRef = db.collection('ppReferralProfiles').doc(user.uid);
      const userRef = db.collection('ppUsers').doc(user.uid);

      const profileState = await db.runTransaction(async (tx) => {
        const [refSnap, userSnap] = await Promise.all([tx.get(refProfileRef), tx.get(userRef)]);
        const refData = refSnap.exists ? refSnap.data() || {} : {};
        const userData = userSnap.exists ? userSnap.data() || {} : {};
        const earningDiamonds = Math.max(
          0,
          Number(userData.earningDiamonds ?? userData.diamondsBalance ?? userData.walletDiamonds ?? 0),
        );

        let code = String(refData.referralCode || '').trim().toUpperCase();
        if (!/^[A-Z0-9]{4,24}$/.test(code)) {
          for (let attempt = 0; attempt < 8; attempt += 1) {
            const candidate = buildCodeCandidate(user.uid, attempt);
            const codeSnap = await tx.get(db.collection('ppReferralCodes').doc(candidate));
            if (!codeSnap.exists || String(codeSnap.data()?.uid || '') === user.uid) {
              code = candidate;
              break;
            }
          }
          if (!code) {
            code = `PP${randomUUID().replace(/-/g, '').toUpperCase().slice(0, 6)}`;
          }
          const now = new Date();
          tx.set(db.collection('ppReferralCodes').doc(code), {
            code,
            uid: user.uid,
            createdAt: now,
          }, { merge: true });
          tx.set(refProfileRef, {
            uid: user.uid,
            referralCode: code,
            referralCount: Math.max(0, Number(refData.referralCount || 0)),
            referralDiamondsEarned: Math.max(0, Number(refData.referralDiamondsEarned || 0)),
            createdAt: refData.createdAt || now,
            updatedAt: now,
          }, { merge: true });
        }

        return {
          referralCode: code,
          referralCount: Math.max(0, Number(refData.referralCount || 0)),
          totalEarnedDiamonds: Math.max(0, Number(refData.referralDiamondsEarned || 0)),
          alreadyReferred: Boolean(refData.referredByUid),
          referredByCode: refData.referredByCode ? String(refData.referredByCode) : null,
          earningDiamonds,
        };
      });

      const invitedSnap = await db
        .collection('ppReferrals')
        .where('inviterUid', '==', user.uid)
        .limit(100)
        .get();

      const invitedFriends = invitedSnap.docs
        .map((d) => {
          const x = d.data() || {};
          return {
            inviteeUid: String(x.inviteeUid || d.id),
            inviteeName: String(x.inviteeName || 'Pardais Member'),
            inviteePhoto: String(x.inviteePhoto || ''),
            rewardDiamonds: Math.max(0, Number(x.rewardDiamonds || REWARD_DIAMONDS)),
            status: String(x.status || 'credited'),
            createdAt: x.createdAt?.toDate?.()?.toISOString?.() || null,
          };
        })
        .sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));

      const actualCount = Math.max(profileState.referralCount, invitedFriends.length);
      const actualEarned = Math.max(
        profileState.totalEarnedDiamonds,
        invitedFriends.reduce((sum, item) => sum + item.rewardDiamonds, 0),
      );

      return json({
        referralCode: profileState.referralCode,
        rewardPerInvite: REWARD_DIAMONDS,
        referralCount: actualCount,
        totalEarnedDiamonds: actualEarned,
        earningDiamonds: profileState.earningDiamonds,
        alreadyReferred: profileState.alreadyReferred,
        referredByCode: profileState.referredByCode,
        invitedFriends,
      });
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not load Share & Earn status.', 500);
    }
  }],
  'POST /api/referral/claim': [async (ctx) => {
    try {
      const user = await verifiedUser(ctx);
      const body = (ctx.body || {}) as { code?: string; auto?: boolean };
      const rawCode = String(body.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      const isAuto = Boolean(body.auto);
      const REWARD_DIAMONDS = 500;

      if (!rawCode || rawCode.length < 4 || rawCode.length > 24) {
        if (isAuto) return json({ claimed: false, skipped: true, reason: 'invalid_code' });
        return error('Please enter a valid invite code (e.g. PP7A9K2M).', 400);
      }

      const { db } = await services();
      const codeRef = db.collection('ppReferralCodes').doc(rawCode);
      const inviteeReferralRef = db.collection('ppReferrals').doc(user.uid);
      const inviteeProfileRef = db.collection('ppReferralProfiles').doc(user.uid);
      const inviteeUserRef = db.collection('ppUsers').doc(user.uid);

      const outcome = await db.runTransaction(async (tx) => {
        const [codeSnap, existingRefSnap, inviteeRefProfSnap, inviteeUserSnap] = await Promise.all([
          tx.get(codeRef),
          tx.get(inviteeReferralRef),
          tx.get(inviteeProfileRef),
          tx.get(inviteeUserRef),
        ]);

        if (existingRefSnap.exists || Boolean(inviteeRefProfSnap.data()?.referredByUid)) {
          if (isAuto) return { claimed: false, alreadyClaimed: true };
          throw new Error('This account has already used a friend invite code.');
        }

        if (!codeSnap.exists) {
          if (isAuto) return { claimed: false, skipped: true, reason: 'not_found' };
          throw new Error('Invite code not found. Please check the code and try again.');
        }

        const inviterUid = String(codeSnap.data()?.uid || '').trim();
        if (!inviterUid) {
          throw new Error('Invite code is not linked to an active account.');
        }
        if (inviterUid === user.uid) {
          if (isAuto) return { claimed: false, skipped: true, reason: 'self_referral' };
          throw new Error('You cannot use your own invite code.');
        }

        const inviterUserRef = db.collection('ppUsers').doc(inviterUid);
        const inviterProfileRef = db.collection('ppReferralProfiles').doc(inviterUid);
        const reciprocalRef = db.collection('ppReferrals').doc(inviterUid);

        const [inviterUserSnap, inviterRefProfSnap, reciprocalSnap] = await Promise.all([
          tx.get(inviterUserRef),
          tx.get(inviterProfileRef),
          tx.get(reciprocalRef),
        ]);

        if (reciprocalSnap.exists && String(reciprocalSnap.data()?.inviterUid || '') === user.uid) {
          if (isAuto) return { claimed: false, skipped: true, reason: 'reciprocal' };
          throw new Error('Reciprocal invite codes cannot be claimed.');
        }

        const inviterUserData = inviterUserSnap.exists ? inviterUserSnap.data() || {} : {};
        const inviteeUserData = inviteeUserSnap.exists ? inviteeUserSnap.data() || {} : {};
        const inviterRefProf = inviterRefProfSnap.exists ? inviterRefProfSnap.data() || {} : {};

        const currentInviterDiamonds = Math.max(
          0,
          Number(inviterUserData.earningDiamonds ?? inviterUserData.diamondsBalance ?? inviterUserData.walletDiamonds ?? 0),
        );
        const nextInviterDiamonds = currentInviterDiamonds + REWARD_DIAMONDS;
        const nextReferralCount = Math.max(0, Number(inviterRefProf.referralCount || 0)) + 1;
        const nextReferralDiamonds = Math.max(0, Number(inviterRefProf.referralDiamondsEarned || 0)) + REWARD_DIAMONDS;

        const inviteeName = String(inviteeUserData.displayName || user.name || 'New Member').trim().slice(0, 120);
        const inviteePhoto = String(inviteeUserData.photoURL || user.picture || '').slice(0, 2048);
        const inviterName = String(inviterUserData.displayName || 'Your Friend').trim().slice(0, 120);
        const now = new Date();

        // Direct +500 Diamonds reward into the Inviter's Earning Wallet
        tx.set(inviterUserRef, {
          earningDiamonds: nextInviterDiamonds,
          updatedAt: now,
        }, { merge: true });

        tx.set(inviterProfileRef, {
          uid: inviterUid,
          referralCode: rawCode,
          referralCount: nextReferralCount,
          referralDiamondsEarned: nextReferralDiamonds,
          updatedAt: now,
        }, { merge: true });

        tx.set(inviteeProfileRef, {
          uid: user.uid,
          referredByUid: inviterUid,
          referredByCode: rawCode,
          referredAt: now,
          updatedAt: now,
        }, { merge: true });

        tx.set(inviteeReferralRef, {
          inviteeUid: user.uid,
          inviterUid,
          referralCode: rawCode,
          inviteeName,
          inviteePhoto,
          rewardDiamonds: REWARD_DIAMONDS,
          status: 'credited',
          createdAt: now,
        });

        tx.set(db.collection('ppWalletTransactions').doc(), {
          uid: inviterUid,
          type: 'referral_reward',
          coinDelta: 0,
          diamondDelta: REWARD_DIAMONDS,
          inviteeUid: user.uid,
          inviteeName,
          referralCode: rawCode,
          note: `Share & Earn reward: ${inviteeName} registered (+${REWARD_DIAMONDS} Diamonds)`,
          createdAt: now,
        });

        return {
          claimed: true,
          rewardDiamonds: REWARD_DIAMONDS,
          inviterName,
          referralCode: rawCode,
        };
      });

      return json(outcome);
    } catch (e) {
      return error(e instanceof Error ? e.message : 'Could not apply invite code.', 400);
    }
  }],
  ...createSuperAdminRoutes({
    verifiedUser,
    services,
    databaseId: DATABASE_ID,
  }),
});