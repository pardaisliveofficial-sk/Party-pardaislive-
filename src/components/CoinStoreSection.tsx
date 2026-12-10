import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  ChevronRight,
  Coins,
  CreditCard,
  Flame,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { api } from '../lib/apiClient';
import {
  consumeGooglePlayPurchase,
  getAndroidPackageName,
  hasNativePlayBillingBridge,
  isPlayStoreAndroidApp,
  launchGooglePlayPurchase,
  queryGooglePlayProducts,
  queryUnconsumedGooglePlayPurchases,
  subscribePlayBillingEvents,
  type GooglePlayProductDetails,
  type GooglePlayPurchasePayload,
} from '../lib/playBilling';

export interface CoinPackageItem {
  productId: string;
  googlePlayProductId: string;
  name: string;
  coins: number;
  pricePkr: number;
  popular: boolean;
  badgeText: string;
  active: boolean;
  playStoreEnabled: boolean;
  websiteEnabled: boolean;
  displayOrder: number;
}

const DEFAULT_OFFICIAL_PACKAGES: CoinPackageItem[] = [
  { productId: 'coins_500', googlePlayProductId: 'coins_500', name: '500 Coins', coins: 500, pricePkr: 50, popular: false, badgeText: '', active: true, playStoreEnabled: true, websiteEnabled: true, displayOrder: 1 },
  { productId: 'coins_1000', googlePlayProductId: 'coins_1000', name: '1,000 Coins', coins: 1000, pricePkr: 100, popular: false, badgeText: '', active: true, playStoreEnabled: true, websiteEnabled: true, displayOrder: 2 },
  { productId: 'coins_2500', googlePlayProductId: 'coins_2500', name: '2,500 Coins', coins: 2500, pricePkr: 250, popular: false, badgeText: '', active: true, playStoreEnabled: true, websiteEnabled: true, displayOrder: 3 },
  { productId: 'coins_5000', googlePlayProductId: 'coins_5000', name: '5,000 Coins', coins: 5000, pricePkr: 500, popular: false, badgeText: '', active: true, playStoreEnabled: true, websiteEnabled: true, displayOrder: 4 },
  { productId: 'coins_10000', googlePlayProductId: 'coins_10000', name: '10,000 Coins', coins: 10000, pricePkr: 1000, popular: true, badgeText: 'POPULAR', active: true, playStoreEnabled: true, websiteEnabled: true, displayOrder: 5 },
  { productId: 'coins_25000', googlePlayProductId: 'coins_25000', name: '25,000 Coins', coins: 25000, pricePkr: 2500, popular: false, badgeText: '', active: true, playStoreEnabled: true, websiteEnabled: true, displayOrder: 6 },
  { productId: 'coins_50000', googlePlayProductId: 'coins_50000', name: '50,000 Coins', coins: 50000, pricePkr: 5000, popular: true, badgeText: 'MOST POPULAR', active: true, playStoreEnabled: true, websiteEnabled: true, displayOrder: 7 },
  { productId: 'coins_100000', googlePlayProductId: 'coins_100000', name: '100,000 Coins', coins: 100000, pricePkr: 10000, popular: false, badgeText: '', active: true, playStoreEnabled: true, websiteEnabled: true, displayOrder: 8 },
  { productId: 'coins_250000', googlePlayProductId: 'coins_250000', name: '250,000 Coins', coins: 250000, pricePkr: 25000, popular: false, badgeText: '', active: true, playStoreEnabled: true, websiteEnabled: true, displayOrder: 9 },
  { productId: 'coins_500000', googlePlayProductId: 'coins_500000', name: '500,000 Coins', coins: 500000, pricePkr: 50000, popular: false, badgeText: '', active: true, playStoreEnabled: true, websiteEnabled: true, displayOrder: 10 },
  { productId: 'coins_1000000', googlePlayProductId: 'coins_1000000', name: '1,000,000 Coins', coins: 1000000, pricePkr: 100000, popular: false, badgeText: 'VIP PACK', active: true, playStoreEnabled: true, websiteEnabled: true, displayOrder: 11 },
];

const CUSTOM_MIN = 500;
const CUSTOM_MAX = 1_000_000;
const CUSTOM_STEP = 500;
const COINS_PER_PKR = 10;

type StatusBanner = { tone: 'success' | 'info' | 'error'; text: string } | null;
type PaymentChoice = 'google_pay_card' | 'easypaisa' | 'jazzcash' | 'bank_transfer';

interface PendingPurchaseSelection {
  isCustom: boolean;
  pkg?: CoinPackageItem;
  coins: number;
  pricePkr: number;
  label: string;
}

type Props = {
  firebaseUser: User | null;
  safepayConfig: { configured: boolean; environment: string; loaded: boolean };
  externalBanner: StatusBanner;
  onDismissExternalBanner: () => void;
  onBalanceUpdated: (nextBalance: number) => void;
  onRefreshWallet: () => Promise<void> | void;
  onOpenAgencyChat: (summaryMessage: string) => void;
  notify: (msg: string) => void;
};

export default function CoinStoreSection({
  firebaseUser,
  safepayConfig,
  externalBanner,
  onDismissExternalBanner,
  onBalanceUpdated,
  onRefreshWallet,
  onOpenAgencyChat,
  notify,
}: Props) {
  const isAndroidPlayApp = useMemo(() => isPlayStoreAndroidApp(), []);
  const hasNativeBridge = useMemo(() => hasNativePlayBillingBridge(), []);

  const [packages, setPackages] = useState<CoinPackageItem[]>(DEFAULT_OFFICIAL_PACKAGES);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [selectedProductId, setSelectedProductId] = useState<string>('coins_10000');

  // Website Custom Coins State (hidden inside Play Store Android app for full policy compliance)
  const [customCoinsMode, setCustomCoinsMode] = useState(false);
  const [customCoinsInput, setCustomCoinsInput] = useState('');

  // On-demand Payment Picker Modal (opens only when user taps Purchase — never exposes gateway brand names)
  const [paymentModalItem, setPaymentModalItem] = useState<PendingPurchaseSelection | null>(null);
  const [modalNotice, setModalNotice] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);
  const [checkoutBusyMethod, setCheckoutBusyMethod] = useState<PaymentChoice | null>(null);
  const [walletStepMethod, setWalletStepMethod] = useState<'easypaisa' | 'jazzcash' | null>(null);
  const [walletMobileNumber, setWalletMobileNumber] = useState('');

  // Google Play Billing State (Android Play Store app)
  const [playProductsMap, setPlayProductsMap] = useState<Record<string, GooglePlayProductDetails>>({});
  const [playProductsLoading, setPlayProductsLoading] = useState(false);
  const [playProductsError, setPlayProductsError] = useState('');
  const [playPurchaseBusyId, setPlayPurchaseBusyId] = useState<string | null>(null);
  const [playVerifying, setPlayVerifying] = useState(false);
  const [localBanner, setLocalBanner] = useState<StatusBanner>(null);

  const verifiedTokensInFlightRef = useRef<Set<string>>(new Set());

  const activeBanner = externalBanner || localBanner;

  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    try {
      const res = await api.get('/api/payments/coin-packages');
      const list = Array.isArray(res.data?.packages) ? res.data.packages : [];
      if (list.length > 0) {
        setPackages(list);
      }
    } catch {
      // Keep official catalog defaults if offline
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
    const onPullRefresh = () => {
      void loadCatalog();
    };
    window.addEventListener('pardais:pull-refresh', onPullRefresh);
    return () => window.removeEventListener('pardais:pull-refresh', onPullRefresh);
  }, [loadCatalog]);

  const visiblePackages = useMemo(() => {
    return packages
      .filter((pkg) => pkg.active && (isAndroidPlayApp ? pkg.playStoreEnabled : pkg.websiteEnabled))
      .sort((a, b) => a.displayOrder - b.displayOrder || a.coins - b.coins);
  }, [packages, isAndroidPlayApp]);

  // Verify a Google Play purchase on the backend BEFORE consuming it
  const verifyAndConsumePlayPurchase = useCallback(
    async (purchase: GooglePlayPurchasePayload, isRecovery = false) => {
      if (!firebaseUser || !purchase?.purchaseToken) return;
      if (verifiedTokensInFlightRef.current.has(purchase.purchaseToken)) return;
      verifiedTokensInFlightRef.current.add(purchase.purchaseToken);
      setPlayVerifying(true);

      try {
        const playDetail = playProductsMap[purchase.productId];
        const firebaseToken = await firebaseUser.getIdToken();
        const res = await api.post('/api/payments/google-play/verify', {
          firebaseToken,
          packageName: purchase.packageName || getAndroidPackageName(),
          productId: purchase.productId,
          purchaseToken: purchase.purchaseToken,
          orderId: purchase.orderId || '',
          localizedPrice: playDetail?.formattedPrice || '',
          currencyCode: playDetail?.priceCurrencyCode || 'PKR',
        });

        const data = res.data || {};
        if (data.status === 'pending') {
          setLocalBanner({
            tone: 'info',
            text: data.message || 'Your Google Play payment is pending confirmation. Coins will appear automatically once approved.',
          });
          return;
        }

        if (data.credited) {
          if (typeof data.coinBalance === 'number') {
            onBalanceUpdated(data.coinBalance);
          }
          if (data.shouldConsume) {
            await consumeGooglePlayPurchase(purchase.purchaseToken);
          }
          const testTag = data.isTestPurchase ? ' (Test Purchase)' : '';
          const msg = `+${Number(data.coins || 0).toLocaleString()} Coins verified and credited via Google Play${testTag}!`;
          setLocalBanner({ tone: 'success', text: msg });
          if (!isRecovery || !data.alreadyCredited) {
            notify(msg);
          }
          await onRefreshWallet();
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not verify Google Play purchase.';
        setLocalBanner({ tone: 'error', text: msg });
        if (!isRecovery) notify(msg);
      } finally {
        verifiedTokensInFlightRef.current.delete(purchase.purchaseToken);
        setPlayVerifying(false);
        setPlayPurchaseBusyId(null);
      }
    },
    [firebaseUser, onBalanceUpdated, onRefreshWallet, notify, playProductsMap],
  );

  // Load real Google Play product prices & recover any unconsumed/pending purchases on Android
  const syncGooglePlayStore = useCallback(async () => {
    if (!isAndroidPlayApp || !hasNativeBridge) return;
    setPlayProductsLoading(true);
    setPlayProductsError('');
    try {
      const skus = visiblePackages.map((p) => p.googlePlayProductId || p.productId);
      const products = await queryGooglePlayProducts(skus);
      const nextMap: Record<string, GooglePlayProductDetails> = {};
      for (const item of products) {
        if (item.productId) nextMap[item.productId] = item;
      }
      setPlayProductsMap(nextMap);

      const pendingOrUnconsumed = await queryUnconsumedGooglePlayPurchases();
      for (const p of pendingOrUnconsumed) {
        if (p.purchaseToken && (p.state === 'PURCHASED' || p.state === 'PENDING')) {
          await verifyAndConsumePlayPurchase(p, true);
        }
      }
    } catch (err) {
      setPlayProductsError(
        err instanceof Error ? err.message : 'Unable to connect to Google Play Billing right now.',
      );
    } finally {
      setPlayProductsLoading(false);
    }
  }, [isAndroidPlayApp, hasNativeBridge, visiblePackages, verifyAndConsumePlayPurchase]);

  useEffect(() => {
    if (!isAndroidPlayApp || !hasNativeBridge || catalogLoading) return;
    void syncGooglePlayStore();
  }, [isAndroidPlayApp, hasNativeBridge, catalogLoading, syncGooglePlayStore]);

  // Listen for live Google Play Billing purchase events
  useEffect(() => {
    if (!isAndroidPlayApp || !hasNativeBridge) return;
    return subscribePlayBillingEvents((event) => {
      if (event.type === 'purchase_updated' && event.purchase) {
        if (event.purchase.state === 'PENDING') {
          setPlayPurchaseBusyId(null);
          void verifyAndConsumePlayPurchase(event.purchase, false);
        } else if (event.purchase.state === 'PURCHASED') {
          void verifyAndConsumePlayPurchase(event.purchase, false);
        }
      } else if (event.type === 'purchase_canceled') {
        setPlayPurchaseBusyId(null);
        setLocalBanner({ tone: 'info', text: 'Purchase was cancelled. No amount was charged.' });
      } else if (event.type === 'purchase_error') {
        setPlayPurchaseBusyId(null);
        setLocalBanner({
          tone: 'error',
          text: event.debugMessage || 'Google Play could not complete this purchase. Please try again.',
        });
      }
    });
  }, [isAndroidPlayApp, hasNativeBridge, verifyAndConsumePlayPurchase]);

  // Website Custom Coins Validation (500..1,000,000 in steps of 500; 10 Coins = 1 PKR)
  const cleanedCustom = customCoinsInput.replace(/[^0-9]/g, '');
  const parsedCustomCoins = cleanedCustom ? Number(cleanedCustom) : 0;
  const customTooLow = cleanedCustom.length > 0 && parsedCustomCoins < CUSTOM_MIN;
  const customTooHigh = parsedCustomCoins > CUSTOM_MAX;
  const customBadStep =
    cleanedCustom.length > 0 &&
    parsedCustomCoins >= CUSTOM_MIN &&
    !customTooHigh &&
    parsedCustomCoins % CUSTOM_STEP !== 0;
  const isCustomValid = Boolean(
    cleanedCustom.length > 0 &&
      Number.isSafeInteger(parsedCustomCoins) &&
      parsedCustomCoins >= CUSTOM_MIN &&
      parsedCustomCoins <= CUSTOM_MAX &&
      parsedCustomCoins % CUSTOM_STEP === 0,
  );
  const customPricePkr = isCustomValid ? parsedCustomCoins / COINS_PER_PKR : 0;

  const customErrorText = !customCoinsMode
    ? ''
    : !cleanedCustom
      ? `Enter ${CUSTOM_MIN.toLocaleString()} – ${CUSTOM_MAX.toLocaleString()} Coins in steps of ${CUSTOM_STEP.toLocaleString()} (e.g. 7,500 Coins = Rs. 750).`
      : customTooLow
        ? `Minimum custom purchase is ${CUSTOM_MIN.toLocaleString()} Coins (Rs. 50).`
        : customTooHigh
          ? `Maximum custom purchase is ${CUSTOM_MAX.toLocaleString()} Coins (Rs. 100,000).`
          : customBadStep
            ? `Amount must be in increments of ${CUSTOM_STEP.toLocaleString()} Coins (e.g. 500, 1,000, 7,500).`
            : '';

  const handleGooglePlayBuy = (pkg: CoinPackageItem) => {
    if (!firebaseUser) {
      notify('Please sign in first to buy Coins.');
      return;
    }
    if (!hasNativeBridge) {
      setLocalBanner({
        tone: 'info',
        text: 'Update to the latest Google Play version of Pardais Party to complete Card / Google Pay purchases via Google Play Billing.',
      });
      return;
    }
    const sku = pkg.googlePlayProductId || pkg.productId;
    if (!playProductsMap[sku]) {
      setLocalBanner({
        tone: 'info',
        text: `Google Play product "${sku}" is syncing from Play Store. Tap Google Play Billing above to refresh prices.`,
      });
      return;
    }
    setLocalBanner(null);
    setSelectedProductId(pkg.productId);
    setPlayPurchaseBusyId(pkg.productId);
    try {
      launchGooglePlayPurchase(sku, firebaseUser.uid);
    } catch (err) {
      setPlayPurchaseBusyId(null);
      setLocalBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not open Google Play payment sheet.',
      });
    }
  };

  // Opens on-demand payment picker on Website; launches Google Play directly inside Play Store Android app
  const handlePackagePurchaseClick = (pkg: CoinPackageItem) => {
    if (!firebaseUser) {
      notify('Please sign in first to buy Coins.');
      return;
    }
    if (isAndroidPlayApp) {
      handleGooglePlayBuy(pkg);
      return;
    }
    setCustomCoinsMode(false);
    setSelectedProductId(pkg.productId);
    setModalNotice(null);
    setWalletStepMethod(null);
    setPaymentModalItem({
      isCustom: false,
      pkg,
      coins: pkg.coins,
      pricePkr: pkg.pricePkr,
      label: `${pkg.coins.toLocaleString()} Coins`,
    });
  };

  const handleCustomPurchaseClick = () => {
    if (!firebaseUser) {
      notify('Please sign in first to buy Coins.');
      return;
    }
    if (!isCustomValid) {
      notify(customErrorText || 'Enter a valid custom Coin amount (increments of 500).');
      return;
    }
    setModalNotice(null);
    setWalletStepMethod(null);
    setPaymentModalItem({
      isCustom: true,
      coins: parsedCustomCoins,
      pricePkr: customPricePkr,
      label: `${parsedCustomCoins.toLocaleString()} Coins`,
    });
  };

  const closePaymentModal = () => {
    if (checkoutBusyMethod) return;
    setPaymentModalItem(null);
    setWalletStepMethod(null);
    setModalNotice(null);
  };

  /**
   * Direct payment gateway checkout (never redirects to Chat Inbox):
   * - Card / Google Pay: uses Google Play Billing first when available on Android, otherwise calls online checkout API.
   * - Easypaisa / JazzCash: collects Pakistani mobile number (03XX-XXXXXXX) then initiates live OTP checkout via backend API.
   * - Bank Transfer: initiates live checkout via backend API.
   * - If the payment API is not yet connected or fails, displays a clear inline error right inside the modal.
   */
  const startOnlineCheckout = async (choice: PaymentChoice, mobileNumber?: string) => {
    if (!paymentModalItem || !firebaseUser) return;
    setModalNotice(null);

    if ((choice === 'easypaisa' || choice === 'jazzcash') && !mobileNumber) {
      setWalletStepMethod(choice);
      return;
    }

    // Priority 1 for Card / Google Pay: Google Play Billing if available on device for preset SKU
    if (choice === 'google_pay_card' && !paymentModalItem.isCustom && paymentModalItem.pkg && hasNativeBridge) {
      const sku = paymentModalItem.pkg.googlePlayProductId || paymentModalItem.pkg.productId;
      if (playProductsMap[sku]) {
        const targetPkg = paymentModalItem.pkg;
        setPaymentModalItem(null);
        setWalletStepMethod(null);
        handleGooglePlayBuy(targetPkg);
        return;
      }
    }

    const cleanMobile = String(mobileNumber || '').replace(/[\s\-()]/g, '');
    if (choice === 'easypaisa' || choice === 'jazzcash') {
      if (!/^(03\d{9}|\+923\d{9}|923\d{9})$/.test(cleanMobile)) {
        setModalNotice({
          tone: 'error',
          text: 'Please enter a valid 11-digit Pakistani mobile number (e.g. 03001234567).',
        });
        return;
      }
    }

    setCheckoutBusyMethod(choice);
    try {
      const firebaseToken = await firebaseUser.getIdToken();
      const paymentMethod = choice === 'google_pay_card' ? 'card' : choice;
      const payload: Record<string, unknown> = paymentModalItem.isCustom
        ? { firebaseToken, customCoins: paymentModalItem.coins, paymentMethod }
        : { firebaseToken, packageId: paymentModalItem.pkg?.productId, paymentMethod };

      if (cleanMobile) {
        payload.mobileNumber = cleanMobile;
      }

      const res = await api.post('/api/payments/safepay/checkout', payload);
      const checkoutUrl = String(res.data?.checkoutUrl || '').trim();
      if (checkoutUrl && /^https?:\/\//i.test(checkoutUrl)) {
        window.location.assign(checkoutUrl);
        return;
      }

      setModalNotice({
        tone: 'error',
        text: 'Payment gateway did not return a valid OTP checkout session. Please verify gateway connection and try again.',
      });
    } catch (err: any) {
      const serverMsg = String(err?.response?.data?.error || err?.message || '').trim();
      const methodLabel =
        choice === 'easypaisa'
          ? 'Easypaisa'
          : choice === 'jazzcash'
            ? 'JazzCash'
            : choice === 'bank_transfer'
              ? 'Bank Transfer'
              : 'Card / Google Pay';
      setModalNotice({
        tone: 'error',
        text:
          serverMsg ||
          `${methodLabel} payment gateway API is not connected yet or failed to initialize. Please try again later.`,
      });
    } finally {
      setCheckoutBusyMethod(null);
    }
  };

  const adjustCustomCoins = (delta: number) => {
    const base = parsedCustomCoins >= CUSTOM_MIN ? parsedCustomCoins : 0;
    const next = Math.min(CUSTOM_MAX, Math.max(CUSTOM_MIN, Math.round((base + delta) / CUSTOM_STEP) * CUSTOM_STEP));
    setCustomCoinsInput(String(next));
    setCustomCoinsMode(true);
  };

  return (
    <section className="wallet-section" id="wallet-packages">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h2 className="text-lg font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
            <Coins className="w-5 h-5 text-amber-500" />
            Buy Coins
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isAndroidPlayApp
              ? 'Official Google Play In-App Coin Packages · Card & Google Pay'
              : 'Select any package (500 to 1,000,000 Coins) — choose payment method on checkout'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isAndroidPlayApp ? (
            <button
              type="button"
              onClick={() => void syncGooglePlayStore()}
              disabled={playProductsLoading}
              className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-bold text-emerald-700"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${playProductsLoading ? 'animate-spin' : ''}`} />
              Google Play
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-xs font-extrabold text-amber-800">
              10 Coins = Rs. 1
            </span>
          )}
        </div>
      </div>

      {/* Status / Verification Banner */}
      {activeBanner && (
        <div
          className={`mb-3 flex items-start justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
            activeBanner.tone === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : activeBanner.tone === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : 'bg-indigo-50 border-indigo-200 text-indigo-800'
          }`}
        >
          <span className="flex items-center gap-2">
            {activeBanner.tone === 'success' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
            {activeBanner.text}
          </span>
          <button
            type="button"
            onClick={() => {
              setLocalBanner(null);
              onDismissExternalBanner();
            }}
            className="text-sm font-bold opacity-70 hover:opacity-100 px-1"
            aria-label="Dismiss payment status"
          >
            ×
          </button>
        </div>
      )}

      {isAndroidPlayApp && playProductsError && (
        <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-center justify-between gap-2">
          <span>{playProductsError}</span>
          <button
            type="button"
            onClick={() => void syncGooglePlayStore()}
            className="shrink-0 rounded-lg bg-amber-600 text-white px-2.5 py-1 font-bold"
          >
            Retry
          </button>
        </div>
      )}

      {playVerifying && (
        <div className="mb-3 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs font-bold text-indigo-800 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Verifying your purchase securely…
        </div>
      )}

      {/* 11 Official Coin Package Cards (500 to 1,000,000 Coins) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        {visiblePackages.map((pkg) => {
          const isSelected = !customCoinsMode && selectedProductId === pkg.productId;
          const playSku = pkg.googlePlayProductId || pkg.productId;
          const playDetail = playProductsMap[playSku];
          const isBusy = playPurchaseBusyId === pkg.productId;
          const isVipTier = pkg.coins >= 250_000;
          const displayPrice = isAndroidPlayApp
            ? playDetail?.formattedPrice || (playProductsLoading ? 'Loading…' : `Rs. ${pkg.pricePkr.toLocaleString()}`)
            : `Rs. ${pkg.pricePkr.toLocaleString()}`;
          const playUnavailable = isAndroidPlayApp && !playProductsLoading && hasNativeBridge && !playDetail;

          return (
            <div
              key={pkg.productId}
              role="button"
              tabIndex={0}
              onClick={() => handlePackagePurchaseClick(pkg)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handlePackagePurchaseClick(pkg);
                }
              }}
              className={`relative flex flex-col justify-between rounded-2xl border p-3 transition-all cursor-pointer select-none ${
                isSelected
                  ? 'border-amber-500 bg-gradient-to-b from-amber-50/90 via-white to-amber-50/40 ring-2 ring-amber-400/40 shadow-sm'
                  : pkg.popular
                    ? 'border-amber-300/90 bg-gradient-to-b from-amber-50/50 to-white hover:border-amber-400'
                    : isVipTier
                      ? 'border-purple-200 bg-gradient-to-b from-purple-50/40 to-white hover:border-purple-300'
                      : 'border-slate-200 bg-white hover:border-amber-300'
              }`}
            >
              {(pkg.popular || pkg.badgeText) && (
                <span
                  className={`absolute -top-2.5 right-2.5 inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-extrabold tracking-wide uppercase shadow-sm ${
                    pkg.popular
                      ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white'
                      : 'bg-gradient-to-r from-purple-600 to-indigo-600 text-white'
                  }`}
                >
                  {pkg.popular ? <Flame className="w-2.5 h-2.5" /> : <Sparkles className="w-2.5 h-2.5" />}
                  {pkg.badgeText || 'POPULAR'}
                </span>
              )}

              <div className="flex flex-col items-center text-center pt-1">
                <div
                  className={`w-10 h-10 rounded-full flex items-center justify-center mb-2 shadow-inner ${
                    isVipTier
                      ? 'bg-gradient-to-br from-amber-300 via-yellow-400 to-purple-500 text-white'
                      : 'bg-gradient-to-br from-amber-300 via-yellow-400 to-amber-500 text-amber-950'
                  }`}
                >
                  <Coins className="w-5 h-5" />
                </div>
                <div className="text-base sm:text-lg font-black tracking-tight text-slate-900 leading-none">
                  {pkg.coins.toLocaleString()}
                </div>
                <div className="text-[11px] font-semibold text-slate-500 mt-0.5">Coins</div>
                <div className="mt-2 text-sm font-extrabold text-amber-700">
                  {displayPrice}
                </div>
                {isAndroidPlayApp && playUnavailable && (
                  <div className="text-[10px] text-slate-400 mt-0.5">Syncing with Play</div>
                )}
              </div>

              <button
                type="button"
                disabled={isBusy || playVerifying}
                onClick={(e) => {
                  e.stopPropagation();
                  handlePackagePurchaseClick(pkg);
                }}
                className={`mt-3 w-full rounded-xl py-2 px-2 text-xs font-extrabold transition-all flex items-center justify-center gap-1 ${
                  isSelected || pkg.popular
                    ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white hover:brightness-105 shadow-sm'
                    : 'bg-slate-900 text-white hover:bg-slate-800'
                } disabled:opacity-60`}
              >
                {isBusy ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Processing…
                  </>
                ) : (
                  'Purchase'
                )}
              </button>
            </div>
          );
        })}
      </div>

      {/* Play Store Android Policy Footer OR Website Custom Coin Box */}
      {isAndroidPlayApp ? (
        <div className="mt-3 rounded-2xl border border-emerald-200/80 bg-emerald-50/60 p-3.5 flex items-start gap-2.5 text-xs text-emerald-900">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <div>
            <b className="font-bold block">Secured by Google Play Billing</b>
            <span className="text-emerald-800/90">
              Pay securely with Google Pay or Debit/Credit Card via Google Play. Coins are verified server-side and credited instantly.
            </span>
          </div>
        </div>
      ) : (
        <div
          onClick={() => setCustomCoinsMode(true)}
          className={`mt-4 rounded-2xl border p-4 transition-all ${
            customCoinsMode
              ? 'border-amber-500 bg-amber-50/40 ring-2 ring-amber-400/30'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <label
              htmlFor="pp-custom-coins-input"
              className="flex items-center gap-2 text-sm font-extrabold text-slate-900"
            >
              <Coins className="w-4 h-4 text-amber-500" />
              Custom Coin Purchase
            </label>
            <span className="text-xs font-extrabold text-amber-700 bg-amber-100/80 px-2.5 py-0.5 rounded-full">
              {customCoinsMode && isCustomValid
                ? `Rs. ${customPricePkr.toLocaleString()}`
                : '500 – 1,000,000 Coins'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                adjustCustomCoins(-500);
              }}
              className="shrink-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2.5 text-xs font-extrabold text-slate-700 hover:bg-slate-100"
            >
              -500
            </button>
            <div className="relative flex-1">
              <input
                id="pp-custom-coins-input"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={customCoinsInput}
                onFocus={() => setCustomCoinsMode(true)}
                onChange={(e) => {
                  const digitsOnly = e.target.value.replace(/[^0-9]/g, '').slice(0, 7);
                  setCustomCoinsInput(digitsOnly);
                  setCustomCoinsMode(true);
                }}
                placeholder="Enter coins (e.g. 7500)"
                aria-label="Enter custom coins amount"
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none"
              />
              {customCoinsInput && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCustomCoinsInput('');
                    setCustomCoinsMode(false);
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 font-bold text-base px-1"
                  aria-label="Clear custom coins"
                >
                  ×
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                adjustCustomCoins(500);
              }}
              className="shrink-0 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2.5 text-xs font-extrabold text-slate-700 hover:bg-slate-100"
            >
              +500
            </button>
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            {customCoinsMode && isCustomValid ? (
              <span className="font-bold text-emerald-700 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {parsedCustomCoins.toLocaleString()} Coins ={' '}
                <b className="text-slate-900">Rs. {customPricePkr.toLocaleString()}</b>
              </span>
            ) : customErrorText ? (
              <span className={cleanedCustom ? 'font-semibold text-rose-600' : 'text-slate-500'}>
                {customErrorText}
              </span>
            ) : (
              <span className="text-slate-500">
                Increments of 500 Coins · Example: 7,500 Coins = Rs. 750
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={!isCustomValid}
            onClick={(e) => {
              e.stopPropagation();
              handleCustomPurchaseClick();
            }}
            className="mt-3 w-full rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 py-2.5 px-4 text-xs font-extrabold text-white shadow-sm hover:brightness-105 disabled:opacity-45 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
          >
            <Coins className="w-4 h-4" />
            {isCustomValid
              ? `Purchase ${parsedCustomCoins.toLocaleString()} Coins (Rs. ${customPricePkr.toLocaleString()})`
              : 'Enter Custom Coins to Purchase'}
          </button>

          <small className="block mt-2.5 text-[11px] text-slate-500 text-center">
            Official rate: Rs. 50 = 500 Coins · Rs. 1,000 = 10,000 Coins · Rs. 10,000 = 100,000 Coins
          </small>
        </div>
      )}

      {/* ON-DEMAND PAYMENT SELECTION & OTP WALLET MODAL (zero gateway brand names shown) */}
      {paymentModalItem && !isAndroidPlayApp && (
        <div
          className="fixed inset-0 z-[1200] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-3"
          onClick={closePaymentModal}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white border border-slate-200 shadow-2xl p-5 animate-in fade-in slide-in-from-bottom-4 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                {walletStepMethod && (
                  <button
                    type="button"
                    disabled={Boolean(checkoutBusyMethod)}
                    onClick={() => {
                      setWalletStepMethod(null);
                      setModalNotice(null);
                    }}
                    className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    aria-label="Back to payment methods"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                )}
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    {walletStepMethod
                      ? `${walletStepMethod === 'easypaisa' ? 'Easypaisa' : 'JazzCash'} Payment`
                      : 'Select Payment Method'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {walletStepMethod
                      ? 'Enter your mobile account number to receive OTP verification'
                      : 'Choose how you want to complete your Coin purchase'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(checkoutBusyMethod)}
                onClick={closePaymentModal}
                className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close payment selection"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Selected Order Summary */}
            <div className="my-3.5 rounded-2xl bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200/80 px-4 py-3 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full bg-gradient-to-br from-amber-400 to-orange-500 text-white flex items-center justify-center shadow-sm">
                  <Coins className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-black text-slate-900">{paymentModalItem.label}</div>
                  <div className="text-[11px] font-medium text-amber-800">Instant Gifting Coins</div>
                </div>
              </div>
              <div className="text-right">
                <div className="text-base font-black text-amber-700 tabular-nums">
                  Rs. {paymentModalItem.pricePkr.toLocaleString()}
                </div>
                <div className="text-[10px] font-semibold text-slate-500">PKR</div>
              </div>
            </div>

            {modalNotice && (
              <div
                role="alert"
                className={`mb-3 rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-start gap-2 ${
                  modalNotice.tone === 'error'
                    ? 'border-rose-300 bg-rose-50 text-rose-800'
                    : 'border-amber-200 bg-amber-50 text-amber-900'
                }`}
              >
                <AlertCircle
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    modalNotice.tone === 'error' ? 'text-rose-600' : 'text-amber-600'
                  }`}
                />
                <span>{modalNotice.text}</span>
              </div>
            )}

            {walletStepMethod ? (
              /* STEP 2: Easypaisa / JazzCash Mobile Number -> OTP Verification Checkout */
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void startOnlineCheckout(walletStepMethod, walletMobileNumber);
                }}
                className="space-y-3"
              >
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    {walletStepMethod === 'easypaisa' ? 'Easypaisa' : 'JazzCash'} Mobile Number
                  </label>
                  <div className="relative">
                    <Smartphone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      inputMode="numeric"
                      autoFocus
                      value={walletMobileNumber}
                      onChange={(e) => {
                        setWalletMobileNumber(e.target.value.replace(/[^\d+\-\s]/g, '').slice(0, 15));
                        if (modalNotice) setModalNotice(null);
                      }}
                      placeholder="03XX-XXXXXXX"
                      className="w-full rounded-xl border border-slate-300 bg-slate-50 pl-10 pr-3.5 py-3 text-sm font-bold text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:bg-white focus:outline-none tabular-nums"
                      required
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1.5 flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>After submitting, an OTP verification prompt will appear to confirm your purchase.</span>
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={Boolean(checkoutBusyMethod)}
                  className={`w-full rounded-xl py-3 px-4 text-sm font-extrabold text-white shadow-sm transition-all disabled:opacity-60 flex items-center justify-center gap-2 ${
                    walletStepMethod === 'easypaisa'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {checkoutBusyMethod === walletStepMethod ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Connecting to Payment Gateway…</span>
                    </>
                  ) : (
                    <>
                      <span>Continue to OTP &amp; Pay Rs. {paymentModalItem.pricePkr.toLocaleString()}</span>
                      <ChevronRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            ) : (
              /* STEP 1: Clean Payment Method Choices (no internal gateway name exposed) */
              <div className="space-y-2">
                {(
                  [
                    {
                      id: 'google_pay_card' as const,
                      title: 'Google Pay / Debit & Credit Card',
                      subtitle: 'Google Pay · Visa · Mastercard (Google Play Billing first)',
                      icon: CreditCard,
                      accent: 'bg-indigo-50 text-indigo-600 border-indigo-200',
                      badge: 'Primary',
                    },
                    {
                      id: 'easypaisa' as const,
                      title: 'Easypaisa',
                      subtitle: 'Enter Mobile Number · Verify OTP to complete purchase',
                      icon: Smartphone,
                      accent: 'bg-emerald-50 text-emerald-600 border-emerald-200',
                      badge: '',
                    },
                    {
                      id: 'jazzcash' as const,
                      title: 'JazzCash',
                      subtitle: 'Enter Mobile Number · Verify OTP to complete purchase',
                      icon: Smartphone,
                      accent: 'bg-rose-50 text-rose-600 border-rose-200',
                      badge: '',
                    },
                    {
                      id: 'bank_transfer' as const,
                      title: 'Bank Transfer',
                      subtitle: 'Pakistani Bank Account / IBFT Online Checkout',
                      icon: Building2,
                      accent: 'bg-amber-50 text-amber-700 border-amber-200',
                      badge: '',
                    },
                  ]
                ).map((option) => {
                  const Icon = option.icon;
                  const isBusy = checkoutBusyMethod === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      disabled={Boolean(checkoutBusyMethod)}
                      onClick={() => void startOnlineCheckout(option.id)}
                      className="w-full flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-3.5 py-3 text-left hover:border-amber-400 hover:bg-amber-50/30 transition-all disabled:opacity-60"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${option.accent}`}>
                          <Icon className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-extrabold text-slate-900 truncate">{option.title}</span>
                            {option.badge && (
                              <span className="rounded-full bg-indigo-100 text-indigo-700 px-1.5 py-0.5 text-[10px] font-bold">
                                {option.badge}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">{option.subtitle}</div>
                        </div>
                      </div>
                      {isBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin text-amber-600 shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="mt-3.5 flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              <span>Encrypted checkout · Verified server-side before crediting Coins</span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
