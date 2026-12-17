// GET /api/audio?url=https://replicate.delivery/...
// Reenvía el audio generado (Replicate no permite leerlo directo desde el navegador
// para unir fragmentos). Solo acepta URLs de replicate.delivery.
const { send, authorize } = require('./_lib');

module.exports = async (req, res) => {
  if (!authorize(req, res)) return;
  let url;
  try {
    url = new URL(String((req.query && req.query.url) || ''));
  } catch {
    return send(res, 400, { error: 'URL inválida.' });
  }
  if (url.protocol !== 'https:' || !(url.hostname === 'replicate.delivery' || url.hostname.endsWith('.replicate.delivery'))) {
    return send(res, 400, { error: 'URL no permitida.' });
  }
  const r = await fetch(url);
  if (!r.ok) return send(res, 502, { error: `No se pudo descargar el audio (${r.status}).` });
  const buf = Buffer.from(await r.arrayBuffer());
  res.statusCode = 200;
  res.setHeader('Content-Type', r.headers.get('content-type') || 'audio/wav');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.end(buf);
};
