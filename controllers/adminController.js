// Profesores del colegio (admin) o de toda la red de colegios (coordinador).
const { supabase, supabaseAdmin } = require('../config/supabase');
const { invalidarUsuario } = require('../middleware/auth');
const { ErrorHttp } = require('../middleware/errores');
const { CLAVE_MINIMA, UUID_RE } = require('../utils/validacion');

// Colegios que administra quien pide: el coordinador, todos los de su red; el admin, solo el suyo.
// Devuelve Map(id -> nombre).
async function colegiosAdministrados(req) {
  if (!req.user.red_id) return new Map([[req.user.institucion_id, null]]);
  const { data, error } = await supabase.from('instituciones').select('id, nombre').eq('red_id', req.user.red_id);
  if (error) throw error;
  return new Map(data.map((c) => [c.id, c.nombre]));
}

// GET /admin/profesores        → profesores del colegio activo
// GET /admin/profesores?red=1  → (coordinador) profesores de todos los colegios de su red
const getProfesores = async (req, res) => {
  const colegios = await colegiosAdministrados(req);
  const ids = req.user.red_id && req.query.red === '1' ? [...colegios.keys()] : [req.user.institucion_id];
  const { data, error } = await supabase.from('profesores')
    .select('id, nombre, email, activo, rol, created_at, institucion_id')
    .in('institucion_id', ids).order('nombre');
  if (error) throw error;
  res.json(data.map((p) => ({ ...p, institucion_nombre: colegios.get(p.institucion_id) ?? null })));
};

// POST /admin/profesores { email, nombre, password, institucion_id? }
// El coordinador elige en qué colegio de su red queda el profesor; el admin, siempre en el suyo.
const registrarProfesor = async (req, res) => {
  const { email, nombre, password } = req.body;
  if (!email || !nombre || !password) throw new ErrorHttp(400, 'Faltan datos');
  if (password.length < CLAVE_MINIMA) throw new ErrorHttp(400, `La contraseña debe tener al menos ${CLAVE_MINIMA} caracteres`);

  const institucion_id = req.body.institucion_id || req.user.institucion_id;
  if (!UUID_RE.test(institucion_id) || !(await colegiosAdministrados(req)).has(institucion_id)) {
    throw new ErrorHttp(403, 'No puedes registrar profesores en ese colegio');
  }

  // 1. Usuario de acceso
  const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
    email, password, email_confirm: true,
    user_metadata: { nombre, rol: 'profesor', institucion_id },
  });
  if (authError) {
    const yaExiste = /already|registered|exists/i.test(authError.message);
    throw new ErrorHttp(400, yaExiste ? 'Ya existe una cuenta con ese correo' : authError.message);
  }

  // 2. Perfil de profesor (si falla, se borra el usuario para no dejarlo a medias)
  const { error: insertError } = await supabase.from('profesores').insert([{
    id: authData.user.id, nombre, email, activo: true, rol: 'profesor', institucion_id,
  }]);
  if (insertError) {
    await supabaseAdmin.auth.admin.deleteUser(authData.user.id);
    throw insertError;
  }
  res.json({ message: 'Profesor registrado correctamente', id: authData.user.id, institucion_id });
};

// PUT /admin/profesores/:id/toggle { activo }
const toggleActivoProfesor = async (req, res) => {
  const { id } = req.params;
  const { activo } = req.body;
  if (typeof activo !== 'boolean') throw new ErrorHttp(400, 'Estado inválido');
  if (id === req.user.id) throw new ErrorHttp(400, 'No puedes desactivar tu propia cuenta');

  const { data, error } = await supabase.from('profesores').update({ activo })
    .eq('id', id).in('institucion_id', [...(await colegiosAdministrados(req)).keys()]).select('id');
  if (error) throw error;
  if (!data.length) throw new ErrorHttp(404, 'Profesor no encontrado');
  invalidarUsuario(id); // su sesión deja de servir de inmediato
  res.json({ message: `Profesor ${activo ? 'activado' : 'desactivado'} correctamente` });
};

module.exports = { getProfesores, registrarProfesor, toggleActivoProfesor };
