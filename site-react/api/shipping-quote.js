import { randomUUID } from 'node:crypto'
import { catalogFulfillmentFor } from '../src/server/catalogInventory.js'
import { items as catalogItems } from '../src/data/portfolio.js'
import {
  getGelatoPrintFiles,
  quoteGelato,
  selectGelatoShipmentMethod,
} from '../src/server/api/gelato.js'
import { EXTRA_ITEM_ADD_ON, STUDIO_RATES, studioZoneForCountry } from '../src/server/api/shippingRates.js'
import { MAX_ITEM_IDS, invalidItemIds, normalizeCurrency, withApiSecurity } from '../src/server/api/security.js'
import { isGelatoCountryCode } from '../src/data/gelatoCountries.js'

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

function studioShippingClass(item) {
  const size = String(item?.size || '').toLowerCase()
  if (item?.category === 'originals') {
    if (/30|24|22|large|framed/.test(size)) return 'large'
    return 'small'
  }
  if (/17x22|16x20|13x19|11x17/.test(size)) return 'medium'
  return 'small'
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

    if (gelatoItems.length && !postalCode) {
      res.status(400).json({ error: 'Postal code is required for Gelato shipping quotes' })
      return
    }
    if (gelatoItems.length && !isGelatoCountryCode(country)) {
      res.status(400).json({
        error: 'Gelato shipping is not available to this country',
        code: 'gelato_country_unavailable',
      })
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

      const classes = studioItems.map((item) => studioShippingClass(item.catalogItem))
      const tierRank = { small: 1, medium: 2, large: 3 }
      const highest = classes.reduce((current, next) => tierRank[next] > tierRank[current] ? next : current, 'small')
      let amount = STUDIO_RATES[zone]?.[highest]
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
        const extraCount = studioItems.reduce((sum, item) => sum + Math.max(0, quantityFor(item) - 1), 0)
        amount += extraCount * (EXTRA_ITEM_ADD_ON[studioCurrency] || 0)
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
      const quote = await quoteGelato({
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
      const method = selectGelatoShipmentMethod(quote, currency)
      if (!method) throw new Error(`Gelato returned no shipping method in ${currency}`)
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
