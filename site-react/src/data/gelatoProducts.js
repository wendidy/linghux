export const GELATO_OPEN_EDITION_SIZES = [
  '5x7',
  '8x10',
  '12x16',
  '12x18',
  '16x20',
  '24x36',
]

const gelatoProductUidBySize = new Map([
  [
    '5x7',
    'flat_130x180-mm-5r_200-gsm-80lb-uncoated_4-0_ver',
  ],
  [
    '8x10',
    'flat_200x250-mm-8x10-inch_200-gsm-80lb-uncoated_4-0_ver',
  ],
  [
    '12x16',
    'flat_300x400-mm-12x16-inch_200-gsm-80lb-uncoated_4-0_ver',
  ],
  [
    '12x18',
    'flat_300x450-mm-12x18-inch_200-gsm-80lb-uncoated_4-0_ver',
  ],
  [
    '16x20',
    'flat_400x500-mm-16x20-inch_200-gsm-80lb-uncoated_4-0_ver',
  ],
  [
    '24x36',
    'flat_600x900-mm-24x36-inch_200-gsm-80lb-uncoated_4-0_ver',
  ],
])

const gelatoPrintRatioBySize = new Map([
  ['5x7', '5r'],
  ['8x10', '4x5'],
  ['12x16', '3x4'],
  ['12x18', '2x3'],
  ['16x20', '4x5'],
  ['24x36', '2x3'],
])

export function getGelatoVariantForSize(size) {
  if (!gelatoProductUidBySize.has(size)) return null
  return {
    size,
    productUid: gelatoProductUidBySize.get(size),
  }
}

export function getGelatoPrintRatioForSize(size) {
  return gelatoPrintRatioBySize.get(size) || null
}

export function getGelatoPrintPath(artworkId, size) {
  if (typeof artworkId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(artworkId)) {
    return null
  }
  const ratio = getGelatoPrintRatioForSize(size)
  if (!ratio) return null
  return `${artworkId}/${artworkId}-${ratio}.jpg`
}
