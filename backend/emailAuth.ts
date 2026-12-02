import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

export type EmailOtpPurpose = 'signup' | 'forgot' | 'change_password';

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const OTP_RESEND_COOLDOWN_MS = 30 * 1000; // 30 seconds
const OTP_MAX_ATTEMPTS = 5;
const OTP_HOURLY_LIMIT = 8;
const LOGIN_MAX_FAILURES = 10;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes

// In-memory sliding rate-limit maps (supplemented by Firestore timestamps)
const otpSendHistory = new Map<string, number[]>();
const loginFailureMap = new Map<string, { count: number; lockedUntil: number }>();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeEmail(raw: unknown): string {
  return String(raw || '').trim().toLowerCase().slice(0, 254);
}

export function isValidEmail(email: string): boolean {
  return EMAIL_RE.test(email);
}

export function emailDocKey(email: string): string {
  return createHash('sha256').update(`pardais-email:${normalizeEmail(email)}`).digest('hex').slice(0, 40);
}

export function otpDocKey(email: string, purpose: EmailOtpPurpose): string {
  return `${purpose}_${emailDocKey(email)}`;
}

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function validatePassword(password: string): string | null {
  if (!password || password.length < 6) {
    return 'Password must be at least 6 characters long.';
  }
  if (password.length > 128) {
    return 'Password cannot exceed 128 characters.';
  }
  return null;
}

export async function hashPassword(password: string): Promise<{ hash: string; salt: string }> {
  const salt = randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return { hash: derived.toString('hex'), salt };
}

export async function verifyPassword(password: string, hashHex: string, saltHex: string): Promise<boolean> {
  if (!password || !hashHex || !saltHex) return false;
  try {
    const derived = (await scryptAsync(password, saltHex, 64)) as Buffer;
    const expected = Buffer.from(hashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function hashOtpCode(otp: string, salt: string, email: string, purpose: EmailOtpPurpose): string {
  return createHmac('sha256', salt)
    .update(`${purpose}:${normalizeEmail(email)}:${otp}`)
    .digest('hex');
}

function verifyOtpHash(
  otp: string,
  salt: string,
  email: string,
  purpose: EmailOtpPurpose,
  expectedHash: string
): boolean {
  try {
    const computed = hashOtpCode(otp, salt, email, purpose);
    const a = Buffer.from(computed, 'hex');
    const b = Buffer.from(expectedHash, 'hex');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function checkOtpRateLimit(email: string): { allowed: boolean; retryAfterSec?: number } {
  const key = normalizeEmail(email);
  const now = Date.now();
  const oneHourAgo = now - 60 * 60 * 1000;
  const timestamps = (otpSendHistory.get(key) || []).filter((ts) => ts > oneHourAgo);
  if (timestamps.length >= OTP_HOURLY_LIMIT) {
    const oldest = timestamps[0];
    const retryAfterSec = Math.max(60, Math.ceil((oldest + 60 * 60 * 1000 - now) / 1000));
    otpSendHistory.set(key, timestamps);
    return { allowed: false, retryAfterSec };
  }
  timestamps.push(now);
  otpSendHistory.set(key, timestamps);
  return { allowed: true };
}

export function checkLoginLockout(email: string): { locked: boolean; retryAfterSec?: number } {
  const key = normalizeEmail(email);
  const entry = loginFailureMap.get(key);
  if (!entry) return { locked: false };
  const now = Date.now();
  if (entry.lockedUntil > now) {
    return { locked: true, retryAfterSec: Math.ceil((entry.lockedUntil - now) / 1000) };
  }
  if (entry.lockedUntil > 0 && entry.lockedUntil <= now) {
    loginFailureMap.delete(key);
  }
  return { locked: false };
}

export function recordLoginFailure(email: string): void {
  const key = normalizeEmail(email);
  const cur = loginFailureMap.get(key) || { count: 0, lockedUntil: 0 };
  const nextCount = cur.count + 1;
  loginFailureMap.set(key, {
    count: nextCount,
    lockedUntil: nextCount >= LOGIN_MAX_FAILURES ? Date.now() + LOGIN_LOCKOUT_MS : 0,
  });
}

export function clearLoginFailures(email: string): void {
  loginFailureMap.delete(normalizeEmail(email));
}

function getResendConfig() {
  const apiKey = String(process.env.RESEND_API_KEY || process.env.RESEND_KEY || '').trim();
  const fromEmail = String(
    process.env.RESEND_FROM_EMAIL ||
      process.env.RESEND_FROM ||
      process.env.EMAIL_FROM ||
      'Pardais Party <noreply@pardaisparty.soulverseapps.com>'
  ).trim();
  const isPureLocalDevSandbox =
    !apiKey &&
    !process.env.RAILWAY_ENVIRONMENT &&
    !process.env.RAILWAY_PROJECT_ID &&
    process.env.NODE_ENV !== 'production';
  return { apiKey, fromEmail, isPureLocalDevSandbox };
}

function buildOtpEmailHtml(params: {
  otp: string;
  purpose: EmailOtpPurpose;
  displayName?: string;
}): { subject: string; html: string; text: string } {
  const safeName = escapeHtml(params.displayName?.trim() || 'there');
  const safeOtp = escapeHtml(params.otp);

  let subject = 'Your Pardais Party Verification Code';
  let headline = 'Verify your email address';
  let description =
    'Use the 6-digit verification code below to finish creating your Pardais Party account.';

  if (params.purpose === 'forgot') {
    subject = 'Reset your Pardais Party password';
    headline = 'Password Reset Code';
    description =
      'We received a request to reset your Pardais Party password. Enter the 6-digit code below to choose a new password.';
  } else if (params.purpose === 'change_password') {
    subject = 'Confirm your Pardais Party password change';
    headline = 'Change Password Verification';
    description =
      'Enter this 6-digit security code in Pardais Party to confirm your password update.';
  }

  const text = `Hi ${params.displayName?.trim() || 'there'},\n\n${description}\n\nYour Pardais Party OTP code: ${params.otp}\n\nThis code expires in 10 minutes. If you did not request this, you can safely ignore this email.\n\n— Pardais Party Team`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
<body style="margin:0;padding:24px;background:#0e0917;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#f5effa;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;margin:0 auto;background:linear-gradient(160deg,#1d122d,#130c1e);border:1px solid #4a2a6b;border-radius:18px;overflow:hidden;">
    <tr>
      <td style="padding:26px 26px 14px;text-align:center;">
        <div style="display:inline-block;padding:6px 14px;border-radius:999px;background:rgba(217,70,239,0.16);border:1px solid rgba(217,70,239,0.4);color:#f0abfc;font-size:11px;font-weight:800;letter-spacing:1.4px;">PARDAIS PARTY</div>
        <h1 style="margin:14px 0 8px;font-size:22px;line-height:1.25;color:#ffffff;">${headline}</h1>
        <p style="margin:0;font-size:14px;line-height:1.55;color:#cbbcd8;">Hi ${safeName}, ${description}</p>
      </td>
    </tr>
    <tr>
      <td style="padding:14px 26px 22px;text-align:center;">
        <div style="display:inline-block;padding:16px 32px;border-radius:14px;background:#0f091a;border:1px solid #9333ea;letter-spacing:10px;font-size:32px;font-weight:900;color:#ffffff;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;">${safeOtp}</div>
        <p style="margin:16px 0 0;font-size:12px;color:#9d8cb0;">Valid for <strong style="color:#e9d5ff;">10 minutes</strong>. Never share this code with anyone.</p>
      </td>
    </tr>
    <tr>
      <td style="padding:14px 26px 22px;border-top:1px solid rgba(255,255,255,0.08);text-align:center;font-size:11px;color:#857497;">
        If you did not request this email, you can safely ignore it.<br />
        &copy; ${new Date().getFullYear()} Pardais Party
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, html, text };
}

async function sendViaResend(params: {
  to: string;
  otp: string;
  purpose: EmailOtpPurpose;
  displayName?: string;
}): Promise<{ delivered: boolean; provider: 'resend' | 'local_preview'; resendId?: string; devOtp?: string }> {
  const { apiKey, fromEmail, isPureLocalDevSandbox } = getResendConfig();
  const { subject, html, text } = buildOtpEmailHtml({
    otp: params.otp,
    purpose: params.purpose,
    displayName: params.displayName,
  });

  if (!apiKey) {
    if (isPureLocalDevSandbox) {
      console.info(`[Pardais Email OTP · Local Preview] to=${params.to} purpose=${params.purpose} otp=${params.otp}`);
      return { delivered: true, provider: 'local_preview', devOtp: params.otp };
    }
    throw new Error('Resend email service is not configured (missing RESEND_API_KEY).');
  }

  const sendRequest = async (fromAddress: string) => {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [params.to],
        subject,
        html,
        text,
      }),
    });
    const body = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, body };
  };

  let result = await sendRequest(fromEmail);
  // If a custom domain isn't verified yet on Resend and the user didn't explicitly set RESEND_FROM_EMAIL, retry with Resend's default onboarding sender
  if (
    !result.ok &&
    !process.env.RESEND_FROM_EMAIL &&
    !process.env.RESEND_FROM &&
    !process.env.EMAIL_FROM &&
    result.status === 403
  ) {
    result = await sendRequest('Pardais Party <onboarding@resend.dev>');
  }

  if (!result.ok) {
    const msg =
      String(result.body?.message || result.body?.error || '').trim() ||
      `Resend API rejected the request (${result.status}).`;
    throw new Error(`Could not send OTP email: ${msg}`);
  }

  return {
    delivered: true,
    provider: 'resend',
    resendId: String(result.body?.id || ''),
  };
}

export async function createAndSendEmailOtp(
  db: any,
  params: {
    email: string;
    purpose: EmailOtpPurpose;
    displayName?: string;
  }
): Promise<{
  sent: boolean;
  expiresInSec: number;
  cooldownSec: number;
  provider: 'resend' | 'local_preview';
  devOtp?: string;
}> {
  const email = normalizeEmail(params.email);
  if (!isValidEmail(email)) {
    throw new Error('Please enter a valid email address.');
  }

  const docId = otpDocKey(email, params.purpose);
  const otpRef = db.collection('ppEmailOtps').doc(docId);
  const existing = await otpRef.get();
  const nowMs = Date.now();

  if (existing.exists) {
    const prev = existing.data() || {};
    const lastSentMs = Number(prev.lastSentAtMs || 0);
    const elapsed = nowMs - lastSentMs;
    if (lastSentMs > 0 && elapsed < OTP_RESEND_COOLDOWN_MS) {
      const waitSec = Math.max(1, Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsed) / 1000));
      throw new Error(`Please wait ${waitSec}s before requesting another OTP.`);
    }
  }

  const rate = checkOtpRateLimit(email);
  if (!rate.allowed) {
    throw new Error('Too many OTP requests for this email. Please try again later.');
  }

  const otp = String(randomInt(100000, 1000000));
  const salt = randomBytes(16).toString('hex');
  const otpHash = hashOtpCode(otp, salt, email, params.purpose);

  // Store hashed OTP before sending email; delete if send fails
  await otpRef.set({
    email,
    purpose: params.purpose,
    otpHash,
    salt,
    attempts: 0,
    consumed: false,
    lastSentAtMs: nowMs,
    expiresAtMs: nowMs + OTP_TTL_MS,
    createdAt: new Date(nowMs),
  });

  try {
    const delivery = await sendViaResend({
      to: email,
      otp,
      purpose: params.purpose,
      displayName: params.displayName,
    });
    return {
      sent: true,
      expiresInSec: Math.floor(OTP_TTL_MS / 1000),
      cooldownSec: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
      provider: delivery.provider,
      ...(delivery.devOtp ? { devOtp: delivery.devOtp } : {}),
    };
  } catch (err) {
    await otpRef.delete().catch(() => undefined);
    throw err;
  }
}

export async function verifyAndConsumeEmailOtp(
  db: any,
  params: {
    email: string;
    purpose: EmailOtpPurpose;
    otp: string;
  }
): Promise<void> {
  const email = normalizeEmail(params.email);
  const cleanOtp = String(params.otp || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanOtp)) {
    throw new Error('Please enter the 6-digit OTP code sent to your email.');
  }

  const docId = otpDocKey(email, params.purpose);
  const otpRef = db.collection('ppEmailOtps').doc(docId);
  const snap = await otpRef.get();
  if (!snap.exists) {
    throw new Error('No active OTP found for this email. Please request a new code.');
  }

  const data = snap.data() || {};
  const nowMs = Date.now();
  if (data.consumed) {
    throw new Error('This OTP has already been used. Please request a new code.');
  }
  if (Number(data.expiresAtMs || 0) < nowMs) {
    await otpRef.delete().catch(() => undefined);
    throw new Error('OTP expired. Please request a fresh verification code.');
  }

  const attempts = Number(data.attempts || 0);
  if (attempts >= OTP_MAX_ATTEMPTS) {
    await otpRef.delete().catch(() => undefined);
    throw new Error('Too many incorrect OTP attempts. Please request a new code.');
  }

  const valid = verifyOtpHash(cleanOtp, String(data.salt || ''), email, params.purpose, String(data.otpHash || ''));
  if (!valid) {
    const nextAttempts = attempts + 1;
    if (nextAttempts >= OTP_MAX_ATTEMPTS) {
      await otpRef.delete().catch(() => undefined);
      throw new Error('Too many incorrect OTP attempts. Please request a new code.');
    }
    await otpRef.set({ attempts: nextAttempts }, { merge: true });
    throw new Error(`Incorrect OTP code (${OTP_MAX_ATTEMPTS - nextAttempts} attempts left).`);
  }

  // Consume immediately (one-time use)
  await otpRef.delete().catch(async () => {
    await otpRef.set({ consumed: true, consumedAtMs: nowMs }, { merge: true });
  });
}

export function getResendHealthSummary() {
  const { apiKey, fromEmail, isPureLocalDevSandbox } = getResendConfig();
  return {
    resendConfigured: Boolean(apiKey),
    fromEmail: apiKey ? fromEmail : '',
    mode: apiKey ? 'resend' : isPureLocalDevSandbox ? 'local_preview' : 'unconfigured',
  };
}
