import {
  isRestrictedShippingCountry,
  SHIPPING_COUNTRY_CODES,
} from '../../data/shippingDestinations.js'

const supportedCountryCodes = new Set(SHIPPING_COUNTRY_CODES)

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
  CA: { small: 2000, medium: 2000, large: 2000, insuredOriginal: 2000 },
  US: { small: 3000, medium: 3000, large: 3000, insuredOriginal: 3000 },
  EUR: { small: 5000, medium: 5000, large: 5000, insuredOriginal: 5000 },
  APAC: { small: 6000, medium: 6000, large: 6000, insuredOriginal: 6000 },
  ROW: { small: 7500, medium: 7500, large: 7500, insuredOriginal: 7500 },
})

export const EXTRA_ITEM_ADD_ON = Object.freeze({ USD: 0, CAD: 0 })

export function studioShippingClass(item) {
  const size = String(item?.size || '').toLowerCase()
  if (item?.category === 'originals') {
    if (/30|24|22|large|framed/.test(size)) return 'large'
    return 'small'
  }
  if (/17x22|16x20|13x19|11x17/.test(size)) return 'medium'
  return 'small'
}

export function studioShippingAmount(zone, items) {
  if (!STUDIO_ZONES[zone] || !Array.isArray(items) || items.length === 0) return null

  const tierRank = { small: 1, medium: 2, large: 3 }
  const highest = items
    .map((line) => studioShippingClass(line.catalogItem || line.catalogVariant || line))
    .reduce((current, next) => tierRank[next] > tierRank[current] ? next : current, 'small')
  let amount = STUDIO_RATES[zone]?.[highest]
  if (amount == null) return null

  const extraCount = items.reduce((sum, line) => {
    const quantity = Number.isInteger(line.quantity) && line.quantity > 0 ? line.quantity : 1
    return sum + Math.max(0, quantity - 1)
  }, 0)
  amount += extraCount * (EXTRA_ITEM_ADD_ON[STUDIO_ZONES[zone].currency] || 0)
  return amount
}

export function studioZoneForCountry(countryCode) {
  const code = typeof countryCode === 'string' ? countryCode.trim().toUpperCase() : ''
  if (!supportedCountryCodes.has(code) || isRestrictedShippingCountry(code)) return null
  return Object.entries(STUDIO_ZONES).find(([, zone]) => zone.countries.includes(code))?.[0] || 'ROW'
}
