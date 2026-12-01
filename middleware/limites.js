// Límite de peticiones en memoria (una sola instancia en Render).
//
// - Con sesión, se cuenta por TOKEN: todo un colegio sale a internet con la misma IP y, si se
//   contara por IP, los profesores se bloquearían entre ellos a la hora de pasar lista.
// - Sin sesión, se cuenta por IP.
// - Cada límite tiene su propio contador y NO depende de la ruta: antes, cambiar la cédula en
//   /publico/:cedula reiniciaba la cuenta y permitía recorrer todas las cédulas.
const crypto = require('crypto');

const contadores = new Map();

const huella = (texto) => crypto.createHash('sha256').update(texto).digest('hex').slice(0, 24);

function sumar(clave, ventanaMs) {
  const ahora = Date.now();
  let r = contadores.get(clave);
  if (!r || ahora > r.reinicia) { r = { total: 0, reinicia: ahora + ventanaMs }; contadores.set(clave, r); }
  r.total++;
  return r;
}

function rechazar(res, r) {
  const segundos = Math.max(1, Math.ceil((r.reinicia - Date.now()) / 1000));
  res.setHeader('Retry-After', segundos);
  return res.status(429).json({ error: 'Demasiadas peticiones. Intenta en un momento.', reintentarEn: `${segundos} segundos` });
}

const limite = (nombre, max, ventanaMs = 60000, { porIp = false } = {}) => (req, res, next) => {
  const token = !porIp && req.headers.authorization;
  const quien = token ? `t:${huella(token)}` : `ip:${req.ip}`;
  const r = sumar(`${nombre}|${quien}`, ventanaMs);
  return r.total > max ? rechazar(res, r) : next();
};

// Cuenta solo los intentos FALLIDOS (401) por IP. Para códigos secretos.
const limiteDeFallos = (nombre, max, ventanaMs) => (req, res, next) => {
  const clave = `${nombre}|ip:${req.ip}`;
  const r = contadores.get(clave);
  if (r && Date.now() <= r.reinicia && r.total >= max) return rechazar(res, r);
  res.on('finish', () => { if (res.statusCode === 401) sumar(clave, ventanaMs); });
  return next();
};

setInterval(() => {
  const ahora = Date.now();
  for (const [k, r] of contadores) if (ahora > r.reinicia) contadores.delete(k);
}, 5 * 60 * 1000).unref();

const MINUTO = 60 * 1000;
module.exports = {
  limite, limiteDeFallos,
  limiteGlobalIp: limite('global', 3000, MINUTO, { porIp: true }),
  limiteNormal: limite('normal', 300),
  limitePublico: limite('publico', 120),
  limiteRegistro: limite('registro', 10, 10 * MINUTO, { porIp: true }),
  limiteVincular: limite('vincular', 15, 10 * MINUTO),
  limiteExportar: limite('exportar', 20),
  limiteCredencial: limite('credencial', 60, MINUTO, { porIp: true }),
  limiteMaster: limiteDeFallos('master', 8, 15 * MINUTO),
};
