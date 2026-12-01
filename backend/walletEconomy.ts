import type { Firestore } from 'firebase-admin/firestore';

export const ALLOWED_GIFT_COMBOS = [1, 2, 3, 5, 10, 20] as const;
export type AllowedGiftCombo = (typeof ALLOWED_GIFT_COMBOS)[number];

export const WITHDRAW_STATUSES = [
  'pending',
  'under_review',
  'approved',
  'processing',
  'paid',
  'rejected',
  'cancelled',
] as const;
export type WithdrawStatus = (typeof WITHDRAW_STATUSES)[number];

export const TERMINAL_WITHDRAW_STATUSES: readonly WithdrawStatus[] = [
  'paid',
  'rejected',
  'cancelled',
];

export const REFUNDABLE_WITHDRAW_STATUSES: readonly WithdrawStatus[] = [
  'rejected',
  'cancelled',
];

export interface GiftSplitResult {
  totalCoins: number;
  recipientDiamonds: number;
  platformCommission: number;
}

export interface MultiRecipientGiftCalculation {
  unitCoins: number;
  comboQuantity: AllowedGiftCombo;
  recipientCount: number;
  perRecipientCoins: number;
  perRecipientDiamonds: number;
  perRecipientCommission: number;
  totalCoins: number;
  totalRecipientDiamonds: number;
  totalPlatformCommission: number;
}

export interface WithdrawConfig {
  minWithdrawDiamonds: number;
  withdrawDiamondsPerPkr: number;
  withdrawEnabled: boolean;
  withdrawRateLabel: string;
}

export const DEFAULT_WITHDRAW_CONFIG: WithdrawConfig = {
  minWithdrawDiamonds: 10000,
  withdrawDiamondsPerPkr: 10,
  withdrawEnabled: true,
  withdrawRateLabel: '10 Diamonds = 1 PKR',
};

function assertPositiveSafeInt(value: unknown, fieldName: string): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new Error(`${fieldName} must be a positive whole integer.`);
  }
  return num;
}

export function normalizeComboQuantity(rawQuantity: unknown): AllowedGiftCombo {
  const qty = rawQuantity === undefined || rawQuantity === null || rawQuantity === '' ? 1 : Number(rawQuantity);
  if (!Number.isSafeInteger(qty) || !(ALLOWED_GIFT_COMBOS as readonly number[]).includes(qty)) {
    throw new Error(`Invalid combo quantity. Allowed combos: ${ALLOWED_GIFT_COMBOS.join(', ')}.`);
  }
  return qty as AllowedGiftCombo;
}

/**
 * Pure integer 60% / 40% gift split with zero floating-point arithmetic.
 * Rounding policy: floor integer share to recipient, remainder to platform commission.
 * Invariant guaranteed: recipientDiamonds + platformCommission === totalCoins.
 */
export function calculateGiftSplit(totalCoinsInput: number): GiftSplitResult {
  const totalCoins = assertPositiveSafeInt(totalCoinsInput, 'Gift totalCoins');
  const recipientDiamonds = Math.floor((totalCoins * 60) / 100);
  const platformCommission = totalCoins - recipientDiamonds;
  if (recipientDiamonds + platformCommission !== totalCoins) {
    throw new Error('Gift split invariant check failed.');
  }
  return {
    totalCoins,
    recipientDiamonds,
    platformCommission,
  };
}

/**
 * Computes exact integer totals for single, combo, and multi-recipient gifts.
 * Each recipient receives an identical integer 60% share of (unitCoins * comboQuantity).
 * Platform commission equals totalCoins - totalRecipientDiamonds.
 */
export function calculateMultiRecipientGift(
  unitCoinsInput: number,
  comboQuantityInput: unknown,
  recipientCountInput: number
): MultiRecipientGiftCalculation {
  const unitCoins = assertPositiveSafeInt(unitCoinsInput, 'Gift unit price');
  const comboQuantity = normalizeComboQuantity(comboQuantityInput);
  const recipientCount = assertPositiveSafeInt(recipientCountInput, 'Recipient count');
  if (recipientCount > 17) {
    throw new Error('Maximum 17 recipients supported per transaction.');
  }

  const perRecipientCoins = unitCoins * comboQuantity;
  if (!Number.isSafeInteger(perRecipientCoins) || perRecipientCoins <= 0) {
    throw new Error('Gift amount exceeds safe integer bounds.');
  }

  const perRecipientSplit = calculateGiftSplit(perRecipientCoins);
  const totalCoins = perRecipientCoins * recipientCount;
  if (!Number.isSafeInteger(totalCoins) || totalCoins <= 0) {
    throw new Error('Total gift cost exceeds safe integer bounds.');
  }

  const totalRecipientDiamonds = perRecipientSplit.recipientDiamonds * recipientCount;
  const totalPlatformCommission = totalCoins - totalRecipientDiamonds;

  if (totalRecipientDiamonds + totalPlatformCommission !== totalCoins) {
    throw new Error('Multi-recipient gift split invariant check failed.');
  }

  return {
    unitCoins,
    comboQuantity,
    recipientCount,
    perRecipientCoins,
    perRecipientDiamonds: perRecipientSplit.recipientDiamonds,
    perRecipientCommission: perRecipientSplit.platformCommission,
    totalCoins,
    totalRecipientDiamonds,
    totalPlatformCommission,
  };
}

/**
 * Pure integer Diamond-to-PKR withdrawal conversion using admin-configured rate.
 * Strictly separate from the fixed 1 Diamond = 1 Coin exchange rate.
 */
export function calculateWithdrawalPkr(diamondsInput: number, withdrawDiamondsPerPkrInput: number): number {
  const diamonds = assertPositiveSafeInt(diamondsInput, 'Withdrawal diamonds');
  const rate = assertPositiveSafeInt(withdrawDiamondsPerPkrInput, 'Withdrawal rate (diamonds per PKR)');
  return Math.floor(diamonds / rate);
}

const ALLOWED_WITHDRAW_TRANSITIONS: Record<WithdrawStatus, readonly WithdrawStatus[]> = {
  pending: ['under_review', 'approved', 'processing', 'paid', 'rejected', 'cancelled'],
  under_review: ['approved', 'processing', 'paid', 'rejected', 'cancelled'],
  approved: ['processing', 'paid', 'rejected', 'cancelled'],
  processing: ['paid', 'rejected'],
  paid: [],
  rejected: [],
  cancelled: [],
};

export function isValidWithdrawStatus(status: unknown): status is WithdrawStatus {
  return typeof status === 'string' && (WITHDRAW_STATUSES as readonly string[]).includes(status);
}

export function validateWithdrawTransition(
  currentStatusRaw: unknown,
  nextStatusRaw: unknown
): { prevStatus: WithdrawStatus; nextStatus: WithdrawStatus; shouldRefund: boolean } {
  const prevStatus: WithdrawStatus = isValidWithdrawStatus(currentStatusRaw) ? currentStatusRaw : 'pending';
  if (!isValidWithdrawStatus(nextStatusRaw)) {
    throw new Error(`Invalid withdrawal status "${String(nextStatusRaw)}".`);
  }
  const nextStatus = nextStatusRaw;

  if (prevStatus === nextStatus) {
    throw new Error(`Withdrawal request is already in "${prevStatus}" status.`);
  }
  if (TERMINAL_WITHDRAW_STATUSES.includes(prevStatus)) {
    throw new Error(`Withdrawal request is already finalized as "${prevStatus}" and cannot be changed.`);
  }
  const allowed = ALLOWED_WITHDRAW_TRANSITIONS[prevStatus] || [];
  if (!allowed.includes(nextStatus)) {
    throw new Error(`Cannot transition withdrawal from "${prevStatus}" to "${nextStatus}".`);
  }

  return {
    prevStatus,
    nextStatus,
    shouldRefund: REFUNDABLE_WITHDRAW_STATUSES.includes(nextStatus),
  };
}

export function normalizeWithdrawConfig(raw: Record<string, unknown> | undefined | null): WithdrawConfig {
  const minRaw = Number(raw?.minWithdrawDiamonds);
  const rateRaw = Number(raw?.withdrawDiamondsPerPkr);
  const minWithdrawDiamonds =
    Number.isSafeInteger(minRaw) && minRaw >= 100 && minRaw <= 100_000_000
      ? minRaw
      : DEFAULT_WITHDRAW_CONFIG.minWithdrawDiamonds;
  const withdrawDiamondsPerPkr =
    Number.isSafeInteger(rateRaw) && rateRaw >= 1 && rateRaw <= 1_000_000
      ? rateRaw
      : DEFAULT_WITHDRAW_CONFIG.withdrawDiamondsPerPkr;
  const withdrawEnabled = raw?.withdrawEnabled === undefined ? DEFAULT_WITHDRAW_CONFIG.withdrawEnabled : Boolean(raw.withdrawEnabled);

  return {
    minWithdrawDiamonds,
    withdrawDiamondsPerPkr,
    withdrawEnabled,
    withdrawRateLabel: `${withdrawDiamondsPerPkr} Diamonds = 1 PKR`,
  };
}

export async function getWithdrawConfig(db: Firestore): Promise<WithdrawConfig> {
  try {
    const snap = await db.collection('ppAdminConfig').doc('appSettings').get();
    if (!snap.exists) return { ...DEFAULT_WITHDRAW_CONFIG };
    return normalizeWithdrawConfig(snap.data() as Record<string, unknown>);
  } catch {
    return { ...DEFAULT_WITHDRAW_CONFIG };
  }
}

export function sanitizeIdempotencyKey(rawKey: unknown): string {
  const key = String(rawKey || '').trim();
  if (!key) return '';
  return key.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
}
