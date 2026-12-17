// POST /api/generate
// Cuerpo: { voice?: "data:audio/wav;base64,...", fileUrl?: string, chunks: [string],
//           language: "es", exaggeration?: number, cfg?: number }
// Sube la muestra de voz a Replicate (si hace falta) y lanza una predicción por
// fragmento de texto. Responde { fileUrl, ids }.
const { send, authorize, replicate, MODEL_VERSION } = require('./_lib');

const LANGS = new Set(['ar', 'da', 'de', 'el', 'en', 'es', 'fi', 'fr', 'he', 'hi', 'it', 'ja', 'ko', 'ms', 'nl', 'no', 'pl', 'pt', 'ru', 'sv', 'sw', 'tr', 'zh']);
const MAX_CHUNKS = 12;
const MAX_CHUNK_CHARS = 300;
const clamp = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);

async function uploadVoice(dataUrl) {
  const m = /^data:(audio\/[\w.+-]+);base64,(.+)$/s.exec(dataUrl || '');
  if (!m) throw Object.assign(new Error('Muestra de voz inválida.'), { status: 400 });
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length > 3 * 1024 * 1024) throw Object.assign(new Error('La muestra de voz es demasiado grande (máx. 3 MB).'), { status: 413 });
  try {
    const fd = new FormData();
    fd.append('content', new Blob([bytes], { type: m[1] }), 'voz.wav');
    const file = await replicate('/files', { method: 'POST', body: fd });
    if (file.urls && file.urls.get) return file.urls.get;
  } catch (e) {
    if (e.status === 401 || e.status === 402) throw e;
    // Si la API de archivos falla, Replicate también acepta la muestra como data URL.
  }
  return dataUrl;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Usa POST.' });
  if (!authorize(req, res)) return;
  try {
    const b = req.body || {};
    const chunks = (Array.isArray(b.chunks) ? b.chunks : [])
      .map((c) => String(c).trim())
      .filter(Boolean);
    if (!chunks.length) return send(res, 400, { error: 'No hay texto para generar.' });
    if (chunks.length > MAX_CHUNKS) return send(res, 400, { error: `Texto demasiado largo (máx. ${MAX_CHUNKS} fragmentos).` });
    if (chunks.some((c) => c.length > MAX_CHUNK_CHARS)) return send(res, 400, { error: 'Fragmento de más de 300 caracteres.' });
    const language = LANGS.has(b.language) ? b.language : 'es';

    let fileUrl = typeof b.fileUrl === 'string' && /^https:\/\/api\.replicate\.com\//.test(b.fileUrl) ? b.fileUrl : '';
    if (!fileUrl && b.voice) fileUrl = await uploadVoice(b.voice);

    const input = {
      language,
      exaggeration: clamp(b.exaggeration, 0.25, 2, 0.5),
      cfg_weight: clamp(b.cfg, 0, 1, 0.5),
      temperature: clamp(b.temperature, 0.05, 2, 0.8),
    };
    if (fileUrl) input.reference_audio = fileUrl;

    const ids = [];
    for (const text of chunks) {
      const p = await replicate('/predictions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: MODEL_VERSION, input: { ...input, text } }),
      });
      ids.push(p.id);
    }
    // Una data URL no se devuelve: el cliente la volverá a mandar si hace falta.
    send(res, 200, { fileUrl: fileUrl.startsWith('https://') ? fileUrl : '', ids });
  } catch (e) {
    send(res, e.status && e.status < 500 ? e.status : 502, { error: e.message });
  }
};
