// Error con código HTTP cuyo mensaje SÍ puede ver el usuario.
class ErrorHttp extends Error {
  constructor(status, mensaje, extra = {}) {
    super(mensaje);
    this.status = status;
    this.extra = extra;
  }
}

const esProduccion = () => process.env.NODE_ENV === 'production' || !!process.env.RENDER;

// En producción ningún error 5xx revela detalles internos (tablas, columnas, rutas).
// El detalle queda en el log, con el mismo requestId que recibe el usuario.
const ocultarErroresInternos = (req, res, next) => {
  const jsonOriginal = res.json.bind(res);
  res.json = (data) => {
    res.setHeader('Cache-Control', 'no-store');
    if (res.statusCode >= 500 && esProduccion() && data?.error) {
      console.error(`❌ [${req.requestId}] ${req.method} ${req.path}:`, data.error);
      return jsonOriginal({ error: 'Error interno del servidor', requestId: req.requestId });
    }
    return jsonOriginal(data);
  };
  next();
};

const rutaNoEncontrada = (req, res) => res.status(404).json({ error: 'Ruta no encontrada' });

// Express 5 envía aquí los errores de los controladores async sin necesidad de try/catch.
// eslint-disable-next-line no-unused-vars
const manejadorDeErrores = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof ErrorHttp) {
    return res.status(err.status).json({ error: err.message, ...err.extra });
  }
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'El envío es demasiado grande' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido' });
  if (err.message === 'No permitido por CORS') return res.status(403).json({ error: err.message });

  if (!esProduccion()) console.error(err.stack);
  return res.status(500).json({ error: err.message || 'Error interno del servidor' });
};

module.exports = { ErrorHttp, ocultarErroresInternos, rutaNoEncontrada, manejadorDeErrores };
