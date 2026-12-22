import { Writable } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@vercel/blob', () => ({
  get: vi.fn(),
}))

import handler from '../gelato-artwork.js'
import { get } from '@vercel/blob'
import { getGelatoPrintFiles } from '../../src/server/api/gelatoPrintFiles.js'

class MockResponse extends Writable {
  constructor() {
    super()
    this.headers = {}
    this.bodyChunks = []
    this.statusCode = 200
  }

  _write(chunk, encoding, callback) {
    this.bodyChunks.push(Buffer.from(chunk))
    callback()
  }

  status(code) {
    this.statusCode = code
    return this
  }

  setHeader(name, value) {
    this.headers[name.toLowerCase()] = value
  }

  send(body) {
    this.end(body)
    return this
  }
}

describe('Gelato private artwork endpoint', () => {
  afterEach(() => {
    vi.clearAllMocks()
    vi.unstubAllEnvs()
  })

  it('authenticates the signed link and streams the matching private Blob', async () => {
    vi.stubEnv('GELATO_FILE_URL_SECRET', 'test-signing-secret')
    vi.stubEnv('SITE_URL', 'https://linghux.com')
    const [file] = getGelatoPrintFiles('dreamLake:open-edition-prints:8x10')
    const url = new URL(file.url)
    const res = new MockResponse()
    get.mockResolvedValueOnce({
      statusCode: 200,
      blob: { contentType: 'image/jpeg' },
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('private image data'))
          controller.close()
        },
      }),
    })

    await handler({ method: 'GET', query: Object.fromEntries(url.searchParams.entries()) }, res)
    await new Promise((resolve) => res.on('finish', resolve))

    expect(get).toHaveBeenCalledWith('dreamLake/dreamLake-4x5.jpg', { access: 'private' })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('image/jpeg')
    expect(Buffer.concat(res.bodyChunks).toString()).toBe('private image data')
  })

  it('rejects invalid signatures without reading from Blob', async () => {
    vi.stubEnv('GELATO_FILE_URL_SECRET', 'test-signing-secret')
    const res = new MockResponse()

    await handler({
      method: 'GET',
      query: {
        path: 'dreamLake/dreamLake-4x5.jpg',
        expires: String(Math.floor(Date.now() / 1000) + 60),
        signature: 'invalid',
      },
    }, res)

    expect(get).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(403)
  })
})
