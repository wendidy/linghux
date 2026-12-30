import { describe, it, expect, beforeEach, vi } from 'vitest'

// Set environment before importing handler
process.env.STRIPE_SECRET_KEY = 'sk_test_mock_key'
process.env.STUDIO_CA_FREE_SHIPPING_RATE_ID = 'shr_test_ca_free'
process.env.STUDIO_CA_PAID_SHIPPING_RATE_ID = 'shr_test_ca_paid'
process.env.STUDIO_CA_FREE_SHIPPING_THRESHOLD_CENTS = '30000'
process.env.STUDIO_US_FREE_SHIPPING_RATE_ID = 'shr_test_us_free'
process.env.STUDIO_US_PAID_SHIPPING_RATE_ID = 'shr_test_us_paid'
process.env.STUDIO_US_FREE_SHIPPING_THRESHOLD_CENTS = '25000'
process.env.DATABASE_URL = 'postgresql://test:test@localhost/test'

// Create mock instance before vi.mock so it's reused
const { mockStripeInstance } = vi.hoisted(() => {
  process.env.STUDIO_CA_FREE_SHIPPING_RATE_ID = 'shr_test_ca_free'
  process.env.STUDIO_CA_PAID_SHIPPING_RATE_ID = 'shr_test_ca_paid'
  process.env.STUDIO_CA_FREE_SHIPPING_THRESHOLD_CENTS = '30000'
  process.env.STUDIO_US_FREE_SHIPPING_RATE_ID = 'shr_test_us_free'
  process.env.STUDIO_US_PAID_SHIPPING_RATE_ID = 'shr_test_us_paid'
  process.env.STUDIO_US_FREE_SHIPPING_THRESHOLD_CENTS = '25000'
  return {
    mockStripeInstance: {
      checkout: {
        sessions: {
          create: vi.fn(),
        },
      },
      products: {
        retrieve: vi.fn(),
      },
    },
  }
})

vi.mock('../../src/server/api/gelato.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    getGelatoPrintFiles: vi.fn(() => [{
      type: 'default',
      url: 'https://files.example.test/dream-lake.pdf',
    }]),
    quoteGelato: vi.fn(),
  }
})

// Mock dependencies
vi.mock('stripe', () => ({
  default: vi.fn(() => mockStripeInstance),
}))

vi.mock('../../src/server/api/stripeProducts.js', () => ({
  fetchPricesByItemIds: vi.fn(),
  fetchPricesByItemIdsAndCurrency: vi.fn(),
  normalizeItemIds: vi.fn((ids) => {
    const arr = Array.isArray(ids) ? ids : []
    return [...new Set(arr.filter(Boolean))]
  }),
}))

vi.mock('../../src/server/api/inventory.js', () => ({
  reserveInventory: vi.fn(),
  releaseReservations: vi.fn(),
  reservationExpiresAt: vi.fn(() => new Date('2030-01-01T00:31:00.000Z')),
}))

import handler from '../checkout.js'
import { fetchPricesByItemIds, fetchPricesByItemIdsAndCurrency } from '../../src/server/api/stripeProducts.js'
import { reserveInventory, releaseReservations, reservationExpiresAt } from '../../src/server/api/inventory.js'
import { quoteGelato } from '../../src/server/api/gelato.js'
import { parseChunkedMetadataArray } from '../../src/server/api/stripeMetadata.js'

describe('Checkout API Handler', () => {
  let req, res

  beforeEach(() => {
    vi.clearAllMocks()

    // Ensure previous "once" implementations are cleared so tests don't
    // accidentally consume queued mockResolvedValueOnce values from other
    // tests when the suite runs end-to-end.
    mockStripeInstance.checkout.sessions.create.mockReset()
    mockStripeInstance.products.retrieve.mockReset()
    reserveInventory.mockReset()
    releaseReservations.mockReset()
    reservationExpiresAt.mockClear()
    fetchPricesByItemIds.mockReset()
    fetchPricesByItemIdsAndCurrency.mockReset()
    fetchPricesByItemIdsAndCurrency.mockImplementation((...args) => fetchPricesByItemIds(...args))
    quoteGelato.mockReset()
    quoteGelato.mockResolvedValue({
      quotes: [{
        shipmentMethods: [{
          shipmentMethodUid: 'standard',
          name: 'Standard',
          type: 'normal',
          price: 5,
          currency: 'USD',
          minDeliveryDays: 4,
          maxDeliveryDays: 7,
        }],
      }],
    })

    mockStripeInstance.checkout.sessions.create.mockResolvedValue({
      id: 'cs_test_123',
      url: 'https://checkout.stripe.com/pay/cs_test_123',
    })
    mockStripeInstance.products.retrieve.mockResolvedValue({
      id: 'prod_1',
      name: 'Test Product',
      metadata: {},
    })

    req = {
      method: 'POST',
      body: [],
      headers: {
        host: 'example.com',
        'x-forwarded-proto': 'https',
      },
    }

    res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
      send: vi.fn(),
      redirect: vi.fn(),
    }

    process.env.SITE_URL = ''
  })

  const createMockProduct = (id = 'prod_1', editionCap = null) => ({
    id,
    name: 'Test Artwork',
    metadata: editionCap ? { edition_cap: String(editionCap) } : {},
  })

  const createMockPrice = (id = 'price_1', productId = 'prod_1') => ({
    id,
    unit_amount: 10000,
    currency: 'USD',
    product: productId,
  })

  const createPriceEntry = (productId = 'prod_1') => ({
    product: createMockProduct(productId),
    price: createMockPrice('price_1', productId),
  })

  describe('Method validation', () => {
    it('should reject non-POST requests', async () => {
      req.method = 'GET'

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(405)
      expect(res.send).toHaveBeenCalledWith('Method not allowed')
    })
  })

  describe('Cart validation', () => {
    it('should return 400 for empty cart', async () => {
      req.body = []

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: 'Cart is empty' })
      )
    })

    it('should return 400 for no item IDs', async () => {
      req.body = [{ id: null }, { id: undefined }]

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: 'No item IDs provided' })
      )
    })

    it('should handle null body', async () => {
      req.body = null

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(400)
    })

    it('should reject country codes that are not ISO shipping destinations', async () => {
      req.body = {
        lineItems: [{ id: 'item_1', quantity: 1 }],
        currency: 'USD',
        shippingCountry: 'ZZ',
      }

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Choose a valid shipping country.',
        })
      )
      expect(fetchPricesByItemIdsAndCurrency).not.toHaveBeenCalled()
      expect(mockStripeInstance.checkout.sessions.create).not.toHaveBeenCalled()
    })

    it('rejects a restricted shipping destination before pricing the order', async () => {
      req.body = {
        lineItems: [{ id: 'item_1', quantity: 1 }],
        currency: 'USD',
        shippingCountry: 'BH',
      }

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        code: 'shipping_country_restricted',
        error: expect.stringContaining('We cannot ship to Bahrain'),
      }))
      expect(fetchPricesByItemIdsAndCurrency).not.toHaveBeenCalled()
      expect(mockStripeInstance.checkout.sessions.create).not.toHaveBeenCalled()
    })
  })

  describe('Creating checkout session', () => {
    it('should create Stripe checkout session', async () => {
      req.body = [
        { id: 'item_1', quantity: 1 },
        { id: 'item_2', quantity: 2 },
      ]
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([
          ['item_1', createPriceEntry('prod_1')],
          ['item_2', createPriceEntry('prod_2')],
        ])
      )
      reserveInventory.mockResolvedValueOnce([])

      await handler(req, res)

      expect(mockStripeInstance.checkout.sessions.create).toHaveBeenCalledOnce()
      const call = mockStripeInstance.checkout.sessions.create.mock.calls[0][0]
      expect(call).toEqual(
        expect.objectContaining({
          line_items: expect.any(Array),
          mode: 'payment',
          expires_at: expect.any(Number),
          success_url: expect.stringContaining('/success'),
          cancel_url: expect.stringContaining('/cancel'),
          billing_address_collection: 'required',
          phone_number_collection: {
            enabled: true,
          },
          shipping_address_collection: {
            allowed_countries: ['US'],
          },
          shipping_options: [{ shipping_rate: 'shr_test_us_free' }],
        })
      )
      expect(call.payment_intent_data).toEqual(
        expect.objectContaining({ metadata: expect.any(Object) })
      )
      expect(call.cancel_url).toContain('session_id={CHECKOUT_SESSION_ID}')
      expect(call.success_url).toContain('session_id={CHECKOUT_SESSION_ID}')
    })

    it('should redirect to Stripe checkout', async () => {
      req.body = [{ id: 'item_1', quantity: 1 }]
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([['item_1', createPriceEntry()]])
      )
      reserveInventory.mockResolvedValueOnce([])

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(200)
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          url: expect.stringContaining('https://checkout.stripe.com/pay'),
          sessionId: 'cs_test_123',
        })
      )
    })

    it('should include line items with correct prices', async () => {
      req.body = [
        { id: 'item_1', quantity: 1 },
        { id: 'item_2', quantity: 3 },
      ]
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([
          ['item_1', { product: createMockProduct('prod_1'), price: createMockPrice('price_1', 'prod_1') }],
          ['item_2', { product: createMockProduct('prod_2'), price: createMockPrice('price_2', 'prod_2') }],
        ])
      )
      reserveInventory.mockResolvedValueOnce([])

      await handler(req, res)

      const call = mockStripeInstance.checkout.sessions.create.mock.calls[0][0]
      expect(call.line_items).toHaveLength(2)
      expect(call.line_items[0]).toEqual({
        price: 'price_1',
        quantity: 1,
      })
      expect(call.line_items[1]).toEqual({
        price: 'price_2',
        quantity: 3,
      })
    })

    it('does not apply the US studio tariff surcharge to Gelato prints', async () => {
      req.body = {
        lineItems: [{
          id: 'open-edition-prints:8x10',
          itemId: 'dreamLake:open-edition-prints:8x10',
          category: 'open-edition-prints',
          quantity: 1,
        }],
        currency: 'USD',
        shippingCountry: 'US',
        postalCode: '80302',
        shippingAddress: {
          name: 'Checkout Recipient',
          line1: '123 Shipping Street',
          city: 'Boulder',
          state: 'CO',
          postalCode: '80302',
          country: 'US',
        },
        gelatoQuote: { shipmentMethodUid: 'standard', amountCents: 500 },
      }
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([[
          'open-edition-prints:8x10',
          { product: createMockProduct('prod_print_1'), price: { ...createMockPrice('price_print_1', 'prod_print_1'), unit_amount: 10000 } },
        ]])
      )
      reserveInventory.mockResolvedValueOnce([])

      await handler(req, res)

      const call = mockStripeInstance.checkout.sessions.create.mock.calls[0][0]
      expect(call.line_items[0]).toEqual({ price: 'price_print_1', quantity: 1 })
      expect(call.line_items[1]).toEqual({
        price_data: {
          currency: 'usd',
          unit_amount: 500,
          product_data: {
            name: 'Gelato shipping',
            metadata: { linghux_shipping: 'gelato' },
          },
        },
        quantity: 1,
      })
      expect(call.shipping_address_collection).toBeUndefined()
      expect(call.shipping_options).toBeUndefined()
      expect(call.payment_intent_data.shipping).toEqual({
        name: 'Checkout Recipient',
        phone: undefined,
        address: {
          line1: '123 Shipping Street',
          line2: undefined,
          city: 'Boulder',
          state: 'CO',
          postal_code: '80302',
          country: 'US',
        },
      })
      expect(call.metadata.gelato_shipping_line_item).toBe('1')
      expect(quoteGelato).toHaveBeenCalledWith(
        expect.objectContaining({
          currency: 'USD',
          customerReferenceId: 'linghux-checkout',
          recipient: { country: 'US', postCode: '80302' },
          products: [{
            itemReferenceId: 'dreamLake:open-edition-prints:8x10',
            productUid: 'flat_200x250-mm-8x10-inch_200-gsm-80lb-uncoated_4-0_ver',
            files: [{
              type: 'default',
              url: 'https://files.example.test/dream-lake.pdf',
            }],
            quantity: 1,
          }],
        })
      )
    })

    it('requires the cart shipping address to match the quoted destination', async () => {
      req.body = {
        lineItems: [{
          id: 'open-edition-prints:8x10',
          itemId: 'dreamLake:open-edition-prints:8x10',
          category: 'open-edition-prints',
          quantity: 1,
        }],
        currency: 'USD',
        shippingCountry: 'US',
        postalCode: '80302',
      }
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([[
          'open-edition-prints:8x10',
          { product: createMockProduct('prod_print_1'), price: createMockPrice('price_print_1', 'prod_print_1') },
        ]])
      )

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        error: expect.stringContaining('Complete the shipping address'),
      }))
      expect(mockStripeInstance.checkout.sessions.create).not.toHaveBeenCalled()
    })

    it('does not charge a Gelato price that differs from the basket quote', async () => {
      req.body = {
        lineItems: [{
          id: 'open-edition-prints:8x10',
          itemId: 'dreamLake:open-edition-prints:8x10',
          category: 'open-edition-prints',
          quantity: 1,
        }],
        currency: 'USD',
        shippingCountry: 'US',
        postalCode: '80302',
        shippingAddress: {
          name: 'Checkout Recipient',
          line1: '123 Shipping Street',
          city: 'Boulder',
          state: 'CO',
          postalCode: '80302',
          country: 'US',
        },
        gelatoQuote: { shipmentMethodUid: 'standard', amountCents: 400 },
      }
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([[
          'open-edition-prints:8x10',
          { product: createMockProduct('prod_print_1'), price: createMockPrice('price_print_1', 'prod_print_1') },
        ]])
      )

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(409)
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        code: 'gelato_quote_changed',
        quote: {
          options: [expect.objectContaining({ amountCents: 500 })],
        },
      }))
      expect(mockStripeInstance.checkout.sessions.create).not.toHaveBeenCalled()
    })

    it('keeps studio shipping in an updated quote for mixed carts', async () => {
      req.body = {
        lineItems: [
          {
            id: 'item_1',
            itemId: 'sidney',
            category: 'originals',
            size: '7x9',
            quantity: 1,
          },
          {
            id: 'open-edition-prints:8x10',
            itemId: 'dreamLake:open-edition-prints:8x10',
            category: 'open-edition-prints',
            quantity: 1,
          },
        ],
        currency: 'USD',
        shippingCountry: 'US',
        postalCode: '80302',
        shippingAddress: {
          name: 'Checkout Recipient',
          line1: '123 Shipping Street',
          city: 'Boulder',
          state: 'CO',
          postalCode: '80302',
          country: 'US',
        },
        gelatoQuote: { shipmentMethodUid: 'standard', amountCents: 400 },
      }
      fetchPricesByItemIds.mockResolvedValueOnce(new Map([
        ['item_1', { product: createMockProduct('prod_1'), price: createMockPrice('price_1', 'prod_1') }],
        ['open-edition-prints:8x10', {
          product: createMockProduct('prod_print_1'),
          price: createMockPrice('price_print_1', 'prod_print_1'),
        }],
      ]))

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(409)
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        quote: {
          options: [
            expect.objectContaining({ provider: 'studio', amountCents: 3000 }),
            expect.objectContaining({ provider: 'gelato', amountCents: 500 }),
          ],
        },
      }))
      expect(mockStripeInstance.checkout.sessions.create).not.toHaveBeenCalled()
    })

    it('should not apply the US print adjustment to Canadian orders', async () => {
      req.body = {
        lineItems: [{
          id: 'dreamLake:open-edition-prints:8x10',
          itemId: 'dreamLake:open-edition-prints:8x10',
          category: 'open-edition-prints',
          quantity: 1,
        }],
        currency: 'CAD',
        shippingCountry: 'CA',
        postalCode: 'V8W 1P6',
        shippingAddress: {
          name: 'Checkout Recipient',
          line1: '123 Shipping Street',
          city: 'Victoria',
          state: 'BC',
          postalCode: 'V8W 1P6',
          country: 'CA',
        },
        gelatoQuote: { shipmentMethodUid: 'standard', amountCents: 500 },
      }
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([['dreamLake:open-edition-prints:8x10', {
          product: createMockProduct('prod_print_1'),
          price: { ...createMockPrice('price_print_1', 'prod_print_1'), currency: 'CAD' },
        }]])
      )
      quoteGelato.mockResolvedValueOnce({
        quotes: [{
          shipmentMethods: [{
            shipmentMethodUid: 'standard',
            name: 'Standard',
            type: 'normal',
            price: 5,
            currency: 'CAD',
            minDeliveryDays: 4,
            maxDeliveryDays: 7,
          }],
        }],
      })
      reserveInventory.mockResolvedValueOnce([])

      await handler(req, res)

      const call = mockStripeInstance.checkout.sessions.create.mock.calls[0][0]
      expect(call.line_items).toHaveLength(2)
      expect(call.line_items[0]).toEqual({ price: 'price_print_1', quantity: 1 })
      expect(call.line_items[1].price_data).toEqual(expect.objectContaining({
        unit_amount: 500,
        currency: 'cad',
      }))
    })

    it('should include readable artwork metadata on the session and payment intent', async () => {
      req.body = {
        lineItems: [
          {
            id: 'dreamLake:open-edition-prints:8x10',
            itemId: 'dreamLake:open-edition-prints:8x10',
            title: 'Dream Lake <Study>',
            size: '8x10',
            quantity: 2,
          },
        ],
        currency: 'USD',
        shippingCountry: 'US',
        postalCode: '80302',
        shippingAddress: {
          name: 'Checkout Recipient',
          line1: '123 Shipping Street',
          city: 'Boulder',
          state: 'CO',
          postalCode: '80302',
          country: 'US',
        },
        gelatoQuote: { shipmentMethodUid: 'standard', amountCents: 500 },
      }
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([['dreamLake:open-edition-prints:8x10', createPriceEntry('prod_1')]])
      )
      reserveInventory.mockResolvedValueOnce([])

      await handler(req, res)

      const call = mockStripeInstance.checkout.sessions.create.mock.calls[0][0]
      const expectedMetadata = expect.objectContaining({
        item_count: '1',
        artwork_titles: 'Dream Lake Study',
      })
      expect(call.metadata).toEqual(expectedMetadata)
      expect(call.metadata.gelato_shipping_line_item).toBe('1')
      expect(call.payment_intent_data.metadata).toEqual(expectedMetadata)
      expect(JSON.parse(call.metadata.items)).toEqual([
        {
          itemId: 'dreamLake:open-edition-prints:8x10',
          title: 'Dream Lake Study',
          size: '8x10',
          quantity: 2,
        },
      ])
    })

    it('chunks metadata for a 20-item Gelato checkout within Stripe limits', async () => {
      const line = {
        id: 'open-edition-prints:8x10',
        itemId: 'dreamLake:open-edition-prints:8x10',
        title: 'Dream Lake',
        size: '8x10',
        category: 'open-edition-prints',
        quantity: 1,
      }
      req.body = {
        lineItems: Array.from({ length: 20 }, () => ({ ...line })),
        currency: 'USD',
        shippingCountry: 'US',
        postalCode: '80302',
        shippingAddress: {
          name: 'Checkout Recipient',
          line1: '123 Shipping Street',
          city: 'Boulder',
          state: 'CO',
          postalCode: '80302',
          country: 'US',
        },
        gelatoQuote: { shipmentMethodUid: 'standard', amountCents: 500 },
      }
      fetchPricesByItemIds.mockResolvedValueOnce(new Map([[
        line.id,
        {
          product: createMockProduct('prod_print_1'),
          price: createMockPrice('price_print_1', 'prod_print_1'),
        },
      ]]))
      reserveInventory.mockResolvedValueOnce([])

      await handler(req, res)

      const call = mockStripeInstance.checkout.sessions.create.mock.calls[0][0]
      expect(Object.values(call.metadata).every((value) => value.length <= 500)).toBe(true)
      expect(Object.keys(call.metadata).length).toBeLessThanOrEqual(50)
      expect(parseChunkedMetadataArray(call.metadata, 'gelato_items')).toHaveLength(20)
      expect(parseChunkedMetadataArray(call.metadata, 'items')).toHaveLength(20)
      expect(call.payment_intent_data.metadata).toEqual(call.metadata)
    })

    it('should use default quantity of 1', async () => {
      req.body = [{ id: 'item_1' }] // No quantity

      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([['item_1', createPriceEntry()]])
      )
      reserveInventory.mockResolvedValueOnce([])

      await handler(req, res)

      const call = mockStripeInstance.checkout.sessions.create.mock.calls[0][0]
      expect(call.line_items[0].quantity).toBe(1)
    })

    it('should reject invalid quantities', async () => {
      req.body = [
        { id: 'item_1', quantity: 0 },
        { id: 'item_2', quantity: -5 },
        { id: 'item_3', quantity: 'invalid' },
      ]

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: 'Quantity must be between 1 and 10' })
      )
      expect(fetchPricesByItemIdsAndCurrency).not.toHaveBeenCalled()
      expect(mockStripeInstance.checkout.sessions.create).not.toHaveBeenCalled()
    })
  })

  describe('Inventory reservation', () => {
    it('should reserve inventory for limited editions', async () => {
      req.body = [{ id: 'item_1', quantity: 2 }]
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([['item_1', { product: createMockProduct('prod_1', 100), price: createMockPrice() }]])
      )
      mockStripeInstance.products.retrieve.mockResolvedValueOnce(createMockProduct('prod_1', 100))
      reserveInventory.mockResolvedValueOnce([
        { id: 'res_1', productId: 'prod_1', quantity: 2 },
      ])

      await handler(req, res)

      expect(reserveInventory).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            productId: 'prod_1',
            quantity: 2,
            cap: 100,
          }),
        ]),
        { expiresAt: new Date('2030-01-01T00:31:00.000Z') }
      )
    })

    it('should skip reservation for unlimited products', async () => {
      req.body = [{ id: 'item_1', quantity: 5 }]
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([['item_1', { product: createMockProduct('prod_1'), price: createMockPrice() }]])
      )
      mockStripeInstance.products.retrieve.mockResolvedValueOnce(createMockProduct('prod_1'))

      await handler(req, res)

      expect(reserveInventory).not.toHaveBeenCalled()
    })

    it('should include reservation IDs in metadata', async () => {
      req.body = [{ id: 'item_1', quantity: 1 }]
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([['item_1', { product: createMockProduct('prod_1', 100), price: createMockPrice() }]])
      )
      
      // Clear previous mocks and set new one
      mockStripeInstance.products.retrieve.mockClear()
      mockStripeInstance.products.retrieve.mockResolvedValueOnce(createMockProduct('prod_1', 100))
      
      reserveInventory.mockResolvedValueOnce([
        { id: 'res_123', productId: 'prod_1', quantity: 1 },
      ])

      await handler(req, res)

      expect(reserveInventory).toHaveBeenCalled()
      const call = mockStripeInstance.checkout.sessions.create.mock.calls[0][0]
      expect(call.metadata).toEqual({
        reservation_ids: '["res_123"]',
        currency: 'USD',
        shipping_country: 'US',
        shipping_rate_id: 'shr_test_us_paid',
        items: '[{"itemId":"item_1","quantity":1}]',
        item_count: '1',
      })
    })

    it('should select Canada free shipping for CAD subtotals at or above 300', async () => {
      req.body = {
        lineItems: [{ id: 'item_1', quantity: 1 }],
        currency: 'CAD',
        shippingCountry: 'CA',
      }
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([[
          'item_1',
          {
            product: createMockProduct('prod_1'),
            price: { ...createMockPrice('price_1', 'prod_1'), unit_amount: 30000, currency: 'CAD' },
          },
        ]])
      )
      reserveInventory.mockResolvedValueOnce([])

      await handler(req, res)

      const call = mockStripeInstance.checkout.sessions.create.mock.calls[0][0]
      expect(call.shipping_address_collection.allowed_countries).toEqual(['CA'])
      expect(call.shipping_options).toEqual([
        { shipping_rate: 'shr_test_ca_free' },
      ])
      expect(call.metadata).toEqual(
        expect.objectContaining({
          currency: 'CAD',
          shipping_country: 'CA',
          shipping_rate_id: 'shr_test_ca_free',
        })
      )
    })

    it('should select United States free shipping for USD subtotals at or above 250', async () => {
      req.body = {
        lineItems: [{ id: 'item_1', quantity: 1 }],
        currency: 'USD',
        shippingCountry: 'US',
      }
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([[
          'item_1',
          {
            product: createMockProduct('prod_1'),
            price: { ...createMockPrice('price_1', 'prod_1'), unit_amount: 25000, currency: 'USD' },
          },
        ]])
      )
      reserveInventory.mockResolvedValueOnce([])

      await handler(req, res)

      const call = mockStripeInstance.checkout.sessions.create.mock.calls[0][0]
      expect(call.shipping_options).toEqual([
        { shipping_rate: 'shr_test_us_free' },
      ])
      expect(call.metadata).toEqual(
        expect.objectContaining({
          currency: 'USD',
          shipping_country: 'US',
          shipping_rate_id: 'shr_test_us_free',
        })
      )
    })

    it('charges the rest-of-world studio shipping rate as a checkout line item', async () => {
      req.body = {
        lineItems: [{
          id: 'item_1',
          itemId: 'sidney',
          category: 'originals',
          size: '7x9',
          quantity: 1,
        }],
        currency: 'USD',
        shippingCountry: 'MH',
      }
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([[
          'item_1',
          { product: createMockProduct('prod_1'), price: createMockPrice('price_1', 'prod_1') },
        ]])
      )
      reserveInventory.mockResolvedValueOnce([])

      await handler(req, res)

      const call = mockStripeInstance.checkout.sessions.create.mock.calls[0][0]
      expect(call.line_items).toContainEqual({
        price_data: {
          currency: 'usd',
          unit_amount: 7500,
          product_data: {
            name: 'Studio shipping',
            metadata: { linghux_shipping: 'studio' },
          },
        },
        quantity: 1,
      })
      expect(call.shipping_address_collection.allowed_countries).toEqual(['MH'])
      expect(call.shipping_options).toBeUndefined()
      expect(call.metadata).toEqual(expect.objectContaining({
        studio_shipping_cents: '7500',
        studio_shipping_line_item: '1',
      }))
    })
  })

  describe('URL construction', () => {
    it('should use SITE_URL environment variable if set', async () => {
      process.env.SITE_URL = 'https://mysite.com/'
      req.body = [{ id: 'item_1', quantity: 1 }]
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([['item_1', createPriceEntry()]])
      )
      reserveInventory.mockResolvedValueOnce([])

      await handler(req, res)

      const call = mockStripeInstance.checkout.sessions.create.mock.calls[0][0]
      expect(call.success_url).toMatch(/^https:\/\/mysite\.com/)
      expect(call.cancel_url).toMatch(/^https:\/\/mysite\.com/)
    })

    it('should construct URL from request headers', async () => {
      process.env.SITE_URL = ''
      req.body = [{ id: 'item_1', quantity: 1 }]
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([['item_1', createPriceEntry()]])
      )
      reserveInventory.mockResolvedValueOnce([])

      await handler(req, res)

      const call = mockStripeInstance.checkout.sessions.create.mock.calls[0][0]
      expect(call.success_url).toMatch(/^https:\/\/example\.com/)
    })

    it('should handle x-forwarded headers', async () => {
      req.headers['x-forwarded-proto'] = 'http'
      req.headers['x-forwarded-host'] = 'forwarded.com'
      req.body = [{ id: 'item_1', quantity: 1 }]
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([['item_1', createPriceEntry()]])
      )
      reserveInventory.mockResolvedValueOnce([])

      await handler(req, res)

      const call = mockStripeInstance.checkout.sessions.create.mock.calls[0][0]
      expect(call.success_url).toMatch(/^http:\/\/forwarded\.com/)
    })
  })

  describe('Error handling', () => {
    it('should return 400 if price not found', async () => {
      req.body = [{ id: 'item_1', quantity: 1 }]
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([['item_1', { product: null, price: null }]])
      )

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(500)
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Unable to resolve Stripe USD price for cart item',
        })
      )
    })

    it('should catch and report errors from fetchPricesByItemIds', async () => {
      req.body = [{ id: 'item_1', quantity: 1 }]
      fetchPricesByItemIds.mockRejectedValueOnce(
        new Error('Stripe API error')
      )

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(500)
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Stripe API error',
        })
      )
    })

    it('should catch and report errors from reserveInventory', async () => {
      req.body = [{ id: 'item_1', quantity: 10 }]
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([['item_1', { product: createMockProduct('prod_1', 10), price: createMockPrice() }]])
      )
      
      // Clear previous mocks and set new one
      mockStripeInstance.products.retrieve.mockClear()
      mockStripeInstance.products.retrieve.mockResolvedValueOnce(createMockProduct('prod_1', 10))
      
      reserveInventory.mockRejectedValueOnce(
        new Error('Insufficient inventory for limited edition')
      )

      await handler(req, res)

      expect(res.status).toHaveBeenCalledWith(500)
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Insufficient inventory for limited edition',
        })
      )
    })

    it('should release reserved inventory when Stripe session creation fails', async () => {
      req.body = [{ id: 'item_1', quantity: 1 }]
      fetchPricesByItemIds.mockResolvedValueOnce(
        new Map([['item_1', { product: createMockProduct('prod_1', 10), price: createMockPrice() }]])
      )
      mockStripeInstance.products.retrieve.mockResolvedValueOnce(createMockProduct('prod_1', 10))
      reserveInventory.mockResolvedValueOnce([
        { id: 'res_1', productId: 'prod_1', quantity: 1 },
      ])
      mockStripeInstance.checkout.sessions.create.mockRejectedValueOnce(new Error('Stripe session failed'))

      await handler(req, res)

      expect(releaseReservations).toHaveBeenCalledWith(['res_1'])
      expect(res.status).toHaveBeenCalledWith(500)
    })
  })
})
