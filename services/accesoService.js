// Reglas de "quién puede ver o tocar qué". El backend usa service_role (se salta RLS),
// así que TODA comprobación de permisos sobre datos concretos vive aquí.
const { supabase } = require('../config/supabase');
const { ErrorHttp } = require('../middleware/errores');
const { UUID_RE } = require('../utils/validacion');

const esAdmin = (req) => req.user.rol === 'admin';

// Para mantener el formato que usa evidenciasController: { materia } o { status, mensaje }
async function materiaAccesible(req, materiaId) {
  if (!UUID_RE.test(materiaId || '')) return { status: 400, mensaje: 'Clase inválida' };
  const { data: m, error } = await supabase.from('materias')
    .select('id, nombre, grado, seccion, carrera, profesor_id, institucion_id, profesores:profesor_id(nombre, email)')
    .eq('id', materiaId).maybeSingle();
  if (error) throw error;
  if (!m) return { status: 404, mensaje: 'La clase no existe' };
  if (m.institucion_id !== req.user.institucion_id) {
    return { status: 403, mensaje: 'Esta clase pertenece a otra institución' };
  }
  if (!esAdmin(req) && m.profesor_id !== req.user.id) {
    return { status: 403, mensaje: 'Solo puedes gestionar tus propias clases' };
  }
  return { materia: m };
}

async function exigirMateria(req, materiaId) {
  const r = await materiaAccesible(req, materiaId);
  if (r.status) throw new ErrorHttp(r.status, r.mensaje);
  return r.materia;
}

// ¿De qué profesor se consultan los datos?
//   profesor → siempre él mismo, pida lo que pida
//   admin    → el profesor del correo indicado (de su colegio), o null = todo el colegio
async function resolverProfesorId(req, profesorEmail) {
  if (!esAdmin(req)) return req.user.id;
  const correo = String(profesorEmail || '').trim();
  if (!correo || correo === 'all') return null;
  const { data, error } = await supabase.from('profesores').select('id, email')
    .eq('institucion_id', req.user.institucion_id);
  if (error) throw error;
  const prof = (data || []).find((p) => String(p.email || '').toLowerCase() === correo.toLowerCase());
  if (!prof) throw new ErrorHttp(404, 'Profesor no encontrado');
  return prof.id;
}

// Ids de las clases del colegio (o solo las de un profesor)
async function idsMateriasDe(institucionId, profesorId) {
  let q = supabase.from('materias').select('id').eq('institucion_id', institucionId);
  if (profesorId) q = q.eq('profesor_id', profesorId);
  const { data, error } = await q;
  if (error) throw error;
  return (data || []).map((m) => m.id);
}

async function obtenerPadre(userId) {
  const { data, error } = await supabase.from('padres').select('id').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data;
}

async function exigirPadre(userId) {
  const padre = await obtenerPadre(userId);
  if (!padre) throw new ErrorHttp(404, 'Perfil de padre no encontrado');
  return padre;
}

// Un padre solo puede consultar a los estudiantes vinculados a su cuenta
async function exigirHijo(padreId, cedula) {
  const { data, error } = await supabase.from('padre_estudiante').select('padre_id')
    .eq('padre_id', padreId).eq('estudiante_cedula', cedula).limit(1);
  if (error) throw error;
  if (!data?.length) throw new ErrorHttp(403, 'Este estudiante no está vinculado a tu cuenta');
}

module.exports = {
  esAdmin, materiaAccesible, exigirMateria, resolverProfesorId, idsMateriasDe,
  obtenerPadre, exigirPadre, exigirHijo,
};
