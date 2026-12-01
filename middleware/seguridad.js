const crypto = require('crypto');
const cors = require('cors');

// ── Identificador por petición (para seguir un error en los logs) ──
const idDePeticion = (req, res, next) => {
  req.requestId = crypto.randomUUID();
  res.setHeader('X-Request-ID', req.requestId);
  next();
};

// ── Cabeceras HTTP ──
const cabeceras = (req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  next();
};

// La página de restablecer contraseña (public/index.html) necesita su script y llamar a Supabase.
// Con la CSP general quedaba bloqueada.
function cspDeLaPagina(supabaseUrl) {
  return [
    "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:",
    `connect-src ${new URL(supabaseUrl).origin}`, "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  ].join('; ');
}

// ── CORS: los orígenes web se comparan de forma EXACTA ──
const origenesWeb = [
  'https://backend-asistencia-nhny.onrender.com',
  'https://kairos-six-omega.vercel.app',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  ...String(process.env.CORS_ORIGENES || '').split(',').map((o) => o.trim()).filter(Boolean),
];
const esquemasApp = ['exp://', 'kairos://'];

const corsConfigurado = cors({
  origin: (origin, callback) => {
    // La app nativa no manda Origin
    if (!origin || origenesWeb.includes(origin) || esquemasApp.some((e) => origin.startsWith(e))) {
      return callback(null, true);
    }
    console.warn(`🚨 CORS bloqueado: ${origin}`);
    return callback(new Error('No permitido por CORS'));
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-ID', 'X-Institucion-Id'],
  exposedHeaders: ['X-Request-ID'],
  maxAge: 86400,
});

// ── Limpieza de textos del body ──
// Quita < y > y recorta. Las contraseñas y las fotos NO se tocan: recortarlas a 500
// caracteres dañaba las fotos de excusas, y quitar símbolos cambiaba la contraseña elegida.
const SIN_TOCAR = new Set(['password', 'foto_base64', 'expo_push_token']);

const limpiarTexto = (t) => t.replace(/[<>]/g, '').trim().slice(0, 500);

function limpiar(valor, clave) {
  if (typeof valor === 'string') return SIN_TOCAR.has(clave) ? valor : limpiarTexto(valor);
  if (Array.isArray(valor)) return valor.map((v) => limpiar(v, clave));
  if (valor && typeof valor === 'object') {
    return Object.fromEntries(
      Object.entries(valor)
        .filter(([k]) => !['__proto__', 'constructor', 'prototype'].includes(k))
        .map(([k, v]) => [k, limpiar(v, k)]),
    );
  }
  return valor;
}

const limpiarBody = (req, res, next) => {
  req.body = req.body && typeof req.body === 'object' ? limpiar(req.body) : {};
  next();
};

// ── Compara secretos en tiempo constante ──
function secretoIgual(a, b) {
  const h = (v) => crypto.createHash('sha256').update(String(v ?? '')).digest();
  return !!b && crypto.timingSafeEqual(h(a), h(b));
}

// ── Log sin datos personales: las cédulas y los parámetros no se guardan ──
const anonimizarRuta = (ruta) => ruta.split('?')[0].replace(/\/\d{5,}(?=\/|$)/g, '/:num');

const registrarPeticion = (req, res, next) => {
  const inicio = Date.now();
  res.on('finish', () => {
    const s = res.statusCode;
    console.log(`${s >= 500 ? '❌' : s >= 400 ? '⚠️' : '📢'} ${req.method} ${anonimizarRuta(req.originalUrl)} ${s} ${Date.now() - inicio}ms ID:${req.requestId}`);
  });
  next();
};

module.exports = {
  idDePeticion, cabeceras, cspDeLaPagina, corsConfigurado, limpiarBody, limpiar,
  secretoIgual, registrarPeticion, anonimizarRuta,
};
