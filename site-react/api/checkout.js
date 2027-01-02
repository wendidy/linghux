import { randomUUID } from 'node:crypto'
import Stripe from 'stripe'
import { fetchPricesByItemIdsAndCurrency, normalizeItemIds } from '../src/server/api/stripeProducts.js'
import { reserveInventory, releaseReservations, reservationExpiresAt } from '../src/server/api/inventory.js'
import { catalogCategoryFor, inventoryCapFor } from '../src/server/catalogInventory.js'
import {
  MAX_ITEM_IDS,
  MAX_LINE_ITEM_QUANTITY,
  invalidItemIds,
  isValidItemId,
  normalizeCurrency,
  withApiSecurity,
} from '../src/server/api/security.js'
import { studioShippingAmount, studioZoneForCountry } from '../src/server/api/shippingRates.js'
import { catalogFulfillmentFor } from '../src/server/catalogInventory.js'
import { items as catalogItems } from '../src/data/portfolio.js'
import {
  getGelatoPrintFiles,
  quoteGelato,
  selectGelatoShipmentMethod,
} from '../src/server/api/gelato.js'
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
import { setChunkedMetadataValue } from '../src/server/api/stripeMetadata.js'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY)

function environmentAmount(name) {
  const amount = Number.parseInt(process.env[name] || '', 10)
  return Number.isInteger(amount) && amount >= 0 ? amount : null
}

const DEFAULT_SHIPPING_COUNTRY_BY_CURRENCY = {
  CAD: 'CA',
  USD: 'US',
}
const SHIPPING_RATE_RULES = {
  CA: {
    currency: 'CAD',
    freeThreshold: environmentAmount('STUDIO_CA_FREE_SHIPPING_THRESHOLD_CENTS'),
    freeRateId: process.env.STUDIO_CA_FREE_SHIPPING_RATE_ID || null,
    paidRateId: process.env.STUDIO_CA_PAID_SHIPPING_RATE_ID || null,
  },
  US: {
    currency: 'USD',
    freeThreshold: environmentAmount('STUDIO_US_FREE_SHIPPING_THRESHOLD_CENTS'),
    freeRateId: process.env.STUDIO_US_FREE_SHIPPING_RATE_ID || null,
    paidRateId: process.env.STUDIO_US_PAID_SHIPPING_RATE_ID || null,
  },
}
const METADATA_TEXT_MAX_LENGTH = 120
const METADATA_VALUE_MAX_LENGTH = 500
const TARIFF_EXEMPT_CATEGORIES = new Set([
  'mail-club',
  'mail-club-membership',
  'mail-club-subscription',
  'open-edition-prints',
])
const TARIFF_SURCHARGE_PERCENT = 50

function shouldApplyTariff(category) {
  const normalized = typeof category === 'string' ? category.trim().toLowerCase() : ''
  if (!normalized) return false
  if (TARIFF_EXEMPT_CATEGORIES.has(normalized)) return false
  return true
}

function getBaseUrl(req) {
  if (process.env.SITE_URL) {
    return process.env.SITE_URL.replace(/\/$/, '')
  }

  const proto = req.headers['x-forwarded-proto'] || 'https'
  const host = req.headers['x-forwarded-host'] || req.headers.host
  return `${proto}://${host}`.replace(/\/$/, '')
}

function normalizeShippingCountry(country, currency = 'USD') {
  const normalizedCountry = typeof country === 'string' ? country.trim().toUpperCase() : ''
  if (/^[A-Z]{2}$/.test(normalizedCountry)) return normalizedCountry

  if (!normalizedCountry) {
    return DEFAULT_SHIPPING_COUNTRY_BY_CURRENCY[currency] || 'US'
  }

  return null
}

function shippingRateFor(country, subtotal) {
  const rule = SHIPPING_RATE_RULES[country]
  if (!rule) return null
  if (
    rule.freeRateId
    && rule.freeThreshold !== null
    && subtotal >= rule.freeThreshold
  ) {
    return rule.freeRateId
  }
  return rule.paidRateId
}

function cleanMetadataText(value, maxLength = METADATA_TEXT_MAX_LENGTH) {
  if (typeof value !== 'string') return undefined
  const cleaned = value
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned ? cleaned.slice(0, maxLength) : undefined
}

function quantityFor(item) {
  if (item?.quantity == null) return 1
  if (
    Number.isInteger(item.quantity) &&
    item.quantity > 0 &&
    item.quantity <= MAX_LINE_ITEM_QUANTITY
  ) {
    return item.quantity
  }
  return null
}

function categoryFromItemId(itemId) {
  if (typeof itemId !== 'string') return ''
  const parts = itemId.split(':')
  return parts.length >= 3 ? parts[1] : ''
}

function categoryForLine(item, product) {
  return (
    item?.category ||
    product?.metadata?.category ||
    catalogCategoryFor(item) ||
    categoryFromItemId(item?.itemId || item?.id) ||
    ''
  )
}

function catalogVariantFor(item) {
  const identities = [item?.itemId, item?.id]
  for (const identity of identities) {
    if (typeof identity !== 'string') continue
    for (const catalogItem of catalogItems) {
      if (catalogItem.id === identity || catalogItem.slug === identity) return catalogItem
      const variant = catalogItem.variants?.find((candidate) => candidate.id === identity)
      if (variant) return { ...catalogItem, ...variant }
    }
  }
  return null
}

function checkoutLineItemFor(line, shippingCountry) {
  if (shippingCountry !== 'US' || !shouldApplyTariff(line.category)) {
    return { price: line.price, quantity: line.quantity }
  }

  return {
    price_data: {
      currency: line.currency,
      product: line.productId,
      unit_amount: Math.max(
        1,
        Math.round(line.unitAmount * (100 + TARIFF_SURCHARGE_PERCENT) / 100)
      ),
    },
    quantity: line.quantity,
  }
}

function addReadableItemMetadata(metadata, lineItems) {
  metadata.item_count = String(lineItems.length)

  const titles = lineItems.map((line) => line.itemTitle).filter(Boolean)
  const titleSummary = cleanMetadataText(titles.join(' | '), METADATA_VALUE_MAX_LENGTH)
  if (titleSummary) metadata.artwork_titles = titleSummary
}

async function checkoutHandler(req, res) {
  let reservationIds = []
  try {
    // Handle both old format (array) and new format ({ lineItems, currency })
    let items = []
    let currency = 'USD'
    let shippingCountry = 'US'
    
    if (Array.isArray(req.body)) {
      items = req.body
    } else if (req.body && typeof req.body === 'object') {
      items = Array.isArray(req.body.lineItems) ? req.body.lineItems : []
      currency = normalizeCurrency(req.body.currency || 'USD')
      if (!currency) {
        res.status(400).json({ error: 'Unsupported currency' })
        return
      }
      shippingCountry = normalizeShippingCountry(req.body.shippingCountry, currency)
    }

    if (!shippingCountry) {
      res.status(400).json({ error: 'Shipping country is not supported' })
      return
    }
    if (!isShippingCountryCode(shippingCountry)) {
      res.status(400).json({
        error: 'Choose a valid shipping country.',
        code: 'invalid_shipping_country',
      })
      return
    }
    if (isRestrictedShippingCountry(shippingCountry)) {
      res.status(400).json({
        error: restrictedShippingMessage(shippingCountry),
        code: 'shipping_country_restricted',
      })
      return
    }

    const rawStudioItems = items.filter((item) => (
      !item?.category
      || item.category === 'originals'
      || item.category === 'limited-edition-prints'
    ))
    const studioZone = studioZoneForCountry(shippingCountry)
    if (rawStudioItems.length && !studioZone) {
      res.status(400).json({
        error: 'Studio shipping is not available to this country',
        code: 'studio_country_unavailable',
      })
      return
    }

    if (!items.length) {
      res.status(400).json({ error: 'Cart is empty' })
      return
    }

    if (items.length > MAX_ITEM_IDS) {
      res.status(400).json({ error: `Too many line items. Maximum is ${MAX_ITEM_IDS}.` })
      return
    }

    const rawItemIds = items.map((item) => item?.id)
    if (invalidItemIds(rawItemIds).length > 0) {
      res.status(400).json({ error: 'One or more item IDs are invalid' })
      return
    }

    if (items.some((item) => item?.itemId && !isValidItemId(item.itemId))) {
      res.status(400).json({ error: 'One or more item IDs are invalid' })
      return
    }

    if (items.some((item) => quantityFor(item) === null)) {
      res.status(400).json({ error: `Quantity must be between 1 and ${MAX_LINE_ITEM_QUANTITY}` })
      return
    }

    const itemIds = normalizeItemIds(items.map((item) => item?.id))

    if (!itemIds.length) {
      res.status(400).json({ error: 'No item IDs provided' })
      return
    }

    // console.log(`[/api/checkout] Processing ${items.length} items, ${itemIds.length} unique IDs:`, itemIds)

    const priceMap = await fetchPricesByItemIdsAndCurrency(stripe, itemIds, currency)

    const lineItems = items.map((item) => {
      const entry = priceMap.get(item?.id)
      const price = entry?.price
      if (!price?.id) {
        // console.error(`[/api/checkout] ✗ No price found for item: ${item?.id}`)
        throw new Error(`Unable to resolve Stripe ${currency} price for cart item`)
      }
      // console.log(`[/api/checkout] ✓ Price found for ${item?.id}: ${price.id} (${price.currency} ${price.unit_amount})`)
      const quantity = quantityFor(item)
      const metadataItemId = isValidItemId(item.itemId) ? item.itemId.trim() : item.id
      return {
        itemId: metadataItemId,
        itemTitle: cleanMetadataText(item.title),
        itemSize: cleanMetadataText(item.size),
        category: cleanMetadataText(categoryForLine(item, entry.product)),
        price: price.id,
        quantity,
        productId: price.product,
        unitAmount: price.unit_amount,
        currency: price.currency,
      }
    })
    const subtotal = lineItems.reduce((sum, line) => sum + line.unitAmount * line.quantity, 0)
    const classifiedLines = lineItems.map((line) => ({
      ...line,
      fulfillment: catalogFulfillmentFor(catalogVariantFor(line) || line),
      catalogVariant: catalogVariantFor(line),
    }))
    const studioLines = classifiedLines.filter((line) => line.fulfillment === 'studio')
    const gelatoLines = classifiedLines.filter((line) => line.fulfillment === 'gelato')

    if (gelatoLines.length && !isGelatoCountryCode(shippingCountry)) {
      res.status(400).json({
        error: gelatoUnavailableMessage(shippingCountry, studioLines.length > 0),
        code: 'gelato_country_unavailable',
      })
      return
    }

    if (gelatoLines.length && !String(req.body?.postalCode || '').trim()) {
      res.status(400).json({ error: 'Postal code is required for Gelato shipping' })
      return
    }

    const submittedShippingAddress = req.body?.shippingAddress || {}
    if (gelatoLines.length) {
      const addressCountry = String(submittedShippingAddress.country || '').trim().toUpperCase()
      const addressPostalCode = String(submittedShippingAddress.postalCode || '').trim()
      const requiredAddressFields = [
        submittedShippingAddress.name,
        submittedShippingAddress.line1,
        submittedShippingAddress.city,
      ]
      if (['US', 'CA'].includes(shippingCountry)) {
        requiredAddressFields.push(submittedShippingAddress.state)
      }
      if (
        addressCountry !== shippingCountry
        || addressPostalCode !== String(req.body?.postalCode || '').trim()
        || requiredAddressFields.some((value) => !String(value || '').trim())
      ) {
        res.status(400).json({ error: 'Complete the shipping address in your basket before checkout' })
        return
      }
    }

    if (studioLines.length) {
      const requiredCurrency = studioZone === 'CA' ? 'CAD' : 'USD'
      if (currency !== requiredCurrency) {
        res.status(400).json({ error: `Currency must be ${requiredCurrency} for this studio destination` })
        return
      }
    }

    const studioShippingCents = studioLines.length
      ? studioShippingAmount(studioZone, studioLines.map((line) => ({
        ...line,
        category: line.catalogVariant?.category || line.category,
        size: line.catalogVariant?.size || line.itemSize,
      })))
      : 0
    if (studioLines.length && studioShippingCents == null) {
      res.status(400).json({
        error: 'Studio shipping rates are not configured for this destination',
        code: 'studio_quote_required',
      })
      return
    }

    const studioSubtotal = studioLines.reduce(
      (sum, line) => sum + line.unitAmount * line.quantity,
      0
    )
    const useStripeStudioRate = ['CA', 'US'].includes(shippingCountry)
    const shippingRateId = studioLines.length && useStripeStudioRate
      ? shippingRateFor(shippingCountry, studioSubtotal)
      : null
    if (studioLines.length && useStripeStudioRate && !shippingRateId) {
      res.status(400).json({
        error: 'Studio shipping rates are placeholders and are not configured for checkout yet',
        code: 'studio_quote_required',
      })
      return
    }

    let gelatoSubtotalCents = 0
    let gelatoShipmentMethod = null
    if (gelatoLines.some((line) => (
      !line.catalogVariant?.gelatoProductUid || !line.catalogVariant?.gelatoPrintFileRatio
    ))) {
      res.status(400).json({ error: 'Gelato product or print-file mapping is missing for one or more cart items' })
      return
    }
    if (gelatoLines.length) {
      let quote
      try {
        quote = await quoteGelato({
          orderReferenceId: `quote-${randomUUID()}`,
          customerReferenceId: 'linghux-checkout',
          currency,
          recipient: {
            country: shippingCountry,
            postCode: String(req.body?.postalCode || '').trim(),
          },
          products: gelatoLines.map((line) => ({
            itemReferenceId: line.itemId,
            productUid: line.catalogVariant.gelatoProductUid,
            files: getGelatoPrintFiles(line.itemId),
            quantity: line.quantity,
          })),
        })
      } catch (error) {
        console.error('[checkout] Gelato quote failed', error.statusCode || 'network-error')
        res.status(502).json({
          error: gelatoQuoteFailureMessage(shippingCountry, studioLines.length > 0),
          code: 'gelato_quote_failed',
        })
        return
      }
      gelatoShipmentMethod = selectGelatoShipmentMethod(quote, currency)
      if (!gelatoShipmentMethod) {
        res.status(502).json({
          error: gelatoQuoteFailureMessage(shippingCountry, studioLines.length > 0),
          code: 'gelato_quote_failed',
        })
        return
      }
      gelatoSubtotalCents = Math.round(gelatoShipmentMethod.price * 100)
      const cartQuote = req.body?.gelatoQuote
      if (
        cartQuote?.shipmentMethodUid !== gelatoShipmentMethod.shipmentMethodUid
        || cartQuote?.amountCents !== gelatoSubtotalCents
      ) {
        const estimate = Number.isFinite(gelatoShipmentMethod.minDeliveryDays)
          && Number.isFinite(gelatoShipmentMethod.maxDeliveryDays)
          ? `${gelatoShipmentMethod.minDeliveryDays}–${gelatoShipmentMethod.maxDeliveryDays} days`
          : 'Delivery estimate not provided by Gelato'
        res.status(409).json({
          error: 'Gelato shipping changed since the basket quote. Review the updated price and try checkout again.',
          code: 'gelato_quote_changed',
          quote: {
            options: [
              ...(studioLines.length ? [{
                provider: 'studio',
                label: 'Ships from Wendy’s Toronto studio',
                amountCents: studioShippingCents,
                currency,
                estimate: studioZone === 'CA' || studioZone === 'US' ? '2–7 business days' : '2–4 weeks',
              }] : []),
              {
                provider: 'gelato',
                shipmentMethodUid: gelatoShipmentMethod.shipmentMethodUid,
                label: `Gelato: ${gelatoShipmentMethod.name}`,
                amountCents: gelatoSubtotalCents,
                currency,
                estimate,
              },
            ],
          },
        })
        return
      }
    }

    const combinedShippingCents = gelatoSubtotalCents

    const productIds = [...new Set(lineItems.map((line) => line.productId).filter(Boolean))]
    const products = await Promise.all(productIds.map((id) => stripe.products.retrieve(id)))
    const productById = new Map(products.map((product) => [product.id, product]))

    const requestedByProduct = new Map()
    for (const line of lineItems) {
      const product = productById.get(line.productId)
      const cap = inventoryCapFor(product, line)
      if (!cap) continue
      const current = requestedByProduct.get(line.productId) || {
        productId: line.productId,
        sku: line.itemId,
        quantity: 0,
        cap,
      }
      current.quantity += line.quantity
      requestedByProduct.set(line.productId, current)
    }

    const reservationRequests = Array.from(requestedByProduct.values())
    const checkoutExpiresAt = reservationExpiresAt()

    if (reservationRequests.length > 0) {
      const reservations = await reserveInventory(reservationRequests, { expiresAt: checkoutExpiresAt })
      reservationIds = reservations.map((reservation) => reservation.id)
    }

    const baseUrl = getBaseUrl(req)

    const metadata = {}
    if (reservationIds.length > 0) {
      setChunkedMetadataValue(metadata, 'reservation_ids', JSON.stringify(reservationIds))
    }
    // Store currency for reference in webhook
    metadata.currency = currency
    metadata.shipping_country = shippingCountry
    if (req.body?.postalCode) metadata.shipping_postal_code = cleanMetadataText(req.body.postalCode, 20)
    if (gelatoLines.length) {
      metadata.gelato_shipping_cents = String(gelatoSubtotalCents)
      metadata.gelato_shipment_method_uid = gelatoShipmentMethod.shipmentMethodUid
    }
    if (studioLines.length && !useStripeStudioRate) {
      metadata.studio_shipping_cents = String(studioShippingCents)
      metadata.studio_shipping_line_item = '1'
    }
    if (gelatoLines.length) {
      setChunkedMetadataValue(metadata, 'gelato_items', JSON.stringify(
        gelatoLines.map((line) => [
          line.itemId,
          line.quantity,
          line.catalogVariant?.gelatoProductUid || null,
        ])
      ))
    }
    if (shippingRateId) metadata.shipping_rate_id = shippingRateId
    if (gelatoLines.length) metadata.gelato_shipping_line_item = '1'
    
    // Store item metadata (id and title for each item purchased)
    const itemMetadata = lineItems.map((line) => ({
      itemId: line.itemId,
      title: line.itemTitle,
      size: line.itemSize,
      quantity: line.quantity,
    }))
    setChunkedMetadataValue(metadata, 'items', JSON.stringify(itemMetadata))
    addReadableItemMetadata(metadata, lineItems)

    const checkoutLineItems = lineItems.map((line) => checkoutLineItemFor(line, shippingCountry))
    if (studioLines.length && !useStripeStudioRate) {
      checkoutLineItems.push({
        price_data: {
          currency: currency.toLowerCase(),
          unit_amount: studioShippingCents,
          product_data: {
            name: 'Studio shipping',
            metadata: { linghux_shipping: 'studio' },
          },
        },
        quantity: 1,
      })
    }
    if (gelatoLines.length) {
      checkoutLineItems.push({
        price_data: {
          currency: currency.toLowerCase(),
          unit_amount: combinedShippingCents,
          product_data: {
            name: 'Gelato shipping',
            metadata: { linghux_shipping: 'gelato' },
          },
        },
        quantity: 1,
      })
    }

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: checkoutLineItems,
      success_url: `${baseUrl}/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/cancel?session_id={CHECKOUT_SESSION_ID}`,
      expires_at: Math.floor(checkoutExpiresAt.getTime() / 1000),
      billing_address_collection: 'required',
      phone_number_collection: {
        enabled: true,
      },
      shipping_address_collection: gelatoLines.length
        ? undefined
        : { allowed_countries: [shippingCountry] },
      shipping_options: shippingRateId ? [{ shipping_rate: shippingRateId }] : undefined,
      payment_intent_data: {
        ...(gelatoLines.length ? {
          shipping: {
            name: cleanMetadataText(submittedShippingAddress.name, 120),
            phone: cleanMetadataText(submittedShippingAddress.phone, 40) || undefined,
            address: {
              line1: cleanMetadataText(submittedShippingAddress.line1, 200),
              line2: cleanMetadataText(submittedShippingAddress.line2, 200) || undefined,
              city: cleanMetadataText(submittedShippingAddress.city, 100),
              state: cleanMetadataText(submittedShippingAddress.state, 100) || undefined,
              postal_code: cleanMetadataText(submittedShippingAddress.postalCode, 20),
              country: shippingCountry,
            },
          },
        } : {}),
        metadata,
      },
      metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
    })

    res.status(200).json({
      url: session.url,
      sessionId: session.id,
    })
  } catch (error) {
    if (reservationIds.length > 0) {
      try {
        await releaseReservations(reservationIds)
      } catch {
        // Ignore cleanup errors to preserve original failure response.
      }
    }
    res.status(500).json({ error: error.message || 'Checkout failed' })
  }
}

export default withApiSecurity(checkoutHandler, {
  rateLimit: { key: 'checkout', max: 20 },
})
