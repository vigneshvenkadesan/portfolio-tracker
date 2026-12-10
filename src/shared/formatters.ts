import type { CurrencyFormat } from './types.ts';

/**
 * Formats an INR monetary amount using either Indian compact notation
 * (₹12.45 L, ₹2.38 Cr) or full Indian numbering commas (₹12,45,000).
 */
export function formatINR(
  value: number,
  mode: CurrencyFormat = 'COMPACT',
  options?: { signed?: boolean; decimals?: number }
): string {
  if (!Number.isFinite(value)) return '₹0';
  const sign = value < 0 ? '-' : options?.signed && value > 0 ? '+' : '';
  const abs = Math.abs(value);

  if (mode === 'COMPACT') {
    if (abs >= 1e7) {
      const cr = abs / 1e7;
      return `${sign}₹${cr.toFixed(options?.decimals ?? 2)} Cr`;
    }
    if (abs >= 1e5) {
      const lk = abs / 1e5;
      return `${sign}₹${lk.toFixed(options?.decimals ?? 2)} L`;
    }
    if (abs >= 1e3) {
      return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
    }
    return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
  }

  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
}

export function formatINRFull(value: number, signed = false): string {
  return formatINR(value, 'FULL', { signed });
}

export function formatPercent(value: number, decimals = 1, signed = false): string {
  if (!Number.isFinite(value)) return '0.0%';
  const prefix = signed && value > 0 ? '+' : '';
  return `${prefix}${value.toFixed(decimals)}%`;
}

export function formatDateShort(isoDate: string): string {
  if (!isoDate) return '—';
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length !== 3) return isoDate;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthIdx = Number(parts[1]) - 1;
  return `${parts[2]} ${months[monthIdx] ?? parts[1]} ${parts[0]}`;
}
