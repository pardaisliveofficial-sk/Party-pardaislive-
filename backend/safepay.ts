import crypto from 'node:crypto';

export interface SafepayCoinPackage {
  id: string;
  coins: number;
  amountPkr: number;
  amountPaisas: number;
  label: string;
  priceLabel: string;
  popular?: boolean;
  isCustom?: boolean;
}

// Canonical server-side pricing table (Rs. 1 = 10 Coins; 100,000 Coins = Rs. 10,000).
// Prices and coin amounts are ALWAYS resolved and validated on the server.
export const SAFEPAY_COINS_PER_PKR = 10;
export const SAFEPAY_MIN_CUSTOM_COINS = 500; // Rs. 50 minimum
export const SAFEPAY_MAX_CUSTOM_COINS = 1_000_000; // Rs. 100,000 maximum
export const SAFEPAY_CUSTOM_COIN_STEP = 500; // Increments of 500 Coins

export const SAFEPAY_COIN_PACKAGES: readonly SafepayCoinPackage[] = [
  { id: 'coins_500', coins: 500, amountPkr: 50, amountPaisas: 5000, label: '500', priceLabel: 'Rs. 50' },
  { id: 'coins_1000', coins: 1000, amountPkr: 100, amountPaisas: 10000, label: '1,000', priceLabel: 'Rs. 100' },
  { id: 'coins_2500', coins: 2500, amountPkr: 250, amountPaisas: 25000, label: '2,500', priceLabel: 'Rs. 250' },
  { id: 'coins_5000', coins: 5000, amountPkr: 500, amountPaisas: 50000, label: '5,000', priceLabel: 'Rs. 500' },
  { id: 'coins_10000', coins: 10000, amountPkr: 1000, amountPaisas: 100000, label: '10,000', priceLabel: 'Rs. 1,000', popular: true },
  { id: 'coins_25000', coins: 25000, amountPkr: 2500, amountPaisas: 250000, label: '25,000', priceLabel: 'Rs. 2,500' },
  { id: 'coins_50000', coins: 50000, amountPkr: 5000, amountPaisas: 500000, label: '50,000', priceLabel: 'Rs. 5,000', popular: true },
  { id: 'coins_100000', coins: 100000, amountPkr: 10000, amountPaisas: 1000000, label: '100,000', priceLabel: 'Rs. 10,000' },
  { id: 'coins_250000', coins: 250000, amountPkr: 25000, amountPaisas: 2500000, label: '250,000', priceLabel: 'Rs. 25,000' },
  { id: 'coins_500000', coins: 500000, amountPkr: 50000, amountPaisas: 5000000, label: '500,000', priceLabel: 'Rs. 50,000' },
  { id: 'coins_1000000', coins: 1000000, amountPkr: 100000, amountPaisas: 10000000, label: '1,000,000', priceLabel: 'Rs. 100,000' },
] as const;

export function findSafepayCoinPackage(packageIdOrCoins: string | number | undefined): SafepayCoinPackage | null {
  if (packageIdOrCoins === undefined || packageIdOrCoins === null) return null;
  const raw = String(packageIdOrCoins).trim().toLowerCase();
  const normalized = raw.startsWith('pkg_') ? `coins_${raw.slice(4)}` : raw;
  const byId = SAFEPAY_COIN_PACKAGES.find((pkg) => pkg.id === normalized);
  if (byId) return byId;
  const numeric = Number(raw);
  if (Number.isFinite(numeric) && numeric > 0) {
    return SAFEPAY_COIN_PACKAGES.find((pkg) => pkg.coins === numeric) || null;
  }
  return null;
}

export function resolveSafepayCoinPurchase(input: {
  packageId?: string;
  customCoins?: number | string;
  coins?: number | string;
}): { ok: true; pkg: SafepayCoinPackage } | { ok: false; error: string } {
  const rawPackageId = String(input.packageId || '').trim().toLowerCase();
  if (rawPackageId && rawPackageId !== 'custom') {
    const normalized = rawPackageId.startsWith('pkg_') ? `coins_${rawPackageId.slice(4)}` : rawPackageId;
    const preset = SAFEPAY_COIN_PACKAGES.find((pkg) => pkg.id === normalized);
    if (!preset) {
      return { ok: false, error: 'Please select a valid official Coin package.' };
    }
    return { ok: true, pkg: preset };
  }

  const rawCustom = input.customCoins !== undefined ? input.customCoins : input.coins;
  if (rawCustom === undefined || rawCustom === null || String(rawCustom).trim() === '') {
    return { ok: false, error: 'Please enter a valid custom Coin amount.' };
  }

  const normalized = String(rawCustom).replace(/,/g, '').trim();
  if (!/^\d+$/.test(normalized)) {
    return { ok: false, error: 'Custom Coins must be a whole number.' };
  }
  const parsedCoins = Number(normalized);
  if (!Number.isSafeInteger(parsedCoins) || parsedCoins < SAFEPAY_MIN_CUSTOM_COINS) {
    return {
      ok: false,
      error: `Minimum custom purchase is ${SAFEPAY_MIN_CUSTOM_COINS.toLocaleString()} Coins (Rs. ${(SAFEPAY_MIN_CUSTOM_COINS / SAFEPAY_COINS_PER_PKR).toLocaleString()}).`,
    };
  }
  if (parsedCoins > SAFEPAY_MAX_CUSTOM_COINS) {
    return {
      ok: false,
      error: `Maximum custom purchase is ${SAFEPAY_MAX_CUSTOM_COINS.toLocaleString()} Coins (Rs. ${(SAFEPAY_MAX_CUSTOM_COINS / SAFEPAY_COINS_PER_PKR).toLocaleString()}).`,
    };
  }
  if (parsedCoins % SAFEPAY_CUSTOM_COIN_STEP !== 0) {
    return {
      ok: false,
      error: `Custom Coins must be in increments of ${SAFEPAY_CUSTOM_COIN_STEP.toLocaleString()} Coins (${SAFEPAY_COINS_PER_PKR} Coins = Rs. 1).`,
    };
  }

  const matchingPreset = SAFEPAY_COIN_PACKAGES.find((pkg) => pkg.coins === parsedCoins);
  if (matchingPreset && rawPackageId !== 'custom') {
    return { ok: true, pkg: matchingPreset };
  }

  const amountPkr = parsedCoins / SAFEPAY_COINS_PER_PKR;
  const amountPaisas = amountPkr * 100;
  return {
    ok: true,
    pkg: {
      id: `custom_${parsedCoins}`,
      coins: parsedCoins,
      amountPkr,
      amountPaisas,
      label: parsedCoins.toLocaleString(),
      priceLabel: `Rs. ${amountPkr.toLocaleString()}`,
      isCustom: true,
    },
  };
}

export type SafepayEnvironment = 'sandbox' | 'production';

export interface SafepayRuntimeConfig {
  env: SafepayEnvironment;
  apiBaseUrl: string;
  checkoutBaseUrl: string;
  apiKey: string;
  secretKey: string;
  webhookSecret: string;
  configured: boolean;
  webhookConfigured: boolean;
}

export function getSafepayConfig(): SafepayRuntimeConfig {
  const rawEnv = String(process.env.SAFEPAY_ENV || 'sandbox').trim().toLowerCase();
  const env: SafepayEnvironment = rawEnv === 'production' || rawEnv === 'live' ? 'production' : 'sandbox';
  const apiKey = String(process.env.SAFEPAY_API_KEY || '').trim();
  const secretKey = String(process.env.SAFEPAY_SECRET_KEY || '').trim();
  const webhookSecret = String(process.env.SAFEPAY_WEBHOOK_SECRET || '').trim();

  return {
    env,
    apiBaseUrl: env === 'production' ? 'https://api.getsafepay.com' : 'https://sandbox.api.getsafepay.com',
    checkoutBaseUrl:
      env === 'production' ? 'https://getsafepay.com/checkout/pay' : 'https://sandbox.api.getsafepay.com/checkout/pay',
    apiKey,
    secretKey,
    webhookSecret,
    configured: Boolean(apiKey && secretKey),
    webhookConfigured: Boolean(webhookSecret),
  };
}

export interface CreateSafepayCheckoutInput {
  amountPaisas: number;
  orderId: string;
  redirectUrl: string;
  cancelUrl: string;
  paymentMethod?: 'card' | 'easypaisa' | 'jazzcash' | 'bank_transfer';
  mobileNumber?: string;
}

export interface CreateSafepayCheckoutResult {
  tracker: string;
  checkoutUrl: string;
  env: SafepayEnvironment;
}

async function fetchJsonWithTimeout(url: string, init: RequestInit, timeoutMs = 15000): Promise<{ ok: boolean; status: number; data: any }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const text = await response.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    return { ok: response.ok, status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function createSafepayCheckoutSession(
  input: CreateSafepayCheckoutInput,
): Promise<CreateSafepayCheckoutResult> {
  const cfg = getSafepayConfig();
  if (!cfg.configured) {
    throw new Error('Payment gateway API is not connected yet. Please configure Safepay API keys on the server.');
  }

  // Step 1: Initialize payment tracker session (Safepay Payments v3 API, PKR in paisas)
  const sessionRes = await fetchJsonWithTimeout(`${cfg.apiBaseUrl}/order/payments/v3/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      merchant_api_key: cfg.apiKey,
      intent: 'CYBERSOURCE',
      mode: 'payment',
      currency: 'PKR',
      amount: Math.round(input.amountPaisas),
      entry_mode: 'raw',
    }),
  });

  if (!sessionRes.ok) {
    const errMsg =
      sessionRes.data?.status?.errors?.[0] ||
      sessionRes.data?.status?.message ||
      sessionRes.data?.message ||
      `Safepay session initialization failed (HTTP ${sessionRes.status})`;
    throw new Error(String(errMsg));
  }

  const tracker = String(
    sessionRes.data?.data?.tracker?.token ||
      sessionRes.data?.data?.tracker ||
      sessionRes.data?.data?.token ||
      '',
  ).trim();

  if (!tracker) {
    throw new Error('Safepay did not return a payment tracker token.');
  }

  // Step 2: Generate short-lived Time-Based Token (TBT) using server-side secret key
  const passportRes = await fetchJsonWithTimeout(`${cfg.apiBaseUrl}/client/passport/v1/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-SFPY-MERCHANT-SECRET': cfg.secretKey,
    },
    body: JSON.stringify({}),
  });

  if (!passportRes.ok) {
    const errMsg =
      passportRes.data?.status?.errors?.[0] ||
      passportRes.data?.status?.message ||
      passportRes.data?.message ||
      `Safepay passport token creation failed (HTTP ${passportRes.status})`;
    throw new Error(String(errMsg));
  }

  const tbt = String(
    typeof passportRes.data?.data === 'string'
      ? passportRes.data.data
      : passportRes.data?.data?.token || passportRes.data?.token || '',
  ).trim();

  if (!tbt) {
    throw new Error('Safepay did not return a checkout authorization token.');
  }

  // Step 3: Build Safepay hosted checkout URL (handles Card, Easypaisa, JazzCash OTP & Bank checkout)
  const checkoutUrl = new URL(cfg.checkoutBaseUrl);
  checkoutUrl.searchParams.set('env', cfg.env);
  checkoutUrl.searchParams.set('beacon', tracker);
  checkoutUrl.searchParams.set('tbt', tbt);
  checkoutUrl.searchParams.set('source', 'hosted');
  checkoutUrl.searchParams.set('order_id', input.orderId);
  checkoutUrl.searchParams.set('redirect_url', input.redirectUrl);
  checkoutUrl.searchParams.set('cancel_url', input.cancelUrl);
  if (input.mobileNumber) {
    checkoutUrl.searchParams.set('phone', input.mobileNumber);
  }

  return {
    tracker,
    checkoutUrl: checkoutUrl.toString(),
    env: cfg.env,
  };
}

export interface SafepayPaymentStatusResult {
  paid: boolean;
  failed: boolean;
  state: string;
  amountPaisas: number | null;
  currency: string | null;
  reference: string | null;
  raw?: Record<string, unknown>;
}

const PAID_STATES = new Set([
  'TRACKER_ENDED',
  'PAID',
  'COMPLETED',
  'SUCCEEDED',
  'CAPTURED',
  'SETTLED',
  'PAYMENT_SUCCEEDED',
]);

const FAILED_STATES = new Set([
  'TRACKER_CANCELLED',
  'CANCELLED',
  'CANCELED',
  'FAILED',
  'EXPIRED',
  'VOIDED',
  'DECLINED',
  'PAYMENT_FAILED',
]);

export function isSafepayPaidState(state: string): boolean {
  return PAID_STATES.has(String(state || '').trim().toUpperCase());
}

export function isSafepayFailedState(state: string): boolean {
  return FAILED_STATES.has(String(state || '').trim().toUpperCase());
}

export async function fetchSafepayPaymentStatus(tracker: string): Promise<SafepayPaymentStatusResult> {
  const cfg = getSafepayConfig();
  if (!cfg.configured) {
    throw new Error('Safepay merchant credentials are not configured on the server.');
  }

  const cleanTracker = String(tracker || '').trim();
  if (!cleanTracker || !/^[a-zA-Z0-9_-]{8,128}$/.test(cleanTracker)) {
    throw new Error('Invalid Safepay tracker identifier.');
  }

  const headers = {
    Accept: 'application/json',
    'X-SFPY-MERCHANT-SECRET': cfg.secretKey,
  };

  // Query Safepay reporter endpoint first, then fallback to v3 tracker lookup
  let res = await fetchJsonWithTimeout(
    `${cfg.apiBaseUrl}/reporter/api/v1/payments/${encodeURIComponent(cleanTracker)}`,
    { method: 'GET', headers },
  );

  if (!res.ok) {
    res = await fetchJsonWithTimeout(
      `${cfg.apiBaseUrl}/order/payments/v3/${encodeURIComponent(cleanTracker)}`,
      { method: 'GET', headers },
    );
  }

  if (!res.ok) {
    throw new Error(`Unable to verify Safepay transaction status (HTTP ${res.status}).`);
  }

  const payload = res.data?.data?.tracker || res.data?.data || res.data || {};
  const state = String(
    payload.state ||
      payload.status ||
      payload.payment_state ||
      payload.tracker_state ||
      '',
  )
    .trim()
    .toUpperCase();

  const rawAmount =
    payload.amount ??
    payload.net_amount ??
    payload.totals?.base?.amount ??
    payload.totals?.quote?.amount ??
    null;
  const amountNum = rawAmount !== null && rawAmount !== undefined ? Number(rawAmount) : null;
  const currency = String(
    payload.currency || payload.totals?.base?.currency || payload.totals?.quote?.currency || '',
  )
    .trim()
    .toUpperCase() || null;

  const reference = String(
    payload.reference || payload.reference_code || payload.payment_id || cleanTracker,
  ).trim();

  return {
    paid: isSafepayPaidState(state),
    failed: isSafepayFailedState(state),
    state: state || 'PENDING',
    amountPaisas: amountNum !== null && Number.isFinite(amountNum) ? amountNum : null,
    currency,
    reference,
    raw: typeof payload === 'object' && payload !== null ? payload : undefined,
  };
}

function timingSafeHexEquals(providedHex: string, expectedHex: string): boolean {
  const cleanProvided = providedHex.trim().toLowerCase().replace(/^sha256=/, '');
  const cleanExpected = expectedHex.trim().toLowerCase();
  if (!/^[a-f0-9]+$/.test(cleanProvided) || cleanProvided.length !== cleanExpected.length) {
    return false;
  }
  const a = Buffer.from(cleanProvided, 'hex');
  const b = Buffer.from(cleanExpected, 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

function buildSecretKeyVariants(secret: string): Array<string | Buffer> {
  const variants: Array<string | Buffer> = [secret];
  // Safepay's newer webhook secrets can be base64-encoded strings
  if (/^[A-Za-z0-9+/=]{16,}$/.test(secret)) {
    try {
      const decoded = Buffer.from(secret, 'base64');
      if (decoded.length >= 16) {
        variants.push(decoded);
      }
    } catch {
      // Ignore invalid base64
    }
  }
  return variants;
}

export interface VerifySafepayWebhookInput {
  rawBody?: Buffer;
  headers: Record<string, string | string[] | undefined>;
  parsedBody: any;
}

export interface VerifySafepayWebhookResult {
  valid: boolean;
  reason?: string;
}

export function verifySafepayWebhookSignature(
  input: VerifySafepayWebhookInput,
): VerifySafepayWebhookResult {
  const cfg = getSafepayConfig();
  if (!cfg.webhookSecret) {
    return { valid: false, reason: 'Safepay webhook secret is not configured.' };
  }

  const rawSignature = input.headers['x-sfpy-signature'];
  const signatureHeader = Array.isArray(rawSignature) ? rawSignature[0] : rawSignature;
  if (!signatureHeader || typeof signatureHeader !== 'string') {
    return { valid: false, reason: 'Missing X-SFPY-SIGNATURE header.' };
  }

  const rawTimestamp = input.headers['x-sfpy-timestamp'];
  const timestampHeader = (Array.isArray(rawTimestamp) ? rawTimestamp[0] : rawTimestamp)?.trim();

  const rawBodyBuf = input.rawBody;
  if (!rawBodyBuf || !Buffer.isBuffer(rawBodyBuf) || rawBodyBuf.length === 0) {
    return { valid: false, reason: 'Missing raw request body for HMAC verification.' };
  }

  const keyVariants = buildSecretKeyVariants(cfg.webhookSecret);

  // Format 1 (Safepay v2 with timestamp replay protection): HMAC-SHA256(secret, `${timestamp}.${rawBody}`)
  if (timestampHeader) {
    const parsedTs = Date.parse(timestampHeader);
    if (!Number.isFinite(parsedTs)) {
      return { valid: false, reason: 'Invalid X-SFPY-TIMESTAMP header.' };
    }
    const skewMs = Math.abs(Date.now() - parsedTs);
    if (skewMs > 10 * 60 * 1000) {
      return { valid: false, reason: 'Webhook timestamp outside allowed tolerance window.' };
    }

    const signedBytes = Buffer.concat([Buffer.from(`${timestampHeader}.`, 'utf8'), rawBodyBuf]);
    for (const key of keyVariants) {
      const expected = crypto.createHmac('sha256', key).update(signedBytes).digest('hex');
      if (timingSafeHexEquals(signatureHeader, expected)) {
        return { valid: true };
      }
    }
    return { valid: false, reason: 'Invalid timestamped webhook signature.' };
  }

  // Format 2 (Raw body HMAC-SHA256)
  for (const key of keyVariants) {
    const expectedRaw = crypto.createHmac('sha256', key).update(rawBodyBuf).digest('hex');
    if (timingSafeHexEquals(signatureHeader, expectedRaw)) {
      return { valid: true };
    }
  }

  // Format 3 (Safepay legacy Checkout webhook: HMAC-SHA256(secret, data.tracker))
  const tracker = String(
    input.parsedBody?.data?.tracker ||
      input.parsedBody?.data?.notification?.tracker ||
      '',
  ).trim();
  if (tracker) {
    for (const key of keyVariants) {
      const expectedTracker = crypto.createHmac('sha256', key).update(tracker, 'utf8').digest('hex');
      if (timingSafeHexEquals(signatureHeader, expectedTracker)) {
        return { valid: true };
      }
    }
  }

  return { valid: false, reason: 'Webhook signature verification failed.' };
}

export function resolveSafePublicOrigin(
  headers: Record<string, string | string[] | undefined>,
): string {
  const configuredOrigin = String(process.env.PUBLIC_APP_URL || '').trim();
  if (configuredOrigin) {
    try {
      const parsed = new URL(configuredOrigin);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // Fall through to request host resolution
    }
  }

  const forwardedProtoRaw = headers['x-forwarded-proto'];
  const forwardedProto = (Array.isArray(forwardedProtoRaw) ? forwardedProtoRaw[0] : forwardedProtoRaw || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  const forwardedHostRaw = headers['x-forwarded-host'] || headers['host'];
  const host = (Array.isArray(forwardedHostRaw) ? forwardedHostRaw[0] : forwardedHostRaw || '')
    .split(',')[0]
    .trim();

  // Only allow safe hostname[:port] characters
  if (host && /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(host)) {
    const proto = forwardedProto === 'https' || forwardedProto === 'http'
      ? forwardedProto
      : host.startsWith('localhost') || host.startsWith('127.0.0.1')
        ? 'http'
        : 'https';
    return `${proto}://${host}`;
  }

  return 'http://localhost:3000';
}
