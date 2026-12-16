export const STUDIO_ZONES = Object.freeze({
  CA: { countries: ['CA'], currency: 'CAD' },
  US: { countries: ['US'], currency: 'USD' },
  EUR: {
    countries: ['GB', 'IE', 'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'CH', 'NO', 'IS'],
    currency: 'USD',
  },
  APAC: {
    countries: ['AU', 'NZ', 'JP', 'KR', 'SG', 'HK', 'TW'],
    currency: 'USD',
  },
  ROW: {
    countries: ['MX', 'BR', 'AR', 'CL', 'CO', 'CR', 'ZA', 'AE', 'TH', 'MY'],
    currency: 'USD',
  },
})

export const STUDIO_RATES = Object.freeze({
  CA: { small: null, medium: null, large: null, insuredOriginal: null },
  US: { small: null, medium: null, large: null, insuredOriginal: null },
  EUR: { small: null, medium: null, large: null, insuredOriginal: null },
  APAC: { small: null, medium: null, large: null, insuredOriginal: null },
  ROW: { small: null, medium: null, large: null, insuredOriginal: null },
})

export const EXTRA_ITEM_ADD_ON = Object.freeze({ USD: null, CAD: null })

export function studioZoneForCountry(countryCode) {
  const code = typeof countryCode === 'string' ? countryCode.trim().toUpperCase() : ''
  return Object.entries(STUDIO_ZONES).find(([, zone]) => zone.countries.includes(code))?.[0] || null
}
