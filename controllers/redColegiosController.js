// El coordinador de una red (colegios rurales) agrega y edita sus colegios, con su logo.
const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const { ErrorHttp } = require('../middleware/errores');
const { UUID_RE, tipoDeImagen } = require('../utils/validacion');
const { normalizarTexto } = require('../utils/texto');
const { invalidarUsuario, olvidarColegio } = require('../middleware/auth');

const MAX_COLEGIOS_POR_RED = 5;
const BUCKET_LOGOS = 'logos';
const MAX_LOGO = 1024 * 1024; // la web lo reduce antes de enviarlo
const COLOR_RE = /^#[0-9a-f]{6}$/i;

const colegiosDeLaRed = async (redId) => {
  const { data, error } = await supabase.from('instituciones').select('id, logo_url').eq('red_id', redId);
  if (error) throw error;
  return data;
};

async function exigirColegioDeMiRed(req, id) {
  if (!UUID_RE.test(id || '')) throw new ErrorHttp(400, 'Colegio inválido');
  const { data } = await supabase.from('instituciones').select('id, nombre, codigo, red_id, logo_url').eq('id', id).maybeSingle();
  if (!data || data.red_id !== req.user.red_id) throw new ErrorHttp(404, 'Colegio no encontrado');
  return data;
}

// Código con el que los profesores eligen el colegio al iniciar sesión: letras del nombre + 3 al azar
async function codigoUnico(nombre) {
  const base = normalizarTexto(nombre).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'COLE';
  for (let i = 0; i < 8; i++) {
    const codigo = base + crypto.randomBytes(3).toString('base64').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 3).padEnd(3, '7');
    const { data } = await supabase.from('instituciones').select('id').eq('codigo', codigo).maybeSingle();
    if (!data) return codigo;
  }
  throw new ErrorHttp(500, 'No se pudo generar un código para el colegio, intenta de nuevo');
}

function datosDelForm(body, { nuevo }) {
  const datos = {};
  if (nuevo || body.nombre !== undefined) {
    const nombre = String(body.nombre || '').trim();
    if (nombre.length < 3 || nombre.length > 120) throw new ErrorHttp(400, 'Escribe el nombre del colegio (3 a 120 letras)');
    datos.nombre = nombre;
  }
  for (const campo of ['color_primario', 'color_secundario']) {
    if (body[campo] !== undefined) {
      if (!COLOR_RE.test(body[campo])) throw new ErrorHttp(400, 'Color inválido');
      datos[campo] = body[campo];
    }
  }
  for (const campo of ['es_rural', 'requiere_evidencia']) {
    if (body[campo] !== undefined) datos[campo] = body[campo] === true || body[campo] === 'true';
  }
  return datos;
}

// POST /api/red/colegios { nombre, es_rural?, requiere_evidencia?, color_primario? }
const crearColegio = async (req, res) => {
  const actuales = await colegiosDeLaRed(req.user.red_id);
  if (actuales.length >= MAX_COLEGIOS_POR_RED) {
    throw new ErrorHttp(400, `Tu red ya tiene el máximo de ${MAX_COLEGIOS_POR_RED} colegios`);
  }
  const datos = datosDelForm(req.body, { nuevo: true });
  const { data, error } = await supabase.from('instituciones').insert([{
    color_primario: '#143C65', color_secundario: '#256D5B', es_rural: true, requiere_evidencia: true,
    ...datos,
    codigo: await codigoUnico(datos.nombre), red_id: req.user.red_id, plan: 'basico', activa: true,
  }]).select('id, nombre, codigo, logo_url, color_primario, color_secundario, es_rural, requiere_evidencia').single();
  if (error) throw error;
  console.log(`🏫 Colegio ${data.id} creado en la red ${req.user.red_id}`);
  res.status(201).json({ ...data, maximo: MAX_COLEGIOS_POR_RED });
};

// PUT /api/red/colegios/:id { nombre?, es_rural?, requiere_evidencia?, colores? }
const editarColegio = async (req, res) => {
  const colegio = await exigirColegioDeMiRed(req, req.params.id);
  const datos = datosDelForm(req.body, { nuevo: false });
  if (!Object.keys(datos).length) throw new ErrorHttp(400, 'No hay cambios para guardar');
  const { data, error } = await supabase.from('instituciones').update(datos).eq('id', colegio.id)
    .select('id, nombre, codigo, logo_url, color_primario, color_secundario, es_rural, requiere_evidencia').single();
  if (error) throw error;
  res.json(data);
};

async function subirAlBucket(ruta, buffer, mime) {
  const subir = () => supabase.storage.from(BUCKET_LOGOS).upload(ruta, buffer, { contentType: mime, cacheControl: '31536000' });
  let { error } = await subir();
  if (error && /bucket not found/i.test(error.message)) {
    // Primera vez: se crea el bucket. Es público porque el logo se ve antes de iniciar sesión.
    await supabase.storage.createBucket(BUCKET_LOGOS, { public: true, fileSizeLimit: MAX_LOGO, allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp'] });
    ({ error } = await subir());
  }
  if (error) throw error;
}

// POST /api/red/colegios/:id/logo   (multipart, campo "logo": PNG, JPG o WEBP de hasta 1 MB)
const subirLogo = async (req, res) => {
  const colegio = await exigirColegioDeMiRed(req, req.params.id);
  const tipo = tipoDeImagen(req.file?.buffer);
  if (!tipo || tipo.ext === 'heic') throw new ErrorHttp(400, 'El logo debe ser una imagen PNG, JPG o WEBP');

  const ruta = `${colegio.id}/${crypto.randomUUID()}.${tipo.ext}`;
  await subirAlBucket(ruta, req.file.buffer, tipo.mime);
  const { data: pub } = supabase.storage.from(BUCKET_LOGOS).getPublicUrl(ruta);
  const { error } = await supabase.from('instituciones').update({ logo_url: pub.publicUrl }).eq('id', colegio.id);
  if (error) {
    await supabase.storage.from(BUCKET_LOGOS).remove([ruta]);
    throw error;
  }
  // Borra el logo anterior si estaba en nuestro bucket
  const marca = `/${BUCKET_LOGOS}/`;
  if (colegio.logo_url?.includes(marca)) {
    await supabase.storage.from(BUCKET_LOGOS).remove([decodeURIComponent(colegio.logo_url.split(marca)[1])]).catch(() => {});
  }
  res.json({ success: true, logo_url: pub.publicUrl });
};

// Para confirmar se escribe el nombre exacto (sin importar mayúsculas ni espacios de más)
const mismoNombre = (a, b) => String(a ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
  === String(b ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

// DELETE /api/red/colegios/:id { confirmacion: "<nombre exacto del colegio>" }
// NO borra datos: el colegio sale de la red, su código deja de funcionar y sus profesores
// quedan desactivados. La asistencia, los alumnos y las excusas se conservan.
// Para recuperarlo ver README ("Recuperar un colegio eliminado").
const eliminarColegio = async (req, res) => {
  const colegio = await exigirColegioDeMiRed(req, req.params.id);
  if (!mismoNombre(req.body.confirmacion, colegio.nombre)) {
    throw new ErrorHttp(400, 'Para eliminar, escribe el nombre exacto del colegio');
  }

  const { data: profesores, error: e1 } = await supabase.from('profesores')
    .update({ activo: false }).eq('institucion_id', colegio.id).select('id');
  if (e1) throw e1;
  const { error: e2 } = await supabase.from('instituciones')
    .update({ activa: false, red_id: null }).eq('id', colegio.id).eq('red_id', req.user.red_id);
  if (e2) throw e2;

  profesores.forEach((p) => invalidarUsuario(p.id)); // su sesión deja de servir de inmediato
  olvidarColegio(colegio.id);
  console.warn(`🗑️ Colegio ${colegio.id} (código ${colegio.codigo}) eliminado de la red ${req.user.red_id} por ${req.user.id}; ${profesores.length} profesores desactivados`);
  res.json({ success: true, profesoresDesactivados: profesores.length });
};

module.exports = { crearColegio, editarColegio, subirLogo, eliminarColegio, MAX_COLEGIOS_POR_RED, MAX_LOGO };
