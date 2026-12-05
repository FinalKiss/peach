export type DepositType = 'none' | 'fixed' | 'percent' | 'full';

/**
 * Amount due at booking, in integer minor units, computed on the server
 * from the service record. Never taken from a browser.
 */
export function amountDueNowCents(service: { priceCents: number; depositType: DepositType; depositValue: number }): number {
  const { priceCents, depositType, depositValue } = service;
  if (!Number.isInteger(priceCents) || priceCents < 0) throw new Error('Invalid price');
  switch (depositType) {
    case 'none':
      return 0;
    case 'full':
      return priceCents;
    case 'fixed':
      if (!Number.isInteger(depositValue) || depositValue < 1 || depositValue > priceCents) throw new Error('Invalid fixed deposit');
      return depositValue;
    case 'percent':
      if (!Number.isInteger(depositValue) || depositValue < 1 || depositValue > 100) throw new Error('Invalid deposit percentage');
      // Round half up to the cent, never above the price.
      return Math.min(priceCents, Math.floor((priceCents * depositValue + 50) / 100));
    default:
      throw new Error('Unknown deposit type');
  }
}
