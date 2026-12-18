/**
 * The address kept with a tutor's payout account, one field per address line,
 * in the order a delivery form asks for them. Shared by the address page, the
 * wallet and /api/tutor/payout-account so all three read the same shape.
 *
 * Stored in tutor_payout_accounts.payout_metadata (jsonb, so no migration):
 *   address_details  this object
 *   address          the same address on one line, for CSVs and older readers
 */

export type PayoutAddress = {
  line1: string;
  line2: string;
  city: string;
  region: string;
  postcode: string;
  country: string;
};

export const EMPTY_ADDRESS: PayoutAddress = { line1: '', line2: '', city: '', region: '', postcode: '', country: 'Trinidad and Tobago' };

/** The 15 regional corporations, boroughs and cities, plus Tobago. */
export const TT_REGIONS = [
  'Other',
  'Arima',
  'Chaguanas',
  'Couva–Tabaquite–Talparo',
  'Diego Martin',
  'Mayaro–Rio Claro',
  'Penal–Debe',
  'Point Fortin',
  'Port of Spain',
  'Princes Town',
  'San Fernando',
  'San Juan–Laventille',
  'Sangre Grande',
  'Siparia',
  'Tobago',
  'Tunapuna–Piarco',
];

export const COUNTRIES = [
  'Trinidad and Tobago',
  'Antigua and Barbuda',
  'Bahamas',
  'Barbados',
  'Belize',
  'Canada',
  'Dominica',
  'Grenada',
  'Guyana',
  'Jamaica',
  'Saint Lucia',
  'Saint Vincent and the Grenadines',
  'Suriname',
  'United Kingdom',
  'United States',
  'Other',
];

const MAX = { line1: 100, line2: 100, city: 60, region: 60, postcode: 20, country: 60 } as const;

const clean = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** Trim and cap every field; anything that is not a string becomes empty. */
export function sanitizeAddress(input: unknown): PayoutAddress {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return {
    line1: clean(o.line1, MAX.line1),
    line2: clean(o.line2, MAX.line2),
    city: clean(o.city, MAX.city),
    region: clean(o.region, MAX.region),
    postcode: clean(o.postcode, MAX.postcode),
    country: clean(o.country, MAX.country),
  };
}

/** Address line 1, town and country are what a bank transfer needs. */
export function addressMissing(a: PayoutAddress): string | null {
  if (!a.line1) return 'Add address line 1.';
  if (!a.city) return 'Add your city, town or village.';
  if (!a.country) return 'Choose your country.';
  return null;
}

export const addressComplete = (a: PayoutAddress | null | undefined) => !!a && addressMissing(a) === null;

/** "12 Frederick St, Apt 3, Port of Spain, Port of Spain 100001, Trinidad and Tobago" */
export function formatAddress(a: PayoutAddress): string {
  const cityLine = [a.city, [a.region, a.postcode].filter(Boolean).join(' ')].filter(Boolean);
  return [a.line1, a.line2, ...cityLine, a.country].filter(Boolean).join(', ');
}

export const ADDRESS_LIMITS = MAX;

/** sessionStorage: an address typed before the payout account exists. */
export const ADDRESS_DRAFT_KEY = 'itutor.payoutAddressDraft';
/** sessionStorage: the payout sheet's other fields while the address page is open. */
export const PAYOUT_SHEET_DRAFT_KEY = 'itutor.payoutSheetDraft';
