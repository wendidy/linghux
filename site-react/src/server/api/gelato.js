const GELATO_API_BASE_URL = () => (
  process.env.GELATO_API_BASE_URL || 'https://order.gelatoapis.com/v4'
)
const QUOTE_CACHE_TTL_MS = 60 * 1000
const quoteCache = new Map()

function safeDiagnosticText(value) {
  return String(value)
    .replace(/https?:\/\/\S+/gi, '[URL]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[EMAIL]')
    .slice(0, 500)
}

function validationDetails(payload) {
  const issues = []
  const visited = new Set()
  const visit = (value, depth = 0) => {
    if (!value || typeof value !== 'object' || depth > 4 || visited.has(value) || issues.length >= 20) return
    visited.add(value)

    if (Array.isArray(value)) {
      value.forEach((entry) => visit(entry, depth + 1))
      return
    }

    const issue = {}
    for (const key of ['field', 'path', 'code', 'type', 'message', 'error']) {
      if (typeof value[key] === 'string') issue[key] = safeDiagnosticText(value[key])
    }
    if (Object.keys(issue).length) issues.push(issue)

    for (const key of ['errors', 'validationErrors', 'details', 'violations', 'issues']) {
      if (value[key] && typeof value[key] === 'object') visit(value[key], depth + 1)
    }
  }

  visit(payload?.errors)
  visit(payload?.error)
  visit(payload?.validationErrors)
  visit(payload?.details)
  visit(payload?.violations)
  visit(payload?.issues)

  return issues
}

function requireGelatoKey() {
  if (!process.env.GELATO_API_KEY) {
    throw new Error('GELATO_API_KEY is not configured')
  }
}

async function gelatoRequest(path, options = {}) {
  requireGelatoKey()
  const response = await fetch(`${GELATO_API_BASE_URL()}${path}`, {
    ...options,
    headers: {
      'X-API-KEY': process.env.GELATO_API_KEY,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  })

  const text = await response.text()
  let payload = null
  try {
    payload = text ? JSON.parse(text) : null
  } catch {
    payload = text
  }

  if (!response.ok) {
    const responseMessage = payload?.message
      || (typeof payload?.error === 'string' ? payload.error : response.statusText)
    const detail = safeDiagnosticText(responseMessage)
    const error = new Error(`Gelato request failed (${response.status}): ${detail}`)
    error.statusCode = response.status
    error.gelatoDetails = validationDetails(payload)
    throw error
  }
  return payload
}

export { getGelatoPrintFiles }

function quoteCacheKey(payload) {
  return JSON.stringify(payload)
}

export async function quoteGelato(payload) {
  if (!payload?.orderReferenceId || !payload?.customerReferenceId) {
    throw new Error('Gelato quotes require order and customer references')
  }
  if (!Array.isArray(payload.products) || payload.products.length === 0) {
    throw new Error('Gelato quotes require at least one product')
  }

  const cacheablePayload = { ...payload, allowMultipleQuotes: false }
  const key = quoteCacheKey(cacheablePayload)
  const cached = quoteCache.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.value

  const value = await gelatoRequest('/orders:quote', {
    method: 'POST',
    body: JSON.stringify(cacheablePayload),
  })
  quoteCache.set(key, { value, expiresAt: Date.now() + QUOTE_CACHE_TTL_MS })
  return value
}

export function selectGelatoShipmentMethod(quote, currency) {
  const methods = (Array.isArray(quote?.quotes) ? quote.quotes : [])
    .flatMap((entry) => Array.isArray(entry?.shipmentMethods) ? entry.shipmentMethods : [])
    .filter((method) => (
      typeof method?.price === 'number'
      && typeof method?.shipmentMethodUid === 'string'
      && String(method.currency || '').toUpperCase() === currency.toUpperCase()
    ))
  const normalMethods = methods.filter((method) => method.type === 'normal')
  const candidates = normalMethods.length ? normalMethods : methods
  return candidates.sort((a, b) => a.price - b.price)[0] || null
}

export async function createGelatoOrder(payload) {
  return gelatoRequest('/orders', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function getGelatoOrder(orderId) {
  return gelatoRequest(`/orders/${encodeURIComponent(orderId)}`, {
    method: 'GET',
  })
}
import { getGelatoPrintFiles } from './gelatoPrintFiles.js'
