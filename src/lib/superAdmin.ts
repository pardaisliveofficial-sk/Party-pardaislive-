export const SUPER_ADMIN_EMAILS = [
  'saifkhokhar657@gmail.com',
  'pardaislive@gmail.com',
  'saifkhokharskd@gmail.com',
] as const;

export function isSuperAdminEmail(email?: string | null): boolean {
  const normalized = String(email || '').trim().toLowerCase();
  return SUPER_ADMIN_EMAILS.includes(normalized as (typeof SUPER_ADMIN_EMAILS)[number]);
}
