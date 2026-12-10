import { beforeEach, describe, expect, it, vi } from 'vitest'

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

import handler from '../shipping-quote.js'
import { getGelatoPrintFiles, quoteGelato } from '../../src/server/api/gelato.js'

describe('Shipping quote API', () => {
  let req
  let res

  beforeEach(() => {
    vi.clearAllMocks()
    quoteGelato.mockResolvedValue({
      quotes: [{
        shipmentMethods: [{
          shipmentMethodUid: 'standard',
          name: 'Standard',
          type: 'normal',
          price: 12.5,
          currency: 'USD',
          minDeliveryDays: 5,
          maxDeliveryDays: 8,
        }],
      }],
    })
    req = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: {
        lineItems: [{
          id: 'dreamLake:open-edition-prints:8x10',
          quantity: 1,
        }],
        country: 'GB',
        postalCode: 'SW1A 1AA',
        currency: 'USD',
      },
    }
    res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
      send: vi.fn(),
      setHeader: vi.fn(),
    }
  })

  it('quotes a Gelato print with the selected size UID and destination', async () => {
    await handler(req, res)

    expect(quoteGelato).toHaveBeenCalledWith(expect.objectContaining({
      orderReferenceId: expect.stringMatching(/^quote-/),
      customerReferenceId: 'linghux-cart',
      currency: 'USD',
      recipient: {
        country: 'GB',
        postCode: 'SW1A 1AA',
      },
      products: [{
        itemReferenceId: 'dreamLake:open-edition-prints:8x10',
        productUid: 'flat_200x250-mm-8x10-inch_200-gsm-80lb-uncoated_4-0_ver',
        files: [{
          type: 'default',
          url: 'https://files.example.test/dream-lake.pdf',
        }],
        quantity: 1,
      }],
    }))
    expect(getGelatoPrintFiles).toHaveBeenCalledWith('dreamLake:open-edition-prints:8x10')
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith({
      options: [{
        provider: 'gelato',
        shipmentMethodUid: 'standard',
        label: 'Gelato: Standard',
        amountCents: 1250,
        currency: 'USD',
        estimate: '5–8 days',
      }],
    })
  })

  it('requires a valid cart', async () => {
    req.body.lineItems = []

    await handler(req, res)

    expect(res.status).toHaveBeenCalledWith(400)
    expect(quoteGelato).not.toHaveBeenCalled()
  })

  it('rejects Gelato destinations outside the supported country list', async () => {
    req.body.country = 'ZZ'

    await handler(req, res)

    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      error: 'Gelato shipping is not available to this country',
      code: 'gelato_country_unavailable',
    }))
    expect(quoteGelato).not.toHaveBeenCalled()
  })

  it('returns an explicit placeholder for undecided studio shipping rates', async () => {
    req.body = {
      lineItems: [{ id: 'sidney', quantity: 1 }],
      country: 'US',
      postalCode: '80302',
      currency: 'USD',
    }

    await handler(req, res)

    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith({
      options: [{
        provider: 'studio',
        type: 'quote',
        label: 'Studio: contact for quote',
        amountCents: null,
        currency: 'USD',
        estimate: 'Quote required',
      }],
    })
    expect(quoteGelato).not.toHaveBeenCalled()
  })
})
