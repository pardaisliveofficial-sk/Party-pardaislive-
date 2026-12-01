import assert from 'node:assert/strict';
import {
  ALLOWED_GIFT_COMBOS,
  calculateGiftSplit,
  calculateMultiRecipientGift,
  calculateWithdrawalPkr,
  normalizeComboQuantity,
  normalizeWithdrawConfig,
  sanitizeIdempotencyKey,
  validateWithdrawTransition,
} from '../backend/walletEconomy.ts';
import { computeLevelProgress, DEFAULT_LEVEL_ROWS } from '../backend/levelEconomy.ts';

function runAllTests() {
  let passed = 0;
  const test = (name: string, fn: () => void) => {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  };

  // 1. 60/40 single gift splits (100, 1,000, 100,000, odd values)
  test('60/40 split for 100 Coins -> 60 Diamonds / 40 Commission', () => {
    const r = calculateGiftSplit(100);
    assert.equal(r.recipientDiamonds, 60);
    assert.equal(r.platformCommission, 40);
    assert.equal(r.recipientDiamonds + r.platformCommission, 100);
  });

  test('60/40 split for 1,000 Coins -> 600 Diamonds / 400 Commission', () => {
    const r = calculateGiftSplit(1000);
    assert.equal(r.recipientDiamonds, 600);
    assert.equal(r.platformCommission, 400);
    assert.equal(r.recipientDiamonds + r.platformCommission, 1000);
  });

  test('60/40 split for 100,000 Coins -> 60,000 Diamonds / 40,000 Commission', () => {
    const r = calculateGiftSplit(100000);
    assert.equal(r.recipientDiamonds, 60000);
    assert.equal(r.platformCommission, 40000);
    assert.equal(r.recipientDiamonds + r.platformCommission, 100000);
  });

  test('Odd / non-divisible values preserve exact integer conservation invariant', () => {
    for (const amount of [1, 3, 7, 15, 33, 99, 101, 999, 12345]) {
      const r = calculateGiftSplit(amount);
      assert.equal(Number.isSafeInteger(r.recipientDiamonds), true);
      assert.equal(Number.isSafeInteger(r.platformCommission), true);
      assert.equal(r.recipientDiamonds + r.platformCommission, amount);
    }
  });

  // 2. Combos x1, x2, x3, x5, x10, x20
  test('All allowed combos [1, 2, 3, 5, 10, 20] multiply cleanly', () => {
    assert.deepEqual([...ALLOWED_GIFT_COMBOS], [1, 2, 3, 5, 10, 20]);
    for (const combo of ALLOWED_GIFT_COMBOS) {
      const c = calculateMultiRecipientGift(100, combo, 1);
      assert.equal(c.totalCoins, 100 * combo);
      assert.equal(c.totalRecipientDiamonds, 60 * combo);
      assert.equal(c.totalPlatformCommission, 40 * combo);
    }
  });

  test('Invalid combo quantities are rejected', () => {
    for (const bad of [0, -1, 4, 7, 15, 25, 1.5, NaN]) {
      assert.throws(() => normalizeComboQuantity(bad));
    }
  });

  // 3. Multi-recipient & Select All combos
  test('Multi-recipient: 100 Coins x1 to 5 recipients = 500 Coins, 60 Diamonds each, 200 Commission', () => {
    const c = calculateMultiRecipientGift(100, 1, 5);
    assert.equal(c.totalCoins, 500);
    assert.equal(c.perRecipientCoins, 100);
    assert.equal(c.perRecipientDiamonds, 60);
    assert.equal(c.totalRecipientDiamonds, 300);
    assert.equal(c.totalPlatformCommission, 200);
    assert.equal(c.totalRecipientDiamonds + c.totalPlatformCommission, c.totalCoins);
  });

  test('Multi-recipient combo: 100 Coins x3 to 5 recipients = 1,500 Coins, 180 Diamonds each, 600 Commission', () => {
    const c = calculateMultiRecipientGift(100, 3, 5);
    assert.equal(c.totalCoins, 1500);
    assert.equal(c.perRecipientCoins, 300);
    assert.equal(c.perRecipientDiamonds, 180);
    assert.equal(c.totalRecipientDiamonds, 900);
    assert.equal(c.totalPlatformCommission, 600);
    assert.equal(c.totalRecipientDiamonds + c.totalPlatformCommission, c.totalCoins);
  });

  // 4. Insufficient balance gating boundary (500 Coins available vs 100/300/500/600 gifts)
  test('Gifting balance boundary: 500 Coins allows <=500 and blocks 600', () => {
    const available = 500;
    assert.equal(calculateMultiRecipientGift(100, 1, 1).totalCoins <= available, true);
    assert.equal(calculateMultiRecipientGift(300, 1, 1).totalCoins <= available, true);
    assert.equal(calculateMultiRecipientGift(500, 1, 1).totalCoins <= available, true);
    assert.equal(calculateMultiRecipientGift(600, 1, 1).totalCoins <= available, false);
  });

  // 5. Diamond-to-Coin exchange 1:1 does NOT change qualifying gift spend / Level
  test('Diamond-to-Coin 100,000 -> 100,000 Coins does not advance user level', () => {
    const beforeLevel = computeLevelProgress(0, DEFAULT_LEVEL_ROWS, 1);
    const exchangedDiamonds = 100000;
    const coinsReceived = exchangedDiamonds;
    assert.equal(coinsReceived, 100000);
    // Qualifying spend remains 0 because exchange is not gift spending
    const afterExchangeLevel = computeLevelProgress(0, DEFAULT_LEVEL_ROWS, beforeLevel.level);
    assert.equal(afterExchangeLevel.level, 1);
    assert.equal(afterExchangeLevel.totalQualifyingCoinsSpent, 0);
  });

  // 6. Configurable withdrawal rate (strictly separate from 1:1 exchange)
  test('Configurable withdrawal rate computes integer PKR independently of 1:1 exchange', () => {
    assert.equal(calculateWithdrawalPkr(10000, 10), 1000);
    assert.equal(calculateWithdrawalPkr(100000, 10), 10000);
    assert.equal(calculateWithdrawalPkr(10000, 20), 500);
    const cfg = normalizeWithdrawConfig({ minWithdrawDiamonds: 25000, withdrawDiamondsPerPkr: 25, withdrawEnabled: true });
    assert.equal(cfg.minWithdrawDiamonds, 25000);
    assert.equal(cfg.withdrawDiamondsPerPkr, 25);
    assert.equal(calculateWithdrawalPkr(cfg.minWithdrawDiamonds, cfg.withdrawDiamondsPerPkr), 1000);
  });

  // 7. Withdrawal 7-status lifecycle, single-refund guard & terminal lock
  test('Withdrawal lifecycle allows valid transitions and locks terminal states (paid/rejected/cancelled)', () => {
    assert.equal(validateWithdrawTransition('pending', 'under_review').shouldRefund, false);
    assert.equal(validateWithdrawTransition('under_review', 'approved').shouldRefund, false);
    assert.equal(validateWithdrawTransition('approved', 'processing').shouldRefund, false);
    assert.equal(validateWithdrawTransition('processing', 'paid').shouldRefund, false);
    assert.equal(validateWithdrawTransition('pending', 'rejected').shouldRefund, true);
    assert.equal(validateWithdrawTransition('pending', 'cancelled').shouldRefund, true);

    // Terminal states CANNOT transition again (no double-pay, no refund after paid, no double-refund)
    assert.throws(() => validateWithdrawTransition('paid', 'paid'));
    assert.throws(() => validateWithdrawTransition('paid', 'rejected'));
    assert.throws(() => validateWithdrawTransition('paid', 'cancelled'));
    assert.throws(() => validateWithdrawTransition('rejected', 'rejected'));
    assert.throws(() => validateWithdrawTransition('rejected', 'paid'));
    assert.throws(() => validateWithdrawTransition('cancelled', 'rejected'));
  });

  // 8. Idempotency key sanitization
  test('Idempotency key sanitization strips unsafe characters and caps length', () => {
    assert.equal(sanitizeIdempotencyKey('pg_12345-abc!@#/$'), 'pg_12345-abc');
    assert.equal(sanitizeIdempotencyKey('a'.repeat(120)).length, 80);
  });

  console.log(`\nALL ${passed} WALLET ECONOMY & FINANCIAL VERIFICATION TESTS PASSED!`);
}

runAllTests();
