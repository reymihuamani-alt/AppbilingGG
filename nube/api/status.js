// GET /api/status?ids=a,b,c  →  { items: [{ id, status, output, error }] }
const { send, authorize, replicate } = require('./_lib');

module.exports = async (req, res) => {
  if (!authorize(req, res)) return;
  const ids = String((req.query && req.query.ids) || '')
    .split(',')
    .filter((id) => /^[a-z0-9]{8,64}$/i.test(id))
    .slice(0, 12);
  if (!ids.length) return send(res, 400, { error: 'Faltan ids.' });
  try {
    const items = await Promise.all(ids.map(async (id) => {
      const p = await replicate('/predictions/' + id);
      const output = Array.isArray(p.output) ? p.output[0] : p.output;
      return { id, status: p.status, output: output || null, error: p.error ? String(p.error).slice(0, 300) : null };
    }));
    send(res, 200, { items });
  } catch (e) {
    send(res, e.status && e.status < 500 ? e.status : 502, { error: e.message });
  }
};
