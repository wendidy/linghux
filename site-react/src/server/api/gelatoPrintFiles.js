import { createHmac, timingSafeEqual } from 'node:crypto'
import { getGelatoPrintPath } from '../../data/gelatoProducts.js'

const FILE_URL_TTL_SECONDS = 24 * 60 * 60

function requireFileUrlSecret() {
  const secret = process.env.GELATO_FILE_URL_SECRET
  if (!secret) throw new Error('GELATO_FILE_URL_SECRET is not configured')
  return secret
}

function signatureFor(path, expiresAt, secret) {
  return createHmac('sha256', secret)
    .update(`${path}\n${expiresAt}`)
    .digest('hex')
}

function publicBaseUrl() {
  if (process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`
  }
  const configuredUrl = process.env.SITE_URL || (
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : ''
  )
  if (!configuredUrl) throw new Error('SITE_URL or VERCEL_URL is required for Gelato file links')
  return configuredUrl.replace(/\/$/, '')
}

export function getGelatoPrintFilePath(itemId) {
  if (typeof itemId !== 'string') return null
  const parts = itemId.split(':')
  if (parts.length !== 3 || parts[1] !== 'open-edition-prints') return null
  return getGelatoPrintPath(parts[0], parts[2])
}

export function getGelatoPrintFiles(itemId) {
  const path = getGelatoPrintFilePath(itemId)
  if (!path) {
    throw new Error(`No Gelato print file mapping is configured for ${itemId || 'this item'}`)
  }

  const secret = requireFileUrlSecret()
  const expiresAt = Math.floor(Date.now() / 1000) + FILE_URL_TTL_SECONDS
  const signature = signatureFor(path, expiresAt, secret)
  const url = new URL('/api/gelato-artwork', publicBaseUrl())
  url.searchParams.set('path', path)
  url.searchParams.set('expires', String(expiresAt))
  url.searchParams.set('signature', signature)
  if (process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_AUTOMATION_BYPASS_SECRET) {
    url.searchParams.set(
      'x-vercel-protection-bypass',
      process.env.VERCEL_AUTOMATION_BYPASS_SECRET
    )
  }
  return [{ type: 'default', url: url.toString() }]
}

export function verifyGelatoPrintFileRequest({ path, expires, signature }) {
  const secret = requireFileUrlSecret()
  const expiresAt = Number(expires)
  const now = Math.floor(Date.now() / 1000)
  if (
    !Number.isSafeInteger(expiresAt)
    || expiresAt <= now
    || expiresAt > now + FILE_URL_TTL_SECONDS
    || typeof signature !== 'string'
  ) {
    return null
  }

  if (typeof path !== 'string') return null
  const [artworkId, fileName, ...extraPathParts] = path.split('/')
  const match = fileName?.match(/^([A-Za-z0-9_-]+)-(5r|3x4|4x5|2x3)\.jpg$/)
  const sizeByRatio = { '5r': '5x7', '3x4': '12x16', '4x5': '8x10', '2x3': '12x18' }
  if (
    extraPathParts.length
    || !match
    || match[1] !== artworkId
    || getGelatoPrintPath(artworkId, sizeByRatio[match[2]]) !== path
  ) return null

  const expected = Buffer.from(signatureFor(path, expiresAt, secret), 'hex')
  const received = Buffer.from(signature, 'hex')
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    return null
  }
  return path
}
