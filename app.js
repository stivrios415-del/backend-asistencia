// Construye la aplicación Express (sin abrir el puerto, para poder probarla).
const express = require('express');
const path = require('path');
const seguridad = require('./middleware/seguridad');
const limites = require('./middleware/limites');
const { ocultarErroresInternos, rutaNoEncontrada, manejadorDeErrores } = require('./middleware/errores');

// Caché en memoria de respuestas (panel)
function crearCache() {
  const datos = new Map();
  setInterval(() => {
    const ahora = Date.now();
    for (const [k, v] of datos) if (ahora > v.expira) datos.delete(k);
  }, 5 * 60 * 1000).unref();
  return {
    get: (k) => { const v = datos.get(k); return v && Date.now() <= v.expira ? v.valor : null; },
    set: (k, valor, seg = 30) => datos.set(k, { valor, expira: Date.now() + seg * 1000 }),
    del: (prefijo) => { for (const k of datos.keys()) if (k.startsWith(prefijo)) datos.delete(k); },
  };
}

function crearApp() {
  const app = express();
  app.set('trust proxy', 1);      // Render pone un proxy delante: así req.ip es la IP real
  app.disable('x-powered-by');
  app.locals.cache = crearCache();

  // ── 1. Seguridad y trazabilidad ──
  app.use(seguridad.idDePeticion, seguridad.cabeceras, seguridad.corsConfigurado, seguridad.registrarPeticion);
  app.use(limites.limiteGlobalIp, ocultarErroresInternos);

  // ── 2. Página pública de restablecer contraseña ──
  const csp = seguridad.cspDeLaPagina(process.env.SUPABASE_URL);
  app.use(express.static(path.join(__dirname, 'public'), {
    setHeaders: (res) => res.setHeader('Content-Security-Policy', csp),
  }));

  // ── 3. Lectura del body (las excusas traen una foto en base64) ──
  app.use('/api/excusas', express.json({ limit: '8mb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use(seguridad.limpiarBody);

  // ── 4. Rutas ──
  const { limiteNormal, limitePublico, limiteExportar, limiteMaster } = limites;
  app.get('/api/health', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));

  // Acceso y colegios
  app.use('/api/auth-padre',             limitePublico,  require('./routes/authPadre'));
  app.use('/api/instituciones',          limitePublico, limiteMaster, require('./routes/instituciones'));
  app.use('/api/red',                    limitePublico,  require('./routes/red'));
  app.use('/api/master-admin',           limiteMaster, limiteNormal, require('./routes/masterAdmin'));

  // Colegio: profesores y administración
  app.use('/api/estudiantes',            limiteNormal,   require('./routes/estudiantes'));
  app.use('/api/estudiante-fotos',       limiteNormal,   require('./routes/estudianteFotos'));
  app.use('/api/asistencia',             limiteNormal,   require('./routes/asistencia'));
  app.use('/api/admin',                  limiteNormal,   require('./routes/admin'));
  app.use('/api/materias',               limiteNormal,   require('./routes/materias'));
  app.use('/api/excusas',                limiteNormal,   require('./routes/excusas'));
  app.use('/api/promocion',              limiteNormal,   require('./routes/promocion'));
  app.use('/api/reportes-pdf',           limiteExportar, require('./routes/reportesPdf'));

  // Padres y profesores independientes
  app.use('/api/padres',                 limiteNormal,   require('./routes/padres'));
  app.use('/api/profesor-independiente', limiteNormal,   require('./routes/profesorIndependiente'));

  // ── 5. Errores (siempre al final) ──
  app.use(rutaNoEncontrada);
  app.use(manejadorDeErrores);
  return app;
}

module.exports = { crearApp };
