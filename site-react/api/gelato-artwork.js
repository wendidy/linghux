import { Readable } from 'node:stream'
import { get } from '@vercel/blob'
import { verifyGelatoPrintFileRequest } from '../src/server/api/gelatoPrintFiles.js'
import { withApiSecurity } from '../src/server/api/security.js'

async function gelatoArtworkHandler(req, res) {
  if (!process.env.GELATO_FILE_URL_SECRET) {
    res.status(500).send('GELATO_FILE_URL_SECRET is not configured')
    return
  }

  const path = verifyGelatoPrintFileRequest({
    path: req.query?.path,
    expires: req.query?.expires,
    signature: req.query?.signature,
  })
  if (!path) {
    res.status(403).send('Invalid or expired file link')
    return
  }

  try {
    const blob = await get(path, { access: 'private' })
    if (!blob || blob.statusCode !== 200) {
      res.status(404).send('Print file not found')
      return
    }

    res.status(200)
    res.setHeader('Content-Type', blob.blob.contentType || 'image/jpeg')
    res.setHeader('Content-Disposition', 'inline')
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    Readable.fromWeb(blob.stream).pipe(res)
  } catch (error) {
    console.error('Gelato print-file retrieval failed:', error.message)
    res.status(500).send('Unable to retrieve print file')
  }
}

export default withApiSecurity(gelatoArtworkHandler, {
  methods: ['GET'],
  requireJson: false,
  checkOrigin: false,
  rateLimit: { key: 'gelato-artwork', max: 120 },
})
