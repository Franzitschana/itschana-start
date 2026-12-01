const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const media = new Map([
  ['video', 'mein-leben-leb-ich-selber.mp4'],
  ['portraet', 'mein-leben-portraet.webp'],
]);

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).end();
  }

  const pathname = media.get(req.query.datei);
  if (!pathname) return res.status(404).end();

  try {
    const { head } = await import('@vercel/blob');
    const blob = await head(pathname);
    const headers = { Authorization: `Bearer ${process.env.BLOB_READ_WRITE_TOKEN}` };
    if (req.headers.range) headers.Range = req.headers.range;
    const upstream = await fetch(blob.url, { method: req.method, headers, redirect: 'error' });
    if (!upstream.ok && upstream.status !== 416) {
      await upstream.body?.cancel();
      return res.status(upstream.status === 404 ? 404 : 502).end();
    }

    res.status(upstream.status);
    res.setHeader('Cache-Control', 'public, max-age=300');
    for (const name of ['accept-ranges', 'content-length', 'content-range', 'content-type']) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    if (!upstream.body) return res.end();
    await pipeline(Readable.fromWeb(upstream.body), res);
  } catch (error) {
    if (error.name === 'BlobNotFoundError') return res.status(404).end();
    console.error('MusikWelt Medien:', error.message);
    if (!res.headersSent && !res.destroyed) res.status(502).end();
  }
};
