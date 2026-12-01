import { Check } from 'lucide-react';

type Props = {
  verified?: boolean | null;
  size?: 'xs' | 'sm' | 'md';
  showLabel?: boolean;
};

export function VerifiedBadge({ verified, size = 'sm', showLabel = false }: Props) {
  if (!verified) return null;
  const iconSize = size === 'xs' ? 9 : size === 'md' ? 12 : 10;
  return (
    <span
      className={`pp-verified-tag is-${size}${showLabel ? ' with-label' : ''}`}
      title="KYC Verified Account"
      aria-label="KYC Verified"
    >
      <span className="pp-verified-dot">
        <Check size={iconSize} strokeWidth={3.2} />
      </span>
      {showLabel && <em>Verified</em>}
    </span>
  );
}
