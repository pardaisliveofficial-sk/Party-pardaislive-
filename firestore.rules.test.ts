/**
 * Security specification test harness for Pardais Party Firestore rules.
 * Verifies all 12 Dirty Dozen adversarial payloads from security_spec.md
 * are rejected with PERMISSION_DENIED.
 */

export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Unauthenticated Read', path: '/ppUsers/userA', op: 'get', auth: null, expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Cross-User PII Read', path: '/ppUsers/userB', op: 'get', auth: { uid: 'userA', email_verified: true }, expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Collection Scraping List', path: '/ppUsers', op: 'list', auth: { uid: 'userA', email_verified: true }, expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Anonymous Account Write', path: '/ppUsers/userA', op: 'create', auth: { uid: 'userA', firebase: { sign_in_provider: 'anonymous' } }, expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Identity Spoofing on Create', path: '/ppUsers/userA', op: 'create', auth: { uid: 'userA', email_verified: true }, payload: { uid: 'userB' }, expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Shadow Field Privilege Escalation on Create', path: '/ppUsers/userA', op: 'create', auth: { uid: 'userA', email_verified: true }, payload: { uid: 'userA', isAdmin: true, coinBalance: 9999999 }, expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Shadow Field Update', path: '/ppUsers/userA', op: 'update', auth: { uid: 'userA', email_verified: true }, payload: { role: 'admin' }, expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Immutable Field Tampering', path: '/ppUsers/userA', op: 'update', auth: { uid: 'userA', email_verified: true }, payload: { email: 'attacker@example.com' }, expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Client-Forged Timestamp', path: '/ppUsers/userA', op: 'create', auth: { uid: 'userA', email_verified: true }, payload: { createdAt: '2020-01-01T00:00:00Z' }, expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Value Poisoning Overflow', path: '/ppUsers/userA', op: 'update', auth: { uid: 'userA', email_verified: true }, payload: { displayName: 'A'.repeat(500) }, expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Path ID Poisoning', path: '/ppUsers/bad..id$chars', op: 'create', auth: { uid: 'bad..id$chars', email_verified: true }, expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Unauthorized Delete / Unknown Collection', path: '/ppUsers/userA', op: 'delete', auth: { uid: 'userA', email_verified: true }, expected: 'PERMISSION_DENIED' },
] as const;
