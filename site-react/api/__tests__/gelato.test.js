import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createGelatoOrder,
  getGelatoPrintFiles,
  quoteGelato,
  selectGelatoShipmentMethod,
} from '../../src/server/api/gelato.js'
import { verifyGelatoPrintFileRequest } from '../../src/server/api/gelatoPrintFiles.js'
import { getGelatoPrintPath } from '../../src/data/gelatoProducts.js'

describe('Gelato API helpers', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('creates a signed URL for the private Blob file matching the print ratio', () => {
    vi.stubEnv('GELATO_FILE_URL_SECRET', 'test-signing-secret')
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('VERCEL_URL', 'linghux-git-preview.vercel.app')

    const [file] = getGelatoPrintFiles('dreamLake:open-edition-prints:8x10')
    const url = new URL(file.url)
    const request = Object.fromEntries(url.searchParams.entries())

    expect(file.type).toBe('default')
    expect(url.origin).toBe('https://linghux-git-preview.vercel.app')
    expect(url.pathname).toBe('/api/gelato-artwork')
    expect(verifyGelatoPrintFileRequest(request)).toBe('dreamLake/dreamLake-4x5.jpg')
  })

  it('selects the private Blob file by artwork and supported ratio', () => {
    vi.stubEnv('GELATO_FILE_URL_SECRET', 'test-signing-secret')
    vi.stubEnv('SITE_URL', 'https://linghux.com')
    const expectedPaths = {
      '5x7': 'dreamLake/dreamLake-5r.jpg',
      '8x10': 'dreamLake/dreamLake-4x5.jpg',
      '12x16': 'dreamLake/dreamLake-3x4.jpg',
      '16x20': 'dreamLake/dreamLake-4x5.jpg',
      '12x18': 'dreamLake/dreamLake-2x3.jpg',
      '24x36': 'dreamLake/dreamLake-2x3.jpg',
    }

    for (const [size, expectedPath] of Object.entries(expectedPaths)) {
      const [file] = getGelatoPrintFiles(`dreamLake:open-edition-prints:${size}`)
      expect(verifyGelatoPrintFileRequest(
        Object.fromEntries(new URL(file.url).searchParams.entries())
      )).toBe(expectedPath)
    }

    const [file] = getGelatoPrintFiles('waldenPonds:open-edition-prints:8x10')
    expect(verifyGelatoPrintFileRequest(
      Object.fromEntries(new URL(file.url).searchParams.entries())
    )).toBe('waldenPonds/waldenPonds-4x5.jpg')
  })

  it('rejects sizes with no print file ratio mapping', () => {
    vi.stubEnv('GELATO_FILE_URL_SECRET', 'test-signing-secret')

    expect(getGelatoPrintPath('dreamLake', 'invalid-size')).toBeNull()
    expect(() => getGelatoPrintFiles('dreamLake:open-edition-prints:invalid-size'))
      .toThrow('No Gelato print file mapping is configured')
  })

  it('rejects invalid signatures and expired signed file links', () => {
    vi.stubEnv('GELATO_FILE_URL_SECRET', 'test-signing-secret')
    vi.stubEnv('SITE_URL', 'https://linghux.com')
    const [file] = getGelatoPrintFiles('dreamLake:open-edition-prints:8x10')
    const request = Object.fromEntries(new URL(file.url).searchParams.entries())

    expect(verifyGelatoPrintFileRequest({ ...request, signature: 'invalid' })).toBeNull()
    expect(verifyGelatoPrintFileRequest({
      ...request,
      expires: String(Math.floor(Date.now() / 1000) - 1),
    })).toBeNull()
  })

  it('requires a file signing secret', () => {
    vi.stubEnv('GELATO_FILE_URL_SECRET', '')

    expect(() => getGelatoPrintFiles('dreamLake:open-edition-prints:8x10'))
      .toThrow('GELATO_FILE_URL_SECRET is not configured')
  })

  it('uses the Vercel site URL for production file links', () => {
    vi.stubEnv('GELATO_FILE_URL_SECRET', 'test-signing-secret')
    vi.stubEnv('SITE_URL', 'https://linghux.com/')

    const [file] = getGelatoPrintFiles('dreamLake:open-edition-prints:8x10')

    expect(new URL(file.url).origin).toBe('https://linghux.com')
  })

  it('adds Vercel automation bypass to private file links in protected Preview', () => {
    vi.stubEnv('GELATO_FILE_URL_SECRET', 'test-signing-secret')
    vi.stubEnv('VERCEL_ENV', 'preview')
    vi.stubEnv('VERCEL_URL', 'linghux-preview.vercel.app')
    vi.stubEnv('VERCEL_AUTOMATION_BYPASS_SECRET', 'automation-test-secret')

    const [file] = getGelatoPrintFiles('dreamLake:open-edition-prints:8x10')

    expect(new URL(file.url).searchParams.get('x-vercel-protection-bypass'))
      .toBe('automation-test-secret')
  })

  it('keeps secure file path restricted to known ratio files', () => {
    vi.stubEnv('GELATO_FILE_URL_SECRET', 'test-signing-secret')
    const expires = String(Math.floor(Date.now() / 1000) + 60)

    expect(verifyGelatoPrintFileRequest({
      path: 'dreamLake/other-file.jpg',
      expires,
      signature: 'x'.repeat(64),
    })).toBeNull()
    expect(verifyGelatoPrintFileRequest({
      path: '../private/dreamLake.jpg',
      expires,
      signature: 'x'.repeat(64),
    })).toBeNull()
  })

  it('still returns URLs with the Gelato file schema', () => {
    vi.stubEnv('GELATO_FILE_URL_SECRET', 'test-signing-secret')
    vi.stubEnv('SITE_URL', 'https://linghux.com')

    expect(getGelatoPrintFiles('dreamLake:open-edition-prints:8x10')[0]).toEqual(expect.objectContaining({
      type: 'default',
      url: expect.stringContaining('https://linghux.com/api/gelato-artwork?'),
    }))
  })

  it('selects the least expensive normal shipment method in the requested currency', () => {
    const quote = {
      quotes: [{
        shipmentMethods: [
          { shipmentMethodUid: 'express', type: 'normal', price: 20, currency: 'USD' },
          { shipmentMethodUid: 'standard', type: 'normal', price: 8, currency: 'USD' },
          { shipmentMethodUid: 'canada', type: 'normal', price: 5, currency: 'CAD' },
        ],
      }],
    }

    expect(selectGelatoShipmentMethod(quote, 'USD').shipmentMethodUid).toBe('standard')
    expect(selectGelatoShipmentMethod(quote, 'EUR')).toBeNull()
  })

  it('posts the documented quote request to Gelato v4', async () => {
    vi.stubEnv('GELATO_API_KEY', 'test-key')
    vi.stubEnv('GELATO_API_BASE_URL', 'https://gelato.example.test/v4')
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify({ quotes: [] }),
    })
    vi.stubGlobal('fetch', fetchMock)
    const payload = {
      orderReferenceId: `quote-${randomUUID()}`,
      customerReferenceId: 'linghux-test',
      currency: 'USD',
      recipient: { country: 'US', postCode: '80302' },
      products: [{
        itemReferenceId: 'dreamLake:open-edition-prints:8x10',
        productUid: 'gelato-size-uid',
        files: [{ type: 'default', url: 'https://files.example.test/print.pdf' }],
        quantity: 1,
      }],
    }

    await quoteGelato(payload)

    expect(fetchMock).toHaveBeenCalledWith(
      'https://gelato.example.test/v4/orders:quote',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'X-API-KEY': 'test-key' }),
        body: JSON.stringify({ ...payload, allowMultipleQuotes: false }),
      })
    )
  })

  it('preserves sanitized field validation details from Gelato errors', async () => {
    vi.stubEnv('GELATO_API_KEY', 'test-key')
    vi.stubEnv('GELATO_API_BASE_URL', 'https://gelato.example.test/v4')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      statusText: 'Bad Request',
      text: async () => JSON.stringify({
        message: 'There are errors in submitted data',
        errors: [{
          field: 'shippingAddress.postCode',
          code: 'invalid',
          message: 'Invalid address for buyer@example.test. See https://example.test/debug?token=secret',
          submittedValue: '80302',
        }],
      }),
    }))

    await expect(createGelatoOrder({ orderReferenceId: 'cs_test_order' }))
      .rejects.toMatchObject({
        message: 'Gelato request failed (400): There are errors in submitted data',
        statusCode: 400,
        gelatoDetails: [{
          field: 'shippingAddress.postCode',
          code: 'invalid',
          message: 'Invalid address for [EMAIL]. See [URL]',
        }],
      })
  })
})
