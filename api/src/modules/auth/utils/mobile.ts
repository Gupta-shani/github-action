/** The 10-digit Indian mobile number in a stored value such as "+91 98765 43210", or null when it is not one. */
export function normalizeMobile(stored: string | null): string | null {
  const digits = (stored ?? '').replace(/\D/g, '');
  const national =
    digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  return /^[6-9]\d{9}$/.test(national) ? national : null;
}

export const maskMobile = (mobile: string): string =>
  `XXXXXX${mobile.slice(-4)}`;
