import { describe, expect, it } from 'vitest'
import {
  isRestrictedShippingCountry,
  isShippingCountryCode,
  SHIPPING_COUNTRIES,
} from '../shippingDestinations.js'

describe('shipping destinations', () => {
  it('offers the full ISO country list, including Marshall Islands', () => {
    expect(SHIPPING_COUNTRIES.length).toBe(249)
    expect(isShippingCountryCode('MH')).toBe(true)
    expect(isShippingCountryCode('ZZ')).toBe(false)
  })

  it('marks the configured restricted destinations', () => {
    expect(isRestrictedShippingCountry('BH')).toBe(true)
    expect(isRestrictedShippingCountry('AE')).toBe(true)
    expect(isRestrictedShippingCountry('MH')).toBe(false)
  })
})
