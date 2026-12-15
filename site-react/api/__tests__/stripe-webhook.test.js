import { describe, it, expect, beforeEach, vi } from 'vitest'

// Set environment before importing handler
process.env.STRIPE_SECRET_KEY = 'sk_test_mock_key'
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_123'

// Use hoisted to create mock instance before vi.mock
const { mockStripeInstance } = vi.hoisted(() => {
  return {
    mockStripeInstance: {
      webhooks: {
        constructEvent: vi.fn(),
      },
      checkout: {
        sessions: {
          listLineItems: vi.fn(),
        },
      },
      paymentIntents: {
        retrieve: vi.fn(),
      },
    },
  }
})

// Mock Stripe
vi.mock('stripe', () => ({
  default: vi.fn(() => mockStripeInstance),
}))

vi.mock('../../src/server/api/inventory.js', () => ({
  finalizeReservations: vi.fn(),
  releaseReservations: vi.fn(),
}))

vi.mock('../../src/server/api/orders.js', () => ({
  upsertCompletedOrder: vi.fn(),
  markOrderNotificationSent: vi.fn(),
  markOrderNotificationFailed: vi.fn(),
}))

vi.mock('../../src/server/api/orderNotifications.js', () => ({
  sendOrderNotification: vi.fn(),
}))

vi.mock('../../src/server/api/gelato.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    createGelatoOrder: vi.fn(),
    getGelatoPrintFiles: vi.fn(() => [{
      type: 'default',
      url: 'https://files.example.test/dream-lake.pdf',
    }]),
  }
})

vi.mock('../../src/server/api/fulfillments.js', () => ({
  getFulfillment: vi.fn(),
  upsertFulfillment: vi.fn(),
}))

import handler from '../stripe-webhook.js'
import { finalizeReservations, releaseReservations } from '../../src/server/api/inventory.js'
import {
  upsertCompletedOrder,
  markOrderNotificationSent,
  markOrderNotificationFailed,
} from '../../src/server/api/orders.js'
import { sendOrderNotification } from '../../src/server/api/orderNotifications.js'
import { createGelatoOrder } from '../../src/server/api/gelato.js'
import { getFulfillment, upsertFulfillment } from '../../src/server/api/fulfillments.js'

describe('Stripe Webhook Handler', () => {
  let req, res

  beforeEach(() => {
    vi.clearAllMocks()
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_123'
    delete process.env.GELATO_ORDER_TYPE

    mockStripeInstance.webhooks.constructEvent.mockReturnValue({})
    mockStripeInstance.checkout.sessions.listLineItems.mockResolvedValue({
      data: [],
    })
    mockStripeInstance.paymentIntents = {
      retrieve: vi.fn(),
    }
    upsertCompletedOrder.mockResolvedValue({
      id: 'cs_test_default',
      notifiedAt: '2024-01-01T00:00:00Z',
    })
    sendOrderNotification.mockResolvedValue({
      enabled: false,
      sent: false,
    })
    getFulfillment.mockResolvedValue(null)
    upsertFulfillment.mockResolvedValue({})
    createGelatoOrder.mockResolvedValue({ id: 'gelato-order-123' })

    req = {
      method: 'POST',
      headers: {
        'stripe-signature': 'valid_signature',
      },
      on: vi.fn((event, callback) => {
        if (event === 'data') {
          process.nextTick(() => callback(Buffer.from('test')))
        } else if (event === 'end') {
          process.nextTick(callback)
        }
      }),
      once: vi.fn(),
      [Symbol.asyncIterator]: async function* () {
        yield Buffer.from('test')
      },
    }

    res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
      send: vi.fn(),
    }
  })

  describe('Method validation', () => {
    it('should reject non-POST requests', async () => {
      req.method = 'GET'

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(405)
      expect(res.send).toHaveBeenCalledWith('Method not allowed')
    })
  })

  describe('Webhook secret validation', () => {
    it('should return 500 if webhook secret not configured', async () => {
      delete process.env.STRIPE_WEBHOOK_SECRET

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(500)
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'STRIPE_WEBHOOK_SECRET is not set',
        })
      )
    })

    it('should return 400 for invalid signature', async () => {
      mockStripeInstance.webhooks.constructEvent.mockImplementationOnce(() => {
        throw new Error('Invalid signature')
      })

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: expect.stringContaining('Webhook Error'),
        })
      )
    })
  })

  describe('checkout.session.completed event', () => {
    it('submits Gelato fulfillment as a draft with printable files and the quoted method', async () => {
      const gelatoItems = JSON.stringify([[
        'dreamLake:open-edition-prints:8x10',
        1,
        'flat_200x250-mm-8x10-inch_200-gsm-80lb-uncoated_4-0_ver',
      ]])
      mockStripeInstance.webhooks.constructEvent.mockReturnValueOnce({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_gelato',
            payment_status: 'paid',
            currency: 'usd',
            payment_intent: 'pi_test_gelato',
            metadata: {
              gelato_items_1: gelatoItems.slice(0, 40),
              gelato_items_2: gelatoItems.slice(40),
              gelato_shipping_cents: '1250',
              gelato_shipping_line_item: '1',
              gelato_shipment_method_uid: 'standard',
            },
          },
        },
      })
      mockStripeInstance.checkout.sessions.listLineItems.mockResolvedValueOnce({
        data: [
          {
            id: 'li_print',
            price: { product: { metadata: { category: 'open-edition-prints' } } },
          },
          {
            id: 'li_shipping',
            price: { product: { metadata: { linghux_shipping: 'gelato' } } },
          },
        ],
      })
      mockStripeInstance.paymentIntents.retrieve.mockResolvedValueOnce({
        shipping: {
          name: 'Dream Lake Buyer',
          address: {
            line1: '123 Test Street',
            city: 'Boulder',
            state: 'CO',
            postal_code: '80302',
            country: 'US',
          },
        },
      })
      upsertCompletedOrder.mockResolvedValueOnce({
        id: 'cs_test_gelato',
        customerName: 'Dream Lake Buyer',
        customerEmail: 'buyer@example.test',
        shippingAddress: {
          line1: '123 Test Street',
          city: 'Boulder',
          state: 'CO',
          postal_code: '80302',
          country: 'US',
        },
        notifiedAt: '2024-01-01T00:00:00Z',
      })

      await handler(req, res)

      expect(upsertCompletedOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          shipping: expect.objectContaining({
            address: expect.objectContaining({ postal_code: '80302' }),
          }),
        }),
        { data: [expect.objectContaining({ id: 'li_print' })] }
      )
      expect(createGelatoOrder).toHaveBeenCalledWith({
        orderType: 'draft',
        orderReferenceId: 'cs_test_gelato',
        customerReferenceId: 'cs_test_gelato',
        currency: 'USD',
        shipmentMethodUid: 'standard',
        shippingAddress: {
          firstName: 'Dream',
          lastName: 'Lake Buyer',
          email: 'buyer@example.test',
          phone: '',
          addressLine1: '123 Test Street',
          addressLine2: '',
          city: 'Boulder',
          state: 'CO',
          postCode: '80302',
          country: 'US',
        },
        items: [{
          itemReferenceId: 'dreamLake:open-edition-prints:8x10',
          productUid: 'flat_200x250-mm-8x10-inch_200-gsm-80lb-uncoated_4-0_ver',
          quantity: 1,
          files: [{
            type: 'default',
            url: 'https://files.example.test/dream-lake.pdf',
          }],
        }],
      })
      expect(upsertFulfillment).toHaveBeenLastCalledWith('cs_test_gelato', expect.objectContaining({
        providerOrderId: 'gelato-order-123',
        status: 'submitted',
      }))
    })

    it('should handle completed checkout session', async () => {
      mockStripeInstance.webhooks.constructEvent.mockReturnValueOnce({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_123',
            payment_status: 'paid',
          },
        },
      })

      mockStripeInstance.checkout.sessions.listLineItems.mockResolvedValueOnce({
        data: [
          {
            id: 'li_1',
            description: 'Test Item',
            quantity: 1,
            amount_total: 10000,
            price: {
              id: 'price_1',
              unit_amount: 10000,
              currency: 'USD',
            },
          },
        ],
      })

      upsertCompletedOrder.mockResolvedValueOnce({
        id: 'cs_test_123',
        notifiedAt: null,
      })

      sendOrderNotification.mockResolvedValueOnce({
        enabled: true,
        sent: true,
      })

      await handler(req, res)

      expect(finalizeReservations).toHaveBeenCalledWith([])
      expect(upsertCompletedOrder).toHaveBeenCalledOnce()
      expect(sendOrderNotification).toHaveBeenCalledOnce()
      expect(markOrderNotificationSent).toHaveBeenCalledWith('cs_test_123')
    })

    it('should handle reservation IDs from metadata', async () => {
      mockStripeInstance.webhooks.constructEvent.mockReturnValueOnce({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_123',
            metadata: {
              reservation_ids: '["res_1", "res_2"]',
            },
          },
        },
      })

      mockStripeInstance.checkout.sessions.listLineItems.mockResolvedValueOnce({
        data: [],
      })

      upsertCompletedOrder.mockResolvedValueOnce({
        id: 'cs_test_123',
        notifiedAt: null,
      })

      sendOrderNotification.mockResolvedValueOnce({
        enabled: false,
        sent: false,
      })

      await handler(req, res)

      expect(finalizeReservations).toHaveBeenCalledWith(['res_1', 'res_2'])
    })

    it('should fallback to payment intent metadata when session metadata missing', async () => {
      mockStripeInstance.webhooks.constructEvent.mockReturnValueOnce({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_789',
            payment_intent: 'pi_123',
          },
        },
      })

      mockStripeInstance.paymentIntents = {
        retrieve: vi.fn().mockResolvedValue({ metadata: { reservation_ids: '["res_a"]' } }),
      }

      mockStripeInstance.checkout.sessions.listLineItems.mockResolvedValueOnce({ data: [] })

      await handler(req, res)

      expect(mockStripeInstance.paymentIntents.retrieve).toHaveBeenCalledWith('pi_123')
      expect(finalizeReservations).toHaveBeenCalledWith(['res_a'])
    })

    it('should defer unpaid completed sessions for async payment methods', async () => {
      mockStripeInstance.webhooks.constructEvent.mockReturnValueOnce({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_async',
            payment_status: 'unpaid',
            metadata: {
              reservation_ids: '["res_async"]',
            },
          },
        },
      })

      await handler(req, res)

      expect(finalizeReservations).not.toHaveBeenCalled()
      expect(mockStripeInstance.checkout.sessions.listLineItems).not.toHaveBeenCalled()
      expect(upsertCompletedOrder).not.toHaveBeenCalled()
      expect(res.status).toHaveBeenCalledWith(200)
    })

    it('should finalize reservations when async payment succeeds', async () => {
      mockStripeInstance.webhooks.constructEvent.mockReturnValueOnce({
        type: 'checkout.session.async_payment_succeeded',
        data: {
          object: {
            id: 'cs_test_async',
            payment_status: 'paid',
            metadata: {
              reservation_ids: '["res_async"]',
            },
          },
        },
      })

      await handler(req, res)

      expect(finalizeReservations).toHaveBeenCalledWith(['res_async'])
      expect(upsertCompletedOrder).toHaveBeenCalledOnce()
      expect(res.status).toHaveBeenCalledWith(200)
    })

    it('should handle invalid JSON in reservation_ids', async () => {
      mockStripeInstance.webhooks.constructEvent.mockReturnValueOnce({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_123',
            metadata: {
              reservation_ids: 'invalid json',
            },
          },
        },
      })

      mockStripeInstance.checkout.sessions.listLineItems.mockResolvedValueOnce({
        data: [],
      })

      upsertCompletedOrder.mockResolvedValueOnce({
        id: 'cs_test_123',
        notifiedAt: null,
      })

      sendOrderNotification.mockResolvedValueOnce({
        enabled: false,
        sent: false,
      })

      await handler(req, res)

      expect(finalizeReservations).toHaveBeenCalledWith([])
    })

    it('should skip notification if already notified', async () => {
      mockStripeInstance.webhooks.constructEvent.mockReturnValueOnce({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_123',
          },
        },
      })

      mockStripeInstance.checkout.sessions.listLineItems.mockResolvedValueOnce({
        data: [],
      })

      upsertCompletedOrder.mockResolvedValueOnce({
        id: 'cs_test_123',
        notifiedAt: '2024-01-01T00:00:00Z',
      })

      await handler(req, res)

      expect(sendOrderNotification).not.toHaveBeenCalled()
      expect(markOrderNotificationSent).not.toHaveBeenCalled()
    })

    it('should handle notification failures', async () => {
      mockStripeInstance.webhooks.constructEvent.mockReturnValueOnce({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_123',
          },
        },
      })

      mockStripeInstance.checkout.sessions.listLineItems.mockResolvedValueOnce({
        data: [],
      })

      upsertCompletedOrder.mockResolvedValueOnce({
        id: 'cs_test_123',
        notifiedAt: null,
      })

      const notificationError = new Error('Resend API error')
      sendOrderNotification.mockRejectedValueOnce(notificationError)

      await handler(req, res)

      expect(markOrderNotificationFailed).toHaveBeenCalledWith(
        'cs_test_123',
        'Resend API error'
      )
    })

    it('should handle when line items fetch fails', async () => {
      mockStripeInstance.webhooks.constructEvent.mockReturnValueOnce({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_123',
          },
        },
      })

      mockStripeInstance.checkout.sessions.listLineItems.mockRejectedValueOnce(
        new Error('Failed to fetch line items')
      )

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(500)
    })

  })

  describe('checkout.session.expired event', () => {
    it('should handle expired checkout session', async () => {
      mockStripeInstance.webhooks.constructEvent.mockReturnValueOnce({
        type: 'checkout.session.expired',
        data: {
          object: {
            id: 'cs_test_456',
            metadata: {
              reservation_ids: '["res_3", "res_4"]',
            },
          },
        },
      })

      await handler(req, res)

      expect(releaseReservations).toHaveBeenCalledWith(['res_3', 'res_4'])
    })

    it('should handle expired session with no reservations', async () => {
      mockStripeInstance.webhooks.constructEvent.mockReturnValueOnce({
        type: 'checkout.session.expired',
        data: {
          object: {
            id: 'cs_test_456',
          },
        },
      })

      await handler(req, res)

      expect(releaseReservations).toHaveBeenCalledWith([])
    })

    it('should fallback to payment intent metadata when expired session metadata is missing', async () => {
      mockStripeInstance.webhooks.constructEvent.mockReturnValueOnce({
        type: 'checkout.session.expired',
        data: {
          object: {
            id: 'cs_test_456',
            payment_intent: 'pi_456',
          },
        },
      })
      mockStripeInstance.paymentIntents.retrieve.mockResolvedValueOnce({
        metadata: {
          reservation_ids: '["res_expired"]',
        },
      })

      await handler(req, res)

      expect(mockStripeInstance.paymentIntents.retrieve).toHaveBeenCalledWith('pi_456')
      expect(releaseReservations).toHaveBeenCalledWith(['res_expired'])
    })
  })

  describe('Unhandled events', () => {
    it('should respond 200 for unhandled events', async () => {
      mockStripeInstance.webhooks.constructEvent.mockReturnValueOnce({
        type: 'payment_intent.created',
        data: {
          object: {},
        },
      })

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(200)
      expect(res.json).toHaveBeenCalledWith({ received: true })
    })
  })

  describe('Error handling', () => {
    it('should return 400 for invalid webhook events', async () => {
      mockStripeInstance.webhooks.constructEvent.mockImplementationOnce(() => {
        throw new Error('Invalid event')
      })

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(400)
    })

    it('should handle unexpected errors gracefully', async () => {
      mockStripeInstance.webhooks.constructEvent.mockReturnValueOnce({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_123',
          },
        },
      })

      mockStripeInstance.checkout.sessions.listLineItems.mockRejectedValueOnce(
        new Error('Unexpected error')
      )

      await handler(req, res)

      expect(res.status).not.toHaveBeenCalledWith(200)
    })
  })

  describe('Response format', () => {
    it('should return valid JSON response', async () => {
      mockStripeInstance.webhooks.constructEvent.mockReturnValueOnce({
        type: 'payment_intent.created',
      })

      await handler(req, res)

      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          received: expect.any(Boolean),
        })
      )
    })
  })
})
