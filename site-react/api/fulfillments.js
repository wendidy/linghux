import { withClient } from './db.js'

export async function upsertFulfillment(orderId, values) {
  return withClient(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO fulfillments (
         order_id, provider, provider_order_id, status, tracking_number,
         tracking_url, shipping_amount_cents, currency, last_error, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
       ON CONFLICT (order_id, provider) DO UPDATE
       SET provider_order_id = COALESCE(EXCLUDED.provider_order_id, fulfillments.provider_order_id),
           status = EXCLUDED.status,
           tracking_number = COALESCE(EXCLUDED.tracking_number, fulfillments.tracking_number),
           tracking_url = COALESCE(EXCLUDED.tracking_url, fulfillments.tracking_url),
           shipping_amount_cents = EXCLUDED.shipping_amount_cents,
           currency = EXCLUDED.currency,
           last_error = EXCLUDED.last_error,
           updated_at = NOW()
       RETURNING *`,
      [
        orderId,
        values.provider,
        values.providerOrderId || null,
        values.status || 'pending',
        values.trackingNumber || null,
        values.trackingUrl || null,
        values.shippingAmountCents ?? null,
        values.currency || null,
        values.lastError || null,
      ]
    )
    return rows[0]
  })
}

export async function getFulfillmentByProviderOrderId(providerOrderId) {
  return withClient(async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM fulfillments WHERE provider_order_id = $1 LIMIT 1`,
      [providerOrderId]
    )
    return rows[0] || null
  })
}

export async function getFulfillment(orderId, provider) {
  return withClient(async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM fulfillments WHERE order_id = $1 AND provider = $2 LIMIT 1`,
      [orderId, provider]
    )
    return rows[0] || null
  })
}
