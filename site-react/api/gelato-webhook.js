import crypto from 'node:crypto'
import { getFulfillmentByProviderOrderId, upsertFulfillment } from '../src/server/api/fulfillments.js'
import { withClient } from '../src/server/api/db.js'
import { withApiSecurity } from '../src/server/api/security.js'

function secureSecretMatch(received, expected) {
  if (!received || !expected) return false
  const receivedBuffer = Buffer.from(received)
  const expectedBuffer = Buffer.from(expected)
  return receivedBuffer.length === expectedBuffer.length
    && crypto.timingSafeEqual(receivedBuffer, expectedBuffer)
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body
  const chunks = []
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
}

async function sendTrackingEmail(orderId, trackingNumber, trackingUrl) {
  const apiKey = process.env.RESEND_API_KEY
  const from = process.env.ORDER_NOTIFICATION_EMAIL_FROM
  if (!apiKey || !from) return

  const order = await withClient(async (client) => {
    const { rows } = await client.query(
      `SELECT id, customer_email FROM orders WHERE id = $1`,
      [orderId]
    )
    return rows[0]
  })
  if (!order?.customer_email) return

  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [order.customer_email],
      subject: `Your linghux print is shipped — ${order.id}`,
      text: [
        'Your Gelato print shipment is on the way.',
        trackingNumber ? `Tracking number: ${trackingNumber}` : '',
        trackingUrl ? `Track it: ${trackingUrl}` : '',
      ].filter(Boolean).join('\n'),
    }),
  })
}

async function gelatoWebhookHandler(req, res) {
  const secret = process.env.GELATO_WEBHOOK_SECRET
  if (!secret) {
    res.status(500).json({ error: 'GELATO_WEBHOOK_SECRET is not set' })
    return
  }

  const received = req.headers['x-gelato-webhook-secret']
    || req.headers['x-webhook-secret']
    || req.headers.authorization?.replace(/^Bearer\s+/i, '')
  if (!secureSecretMatch(received, secret)) {
    res.status(401).json({ error: 'Invalid Gelato webhook secret' })
    return
  }

  try {
    const payload = await readJsonBody(req)
    const providerOrderId = String(payload?.order?.id || payload?.orderId || payload?.id || '')
    if (!providerOrderId) {
      res.status(400).json({ error: 'Gelato order ID is missing' })
      return
    }

    const fulfillment = await getFulfillmentByProviderOrderId(providerOrderId)
    if (!fulfillment) {
      res.status(200).json({ received: true, ignored: true })
      return
    }

    const statusRaw = String(payload?.order?.status || payload?.status || 'pending').toLowerCase()
    const status = statusRaw.includes('deliver') ? 'delivered'
      : statusRaw.includes('shipp') ? 'shipped'
      : statusRaw.includes('cancel') ? 'cancelled'
      : statusRaw.includes('fail') ? 'failed'
      : 'pending'
    const shipment = payload?.shipment || payload?.order?.shipment || {}
    const trackingNumber = shipment.trackingNumber || shipment.tracking_number || null
    const trackingUrl = shipment.trackingUrl || shipment.tracking_url || null

    await upsertFulfillment(fulfillment.order_id, {
      provider: 'gelato',
      providerOrderId,
      status,
      trackingNumber,
      trackingUrl,
      shippingAmountCents: fulfillment.shipping_amount_cents,
      currency: fulfillment.currency,
    })

    if ((status === 'shipped' || status === 'delivered') && (trackingNumber || trackingUrl)) {
      await sendTrackingEmail(fulfillment.order_id, trackingNumber, trackingUrl)
    }

    res.status(200).json({ received: true })
  } catch (error) {
    res.status(500).json({ error: error.message || 'Gelato webhook failed' })
  }
}

export default withApiSecurity(gelatoWebhookHandler, {
  checkOrigin: false,
  requireJson: false,
})
