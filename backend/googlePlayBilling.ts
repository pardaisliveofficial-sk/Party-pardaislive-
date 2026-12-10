/**
 * Pardais Party – Official Google Play Developer API v3 Server-Side Verification
 *
 * Security guarantees:
 * - Zero secrets exposed to frontend; reads credentials strictly from server env vars.
 * - Uses RS256 OAuth2 Service Account JWT signed via Node built-in `crypto` (zero extra deps).
 * - Verifies consumable purchases directly against:
 *   GET https://androidpublisher.googleapis.com/androidpublisher/v3/applications/{packageName}/purchases/products/{productId}/tokens/{purchaseToken}
 * - Deterministic SHA-256 purchaseToken hashing for atomic idempotency / duplicate-credit protection.
 * - Supports Google Play Voided Purchases API for refund / chargeback reconciliation.
 */

import { createHash, createSign } from 'node:crypto';

export const DEFAULT_ANDROID_PACKAGE_NAME = 'com.pardaisparty.app';
const ANDROID_PUBLISHER_SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ANDROID_PUBLISHER_API_BASE = 'https://androidpublisher.googleapis.com/androidpublisher/v3';

interface ServiceAccountCredentials {
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

let cachedOAuthToken: CachedToken | null = null;

export function getExpectedAndroidPackageName(): string {
  return String(process.env.GOOGLE_PLAY_PACKAGE_NAME || DEFAULT_ANDROID_PACKAGE_NAME).trim() || DEFAULT_ANDROID_PACKAGE_NAME;
}

function parseServiceAccountCredentials(): ServiceAccountCredentials | null {
  const rawJson = String(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON || '').trim();
  if (rawJson) {
    try {
      const decoded = rawJson.startsWith('{')
        ? rawJson
        : Buffer.from(rawJson, 'base64').toString('utf8');
      const parsed = JSON.parse(decoded);
      const clientEmail = String(parsed?.client_email || '').trim();
      const privateKey = String(parsed?.private_key || '').replace(/\\n/g, '\n').trim();
      const tokenUri = String(parsed?.token_uri || GOOGLE_OAUTH_TOKEN_URL).trim() || GOOGLE_OAUTH_TOKEN_URL;
      if (clientEmail && privateKey.includes('BEGIN') && privateKey.includes('PRIVATE KEY')) {
        return { clientEmail, privateKey, tokenUri };
      }
    } catch {
      // Fall through to individual env vars
    }
  }

  const clientEmail = String(process.env.GOOGLE_PLAY_CLIENT_EMAIL || '').trim();
  const privateKey = String(process.env.GOOGLE_PLAY_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
  if (clientEmail && privateKey.includes('BEGIN') && privateKey.includes('PRIVATE KEY')) {
    return {
      clientEmail,
      privateKey,
      tokenUri: GOOGLE_OAUTH_TOKEN_URL,
    };
  }
  return null;
}

export function getGooglePlayBillingConfigStatus(): {
  configured: boolean;
  packageName: string;
} {
  return {
    configured: Boolean(parseServiceAccountCredentials()),
    packageName: getExpectedAndroidPackageName(),
  };
}

export function hashPurchaseToken(purchaseToken: string): string {
  return createHash('sha256').update(String(purchaseToken || '').trim()).digest('hex');
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function getGooglePlayAccessToken(): Promise<string> {
  if (cachedOAuthToken && Date.now() < cachedOAuthToken.expiresAtMs - 60_000) {
    return cachedOAuthToken.accessToken;
  }

  const creds = parseServiceAccountCredentials();
  if (!creds) {
    throw new Error(
      'Google Play Developer API service account is not configured on the server yet. Add GOOGLE_PLAY_SERVICE_ACCOUNT_JSON (or GOOGLE_PLAY_CLIENT_EMAIL + GOOGLE_PLAY_PRIVATE_KEY) in Railway environment variables.',
    );
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: creds.clientEmail,
      scope: ANDROID_PUBLISHER_SCOPE,
      aud: creds.tokenUri,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const signingInput = `${header}.${claimSet}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(creds.privateKey));
  const assertion = `${signingInput}.${signature}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(creds.tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
      signal: controller.signal,
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || !data?.access_token) {
      const detail = String(data?.error_description || data?.error || `HTTP ${res.status}`);
      throw new Error(`Google Play OAuth token exchange failed: ${detail}`);
    }
    const expiresInSec = Math.max(120, Number(data.expires_in || 3600));
    cachedOAuthToken = {
      accessToken: String(data.access_token),
      expiresAtMs: Date.now() + expiresInSec * 1000,
    };
    return cachedOAuthToken.accessToken;
  } finally {
    clearTimeout(timer);
  }
}

export interface GooglePlayVerificationResult {
  status: 'purchased' | 'pending' | 'canceled' | 'invalid';
  purchaseState: number;
  consumptionState: number;
  acknowledgementState: number;
  orderId: string;
  purchaseTimeMillis: number;
  purchaseType: number | null;
  isTestPurchase: boolean;
  regionCode: string;
  obfuscatedExternalAccountId: string;
  errorMessage?: string;
}

export async function verifyGooglePlayProductPurchase(params: {
  packageName: string;
  productId: string;
  purchaseToken: string;
}): Promise<GooglePlayVerificationResult> {
  const expectedPackage = getExpectedAndroidPackageName();
  const packageName = String(params.packageName || '').trim();
  const productId = String(params.productId || '').trim();
  const purchaseToken = String(params.purchaseToken || '').trim();

  if (!packageName || packageName !== expectedPackage) {
    return {
      status: 'invalid',
      purchaseState: -1,
      consumptionState: 0,
      acknowledgementState: 0,
      orderId: '',
      purchaseTimeMillis: 0,
      purchaseType: null,
      isTestPurchase: false,
      regionCode: '',
      obfuscatedExternalAccountId: '',
      errorMessage: `Invalid Android packageName (expected ${expectedPackage}).`,
    };
  }
  if (!productId || !/^[a-z0-9_.-]{2,64}$/i.test(productId)) {
    return {
      status: 'invalid',
      purchaseState: -1,
      consumptionState: 0,
      acknowledgementState: 0,
      orderId: '',
      purchaseTimeMillis: 0,
      purchaseType: null,
      isTestPurchase: false,
      regionCode: '',
      obfuscatedExternalAccountId: '',
      errorMessage: 'Invalid Google Play productId.',
    };
  }
  if (!purchaseToken || purchaseToken.length < 16 || purchaseToken.length > 2048) {
    return {
      status: 'invalid',
      purchaseState: -1,
      consumptionState: 0,
      acknowledgementState: 0,
      orderId: '',
      purchaseTimeMillis: 0,
      purchaseType: null,
      isTestPurchase: false,
      regionCode: '',
      obfuscatedExternalAccountId: '',
      errorMessage: 'Invalid Google Play purchaseToken.',
    };
  }

  const accessToken = await getGooglePlayAccessToken();
  const url = `${ANDROID_PUBLISHER_API_BASE}/applications/${encodeURIComponent(packageName)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    const data: any = await res.json().catch(() => ({}));

    if (res.status === 404 || res.status === 410 || res.status === 400) {
      return {
        status: 'invalid',
        purchaseState: -1,
        consumptionState: 0,
        acknowledgementState: 0,
        orderId: '',
        purchaseTimeMillis: 0,
        purchaseType: null,
        isTestPurchase: false,
        regionCode: '',
        obfuscatedExternalAccountId: '',
        errorMessage: String(data?.error?.message || `Google Play rejected token (HTTP ${res.status}).`),
      };
    }

    if (!res.ok) {
      const msg = String(data?.error?.message || `Google Play API HTTP ${res.status}`);
      throw new Error(`Google Play verification request failed: ${msg}`);
    }

    // Google Play Android Publisher v3 purchaseState:
    //   0 = Purchased, 1 = Canceled, 2 = Pending
    const purchaseState = Number(data?.purchaseState ?? -1);
    const consumptionState = Number(data?.consumptionState ?? 0);
    const acknowledgementState = Number(data?.acknowledgementState ?? 0);
    const purchaseType =
      data?.purchaseType !== undefined && data?.purchaseType !== null ? Number(data.purchaseType) : null;
    const status: GooglePlayVerificationResult['status'] =
      purchaseState === 0
        ? 'purchased'
        : purchaseState === 2
          ? 'pending'
          : purchaseState === 1
            ? 'canceled'
            : 'invalid';

    return {
      status,
      purchaseState,
      consumptionState,
      acknowledgementState,
      orderId: String(data?.orderId || '').trim(),
      purchaseTimeMillis: Number(data?.purchaseTimeMillis || 0),
      purchaseType,
      // purchaseType === 0 means Google Play License Tester / Internal Testing test purchase
      isTestPurchase: purchaseType === 0,
      regionCode: String(data?.regionCode || '').trim().toUpperCase(),
      obfuscatedExternalAccountId: String(data?.obfuscatedExternalAccountId || '').trim(),
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface GooglePlayVoidedPurchase {
  purchaseToken: string;
  purchaseTokenHash: string;
  orderId: string;
  purchaseTimeMillis: number;
  voidedTimeMillis: number;
  voidedSource: number;
  voidedReason: number;
}

export async function fetchGooglePlayVoidedPurchases(
  packageName?: string,
): Promise<GooglePlayVoidedPurchase[]> {
  const pkg = String(packageName || getExpectedAndroidPackageName()).trim();
  const accessToken = await getGooglePlayAccessToken();
  const url = `${ANDROID_PUBLISHER_API_BASE}/applications/${encodeURIComponent(pkg)}/purchases/voidedpurchases?maxResults=100`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(String(data?.error?.message || `Google Play Voided Purchases API HTTP ${res.status}`));
    }
    const items = Array.isArray(data?.voidedPurchases) ? data.voidedPurchases : [];
    return items
      .map((item: any) => {
        const token = String(item?.purchaseToken || '').trim();
        return {
          purchaseToken: token,
          purchaseTokenHash: token ? hashPurchaseToken(token) : '',
          orderId: String(item?.orderId || '').trim(),
          purchaseTimeMillis: Number(item?.purchaseTimeMillis || 0),
          voidedTimeMillis: Number(item?.voidedTimeMillis || 0),
          voidedSource: Number(item?.voidedSource ?? 0),
          voidedReason: Number(item?.voidedReason ?? 0),
        };
      })
      .filter((entry: GooglePlayVoidedPurchase) => Boolean(entry.purchaseTokenHash || entry.orderId));
  } finally {
    clearTimeout(timer);
  }
}
