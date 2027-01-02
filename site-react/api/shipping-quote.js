import { randomUUID } from 'node:crypto'
import { catalogFulfillmentFor } from '../src/server/catalogInventory.js'
import { items as catalogItems } from '../src/data/portfolio.js'
import {
  getGelatoPrintFiles,
  quoteGelato,
  selectGelatoShipmentMethod,
} from '../src/server/api/gelato.js'
import { studioShippingAmount, studioZoneForCountry } from '../src/server/api/shippingRates.js'
import { MAX_ITEM_IDS, invalidItemIds, normalizeCurrency, withApiSecurity } from '../src/server/api/security.js'
import { isGelatoCountryCode } from '../src/data/gelatoCountries.js'
import {
  isRestrictedShippingCountry,
  isShippingCountryCode,
} from '../src/data/shippingDestinations.js'
import {
  gelatoQuoteFailureMessage,
  gelatoUnavailableMessage,
  restrictedShippingMessage,
} from '../src/server/api/shippingMessages.js'

function findCatalogVariant(itemId) {
  for (const item of catalogItems) {
    if (item.id === itemId || item.slug === itemId) return item
    const variant = item.variants?.find((candidate) => candidate.id === itemId)
    if (variant) return { ...item, ...variant }
  }
  return null
}

function quantityFor(item) {
  return Number.isInteger(item?.quantity) && item.quantity > 0 ? item.quantity : 1
}

async function shippingQuoteHandler(req, res) {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {}
    const lineItems = Array.isArray(body.cart) ? body.cart : body.lineItems
    if (!Array.isArray(lineItems) || lineItems.length === 0) {
      res.status(400).json({ error: 'Cart is empty' })
      return
    }
    if (lineItems.length > MAX_ITEM_IDS) {
      res.status(400).json({ error: `Too many line items. Maximum is ${MAX_ITEM_IDS}.` })
      return
    }

    const country = typeof body.country === 'string' ? body.country.trim().toUpperCase() : ''
    const postalCode = typeof body.postalCode === 'string' ? body.postalCode.trim() : ''
    const currency = normalizeCurrency(body.currency || 'USD')
    if (!country || !currency) {
      res.status(400).json({ error: 'Country and currency are required' })
      return
    }
    if (!isShippingCountryCode(country)) {
      res.status(400).json({
        error: 'Choose a valid shipping country.',
        code: 'invalid_shipping_country',
      })
      return
    }

    const ids = lineItems.map((line) => line?.id).filter(Boolean)
    if (invalidItemIds(ids).length) {
      res.status(400).json({ error: 'One or more item IDs are invalid' })
      return
    }

    const studioItems = []
    const gelatoItems = []
    for (const line of lineItems) {
      const catalogItem = findCatalogVariant(line.itemId || line.id)
      if (!catalogItem) {
        res.status(400).json({ error: 'One or more cart items could not be found' })
        return
      }
      const fulfillment = catalogFulfillmentFor(catalogItem)
      if (fulfillment === 'gelato') gelatoItems.push({ ...line, catalogItem })
      else studioItems.push({ ...line, catalogItem })
    }

    if (isRestrictedShippingCountry(country)) {
      res.status(400).json({
        error: restrictedShippingMessage(country),
        code: 'shipping_country_restricted',
      })
      return
    }
    if (gelatoItems.length && !isGelatoCountryCode(country)) {
      res.status(400).json({
        error: gelatoUnavailableMessage(country, studioItems.length > 0),
        code: 'gelato_country_unavailable',
      })
      return
    }
    if (gelatoItems.length && !postalCode) {
      res.status(400).json({ error: 'Postal code is required for Gelato shipping quotes' })
      return
    }
    if (gelatoItems.some((item) => (
      !item.catalogItem.gelatoProductUid || !item.catalogItem.gelatoPrintFileRatio
    ))) {
      res.status(400).json({ error: 'Gelato product or print-file mapping is missing for one or more cart items' })
      return
    }

    const options = []
    if (studioItems.length) {
      const zone = studioZoneForCountry(country)
      if (!zone) {
        res.status(400).json({
          error: 'Studio items are not available in this country',
          code: 'studio_country_unavailable',
        })
        return
      }

      const studioCurrency = zone === 'CA' ? 'CAD' : 'USD'
      if (studioCurrency !== currency) {
        res.status(400).json({ error: `Currency must be ${studioCurrency} for this studio destination` })
        return
      }

      const amount = studioShippingAmount(zone, studioItems)
      if (amount == null) {
        options.push({
          provider: 'studio',
          type: 'quote',
          label: 'Studio: contact for quote',
          amountCents: null,
          currency: studioCurrency,
          estimate: 'Quote required',
        })
      } else {
        options.push({
          provider: 'studio',
          label: 'Ships from Wendy’s Toronto studio',
          amountCents: amount,
          currency: studioCurrency,
          estimate: zone === 'CA' || zone === 'US' ? '2–7 business days' : '2–4 weeks',
        })
      }
    }

    if (gelatoItems.length) {
      let quote
      try {
        quote = await quoteGelato({
          orderReferenceId: `quote-${randomUUID()}`,
          customerReferenceId: 'linghux-cart',
          currency,
          recipient: {
            country,
            postCode: postalCode,
          },
          products: gelatoItems.map((line) => ({
            itemReferenceId: line.catalogItem.id,
            productUid: line.catalogItem.gelatoProductUid,
            files: getGelatoPrintFiles(line.catalogItem.id),
            quantity: quantityFor(line),
          })),
        })
      } catch (error) {
        console.error('[shipping-quote] Gelato quote failed', error.statusCode || 'network-error')
        res.status(502).json({
          error: gelatoQuoteFailureMessage(country, studioItems.length > 0),
          code: 'gelato_quote_failed',
        })
        return
      }
      const method = selectGelatoShipmentMethod(quote, currency)
      if (!method) {
        res.status(502).json({
          error: gelatoQuoteFailureMessage(country, studioItems.length > 0),
          code: 'gelato_quote_failed',
        })
        return
      }
      const estimate = Number.isFinite(method.minDeliveryDays) && Number.isFinite(method.maxDeliveryDays)
        ? `${method.minDeliveryDays}–${method.maxDeliveryDays} days`
        : 'Delivery estimate not provided by Gelato'
      options.push({
        provider: 'gelato',
        shipmentMethodUid: method.shipmentMethodUid,
        label: `Gelato: ${method.name}`,
        amountCents: Math.round(method.price * 100),
        currency,
        estimate,
      })
    }

    res.status(200).json({ options })
  } catch (error) {
    res.status(500).json({ error: error.message || 'Unable to calculate shipping' })
  }
}

export default withApiSecurity(shippingQuoteHandler, {
  rateLimit: { key: 'shipping-quote', max: 60 },
})
