const METADATA_VALUE_MAX_LENGTH = 500

export function setChunkedMetadataValue(metadata, key, value) {
  const chunks = []
  let chunk = ''
  for (const character of value) {
    if (chunk.length + character.length > METADATA_VALUE_MAX_LENGTH) {
      chunks.push(chunk)
      chunk = ''
    }
    chunk += character
  }
  if (chunk || chunks.length === 0) chunks.push(chunk)

  if (chunks.length === 1) {
    metadata[key] = chunks[0]
    return
  }

  chunks.forEach((valueChunk, index) => {
    metadata[`${key}_${index + 1}`] = valueChunk
  })
}

export function parseChunkedMetadataArray(metadata, key) {
  let value = metadata?.[key]
  if (typeof value !== 'string') {
    const chunks = Object.entries(metadata || {})
      .flatMap(([metadataKey, chunkValue]) => {
        const prefix = `${key}_`
        if (!metadataKey.startsWith(prefix) || typeof chunkValue !== 'string') return []
        const index = Number(metadataKey.slice(prefix.length))
        return Number.isInteger(index) && index > 0 ? [{ index, value: chunkValue }] : []
      })
      .sort((a, b) => a.index - b.index)

    if (!chunks.length || chunks.some((chunk, index) => chunk.index !== index + 1)) return []
    value = chunks.map((chunk) => chunk.value).join('')
  }

  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}
