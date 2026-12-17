// Utilidades compartidas por las funciones de /api (los archivos que empiezan
// con "_" no se publican como funciones en Vercel).
const crypto = require('crypto');

const REPLICATE = process.env.REPLICATE_API_BASE || 'https://api.replicate.com/v1';
// resemble-ai/chatterbox-multilingual (licencia MIT, 23 idiomas incluido español)
const MODEL_VERSION = process.env.MODEL_VERSION || '9cfba4c265e685f840612be835424f8c33bdee685d7466ece7684b0d9d4c0b1c';

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

// Devuelve true si la petición trae la clave correcta; si no, responde y devuelve false.
function authorize(req, res) {
  const expected = process.env.APP_PASSWORD || '';
  if (!expected) {
    send(res, 503, { error: 'Falta configurar APP_PASSWORD en Vercel.' });
    return false;
  }
  if (!process.env.REPLICATE_API_TOKEN) {
    send(res, 503, { error: 'Falta configurar REPLICATE_API_TOKEN en Vercel.' });
    return false;
  }
  const given = String(req.headers['x-clave'] || '');
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  if (!crypto.timingSafeEqual(a, b)) {
    send(res, 401, { error: 'Clave de acceso incorrecta.' });
    return false;
  }
  return true;
}

async function replicate(path, init = {}) {
  const headers = { Authorization: `Bearer ${process.env.REPLICATE_API_TOKEN}`, ...(init.headers || {}) };
  const r = await fetch(REPLICATE + path, { ...init, headers });
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { detail: text }; }
  if (!r.ok) {
    const msg = data.detail || data.title || `Replicate respondió ${r.status}`;
    const err = new Error(r.status === 402 ? 'Tu cuenta de Replicate no tiene saldo. Agrega un método de pago en replicate.com.' : msg);
    err.status = r.status;
    throw err;
  }
  return data;
}

module.exports = { send, authorize, replicate, MODEL_VERSION };
