// GET /api/check  →  { ok: true } si la clave es correcta y el servidor está configurado.
const { send, authorize } = require('./_lib');

module.exports = async (req, res) => {
  if (!authorize(req, res)) return;
  send(res, 200, { ok: true });
};
