import Stripe from 'stripe'
import { finalizeReservations, releaseReservations } from '../src/server/api/inventory.js'
import {
  markOrderNotificationFailed,
  markOrderNotificationSent,
  upsertCompletedOrder,
} from '../src/server/api/orders.js'
import { sendOrderNotification } from '../src/server/api/orderNotifications.js'
import { withApiSecurity } from '../src/server/api/security.js'
import { createGelatoOrder, getGelatoPrintFiles } from '../src/server/api/gelato.js'
import { getFulfillment, upsertFulfillment } from '../src/server/api/fulfillments.js'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY)
const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024

async function readRawBody(req) {
  const chunks = []
  let totalBytes = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    totalBytes += buffer.length
    if (totalBytes > MAX_WEBHOOK_BODY_BYTES) {
      const error = new Error('Webhook payload is too large')
      error.statusCode = 413
      throw error
    }
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

function parseReservationIds(metadata) {
  if (!metadata?.reservation_ids) return []
  try {
    const parsed = JSON.parse(metadata.reservation_ids)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function isPaidSession(session) {
  return session?.payment_status === 'paid' || session?.payment_status === 'no_payment_required'
}

async function stripeWebhookHandler(req, res) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET
  if (!webhookSecret) {
    res.status(500).json({ error: 'STRIPE_WEBHOOK_SECRET is not set' })
    return
  }

  let event
  try {
    const rawBody = await readRawBody(req)
    const signature = req.headers['stripe-signature']
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret)
  } catch (error) {
    res.status(error.statusCode || 400).json({ error: `Webhook Error: ${error.message}` })
    return
  }

  try {
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      let session = event.data.object
      if (event.type === 'checkout.session.completed' && session.payment_status && !isPaidSession(session)) {
        res.status(200).json({ received: true })
        return
      }

      let reservationIds = parseReservationIds(session.metadata)
      // Fallback: some setups attach metadata to the PaymentIntent instead
      let paymentIntent = null
      if (!reservationIds.length && session.payment_intent) {
        try {
          const paymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id
          if (paymentIntentId) {
            paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId)
            reservationIds = parseReservationIds(paymentIntent.metadata)
          }
        } catch (err) {
          // ignore retrieval errors and proceed with whatever we have
        }
      }
      await finalizeReservations(reservationIds)
      let gelatoItems = []
      try {
        gelatoItems = session.metadata?.gelato_items
          ? JSON.parse(session.metadata.gelato_items)
          : []
        gelatoItems = gelatoItems.map((item) => (
          Array.isArray(item)
            ? { itemId: item[0], quantity: item[1], gelatoProductUid: item[2] }
            : item
        ))
      } catch {
        gelatoItems = []
      }

      if (gelatoItems.length) {
        if (!paymentIntent && session.payment_intent) {
          const paymentIntentId = typeof session.payment_intent === 'string'
            ? session.payment_intent
            : session.payment_intent?.id
          if (paymentIntentId) paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId)
        }
        if (!paymentIntent?.shipping?.address) {
          throw new Error('Gelato checkout is missing the cart shipping address on its PaymentIntent')
        }
        // Gelato's quote was made from the address entered in our cart and
        // attached to the PaymentIntent. Do not substitute Stripe's billing
        // address or other collected checkout details for fulfillment.
        session = {
          ...session,
          shipping: paymentIntent.shipping,
          shipping_details: paymentIntent.shipping,
        }
      }

      const checkoutLineItems = await stripe.checkout.sessions.listLineItems(session.id, {
        limit: 100,
        expand: ['data.price.product'],
      })
      const lineItems = session.metadata?.gelato_shipping_line_item === '1'
        ? {
            ...checkoutLineItems,
            data: (checkoutLineItems.data || []).filter((lineItem) => (
              lineItem.price?.product?.metadata?.linghux_shipping !== 'gelato'
            )),
          }
        : checkoutLineItems
      const order = await upsertCompletedOrder(session, lineItems)

      if (gelatoItems.length) {
        const orderType = process.env.GELATO_ORDER_TYPE || 'draft'
        if (!['draft', 'order'].includes(orderType)) {
          throw new Error('GELATO_ORDER_TYPE must be either "draft" or "order"')
        }
        const shipmentMethodUid = session.metadata?.gelato_shipment_method_uid
        if (!shipmentMethodUid) {
          throw new Error('Gelato shipment method is missing from the paid checkout session')
        }
        const existingGelato = await getFulfillment(order.id, 'gelato')
        if (!existingGelato?.provider_order_id) {
          await upsertFulfillment(order.id, {
            provider: 'gelato',
            status: 'pending',
            shippingAmountCents: Number.parseInt(session.metadata?.gelato_shipping_cents || '0', 10) || 0,
            currency: session.currency || session.metadata?.currency || 'USD',
          })

          try {
            const shippingAddress = order.shippingAddress || {}
            const normalizePostalCode = (value) => String(value || '')
              .replace(/[\s-]/g, '')
              .toUpperCase()
            const quoteCountry = String(session.metadata?.shipping_country || '').toUpperCase()
            const quotePostalCode = normalizePostalCode(session.metadata?.shipping_postal_code)
            if (
              (quoteCountry && quoteCountry !== String(shippingAddress.country || '').toUpperCase())
              || (quotePostalCode && quotePostalCode !== normalizePostalCode(shippingAddress.postal_code))
            ) {
              throw new Error('Gelato fulfillment address does not match the shipping quote destination')
            }
            const gelatoOrder = await createGelatoOrder({
              orderType,
              orderReferenceId: session.id,
              customerReferenceId: session.id,
              currency: String(session.currency || session.metadata?.currency || 'USD').toUpperCase(),
              shipmentMethodUid,
              shippingAddress: {
                firstName: String(order.shippingName || order.customerName || '').split(' ')[0] || 'Customer',
                lastName: String(order.shippingName || order.customerName || '').split(' ').slice(1).join(' ') || '',
                email: order.customerEmail || '',
                phone: order.customerPhone || order.shippingPhone || '',
                addressLine1: shippingAddress.line1 || '',
                addressLine2: shippingAddress.line2 || '',
                city: shippingAddress.city || '',
                state: shippingAddress.state || '',
                postCode: shippingAddress.postal_code || '',
                country: shippingAddress.country || '',
              },
              items: gelatoItems
                .filter((item) => item.gelatoProductUid)
                .map((item) => ({
                  itemReferenceId: item.itemId,
                  productUid: item.gelatoProductUid,
                  quantity: item.quantity,
                  files: getGelatoPrintFiles(item.itemId),
                })),
            })

            const providerOrderId = String(gelatoOrder?.order?.id || gelatoOrder?.id || '')
            await upsertFulfillment(order.id, {
              provider: 'gelato',
              providerOrderId,
              status: 'submitted',
              shippingAmountCents: Number.parseInt(session.metadata?.gelato_shipping_cents || '0', 10) || 0,
              currency: session.currency || session.metadata?.currency || 'USD',
            })
          } catch (error) {
            const gelatoDebugContext = {
              orderReferenceId: session.id,
              orderType,
              shipmentMethodUid,
              country: String(shippingAddress.country || '').toUpperCase(),
              items: gelatoItems.map((item) => ({
                itemReferenceId: item.itemId,
                productUid: item.gelatoProductUid || null,
                quantity: item.quantity,
                files: (() => {
                  try {
                    return getGelatoPrintFiles(item.itemId).map((file) => {
                      try {
                        const url = new URL(file.url)
                        return { type: file.type, host: url.host, path: url.pathname }
                      } catch {
                        return { type: file.type, url: 'invalid' }
                      }
                    })
                  } catch {
                    return [{ error: 'Unable to summarize print file' }]
                  }
                })(),
              })),
              statusCode: error.statusCode || null,
              details: error.gelatoDetails || [],
            }
            console.error('[Gelato] Order creation failed', JSON.stringify(gelatoDebugContext))
            await upsertFulfillment(order.id, {
              provider: 'gelato',
              status: 'failed',
              lastError: error.message,
              shippingAmountCents: Number.parseInt(session.metadata?.gelato_shipping_cents || '0', 10) || 0,
              currency: session.currency || session.metadata?.currency || 'USD',
            })
            await sendOrderNotification({
              ...order,
              notificationError: `Gelato order creation failed: ${error.message}`,
            }).catch(() => {})
            throw error
          }
        }
      }

      if (!order.notifiedAt) {
        try {
          const notification = await sendOrderNotification(order)
          if (notification.sent) {
            await markOrderNotificationSent(order.id)
          }
        } catch (error) {
          await markOrderNotificationFailed(order.id, error.message)
          throw error
        }
      }
    }

    if (event.type === 'checkout.session.expired' || event.type === 'checkout.session.async_payment_failed') {
      const session = event.data.object
      let reservationIds = parseReservationIds(session.metadata)
      if (!reservationIds.length && session.payment_intent) {
        try {
          const paymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id
          if (paymentIntentId) {
            const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId)
            reservationIds = parseReservationIds(paymentIntent.metadata)
          }
        } catch (err) {
          // ignore
        }
      }
      await releaseReservations(reservationIds)
    }

    if (event.type === 'payment_intent.canceled') {
      const paymentIntent = event.data.object
      const reservationIds = parseReservationIds(paymentIntent.metadata)
      await releaseReservations(reservationIds)
    }
  } catch (error) {
    res.status(500).json({ error: error.message || 'Webhook handler failed' })
    return
  }

  res.status(200).json({ received: true })
}

export default withApiSecurity(stripeWebhookHandler, {
  checkOrigin: false,
  requireJson: false,
})
