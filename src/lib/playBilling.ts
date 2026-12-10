/**
 * Pardais Party – Google Play Billing v8 (8.0.0) Frontend Bridge (Capacitor Android)
 *
 * Strictly enforces Google Play Billing compliance:
 * - Only active inside the native Android app (Capacitor Android + PardaisPlayBilling native interface).
 * - Queries real localized Google Play product prices from Play Console via QueryProductDetailsResult.
 * - Launches official Google Play Billing flow.
 * - NEVER credits coins on frontend success; callers must verify via POST /api/payments/google-play/verify
 *   and call consumeGooglePlayPurchase(purchaseToken) ONLY after server verification succeeds.
 */

import { Capacitor } from '@capacitor/core';

export interface GooglePlayProductDetails {
  productId: string;
  title: string;
  description: string;
  formattedPrice: string;
  priceAmountMicros: number;
  priceCurrencyCode: string;
}

export interface GooglePlayUnfetchedProduct {
  productId: string;
  productType: string;
  statusCode: number;
}

export interface GooglePlayPurchasePayload {
  state: 'PURCHASED' | 'PENDING' | 'UNSPECIFIED';
  productId: string;
  purchaseToken: string;
  orderId: string;
  packageName: string;
  purchaseTime: number;
}

export type PlayBillingEvent =
  | {
      type: 'products';
      ok: boolean;
      products: GooglePlayProductDetails[];
      unfetchedProducts?: GooglePlayUnfetchedProduct[];
      responseCode?: number;
      debugMessage?: string;
    }
  | { type: 'purchase_updated'; purchase: GooglePlayPurchasePayload }
  | { type: 'unconsumed_purchases'; ok: boolean; purchases: GooglePlayPurchasePayload[] }
  | { type: 'purchase_canceled'; responseCode: number; debugMessage: string }
  | { type: 'purchase_error'; responseCode: number; debugMessage: string }
  | { type: 'purchase_consumed'; ok: boolean; purchaseToken: string; responseCode: number; debugMessage?: string };

interface NativePlayBillingBridge {
  isAvailable?: () => boolean;
  getPackageName?: () => string;
  queryProducts?: (productIdsJson: string) => void;
  launchPurchase?: (productId: string, obfuscatedAccountId: string) => void;
  queryUnconsumedPurchases?: () => void;
  consumePurchase?: (purchaseToken: string) => void;
}

declare global {
  interface Window {
    PardaisPlayBilling?: NativePlayBillingBridge;
  }
}

export function isPlayStoreAndroidApp(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.PardaisPlayBilling && typeof window.PardaisPlayBilling.launchPurchase === 'function') {
      return true;
    }
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function hasNativePlayBillingBridge(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.PardaisPlayBilling &&
      typeof window.PardaisPlayBilling.queryProducts === 'function' &&
      typeof window.PardaisPlayBilling.launchPurchase === 'function',
  );
}

export function getAndroidPackageName(): string {
  try {
    const nativePkg = window.PardaisPlayBilling?.getPackageName?.();
    if (nativePkg && nativePkg.trim()) return nativePkg.trim();
  } catch {
    // fallback below
  }
  return 'com.pardaisparty.app';
}

export function subscribePlayBillingEvents(listener: (event: PlayBillingEvent) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (ev: Event) => {
    const detail = (ev as CustomEvent<PlayBillingEvent>).detail;
    if (detail && typeof detail === 'object' && typeof detail.type === 'string') {
      listener(detail);
    }
  };
  window.addEventListener('pardais:play-billing-event', handler as EventListener);
  return () => window.removeEventListener('pardais:play-billing-event', handler as EventListener);
}

export function queryGooglePlayProducts(productIds: string[], timeoutMs = 12000): Promise<GooglePlayProductDetails[]> {
  return new Promise((resolve, reject) => {
    if (!hasNativePlayBillingBridge()) {
      resolve([]);
      return;
    }
    const cleanIds = Array.from(new Set(productIds.map((id) => String(id || '').trim()).filter(Boolean)));
    if (cleanIds.length === 0) {
      resolve([]);
      return;
    }

    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      unsub();
      reject(new Error('Google Play Store timed out while loading coin prices. Please check your Play Store login and internet connection.'));
    }, timeoutMs);

    const unsub = subscribePlayBillingEvents((event) => {
      if (event.type !== 'products' || settled) return;
      settled = true;
      window.clearTimeout(timer);
      unsub();
      if (!event.ok) {
        reject(new Error(event.debugMessage || 'Google Play Billing is currently unavailable on this device.'));
        return;
      }
      resolve(Array.isArray(event.products) ? event.products : []);
    });

    try {
      window.PardaisPlayBilling?.queryProducts?.(JSON.stringify(cleanIds));
    } catch (err) {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        unsub();
        reject(err instanceof Error ? err : new Error('Could not query Google Play products.'));
      }
    }
  });
}

export function launchGooglePlayPurchase(productId: string, obfuscatedAccountId = ''): void {
  if (!hasNativePlayBillingBridge()) {
    throw new Error('Google Play Billing requires the official Pardais Party Android app installed from Google Play.');
  }
  window.PardaisPlayBilling?.launchPurchase?.(String(productId || '').trim(), String(obfuscatedAccountId || '').trim());
}

export function queryUnconsumedGooglePlayPurchases(timeoutMs = 10000): Promise<GooglePlayPurchasePayload[]> {
  return new Promise((resolve) => {
    if (!hasNativePlayBillingBridge()) {
      resolve([]);
      return;
    }
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      unsub();
      resolve([]);
    }, timeoutMs);

    const unsub = subscribePlayBillingEvents((event) => {
      if (event.type !== 'unconsumed_purchases' || settled) return;
      settled = true;
      window.clearTimeout(timer);
      unsub();
      resolve(Array.isArray(event.purchases) ? event.purchases : []);
    });

    try {
      window.PardaisPlayBilling?.queryUnconsumedPurchases?.();
    } catch {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        unsub();
        resolve([]);
      }
    }
  });
}

export function consumeGooglePlayPurchase(purchaseToken: string, timeoutMs = 10000): Promise<boolean> {
  return new Promise((resolve) => {
    if (!hasNativePlayBillingBridge() || !purchaseToken) {
      resolve(false);
      return;
    }
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      unsub();
      resolve(false);
    }, timeoutMs);

    const unsub = subscribePlayBillingEvents((event) => {
      if (event.type !== 'purchase_consumed' || event.purchaseToken !== purchaseToken || settled) return;
      settled = true;
      window.clearTimeout(timer);
      unsub();
      resolve(Boolean(event.ok));
    });

    try {
      window.PardaisPlayBilling?.consumePurchase?.(purchaseToken);
    } catch {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        unsub();
        resolve(false);
      }
    }
  });
}
