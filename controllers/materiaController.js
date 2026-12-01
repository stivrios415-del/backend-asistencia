const { supabase } = require('../config/supabase');
const { ErrorHttp } = require('../middleware/errores');
const { UUID_RE, CEDULA_RE } = require('../utils/validacion');
const { exigirMateria, esAdmin } = require('../services/accesoService');

const CAMPOS = ['nombre', 'descripcion', 'grado', 'seccion', 'carrera', 'ciclo'];

// Solo estos campos se pueden escribir: el cliente no puede cambiar institucion_id, id, etc.
const camposPermitidos = (body) =>
  Object.fromEntries(CAMPOS.filter((c) => body[c] !== undefined).map((c) => [c, body[c] === '' && c === 'ciclo' ? null : body[c]]));

async function exigirProfesorDelColegio(profesorId, institucionId) {
  const { data } = UUID_RE.test(profesorId)
    ? await supabase.from('profesores').select('institucion_id').eq('id', profesorId).maybeSingle()
    : { data: null };
  if (data?.institucion_id !== institucionId) {
    throw new ErrorHttp(403, 'No puedes asignar materias a profesores de otra institución');
  }
}

const getMaterias = async (req, res) => {
  let q = supabase.from('materias').select('*').eq('institucion_id', req.user.institucion_id);
  if (!esAdmin(req)) q = q.eq('profesor_id', req.user.id);
  const { data, error } = await q.order('created_at', { ascending: false });
  if (error) throw error;
  res.json(data);
};

const createMateria = async (req, res) => {
  const { institucion_id, id } = req.user;
  // Un profesor solo crea clases para sí mismo; el admin puede asignarlas o dejarlas sin profesor
  const profesor_id = esAdmin(req) ? (req.body.profesor_id || null) : id;
  if (!String(req.body.nombre || '').trim()) throw new ErrorHttp(400, 'El nombre de la clase es obligatorio');
  if (esAdmin(req) && profesor_id) await exigirProfesorDelColegio(profesor_id, institucion_id);

  const { data, error } = await supabase.from('materias')
    .insert([{ ...camposPermitidos(req.body), profesor_id, institucion_id }]).select().single();
  if (error) throw error;
  res.json(data);
};

const updateMateria = async (req, res) => {
  const materia = await exigirMateria(req, req.params.id);
  const cambios = camposPermitidos(req.body);
  if (esAdmin(req) && req.body.profesor_id !== undefined) {
    cambios.profesor_id = req.body.profesor_id || null;
    if (cambios.profesor_id) await exigirProfesorDelColegio(cambios.profesor_id, req.user.institucion_id);
  }
  if (!Object.keys(cambios).length) throw new ErrorHttp(400, 'No hay cambios para guardar');
  const { data, error } = await supabase.from('materias').update(cambios).eq('id', materia.id).select().single();
  if (error) throw error;
  res.json(data);
};

const deleteMateria = async (req, res) => {
  const materia = await exigirMateria(req, req.params.id);
  const { error } = await supabase.from('materias').delete().eq('id', materia.id);
  if (error) throw error;
  res.json({ message: 'Materia eliminada' });
};

// ── Estudiantes de una materia ──
const getEstudiantesByMateria = async (req, res) => {
  const materia = await exigirMateria(req, req.params.id);
  const { data, error } = await supabase.from('materia_estudiantes')
    .select('estudiante_cedula, estudiantes(*)').eq('materia_id', materia.id);
  if (error) throw error;
  res.json(data.map((i) => i.estudiantes).filter(Boolean));
};

const addEstudiantesToMateria = async (req, res) => {
  const materia = await exigirMateria(req, req.params.id);
  const cedulas = [...new Set((Array.isArray(req.body.cedulas) ? req.body.cedulas : []).map(String))];
  if (!cedulas.length || cedulas.length > 150 || !cedulas.every((c) => CEDULA_RE.test(c))) {
    throw new ErrorHttp(400, 'Envía entre 1 y 150 cédulas válidas');
  }
  const { data: propios, error: e1 } = await supabase.from('estudiantes').select('cedula')
    .eq('institucion_id', req.user.institucion_id).in('cedula', cedulas);
  if (e1) throw e1;
  if (propios.length !== cedulas.length) throw new ErrorHttp(403, 'Algún estudiante no pertenece a tu institución');

  const { error } = await supabase.from('materia_estudiantes')
    .insert(cedulas.map((c) => ({ materia_id: materia.id, estudiante_cedula: c })));
  if (error) throw error;
  res.json({ message: 'Estudiantes agregados' });
};

const removeEstudianteFromMateria = async (req, res) => {
  const materia = await exigirMateria(req, req.params.id);
  const { error } = await supabase.from('materia_estudiantes').delete()
    .eq('materia_id', materia.id).eq('estudiante_cedula', req.params.cedula);
  if (error) throw error;
  res.json({ message: 'Estudiante removido' });
};

module.exports = {
  getMaterias, createMateria, updateMateria, deleteMateria,
  getEstudiantesByMateria, addEstudiantesToMateria, removeEstudianteFromMateria,
};
