import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeOtpIdempotencyKey, summarizeWalletLedger } from '../../src/lib/platformWallet.ts';

test('wallet ledger computes deposit, hold, charge and release without floating point', () => {
  const result = summarizeWalletLedger([
    { id: '1', entry_type: 'deposit', amount_vnd: 10000, reference: 'bank-1', created_at: '2026-12-29T00:00:00Z' },
    { id: '2', entry_type: 'hold', amount_vnd: 1500, reference: 'otp-1', created_at: '2026-12-29T00:01:00Z' },
    { id: '3', entry_type: 'sms_charge', amount_vnd: 1200, reference: 'otp-1', created_at: '2026-12-29T00:02:00Z' },
    { id: '4', entry_type: 'hold_release', amount_vnd: 300, reference: 'otp-1', created_at: '2026-12-29T00:03:00Z' },
  ]);
  assert.deepEqual(result, { availableVnd: 8800, heldVnd: 0, totalCreditedVnd: 10000, totalDebitedVnd: 1200 });
});

test('wallet ledger rejects overspending and invalid currency precision', () => {
  assert.throws(() => summarizeWalletLedger([
    { id: '1', entry_type: 'deposit', amount_vnd: 100, reference: 'x', created_at: '' },
    { id: '2', entry_type: 'hold', amount_vnd: 101, reference: 'y', created_at: '' },
  ]), /vượt số dư/);
  assert.throws(() => summarizeWalletLedger([
    { id: '1', entry_type: 'deposit', amount_vnd: 1.5, reference: 'x', created_at: '' },
  ]), /số nguyên/);
});

test('OTP idempotency key requires all scoped identifiers', () => {
  assert.equal(makeOtpIdempotencyKey({ tenantId: 't1', userId: 'u1', requestId: 'r1' }), 'otp:t1:u1:r1');
  assert.throws(() => makeOtpIdempotencyKey({ tenantId: '', userId: 'u1', requestId: 'r1' }), /không hợp lệ/);
  assert.throws(() => makeOtpIdempotencyKey({ tenantId: 't'.repeat(65), userId: 'u1', requestId: 'r1' }), /không hợp lệ/);
});
